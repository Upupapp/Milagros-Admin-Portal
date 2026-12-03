import { Component, input, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChipRow } from '../../core/ui';

/** One chip of a board's tab row: a link to another view, or a filter value on this one. */
export interface BoardTab {
  label: string;
  count?: number | string | null;
  link?: string;
  value?: string;
  /** Query parameters the link carries. */ query?: Record<string, string>;
}

/**
 * FE-01: the row of rounded chips under a board's banner ("Reports 79", "Command queue 39" or "All 9", "Pending
 * Review 3"). Chips with a `link` navigate; the others set `selected` (a filter on this page). A chip is only given a
 * link the person can open (the page checks before it lists it).
 */
@Component({
  selector: 'app-board-tabs',
  imports: [RouterLink, ChipRow],
  template: `
    <!-- UI review FE-11: one line that scrolls sideways on a phone, and always with more than 8 tabs. -->
    <nav class="btabs" appChipRow [many]="tabs().length > 8" [attr.aria-label]="label()">
      @for (t of tabs(); track t.label) {
        @if (t.link) {
          <a [routerLink]="t.link" [queryParams]="t.query ?? null" [class.on]="t.value !== undefined && t.value === selected()" [attr.aria-current]="t.value !== undefined && t.value === selected() ? 'page' : null">{{ t.label }}@if (t.count !== undefined && t.count !== null) { <span class="n">{{ t.count }}</span> }</a>
        } @else {
          <button type="button" [class.on]="t.value === selected()" [attr.aria-pressed]="t.value === selected()" (click)="selected.set(t.value ?? '')">{{ t.label }}@if (t.count !== undefined && t.count !== null) { <span class="n">{{ t.count }}</span> }</button>
        }
      }
    </nav>
  `,
  styles: `
    .btabs { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    a, button { min-height: var(--ctl); padding: 0 var(--s-4); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-md);
      display: inline-flex; align-items: center; gap: var(--s-2); text-decoration: none; cursor: pointer; white-space: nowrap; transition: background-color .15s ease, border-color .15s ease, transform 120ms ease-out; }
    @media (hover: hover) and (pointer: fine) { a:hover, button:hover { background: var(--brand-wash); border-color: var(--brand-200); } }
    /* UI review FE-16: a chip answers the press. */
    a:active, button:active { transform: scale(0.97); }
    @media (prefers-reduced-motion: reduce) { a:active, button:active { transform: none; } }
    .on, .on:hover { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 500; box-shadow: var(--shadow-brand); }
    .n { min-width: var(--s-6); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); text-align: center; font-weight: 500; }
    .on .n { background: var(--on-brand-soft); color: var(--white); }
  `,
})
export class BoardTabs {
  readonly tabs = input.required<BoardTab[]>();
  readonly label = input('Views');
  readonly selected = model('');
}

/**
 * FE-01 board layout, shared by the Sakuna and Dokyu sub-tab boards (add to a page's `styles`):
 * - `.bsplit`: the list card and the detail panel side by side; one column under 1100px.
 * - `.blist` table rows: `.on` marks the selected row (a brand edge and wash), `.t` and `.s` a title over a sub line.
 * - `.bpanel`: the detail panel; `.kvs` its two-column grey tiles; `.bfoot` its action row at the bottom.
 * - `.bnote`: the footnote under the board.
 */
export const BOARD_STYLES = `
  :host { display: flex; flex-direction: column; gap: var(--s-4); }
  .bsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 410px); gap: var(--s-4); align-items: start; }
  @media (max-width: 1100px) { .bsplit { grid-template-columns: minmax(0, 1fr); } }
  .bcard { padding: var(--s-4); border-radius: var(--r-xl); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  .bcard h2 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
  .bhead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
  .blist { width: 100%; border-collapse: collapse; }
  .blist th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-2) var(--s-2); }
  .blist td { padding: var(--s-3) var(--s-2); vertical-align: middle; font-size: var(--fs-sm); color: var(--text); }
  .blist tbody tr { cursor: pointer; border-left: 3px solid transparent; }
  .blist tbody tr.on { background: var(--brand-50); border-left-color: var(--brand); }
  .blist .t { display: block; color: var(--ink); font-weight: 500; font-size: var(--fs-md); }
  .blist .s { display: block; color: var(--muted); font-size: var(--fs-xs); }
  .blist button.rowpick { padding: 0; border: 0; background: transparent; text-align: left; cursor: pointer; font: inherit; color: inherit; }
  .bpanel { position: sticky; top: var(--s-4); }
  .bpanel h2 { font-size: var(--fs-xl); letter-spacing: -.3px; }
  .bpanel .ref { font-size: var(--fs-xs); color: var(--muted); }
  .kvs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); margin: 0; }
  .kvs > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
  .kvs dt { font-size: var(--fs-xs); color: var(--muted); }
  .kvs dd { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
  .bsub { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
  .bfoot { display: flex; flex-wrap: wrap; gap: var(--s-2); align-items: center; padding-top: var(--s-3); border-top: 1px solid var(--line); }
  .bnote { font-size: var(--fs-xs); color: var(--muted); }
  .bempty { padding: var(--s-4); border-radius: var(--r-md); background: var(--paper); color: var(--muted); font-size: var(--fs-sm); }
  .bsearch { position: relative; display: flex; align-items: center; flex: 1 1 280px; color: var(--muted); }
  .bsearch app-icon { position: absolute; left: var(--s-3); }
  .bsearch input { width: 100%; min-height: var(--ctl-lg); padding: 0 var(--s-3) 0 var(--s-8); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
  .tag { display: inline-flex; align-items: center; gap: var(--s-1); padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 500; white-space: nowrap; }
  .tag.dot::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
`;

/** How long since `iso`, the boards' "Waiting" words: "12 min", "4 h", "1 day", "5 days". */
export function waited(iso: string | null | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '–';
  const min = Math.max(0, Math.round((now - t) / 60_000));
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60);
  if (h < 24) return h + ' h';
  const d = Math.floor(h / 24);
  return d + (d === 1 ? ' day' : ' days');
}
