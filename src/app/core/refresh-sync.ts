import { InjectionToken } from '@angular/core';

/**
 * Keeps token refresh in step across browser tabs (Aryhan, A4).
 *
 * A duplicated tab (or one opened from the portal) copies sessionStorage, so two tabs can hold the same
 * single-use refresh token. If both rotate it, the server sees the token twice (REFRESH_REUSED) and closes the
 * session for every tab. So, per session id:
 * - a short localStorage lock lets one tab at a time rotate the token;
 * - that tab hands the new tokens to the others over a BroadcastChannel (memory only, same origin);
 * - a tab waiting for the lock, or holding a token another tab already spent, takes the handed-over tokens
 *   instead of calling `POST /auth/refresh` again;
 * - a tab that missed the hand-over (still loading, or asleep) asks for it again, and the tab that has it answers.
 * Tokens never go into localStorage: the lock and the "already rotated" marker hold only the session id, a tab
 * id, times and a short fingerprint of the spent token.
 */
export interface Rotation {
  /** The refresh token that was spent. */
  from: string;
  token: string;
  expiresAt: string | null;
  refreshToken: string | null;
  refreshExpiresAt: string | null;
}

/** What goes over the channel: a rotation another tab made. */
export interface RotationMessage extends Rotation {
  sid: string;
  kind?: 'rotated';
}

/** A tab that missed a rotation (it was loading or asleep) asks whoever has it to send it again. */
export interface AskMessage {
  kind: 'ask';
  sid: string;
  from: string;
}

export type SyncMessage = RotationMessage | AskMessage;

/** The part of BroadcastChannel this needs, so tests can use an in-memory bus. */
export interface Bus {
  postMessage(m: SyncMessage): void;
  onmessage: ((e: { data: SyncMessage }) => void) | null;
  close(): void;
}

export interface RefreshSyncOptions {
  /** Validated API identity; omitted for the existing default/API builds. */
  namespace?: string;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  bus?: Bus | null;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** A lock left by a closed or stuck tab is free again after this long. */
  lockMs?: number;
  /** How long to wait for the handed-over tokens once another tab is known to have rotated ours. */
  handoffMs?: number;
  /** Polling step while waiting. */
  stepMs?: number;
}

export const CHANNEL_NAME = 'milagros-admin.refresh.v1';
const LOCK_KEY = 'milagros-admin.refresh-lock.v1:';
const DONE_KEY = 'milagros-admin.refresh-done.v1:';

/** Short non-secret fingerprint (FNV-1a), enough to tell "this exact token was rotated". */
export function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function defaultBus(name: string): Bus | null {
  try {
    return typeof BroadcastChannel === 'function' ? (new BroadcastChannel(name) as unknown as Bus) : null;
  } catch {
    return null;
  }
}

function defaultStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export class RefreshSync {
  readonly tabId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  private readonly storage;
  private readonly bus;
  private readonly now;
  private readonly sleep;
  private readonly lockMs;
  private readonly handoffMs;
  private readonly stepMs;
  private readonly lockPrefix;
  private readonly donePrefix;
  /** Rotations heard from other tabs (or made here), by spent refresh token. Kept small. */
  private readonly handoffs = new Map<string, RotationMessage>();
  private listeners: ((m: RotationMessage) => void)[] = [];

  constructor(o: RefreshSyncOptions = {}) {
    if (o.namespace !== undefined && !o.namespace) throw Error('Empty refresh namespace');
    const suffix = o.namespace === undefined ? '' : ':connected:' + encodeURIComponent(o.namespace);
    this.lockPrefix = o.namespace === undefined ? LOCK_KEY : LOCK_KEY + 'connected:' + encodeURIComponent(o.namespace) + ':';
    this.donePrefix = o.namespace === undefined ? DONE_KEY : DONE_KEY + 'connected:' + encodeURIComponent(o.namespace) + ':';
    this.storage = o.storage === undefined ? defaultStorage() : o.storage;
    this.bus = o.bus === undefined ? defaultBus(CHANNEL_NAME + suffix) : o.bus;
    this.now = o.now ?? (() => Date.now());
    this.sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.lockMs = o.lockMs ?? 10_000;
    this.handoffMs = o.handoffMs ?? 2_000;
    this.stepMs = o.stepMs ?? 50;
    if (this.bus) this.bus.onmessage = (e) => this.heard(e.data);
  }

  /** Called with every rotation another tab makes, so an idle tab can move to the new tokens straight away. */
  onRotated(fn: (m: RotationMessage) => void): () => void {
    this.listeners.push(fn);
    return () => (this.listeners = this.listeners.filter((l) => l !== fn));
  }

  close() {
    this.listeners = [];
    if (this.bus) {
      this.bus.onmessage = null;
      this.bus.close();
    }
  }

  /**
   * Rotates `from` once across all tabs. Runs `refresh` only when no other tab has rotated this token; otherwise
   * returns the other tab's result. Null when the session cannot be renewed (refresh failed, or the token was
   * spent elsewhere and the new one never arrived).
   */
  async rotate(sid: string, from: string, refresh: () => Promise<Rotation | null>): Promise<Rotation | null> {
    const known = this.latest(from);
    if (known) return known;
    if (!this.storage) return this.runAndShare(sid, from, refresh);

    const giveUp = this.now() + this.lockMs + this.handoffMs;
    while (!(await this.tryLock(sid))) {
      const h = this.latest(from);
      if (h) return h;
      if (this.now() > giveUp) break; // storage misbehaving: fall through rather than hang
      await this.sleep(this.stepMs);
    }
    try {
      const h = this.latest(from);
      if (h) return h;
      if (this.spentElsewhere(sid, from)) return await this.awaitHandoff(sid, from);
      return await this.runAndShare(sid, from, refresh);
    } finally {
      this.unlock(sid);
    }
  }

  private async runAndShare(sid: string, from: string, refresh: () => Promise<Rotation | null>) {
    const r = await refresh();
    if (!r) return null;
    const msg: RotationMessage = { ...r, from, sid };
    this.remember(msg);
    // The last few spent tokens, so a tab that slept through several rotations still knows not to send its own.
    const fps = [fingerprint(from), ...(this.read<{ fps?: string[] }>(this.donePrefix + sid)?.fps ?? [])].slice(0, 8);
    this.write(this.donePrefix + sid, { fps, at: this.now() });
    this.post({ ...msg, kind: 'rotated' });
    return r;
  }

  private heard(m: SyncMessage | undefined) {
    if (!m || typeof m.sid !== 'string' || typeof m.from !== 'string') return;
    if (m.kind === 'ask') {
      const h = this.latest(m.from);
      // Answer with the newest tokens, keyed by the token the asker holds.
      if (h && h.sid === m.sid) this.post({ ...h, from: m.from, kind: 'rotated' });
      return;
    }
    if (typeof m.token !== 'string') return;
    this.remember(m);
    for (const l of this.listeners) l(m);
  }

  /** The newest rotation reachable from `from` (a tab that missed several rotations jumps to the last). */
  private latest(from: string): RotationMessage | null {
    let h = this.handoffs.get(from) ?? null;
    for (let i = 0; h?.refreshToken && i < 8; i++) {
      const next = this.handoffs.get(h.refreshToken);
      if (!next) break;
      h = next;
    }
    return h;
  }

  private post(m: SyncMessage) {
    try {
      this.bus?.postMessage(m);
    } catch {
      // No channel: other tabs fall back to the marker (and sign in again if they never hear).
    }
  }

  private remember(m: RotationMessage) {
    this.handoffs.set(m.from, m);
    while (this.handoffs.size > 8) this.handoffs.delete(this.handoffs.keys().next().value!);
  }

  private spentElsewhere(sid: string, from: string): boolean {
    const d = this.read<{ fps?: string[] }>(this.donePrefix + sid);
    return !!d?.fps?.includes(fingerprint(from));
  }

  private async awaitHandoff(sid: string, from: string): Promise<Rotation | null> {
    this.post({ kind: 'ask', sid, from });
    const until = this.now() + this.handoffMs;
    while (this.now() <= until) {
      const h = this.latest(from);
      if (h) return h;
      await this.sleep(this.stepMs);
    }
    return this.latest(from);
  }

  private async tryLock(sid: string): Promise<boolean> {
    const key = this.lockPrefix + sid;
    const held = this.read<{ tab?: string; until?: number }>(key);
    if (held && held.tab !== this.tabId && (held.until ?? 0) > this.now()) return false;
    if (!this.write(key, { tab: this.tabId, until: this.now() + this.lockMs })) return true; // storage blocked: act alone
    // Two tabs can write at the same moment; the last write wins, so check again after a beat.
    await this.sleep(Math.min(this.stepMs, 25));
    return this.read<{ tab?: string }>(key)?.tab === this.tabId;
  }

  private unlock(sid: string) {
    const key = this.lockPrefix + sid;
    if (this.read<{ tab?: string }>(key)?.tab === this.tabId) {
      try {
        this.storage?.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  }

  private read<T>(key: string): T | null {
    try {
      const raw = this.storage?.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  private write(key: string, v: unknown): boolean {
    try {
      this.storage?.setItem(key, JSON.stringify(v));
      return !!this.storage;
    } catch {
      return false;
    }
  }
}

/** Lets tests give the app a RefreshSync wired to an in-memory bus. */
export const REFRESH_SYNC = new InjectionToken<RefreshSync>('RefreshSync', { providedIn: 'root', factory: () => new RefreshSync() });

