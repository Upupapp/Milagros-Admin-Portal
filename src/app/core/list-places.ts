import { Injectable, signal, untracked } from '@angular/core';

/** A list that shows its rows page by page (`app-pager`). */
export interface PagedList {
  label(): string;
  /** The page on screen; 0 is the first. */
  at(): number;
  /** All its rows. */
  total(): number;
}
interface Left {
  page: number;
  total: number;
}

/**
 * So many rows may have come or gone while the person was away. A list that differs by more is another list: its filter
 * was not kept, and it opens on its first page.
 */
const MEANWHILE = 5;

/** The person works on the page: its lists stay as they are now. */
const SIGNS = ['pointerdown', 'keydown'] as const;

/**
 * Going back opens a list on the page the person left it on (25 Dec 2026). Few lists keep their page in their address:
 * whoever opened a record from page 3 and went back stood on page 1, as far down as before, with another record where
 * theirs had been. The frame says when a page is left and returned to; every `app-pager` takes its own page again once
 * its rows are there. Addresses and page numbers only.
 */
@Injectable({ providedIn: 'root' })
export class ListPlaces {
  private readonly open = new Set<PagedList>();
  private readonly left = new Map<string, Map<string, Left>>();
  /** The pages the lists of this page still have to go back to, by the list's label. */
  private readonly waiting = signal<ReadonlyMap<string, Left>>(new Map());

  add(list: PagedList): () => void {
    this.open.add(list);
    return () => void this.open.delete(list);
  }

  /** The person leaves this address: which page each of its lists was on. */
  leave(path: string): void {
    const paged = [...this.open].filter((l) => l.at() > 0);
    this.left.set(path, new Map(paged.map((l) => [l.label(), { page: l.at(), total: l.total() }] as const)));
  }

  /** Another address is open; `back` when the person returned to it. */
  arrive(path: string, back: boolean): void {
    const pages = this.left.get(path);
    this.left.delete(path);
    this.drop();
    if (!back || !pages?.size) return;
    this.waiting.set(pages);
    for (const sign of SIGNS) window.addEventListener(sign, this.drop, { capture: true, passive: true });
  }

  /** The page this list, now `total` rows long, has to go back to, or null. */
  wanted(label: string, total: number): number | null {
    const was = this.waiting().get(label);
    return was && Math.abs(was.total - total) <= MEANWHILE ? was.page : null;
  }

  /** The list is back on its page. */
  taken(label: string): void {
    this.waiting.update((all) => new Map([...all].filter(([l]) => l !== label)));
  }

  /** Someone else may sign in next. */
  forget(): void {
    this.left.clear();
    this.drop();
  }

  private readonly drop = (): void => {
    for (const sign of SIGNS) window.removeEventListener(sign, this.drop, true);
    if (untracked(this.waiting).size) this.waiting.set(new Map());
  };
}
