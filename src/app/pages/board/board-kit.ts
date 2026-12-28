import { Component, computed, inject, input, model } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
  // Picker B (owner, 11 Dec 2026): one segmented bar, no pills. A filter row with more than six options shows five
  // and puts the rest under "More"; a row of links (another view) keeps every link in the bar.
  template: `
    @if (field()) {
      <!-- One bar per page (owner, 11 Dec 2026): a filter beside the page's sections is a labelled dropdown. -->
      <label class="vfield btabs-field"><span>{{ field() }}</span>
        <select [attr.aria-label]="label()" (change)="choose($any($event.target).value)">
          @for (t of tabs(); track t.label) {
            <option [value]="t.value ?? t.label" [selected]="t.value === selected()">{{ t.label }}@if (t.count !== undefined && t.count !== null) { ({{ t.count }}) }</option>
          }
        </select>
      </label>
    } @else {
    <!-- Live test L1.4 and L1.11 (25 Dec 2026): on a phone the bar wraps, so every tab is in sight and the page keeps the screen's width. -->
    <nav class="btabs segbar" [class.crowd]="tabs().length > 8" appChipRow [attr.aria-label]="label()">
      @for (t of shown(); track t.label) {
        @if (t.link) {
          <a [routerLink]="t.link" [queryParams]="t.query ?? null" [class.on]="t.value !== undefined && t.value === selected()" [attr.aria-current]="t.value !== undefined && t.value === selected() ? 'page' : null">{{ t.label }}@if (t.count !== undefined && t.count !== null) { <span class="n">{{ t.count }}</span> }</a>
        } @else {
          <button type="button" [class.on]="t.value === selected()" [attr.aria-pressed]="t.value === selected()" (click)="selected.set(t.value ?? '')">{{ t.label }}@if (t.count !== undefined && t.count !== null) { <span class="n">{{ t.count }}</span> }</button>
        }
      }
      @if (rest().length) {
        <details class="segmore" #more [class.on]="restOn()">
          <summary>{{ restOn() ? restLabel() : 'More' }}</summary>
          <div class="segmenu">
            @for (t of rest(); track t.label) {
              <button type="button" [class.on]="t.value === selected()" [attr.aria-pressed]="t.value === selected()" (click)="selected.set(t.value ?? ''); more.open = false">{{ t.label }}@if (t.count !== undefined && t.count !== null) { <span class="n">{{ t.count }}</span> }</button>
            }
          </div>
        </details>
      }
    </nav>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    :host:has(.btabs-field) { display: inline-block; }
    .btabs { overflow: visible; }
    /* The bar's overflow stays open for the "More" menu, so on a phone its one line pushed the whole page wide (967 px in
       500): it wraps there instead, over the shared one-line rule (styles.css, .chiprow). */
    @media (max-width: 720px) { .btabs { flex-wrap: wrap !important; } }
    /* 28 Dec 2026: on a common laptop a disaster's eleven tabs left two alone on a second line; a little closer they fit on one.
       On a tablet they stand six to a line, on a phone three, and the last line's tabs share its whole width. */
    .btabs.crowd { display: flex; } .btabs.crowd > * { flex: 1 0 auto; justify-content: center; }
    @media (max-width: 1279px) { .btabs.crowd > * { flex: 1 1 calc(100% / 6 - var(--s-0)); } }
    @media (max-width: 720px) { .btabs.crowd > * { flex-basis: calc(100% / 3 - var(--s-0)); } }
    @media (min-width: 1280px) and (max-width: 1480px) { .btabs.crowd > * { padding: 0 calc(var(--s-1) + var(--s-0)); } }
  `,
})
export class BoardTabs {
  readonly tabs = input.required<BoardTab[]>();
  readonly label = input('Views');
  readonly selected = model('');
  /** Shows the options as one labelled dropdown ("Status"), for a filter that sits beside the page's own sections. */
  readonly field = input('');
  private readonly router = inject(Router);
  protected choose(v: string) {
    const t = this.tabs().find((x) => (x.value ?? x.label) === v);
    if (!t) return;
    if (t.link) void this.router.navigate([t.link], { queryParams: t.query ?? {} });
    else this.selected.set(t.value ?? '');
  }
  /** A filter row (no links) longer than this shows five options and folds the rest under "More". */
  private readonly fold = computed(() => {
    const t = this.tabs();
    return t.length > 6 && t.every((x) => !x.link) ? 5 : t.length;
  });
  protected readonly shown = computed(() => this.tabs().slice(0, this.fold()));
  protected readonly rest = computed(() => this.tabs().slice(this.fold()));
  protected readonly restOn = computed(() => this.rest().some((t) => t.value === this.selected()));
  protected readonly restLabel = computed(() => this.rest().find((t) => t.value === this.selected())?.label ?? 'More');
}

/**
 * FE-01 board layout, shared by the Sakuna and Dokyu sub-tab boards (add to a page's `styles`):
 * - `.bsplit`: the list card and the detail panel side by side; one column under 1100px, and with `.few` (a short list).
 * - `.blist` table rows: `.on` marks the selected row (a brand edge and wash), `.t` and `.s` a title over a sub line.
 * - `.bpanel`: the detail panel; `.kvs` its two-column grey tiles; `.bfoot` its action row at the bottom.
 * - `.bnote`: the footnote under the board.
 */
export const BOARD_STYLES = `
  :host { display: flex; flex-direction: column; gap: var(--s-4); }
  /* No dead space (owner, 11 Dec 2026): a list shorter than its panel grows to the panel's height, with its buttons at the bottom; the panel keeps its own height and stays in view beside a long list. */
  .bsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 410px); gap: var(--s-4); align-items: stretch; }
  .bsplit > .bcard > .bfoot { margin-top: auto; }
  /* A list too short to stand beside its panel without a blank inside its card (.few): the panel goes under it, at the page's width. */
  .bsplit.few { grid-template-columns: minmax(0, 1fr); } .bsplit.few > .bpanel { position: static; align-self: stretch; }
  @media (max-width: 1100px) { .bsplit { grid-template-columns: minmax(0, 1fr); } }
  /* Ella (27 Dec 2026): a long list never runs past the panel beside it, which left a blank corner under the panel. The two cards are
     one height: the list's rows scroll inside their card, their headings stay in view, and a shorter list spreads its rows over it. */
  @media (min-width: 1101px) {
    .bsplit:not(.few):has(> .bpanel) > .bcard:first-child > .scroll-x:has(> .blist) { position: relative; flex: 1 1 0px; min-height: 22rem; overflow: auto; display: grid; }
    .bsplit:not(.few) > .bcard:first-child > .scroll-x > .blist thead th { position: sticky; top: 0; z-index: 1; background: var(--white); }
    .bsplit:not(.few) > .bpanel { position: static; align-self: stretch; } .bsplit:not(.few) > .bpanel > .bfoot:last-child { margin-top: auto; }
    .bsplit:not(.few) > .bpanel > .kvs { flex: 1 1 auto; } .bsplit:not(.few) > .bpanel > .kvs > div { justify-content: center; }
  }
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
  .bpanel { position: sticky; top: var(--s-4); align-self: start; }
  .bpanel h2 { font-size: var(--fs-xl); letter-spacing: -.3px; }
  .bpanel .ref { font-size: var(--fs-xs); color: var(--muted); }
  .kvs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); margin: 0; }
  .kvs > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
  .kvs dt { font-size: var(--fs-xs); color: var(--muted); }
  .kvs dd { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
  .bsub { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
  .bfoot { display: flex; flex-wrap: wrap; gap: var(--s-2); align-items: center; padding-top: var(--s-3); border-top: 1px solid var(--line); }
  /* Owner (16 Dec 2026): a panel's two buttons sit in one row; a long label wraps inside its button, never onto a row of its own. */
  .bfoot.pair { flex-wrap: nowrap; }
  .bfoot.pair > .btn { flex: 1 1 auto; min-width: 0; justify-content: center; text-align: center; white-space: normal; }
  .bnote { font-size: var(--fs-xs); color: var(--muted); }
  /* The filter row above a list, the same on every board (owner, 16 Dec 2026: Incident reports' Picker B everywhere):
     <div class="frow"> with a .bsearch and <label class="fp"><span class="pl">Name</span><select>…</select><span class="chev">…</span></label>. */
  /* Designer (9 Dec 2026): every filter is one height (--fh), in two even rows. Picker B (owner,
     11 Dec 2026): the fields are square. */
  .toolbar { --fh: calc(var(--ctl-sm) + var(--s-2)); gap: var(--s-3); }
  .frow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
  .toolbar .bsearch { flex: 1 1 18rem; min-width: 14rem; } .toolbar .bsearch input { min-height: var(--fh); border-radius: var(--r-md); font-size: var(--fs-sm); }
  .fp { position: relative; display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--fh); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); max-width: 100%; }
  .fp:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
  /* 16rem fits the longest option. */
  .fp select { appearance: none; -webkit-appearance: none; field-sizing: content; border: 0; background: transparent; color: var(--ink); font: inherit; padding: 0 calc(var(--s-5) + var(--s-1)) 0 0; min-height: calc(var(--fh) - 2px); max-width: 16rem; cursor: pointer; }
  .fp input { min-width: 0; border: 0; background: transparent; color: var(--ink); font: inherit; min-height: calc(var(--fh) - 2px); padding: 0; }
  .fp select:focus-visible, .fp input:focus-visible { outline: none; }
  .fp .pl { color: var(--muted); white-space: nowrap; }
  .fp .chev { position: absolute; right: var(--s-3); display: inline-flex; pointer-events: none; color: var(--muted); }
  /* In the Filters panel each field fills the row: its name on the left, its value on the right. */
  app-filter-panel .fp { display: flex; width: 100%; }
  app-filter-panel .fp select { flex: 1 1 auto; min-width: 0; max-width: 16rem; field-sizing: fixed; text-align: right; text-align-last: right; }
  app-filter-panel .fp input { flex: 1 1 auto; text-align: right; }
  .bempty { padding: var(--s-4); border-radius: var(--r-md); background: var(--paper); color: var(--muted); font-size: var(--fs-sm); }
  .bsearch { position: relative; display: flex; align-items: center; flex: 1 1 280px; color: var(--muted); }
  .bsearch app-icon { position: absolute; left: var(--s-3); }
  /* A search box on the view row, the same height and look as the dropdowns beside it (owner, 12 Dec 2026). */
  .vsearch { padding-right: var(--s-3); }
  .vsearch input { width: calc(var(--ctl-xl) * 2.6); min-height: calc(var(--ctl-sm) - var(--s-1)); padding: 0; border: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); box-shadow: none; }
  .vfield input:focus { outline: none; }
  /* A card head's right side: a search box and a note (owner, 12 Dec 2026: the search sits in the list's card). */
  .hright { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); }
  tr.go { cursor: pointer; }
  a.rowpick { color: inherit; text-decoration: none; } a.rowpick:hover .t { color: var(--brand-700); text-decoration: underline; }
  .bsearch input { width: 100%; min-height: var(--ctl-lg); padding: 0 var(--s-3) 0 var(--s-8); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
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
