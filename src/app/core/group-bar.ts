import { Injectable, computed, signal } from '@angular/core';
import { GroupTab } from './sakuna-groups';

/** The open Sakuna or Residents group's row of tabs, as the shell works it out from the address and the person. */
export interface GroupRowView {
  label: string;
  tabs: GroupTab[];
  current: GroupTab | null;
}

/**
 * One place for a group's tabs (owner, 17 Dec 2026: "some can be compacted in one row"). The shell works out the row;
 * the page's banner (PageFrame) draws it under itself, on one line with the page's own filters and search, as every
 * board page already did. Only a page without a banner leaves the row to the shell, which then draws it at the top.
 */
@Injectable({ providedIn: 'root' })
export class GroupBar {
  private readonly source = signal<(() => GroupRowView | null) | null>(null);
  /** The row for the open page, or null (no group, a single tab, or a board page that draws its own chips). */
  readonly row = computed(() => this.source()?.() ?? null);
  /** A number to show beside a tab's name, by the tab's address: who is waiting there. 0 shows none. */
  readonly counts = signal<Record<string, number>>({});
  /** The banner that draws the row; the first one on the page claims it. */
  readonly owner = signal<object | null>(null);

  /** The shell hands over how it works out the row (a function of signals, so the row follows the address). */
  connect(row: () => GroupRowView | null) {
    this.source.set(row);
  }
  claim(frame: object) {
    if (!this.owner()) this.owner.set(frame);
  }
  release(frame: object) {
    if (this.owner() === frame) this.owner.set(null);
  }
}
