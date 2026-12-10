import { signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import type { Page } from './residents-api';

/** How long a list page may take before the list stops waiting and offers Try again (E2E 10 Dec 2026). */
export const LIST_TIMEOUT_MS = 30_000;

/**
 * One server list page at a time, with the server's opaque cursors for Next and Previous.
 * Holds loading, error and empty state for the page that shows it. A late reply to an older
 * request is dropped, so fast typing never shows stale rows. A page that does not answer within
 * {@link LIST_TIMEOUT_MS} is given up (its request aborted when the loader passes the signal on) and shows an error with Try again,
 * so a hung request never leaves the list loading forever.
 */
export class RemoteList<T> {
  readonly items = signal<T[]>([]);
  /** The server's total for the whole filtered list, when it sends one. */
  readonly total = signal<number | null>(null);
  readonly loading = signal(false);
  readonly loaded = signal(false);
  readonly error = signal('');
  readonly pageNo = signal(0);
  readonly hasNext = signal(false);
  private cursors: (string | null)[] = [null];
  private seq = 0;

  constructor(
    private readonly fetchPage: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
    readonly size = 20,
    private readonly timeoutMs = LIST_TIMEOUT_MS,
  ) {}

  /** From the first page again (after a filter changes, or a write). */
  reload() {
    this.cursors = [null];
    this.pageNo.set(0);
    return this.fetch();
  }

  /** The same page again (Retry). */
  retry() {
    return this.fetch();
  }

  next() {
    if (!this.hasNext() || this.loading()) return Promise.resolve();
    this.pageNo.update((n) => n + 1);
    return this.fetch();
  }

  prev() {
    if (this.pageNo() === 0 || this.loading()) return Promise.resolve();
    this.pageNo.update((n) => n - 1);
    return this.fetch();
  }

  private async fetch() {
    const mine = ++this.seq;
    const at = this.pageNo();
    this.loading.set(true);
    this.error.set('');
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new ApiError(0, 'TIMEOUT', 'The list took too long'));
      }, this.timeoutMs);
    });
    try {
      const page = await Promise.race([this.fetchPage(this.cursors[at] ?? null, abort.signal), late]);
      if (mine !== this.seq) return;
      this.items.set(page.items);
      this.total.set(typeof page.total === 'number' ? page.total : null);
      this.cursors[at + 1] = page.next_cursor ?? null;
      this.hasNext.set(!!page.next_cursor);
      this.loaded.set(true);
    } catch (e) {
      if (mine !== this.seq) return;
      this.items.set([]);
      this.hasNext.set(false);
      this.error.set(describeError(e));
    } finally {
      clearTimeout(timer);
      if (mine === this.seq) this.loading.set(false);
    }
  }
}
