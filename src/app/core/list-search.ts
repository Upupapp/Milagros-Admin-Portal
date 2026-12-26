import { Injectable, effect, inject, untracked } from '@angular/core';
import { AccessService } from './access';
import { upToPage } from './address-filters';
import { NavHistory } from './nav-history';

/**
 * What staff type to find a person is a person's name, and the municipality's computers are shared (25 Dec 2026). So a
 * list of people never puts its search in its address, where it would stay in the browser's history and travel in a
 * copied link, nor in the browser's storage. It is held here, in memory only: Back from a record brings it back, opening
 * the list afresh (its own menu link too, `core/menu-link.ts`) starts empty, and signing out or another person taking
 * over forgets it. The list's filters, status and page stay in its address (`core/address-filters.ts`).
 */
@Injectable({ providedIn: 'root' })
export class ListSearches {
  private readonly access = inject(AccessService);
  private readonly history = inject(NavHistory);
  private owner = '';
  private readonly words = new Map<string, string>();
  private readonly pages = new Map<string, (string | null)[]>();

  constructor() {
    effect(() => {
      this.who();
      untracked(() => this.check());
    });
  }

  /** Whose searches these are: the person signed in and, for the Super Admin, the person whose view is open. */
  who(): string {
    return (this.access.signedIn?.()?.id ?? '') + '|' + this.access.current().id;
  }
  private check() {
    const who = this.who();
    if (who === this.owner) return;
    this.owner = who;
    this.words.clear();
    this.pages.clear();
  }

  keep(list: string, words: string): void {
    this.check();
    if (words) this.words.set(list, words);
    else this.words.delete(list);
  }
  /** The search the list had when it was left, for someone going back to it; '' when the list is opened afresh. */
  recall(list: string): string {
    this.check();
    if (!this.history.returning()) this.words.delete(list);
    return this.words.get(list) ?? '';
  }

  /** The pages opened of a searched list, by its filters and its search (`rememberPages` keeps those of a list with no search). */
  keepPages(list: string, cursors: (string | null)[]): void {
    this.check();
    this.pages.set(list, cursors);
  }
  recallPages(list: string, page: number): (string | null)[] | null {
    this.check();
    return upToPage(this.pages.get(list), page);
  }
}

/**
 * Keeps a people list's search that way. Call it in the page's constructor, before the list is read and after the page has
 * taken a search from an older link (`?q=`), which works that once: the page then drops it with `keepInAddress` and
 * `q: null`. `words` is the search in use and `set` changes it, box and all.
 */
export function keepSearch(list: string, words: () => string, set: (words: string) => void): void {
  const searches = inject(ListSearches);
  const kept = untracked(words).trim() ? '' : searches.recall(list);
  if (kept) set(kept);
  let shownTo = untracked(() => searches.who());
  effect(() => {
    const who = searches.who(),
      now = words().trim();
    untracked(() => {
      const taken = who !== shownTo;
      shownTo = who;
      if (taken && now) set('');
      searches.keep(list, taken ? '' : now);
    });
  });
}
