export type CellType = 'name' | 'bold' | 'text' | 'muted' | 'pill' | 'bar';

export interface Col {
  head: string;
  key: string;
  type: CellType;
}

export interface Card {
  img?: string;
  alt?: string;
  tag?: string;
  title: string;
  sub?: string;
  status?: string;
  lines?: string[];
}

/** One sub function's page: a banner, four figures, then a table or a grid of cards. */
export interface PageConfig {
  tab: string;
  sub: string;
  desc: string;
  /** [label, value, icon, tone] */
  stats: string[][];
  title?: string;
  hint?: string;
  cols?: Col[];
  /** True when each row ends with a 0–100 number for its bar column. */
  hasPct?: boolean;
  rows?: (string | number)[][];
  side?: { title: string; items: (string | number)[][]; note?: string };
  note?: string;
  action?: string;
  rowAction?: string;
  cards?: Card[];
  /** Makes rows selectable records with a detail panel; `id` is the column key that names a record. */
  queue?: { id: string };
}
