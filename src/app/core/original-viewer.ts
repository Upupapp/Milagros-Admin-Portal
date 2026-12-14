import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import { AccessService } from './access';
import { openInNewTab } from './new-tab';

/**
 * Originals that are not images (command and damage evidence PDFs, request PDFs) open in `public/original-viewer.html`,
 * a small static page on this origin, never as a blob tab of their own. Images open in a pop-up on the page instead
 * (`<app-image-viewer>`, `pages/image-viewer.ts`; tester, 14 Dec 2026: "please just have a pop up, dont open another tab").
 *
 * 1. On the click, {@link OriginalViewer.open} opens `original-viewer.html#<owner>.<nonce>` with `noopener`, so the
 *    new tab gets no copy of this tab's sessionStorage (the session tokens).
 * 2. The viewer posts `ready` on the {@link ORIGINALS_CHANNEL} BroadcastChannel (same origin only). This tab answers
 *    that nonce once: `file` with the checked bytes, or `wait` while they are still being read, or `fail`. Then it
 *    forgets the bytes. Any other nonce or owner is ignored.
 * 3. On sign-out (including an expired or revoked session) and on any change of the person's access, this tab posts
 *    `revoke` for all its viewers, and they clear themselves. While a viewer is open, this tab posts `alive` every
 *    {@link HEARTBEAT_MS}. A viewer that stops hearing it (every portal tab closed or reloaded) clears itself too.
 *
 * Nothing here stores the bytes or the nonce: they live in memory until handed over, and at most {@link PENDING_MS}.
 */
export const ORIGINALS_CHANNEL = 'milagros-originals';
/** The viewer page, next to index.html (public/). */
const VIEWER_PAGE = 'original-viewer.html';
/** How often this tab tells its open viewers it is still here. The viewer gives up after 60 s of silence. */
export const HEARTBEAT_MS = 15_000;
/** How long bytes, or an unanswered nonce, wait for their viewer before they are dropped. */
export const PENDING_MS = 60_000;

/** Said once checked bytes went to a viewer tab: with noopener the portal cannot see whether a pop-up blocker stopped it. */
export const VIEWER_OPENED =
  'Opened in a new tab without this session. That tab clears itself when you sign out, your access changes or this portal is closed. If no tab opened, allow pop-ups for this site, or use Download.';

export type RevokeReason = 'signed-out' | 'access';
export interface OriginalFile {
  mime: string;
  name: string;
  bytes: ArrayBuffer;
}
export type ViewerMessage =
  | { type: 'ready' | 'closed'; owner: string; nonce: string }
  | { type: 'wait' | 'fail'; owner: string; nonce: string }
  | ({ type: 'file'; owner: string; nonce: string } & OriginalFile)
  | { type: 'revoke'; owner: string; scope: string; reason: RevokeReason }
  | { type: 'alive'; owner: string };

/** One viewer opened by a click: give it the checked bytes, or say it failed. */
export interface ViewerHandle {
  readonly nonce: string;
  deliver(file: OriginalFile): void;
  /** The read failed or was abandoned: the viewer says it could not open, and the nonce is forgotten. */
  fail(): void;
}

interface Pending {
  ready: boolean;
  file: OriginalFile | null;
  timer: ReturnType<typeof setTimeout>;
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * What closes an open original when it changes: who is signed in, whom they act as, their scope and grants. '' when
 * signed out. Every sign-out path (the button, a 401 from an expired or revoked session, a reused refresh token) clears
 * signedIn(); a refreshed /staff/me with different grants, scope or view-as changes the key. The viewer tabs here and
 * the image pop-up (`pages/image-viewer.ts`) both close on it.
 */
export function accessKey(access: Pick<AccessService, 'signedIn' | 'current'>): string {
  const me = access.signedIn(),
    now = access.current();
  return me ? JSON.stringify([me.id, now.id, now.scope, now.superAdmin, now.tabs]) : '';
}

@Injectable({ providedIn: 'root' })
export class OriginalViewer {
  private readonly access = inject(AccessService);
  /** This tab's id: viewers listen only to the tab that opened them, so another tab's sign-out leaves them be. */
  readonly owner = randomId();
  private channel: BroadcastChannel | null = null;
  private readonly pending = new Map<string, Pending>();
  /** Viewers that have their bytes and may still be open (nonces only, for revocation). */
  private readonly shown = new Set<string>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // The one place sign-out and access changes close viewer tabs (see accessKey).
    let before: string | undefined;
    effect(() => {
      const key = accessKey(this.access);
      untracked(() => {
        if (before !== undefined && key !== before) this.revokeAll(key ? 'access' : 'signed-out');
        before = key;
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.stopHeartbeat();
      for (const p of this.pending.values()) clearTimeout(p.timer);
      this.pending.clear();
      this.channel?.close();
      this.channel = null;
    });
  }

  /** Opens a viewer tab now, inside the click. Deliver the bytes once they are read and checked. */
  open(): ViewerHandle {
    const nonce = randomId();
    this.listen();
    this.pending.set(nonce, { ready: false, file: null, timer: this.expiry(nonce) });
    openInNewTab(new URL(VIEWER_PAGE + '#' + this.owner + '.' + nonce, document.baseURI).href);
    this.startHeartbeat();
    return {
      nonce,
      deliver: (file) => this.deliver(nonce, file),
      fail: () => {
        if (this.drop(nonce)) this.post({ type: 'fail', owner: this.owner, nonce });
      },
    };
  }

  /** Closes one viewer (`nonce`) or all of this tab's viewers. */
  revoke(scope: string, reason: RevokeReason) {
    if (scope === 'all') return this.revokeAll(reason);
    const known = this.drop(scope) || this.shown.delete(scope);
    if (known) this.post({ type: 'revoke', owner: this.owner, scope, reason });
    this.settleHeartbeat();
  }

  private revokeAll(reason: RevokeReason) {
    if (!this.pending.size && !this.shown.size) return;
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    this.shown.clear();
    this.post({ type: 'revoke', owner: this.owner, scope: 'all', reason });
    this.stopHeartbeat();
  }

  private deliver(nonce: string, file: OriginalFile) {
    const p = this.pending.get(nonce);
    if (!p) return; // expired, failed, revoked or already answered
    if (p.ready) this.send(nonce, file);
    else p.file = file;
  }

  private send(nonce: string, file: OriginalFile) {
    this.shown.add(nonce); // before drop(), so the heartbeat keeps going for the viewer now showing it
    this.drop(nonce);
    this.post({
      type: 'file',
      owner: this.owner,
      nonce,
      mime: file.mime,
      name: file.name,
      bytes: file.bytes,
    });
  }

  private receive = (e: MessageEvent) => {
    const m = e.data as Partial<ViewerMessage> | null;
    if (!m || m.owner !== this.owner || typeof (m as { nonce?: unknown }).nonce !== 'string') return;
    const nonce = (m as { nonce: string }).nonce;
    if (m.type === 'closed') {
      this.drop(nonce);
      this.shown.delete(nonce);
      this.settleHeartbeat();
      return;
    }
    if (m.type !== 'ready') return;
    const p = this.pending.get(nonce);
    if (!p) return; // not ours, already answered, or expired: answered at most once
    if (p.file) this.send(nonce, p.file);
    else if (!p.ready) {
      p.ready = true;
      this.post({ type: 'wait', owner: this.owner, nonce });
    }
  };

  private drop(nonce: string): boolean {
    const p = this.pending.get(nonce);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pending.delete(nonce);
    this.settleHeartbeat();
    return true;
  }

  private expiry(nonce: string) {
    return setTimeout(() => {
      if (this.drop(nonce)) this.post({ type: 'fail', owner: this.owner, nonce });
    }, PENDING_MS);
  }

  private listen() {
    if (this.channel || typeof BroadcastChannel === 'undefined') return;
    this.channel = new BroadcastChannel(ORIGINALS_CHANNEL);
    this.channel.onmessage = this.receive;
  }

  private post(m: ViewerMessage) {
    this.channel?.postMessage(m);
  }

  private startHeartbeat() {
    if (this.heartbeat) return;
    this.post({ type: 'alive', owner: this.owner });
    this.heartbeat = setInterval(() => this.post({ type: 'alive', owner: this.owner }), HEARTBEAT_MS);
  }

  /** Stops the heartbeat once no viewer is waiting or showing. */
  private settleHeartbeat() {
    if (!this.pending.size && !this.shown.size) this.stopHeartbeat();
  }

  private stopHeartbeat() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }
}
