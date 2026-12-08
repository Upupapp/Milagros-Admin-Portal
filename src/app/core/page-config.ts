export type CellType = 'name' | 'bold' | 'text' | 'muted' | 'pill' | 'bar';

export interface Col {
  head: string;
  key: string;
  type: CellType;
  /** Long text (a service or a resident's name) is cut to the column's width on one line; the cell's tooltip has it all. */
  clip?: true;
}

export interface Card {
  img?: string;
  alt?: string;
  /**
   * Shown instead of a picture until the LGU sends its official file (Paul: portraits and office logos must be
   * official LGU files, never generated): `person` shows initials, `office` a plain building icon.
   */
  placeholder?: 'person' | 'office' | 'people';
  tag?: string;
  title: string;
  sub?: string;
  status?: string;
  lines?: string[];
  /** Values of the page's extra form fields. */
  extra?: Record<string, string>;
}

/** A form field beyond the page's columns or card basics. */
export interface FormField {
  key: string;
  label: string;
  type: 'textarea' | 'date' | 'time' | 'text';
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
  /** Standards batch 4 (owner, 8 Dec 2026): every row stays one line; long text is cut (`Col.clip`), never wrapped. */
  oneLine?: true;
  /** Extra fields in the add and edit form. */
  form?: FormField[];
}
