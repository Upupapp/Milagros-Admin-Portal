import { signal } from '@angular/core';
import { describeError } from './api-client';
import type { Page } from './residents-api';

/**
 * One server list page at a time, with the server's opaque cursors for Next and Previous.
 * Holds loading, error and empty state for the page that shows it. A late reply to an older
 * request is dropped, so fast typing never shows stale rows.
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
    private readonly fetchPage: (cursor: string | null) => Promise<Page<T>>,
    readonly size = 20,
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
    try {
      const page = await this.fetchPage(this.cursors[at] ?? null);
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
      if (mine === this.seq) this.loading.set(false);
    }
  }
}
