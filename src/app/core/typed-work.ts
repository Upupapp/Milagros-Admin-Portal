import { DestroyRef, ElementRef, Injectable, inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { AccessService } from './access';

/**
 * One question before typed work is lost (edge cases N24, N25, N27 to N29, 25 Dec 2026). A form declares what the person
 * can type, tick or choose on it; Back, a link, the sidebar, signing out and closing or reloading the tab then ask first,
 * but only when the person really changed something:
 *
 *   readonly typed = typedWork({ read: () => ({ reason: this.reason() }), write: (v) => this.reason.set(v.reason), ask: '…' });
 *
 * and the route gets `canDeactivate: [leaveTyped]`. What the page fills in itself never counts, whenever it arrives: only
 * a change made by a press, a tick or typing inside the page does. The page calls `settled()` after a save or a reload.
 */

/** A value inside what was typed: the way to it, and what it holds. */
type Change = { path: string[]; value: unknown };
type Plain = Record<string, unknown>;
const plain = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v);

/** Only the values that differ, so nothing the person did not type is kept with it. */
function changes(was: unknown, now: unknown, path: string[] = []): Change[] {
  if (plain(was) && plain(now))
    return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap((k) => changes(was[k], now[k], [...path, k]));
  return JSON.stringify(was) === JSON.stringify(now) ? [] : [{ path, value: now }];
}
/** The same values put back over what the page holds now. */
function withChanges<T extends object>(base: T, list: Change[]): T {
  const out = structuredClone(base);
  for (const { path, value } of list) {
    let at = out as Plain;
    for (const step of path.slice(0, -1)) at = (plain(at[step]) ? at[step] : (at[step] = {})) as Plain;
    at[path[path.length - 1]] = structuredClone(value);
  }
  return out;
}

/**
 * What was typed when a page had to clear itself (its access was refused, or the session ended), so it comes back when
 * the same person opens the same page again. In memory only: never in the browser's storage, one form at a time, and
 * another person never gets it.
 */
@Injectable({ providedIn: 'root' })
export class TypedKeep {
  private held: { owner: string; key: string; list: Change[] } | null = null;
  put(owner: string, key: string, list: Change[]) {
    this.held = { owner, key, list };
  }
  take(owner: string, key: string): Change[] | null {
    const h = this.held;
    if (!h) return null;
    if (h.owner !== owner) {
      this.held = null;
      return null;
    }
    if (h.key !== key) return null;
    this.held = null;
    return h.list;
  }
  drop() {
    this.held = null;
  }
  /** The record that something is held on for this person ("retention:payments" is "payments" for the form "retention"), or ''. */
  record(owner: string, form: string): string {
    const h = this.held;
    return h?.owner === owner && h.key.startsWith(form + ':') ? h.key.slice(form.length + 1) : '';
  }
}

export interface TypedOptions<T extends object> {
  /** Everything the person can type, tick or choose on this form, as plain values. */
  read: () => T;
  /** The question's words: what is lost. */
  ask: string | (() => string);
  /** True while nothing on the form can be lost: it was sent, and the page shows or keeps what was saved. */
  saved?: () => boolean;
  /** Puts what was typed back after the page had to clear itself. Without `write` and `key` nothing is kept. */
  write?: (all: T) => void;
  /** The form and its record ("preparedness:<id>"), so typed work never comes back on another one. */
  key?: () => string;
}

export class TypedWork<T extends object = object> {
  private readonly access = inject(AccessService);
  private readonly store = inject(TypedKeep);
  private baseline = '';
  private touched = false;
  /** A press or a key inside the page that has not been looked at yet. */
  private pending = false;
  /** Between a press and its click: the click must not take what the press changed (a map pin) as the page's own. */
  private pressing = false;
  /** The person agreed to lose it: a redirect on the way out does not ask again. */
  private agreed = false;
  private owner = '';
  private where = '';

  constructor(private readonly o: TypedOptions<T>) {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const before = (e: Event) => this.before(e.type);
    const after = () => this.check();
    const unload = (e: BeforeUnloadEvent) => {
      if (this.dirty()) e.preventDefault();
    };
    const all = ['pointerdown', 'pointerup', 'keydown', 'input', 'change', 'click'];
    for (const t of all) {
      el.addEventListener(t, before, true);
      el.addEventListener(t, after);
    }
    window.addEventListener('beforeunload', unload);
    inject(DestroyRef).onDestroy(() => {
      for (const t of all) {
        el.removeEventListener(t, before, true);
        el.removeEventListener(t, after);
      }
      window.removeEventListener('beforeunload', unload);
    });
  }

  /** The person changed something on this form that is not saved, and has not put it back. */
  dirty(): boolean {
    if (this.pending) this.check();
    return this.touched && !this.agreed && !this.o.saved?.() && this.now() !== this.baseline;
  }
  /** Asks before it is lost. True when there is nothing to lose, or the person agrees. */
  leave(): boolean {
    if (!this.dirty()) return true;
    this.agreed = confirm(typeof this.o.ask === 'string' ? this.o.ask : this.o.ask());
    return this.agreed;
  }
  /** Saved, loaded again or put away on purpose: what the form holds now is where the next change starts. */
  settled() {
    this.touched = this.pending = this.pressing = this.agreed = false;
    this.baseline = this.now();
  }
  /** What the form holds beyond the last `settled()` is the person's own, though no press put it there (a draft carried over). */
  touch() {
    this.touched = true;
    this.owner = this.who();
    this.where = this.o.key?.() ?? '';
  }
  /**
   * Someone else saved the record first, and what was typed goes on top of their version (`core/keep-typed.ts`): it is
   * still unsaved. Called before the newer record is put in, the answer once what was typed is back on it. `own` names
   * what the record doesn't hold (a reason, a dispatch's instructions): the newer record says nothing about it.
   */
  carry(own: (keyof T & string)[] = []): () => void {
    const dirty = this.dirty(),
      was = (dirty ? JSON.parse(this.baseline) : this.plainNow()) as Plain;
    return () => {
      const base = JSON.parse(this.baseline || this.now()) as Plain;
      for (const k of own) if (k in was) base[k] = was[k];
      this.baseline = JSON.stringify(base);
      if (this.now() !== this.baseline) this.touch();
    };
  }
  /** Before the page clears itself: what was typed is held for this person and this form. */
  keep() {
    if (this.dirty() && this.o.write && this.where)
      this.store.put(this.owner, this.where, changes(JSON.parse(this.baseline || '{}'), this.plainNow()));
    this.touched = this.pending = false;
  }
  /** After the page loaded: puts back what was held for it. True when something came back, so the page can say so. */
  bringBack(): boolean {
    const list = this.o.write && this.o.key ? this.store.take(this.who(), this.o.key()) : null;
    if (!list?.length) return false;
    const was = this.now();
    this.o.write!(withChanges(this.o.read(), list));
    if (this.now() === was) return false;
    this.baseline = was;
    this.touch();
    return true;
  }

  private before(type: string) {
    if (this.agreed) this.agreed = false;
    if (this.touched) return;
    // Taken again before each press or key, so whatever the page filled in since is not the person's change.
    if (!(this.pressing && (type === 'pointerup' || type === 'click'))) this.baseline = this.now();
    this.pressing = type === 'pointerdown' || (this.pressing && type === 'pointerup');
    this.pending = true;
    // A handler that stops the event keeps it from `after`; this looks once the event is over.
    setTimeout(() => this.pending && this.check());
  }
  private check() {
    this.pending = false;
    if (!this.touched && this.now() !== this.baseline) this.touch();
  }
  private who() {
    return this.access.current().id;
  }
  private now() {
    return JSON.stringify(this.o.read());
  }
  private plainNow(): unknown {
    return JSON.parse(this.now());
  }
}

/** Use in a component's field or constructor (it listens inside the component's own element). */
export function typedWork<T extends object>(o: TypedOptions<T>): TypedWork<T> {
  return new TypedWork(o);
}

/**
 * A page whose steps are components of their own (a relief request's program, past relief, decision and hand-out): each
 * step gives what the person entered on it, or null, to the page's one question. The page provides `TypedParts` and
 * reads it in its own `typedWork`.
 */
@Injectable()
export class TypedParts {
  private readonly all = new Set<() => unknown>();
  add(read: () => unknown): () => void {
    this.all.add(read);
    return () => void this.all.delete(read);
  }
  read(): unknown[] {
    return [...this.all].map((r) => r()).filter((v) => v !== null);
  }
}
/** Use in a step's constructor. Outside a page that asks (a sample page, a step on its own) it does nothing. */
export function typedPart(read: () => unknown) {
  const parts = inject(TypedParts, { optional: true });
  if (parts) inject(DestroyRef).onDestroy(parts.add(read));
}

/** Nobody is signed in: the session ended or the person signed out. No question then; the page has already cleared. */
export const signedOut = (): boolean => inject(AccessService).signedIn?.() === null;

/**
 * The route's guard for a page with `typed`. `here`: whether an address the page wrote itself is this page (a new record's own
 * address after its first save). After Back and "stay" the browser returns to that address, which the router takes for
 * another page: nothing is left, so nobody is asked a second time.
 */
export const leaveTyped: CanDeactivateFn<{
  readonly typed: { leave(): boolean; keep(): void };
  here?(url: string): boolean;
}> = (c, _route, state, next) => {
  if (!c?.typed) return true;
  if (next && next.url !== state?.url && c.here?.(next.url)) return false;
  if (!signedOut()) return c.typed.leave();
  c.typed.keep();
  return true;
};
