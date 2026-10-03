import { Injectable, signal } from '@angular/core';
import { Card } from './page-config';

type Row = (string | number)[];

/** Edits made to a page's rows or cards in this session. There is no backend, so a reload restores the samples. */
@Injectable({ providedIn: 'root' })
export class PageStore {
  private readonly rowsBy = signal<Record<string, Row[]>>({});
  private readonly cardsBy = signal<Record<string, Card[]>>({});

  rows(key: string, fallback: Row[]): Row[] {
    return this.rowsBy()[key] ?? fallback;
  }
  setRows(key: string, rows: Row[]) {
    this.rowsBy.update((m) => ({ ...m, [key]: rows }));
  }
  cards(key: string, fallback: Card[]): Card[] {
    return this.cardsBy()[key] ?? fallback;
  }
  setCards(key: string, cards: Card[]) {
    this.cardsBy.update((m) => ({ ...m, [key]: cards }));
  }
}
