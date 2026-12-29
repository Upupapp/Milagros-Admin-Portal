import { Injectable, signal } from '@angular/core';

/**
 * Toasts (owner, 26 Nov 2026): a short message in the lower right after the person did something that changed data or
 * produced a file ("Application TUL-2026-0012 moved to Approved.", "Imported 120 rows from residents.xlsx."). It is an
 * extra signal: the page keeps its own notice or error where the action happened. The host is `<app-toasts>`
 * (`layout/toasts.ts`), mounted once in the shell. A toast never takes focus.
 */
export type ToastTone = 'success' | 'info' | 'error';

/** One thing to do about the message, such as Undo. Pressing it closes the toast. */
export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}
export interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly text: string;
  readonly action?: ToastAction;
}

/** How long a toast stays, in milliseconds. An error stays a little longer. */
export const TOAST_MS: Record<ToastTone, number> = { success: 4500, info: 4500, error: 7000 };
/**
 * A longer message stays longer (29 Dec 2026): one that also says who acts next was gone before it could be read. About
 * 14 letters a second, and never more than 12 seconds.
 */
export function toastTime(tone: ToastTone, text: string, action = false): number {
  return Math.max(action ? TOAST_ACTION_MS : TOAST_MS[tone], Math.min(12000, 1000 + text.length * 70));
}
/** A toast with a button stays longer, so there is time to read it and press. */
export const TOAST_ACTION_MS = 10000;
/** At most this many are shown; a newer one pushes the oldest out. */
export const TOAST_MAX = 3;

interface Timer {
  left: number;
  started: number;
  handle: ReturnType<typeof setTimeout> | null;
}

@Injectable({ providedIn: 'root' })
export class Toasts {
  private seq = 0;
  private readonly timers = new Map<number, Timer>();
  private readonly holds = new Set<string>();
  private readonly shown = signal<Toast[]>([]);
  private readonly latest = new Map<string, number>();
  /** Oldest first, so the newest sits at the bottom of the stack. */
  readonly list = this.shown.asReadonly();

  success(text: string, action?: ToastAction) {
    return this.show('success', text, action);
  }
  info(text: string) {
    return this.show('info', text);
  }
  error(text: string) {
    return this.show('error', text);
  }

  show(tone: ToastTone, text: string, action?: ToastAction): number {
    const t = text.trim();
    if (!t) return 0;
    const id = ++this.seq;
    // The same words again (a second click) replace the first, so the stack does not fill with copies.
    const fresh = this.shown().filter((x) => x.text !== t || x.tone !== tone);
    for (const x of this.shown()) if (!fresh.includes(x)) this.stop(x.id);
    fresh.push({ id, tone, text: t, ...(action && { action }) });
    while (fresh.length > TOAST_MAX) this.stop(fresh.shift()!.id);
    this.shown.set(fresh);
    this.timers.set(id, { left: toastTime(tone, t, !!action), started: 0, handle: null });
    if (!this.holds.size) this.run(id);
    return id;
  }

  /**
   * A newer result about the same record takes the older message's place, so "The ID is suspended" never stands beside
   * "The ID is valid again". Messages about other records stay. `id` is what `success()` or `show()` gave back.
   */
  about(record: string, id: number) {
    const old = this.latest.get(record);
    if (old && old !== id) this.dismiss(old);
    if (id) this.latest.set(record, id);
  }

  dismiss(id: number) {
    this.stop(id);
    this.shown.update((l) => l.filter((x) => x.id !== id));
    // Nothing left to read: the next toast counts down even if the pointer never left the spot.
    if (!this.shown().length) this.holds.clear();
  }

  clear() {
    for (const id of [...this.timers.keys()]) this.stop(id);
    this.holds.clear();
    this.shown.set([]);
  }

  /**
   * While the person points at or is in the stack (`why` is 'hover' or 'focus'), no toast counts down, so nothing moves
   * under the pointer or vanishes while being read. Each resumes with the time it had left.
   */
  hold(why: string, on: boolean) {
    const was = this.holds.size > 0;
    if (on) this.holds.add(why);
    else this.holds.delete(why);
    const now = this.holds.size > 0;
    if (now === was) return;
    for (const id of this.timers.keys()) {
      if (now) this.pause(id);
      else this.run(id);
    }
  }

  get held() {
    return this.holds.size > 0;
  }

  private run(id: number) {
    const t = this.timers.get(id);
    if (!t || t.handle) return;
    t.started = Date.now();
    t.handle = setTimeout(() => this.dismiss(id), t.left);
  }

  private pause(id: number) {
    const t = this.timers.get(id);
    if (!t?.handle) return;
    clearTimeout(t.handle);
    t.handle = null;
    t.left = Math.max(0, t.left - (Date.now() - t.started));
  }

  private stop(id: number) {
    const t = this.timers.get(id);
    if (t?.handle) clearTimeout(t.handle);
    this.timers.delete(id);
  }
}
