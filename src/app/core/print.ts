import { dateTime } from './dates';

/**
 * FE-27 (owner, 18 Nov 2026): a Sakuna list printed on A4 paper, so staff can keep working when the portal cannot be
 * reached during a storm. The page builds the sheet from the rows it has already read (the same access and scope as the
 * screen), and the browser prints it: the sidebar, the top bar and the page itself are left out (`styles.css`, "Printed
 * lists"). Nothing is sent or stored.
 */
export interface PrintSheet {
  /** The list's name, as the page's H1 says it. */
  title: string;
  /** Whose sheet it is, above the title, when it is not a Sakuna one ("Milagros, Masbate · People & services"). */
  org?: string;
  /** Short lines under the title: a filter, a centre, how many rows. */
  lines?: string[];
  heads: string[];
  rows: (string | number)[][];
  /** Said in the table when there is no row. */
  empty: string;
  /** The person printing, named by their role (never their name). */
  by: string;
  /** Personal data: the footer of every page says it is confidential. */
  confidential?: boolean;
  /** A page that shows sample data: the sheet says so above the table. */
  sample?: boolean;
  /** Columns holding long codes (a family record reference): they may break anywhere, so the other columns keep whole words. */
  codes?: number[];
  /**
   * More than one table on the sheet (the Mayor's situation page, a whole reports page): each part has its own heading
   * and table, under the one title. When given, `heads`, `rows` and `empty` are not used, and the printed line closes the
   * sheet once instead of repeating under one table.
   */
  sections?: PrintSection[];
}

/** One part of a sheet with several tables. */
export interface PrintSection {
  title: string;
  /** Short lines under the part's heading. */
  lines?: string[];
  heads: string[];
  rows: (string | number)[][];
  empty: string;
}

/** The line at the foot of every printed page: when, by which role, and whether it is confidential. */
export function printedLine(by: string, confidential = false, at = new Date()): string {
  return 'Printed ' + dateTime(at.toISOString()) + ' by ' + (by || 'staff') + (confidential ? ' — confidential' : '');
}

/** The sheet as a detached element, built with text only (no HTML is parsed from the rows). */
export function buildSheet(doc: Document, s: PrintSheet, at = new Date()): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const root = el('section', 'print-sheet');
  root.setAttribute('aria-hidden', 'true');
  const head = el('header', 'ps-head');
  head.append(el('p', 'ps-org', s.org || 'Milagros, Masbate · Sakuna'), el('h1', '', s.title));
  for (const line of s.lines ?? []) if (line) head.append(el('p', 'ps-line', line));
  if (s.sample) head.append(el('p', 'ps-sample', 'Sample data, not live LGU records'));
  root.append(head);

  if (s.sections) {
    for (const part of s.sections) {
      const sec = el('section', 'ps-section');
      sec.append(el('h2', '', part.title));
      for (const line of part.lines ?? []) if (line) sec.append(el('p', 'ps-line', line));
      sec.append(tableOf(el, part.heads, part.rows, part.empty));
      root.append(sec);
    }
    root.append(el('p', s.confidential ? 'ps-foot conf' : 'ps-foot', printedLine(s.by, s.confidential, at)));
    return root;
  }

  const table = el('table', 'ps-table');
  const thead = el('thead'),
    hr = el('tr');
  for (const h of s.heads) hr.append(el('th', '', h));
  thead.append(hr);
  // A table footer repeats at the foot of every printed page, so each loose page says when and by whom it was printed.
  const tfoot = el('tfoot'),
    fr = el('tr'),
    fc = el('td', s.confidential ? 'ps-foot conf' : 'ps-foot', printedLine(s.by, s.confidential, at));
  fc.colSpan = Math.max(1, s.heads.length);
  fr.append(fc);
  tfoot.append(fr);
  const tbody = el('tbody');
  if (!s.rows.length) {
    const r = el('tr'),
      c = el('td', 'ps-empty', s.empty);
    c.colSpan = Math.max(1, s.heads.length);
    r.append(c);
    tbody.append(r);
  }
  for (const row of s.rows) {
    const r = el('tr');
    row.forEach((cell, i) => r.append(el('td', s.codes?.includes(i) ? 'ps-code' : '', String(cell ?? ''))));
    tbody.append(r);
  }
  table.append(thead, tfoot, tbody);
  root.append(table);
  return root;
}

/** A plain table for one part of a sheet with several parts (no footer: the sheet closes with the printed line). */
function tableOf(
  el: <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => HTMLElement,
  heads: string[],
  rows: (string | number)[][],
  empty: string,
): HTMLElement {
  const table = el('table', 'ps-table'),
    thead = el('thead'),
    hr = el('tr'),
    tbody = el('tbody');
  for (const h of heads) hr.append(el('th', '', h));
  thead.append(hr);
  if (!rows.length) {
    const r = el('tr'),
      c = el('td', 'ps-empty', empty) as HTMLTableCellElement;
    c.colSpan = Math.max(1, heads.length);
    r.append(c);
    tbody.append(r);
  }
  for (const row of rows) {
    const r = el('tr');
    for (const cell of row) r.append(el('td', '', String(cell ?? '')));
    tbody.append(r);
  }
  table.append(thead, tbody);
  return table;
}

/**
 * Prints one sheet: it is put at the end of the page, the print stylesheet shows only it, and it is taken away when the
 * browser has printed (or the person closed the print dialog). An earlier sheet still waiting is replaced.
 */
export function printSheet(s: PrintSheet, win: Window = window): void {
  const doc = win.document;
  doc.querySelectorAll('body > .print-sheet').forEach((n) => n.remove());
  const sheet = buildSheet(doc, s);
  doc.body.append(sheet);
  doc.body.classList.add('printing');
  const done = () => {
    sheet.remove();
    if (!doc.querySelector('body > .print-sheet')) doc.body.classList.remove('printing');
    win.removeEventListener('afterprint', done);
  };
  win.addEventListener('afterprint', done);
  win.print();
}
