import { Injectable, signal } from '@angular/core';
import { Card } from './page-config';
import { load, save } from './persist';

type Row = (string | number)[];

/** Edits made to a page's rows or cards. Kept in the browser until there is a backend (see persist.ts). */
@Injectable({ providedIn: 'root' })
export class PageStore {
  private readonly rowsBy = signal<Record<string, Row[]>>(load('rows.v1', {}));
  private readonly cardsBy = signal<Record<string, Card[]>>(load('cards.v1', {}));
  private readonly extrasBy = signal<Record<string, Record<string, string>>>(load('extras.v1', {}));

  rows(key: string, fallback: Row[]): Row[] {
    return this.rowsBy()[key] ?? fallback;
  }
  setRows(key: string, rows: Row[]) {
    this.rowsBy.update((m) => ({ ...m, [key]: rows }));
    save('rows.v1', this.rowsBy());
  }
  cards(key: string, fallback: Card[]): Card[] {
    return this.cardsBy()[key] ?? fallback;
  }
  setCards(key: string, cards: Card[]) {
    this.cardsBy.update((m) => ({ ...m, [key]: cards }));
    // An uploaded photo is a long data address; it is left out so the saved copy stays small.
    save(
      'cards.v1',
      Object.fromEntries(
        Object.entries(this.cardsBy()).map(([k, list]) => [
          k,
          list.map((c) => (c.img?.startsWith('data:') ? { ...c, img: undefined } : c)),
        ]),
      ),
    );
  }

  /** Extra form values for one row, named by its page and first cell. */
  extras(key: string, id: string): Record<string, string> {
    return this.extrasBy()[key + '/' + id] ?? {};
  }
  setExtras(key: string, id: string, values: Record<string, string>) {
    this.extrasBy.update((m) => ({ ...m, [key + '/' + id]: values }));
    save('extras.v1', this.extrasBy());
  }
}
