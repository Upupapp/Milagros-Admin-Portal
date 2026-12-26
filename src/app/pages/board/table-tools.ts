import { Component, ElementRef, computed, input, model, viewChild } from '@angular/core';
import { Icon } from '../../core/ui';

/**
 * The list card's toolbar and footer (owner, 12 Dec 2026, option B without status tabs): a search box on the left that
 * takes the free width, the shared Filters panel (`app-filter-panel`) for the list's filters, and Sort beside it; under the table,
 * "Showing 1–10 of 27" and numbered pages. Used by Risk profiles, the Registry and Planning.
 */

/** The search box. "/" anywhere outside a field jumps to it. */
@Component({
  selector: 'app-table-search',
  imports: [Icon],
  host: { class: 'tsearch', '(document:keydown)': 'jump($event)' },
  template: `
    <app-icon name="search" [size]="16" />
    <input #box class="tq" type="search" [attr.aria-label]="label()" [placeholder]="placeholder()" [value]="value()" (input)="value.set($any($event.target).value)" />
    <kbd aria-hidden="true" title="Press / to search">/</kbd>
  `,
  styles: `
    :host { position: relative; flex: 1 1 16rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-2) 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--muted); }
    :host(:focus-within) { border-color: var(--brand); box-shadow: var(--focus-ring); }
    .tq { flex: 1; min-width: 0; min-height: calc(var(--ctl-sm) - var(--s-1)); border: 0; padding: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); box-shadow: none; }
    .tq:focus { outline: none; }
    kbd { padding: 0 var(--s-1); border: 1px solid var(--line); border-radius: var(--r-sm); font: inherit; font-size: var(--fs-2xs); color: var(--muted); }
    @media (pointer: coarse) { kbd { display: none; } }
  `,
})
export class TableSearch {
  readonly value = model('');
  readonly placeholder = input('Search');
  readonly label = input('Search');
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  protected jump(e: KeyboardEvent) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    this.box().nativeElement.focus();
  }
}

/** "Showing 1–10 of 27" and numbered pages (with "…" between far pages). The pages show only when there is more than one. */
@Component({
  selector: 'app-table-foot',
  imports: [Icon],
  host: { class: 'tfoot' },
  template: `
    <span>Showing {{ total() ? at() * size() + 1 : 0 }}–{{ end() }} of {{ total() }}</span>
    @if (pages() > 1) {
      <nav class="tpages" [attr.aria-label]="label()">
        <button type="button" class="tpg back" [disabled]="at() === 0" (click)="page.set(at() - 1)" title="Previous page"><app-icon name="chevron" [size]="14" /><span class="sr-only">Previous</span></button>
        @for (n of numbers(); track $index) {
          @if (n < 0) { <span class="tgap" aria-hidden="true">…</span> }
          @else { <button type="button" class="tpg" [class.on]="n === at()" [attr.aria-current]="n === at() ? 'page' : null" (click)="page.set(n)">{{ n + 1 }}</button> }
        }
        <button type="button" class="tpg" [disabled]="at() >= pages() - 1" (click)="page.set(at() + 1)" title="Next page"><app-icon name="chevron" [size]="14" /><span class="sr-only">Next</span></button>
      </nav>
    }
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-5); font-size: var(--fs-sm); color: var(--muted); }
    .tpages { display: flex; align-items: center; gap: var(--s-1); margin-left: auto; }
    .tpg { min-width: var(--ctl-sm); min-height: var(--ctl-sm); display: grid; place-items: center; padding: 0 var(--s-2); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--white); color: var(--text); font: inherit; font-size: var(--fs-sm); cursor: pointer; }
    .tpg:hover:not(:disabled) { border-color: var(--brand-200); }
    .tpg.on { background: var(--ink); border-color: var(--ink); color: var(--white); }
    .tpg:disabled { opacity: .4; cursor: default; }
    .tpg.back app-icon { transform: rotate(180deg); }
    .tgap { padding: 0 var(--s-1); }
  `,
})
export class TableFoot {
  readonly total = input.required<number>();
  readonly size = input(10);
  readonly label = input('Pages');
  readonly page = model(0);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.size())));
  protected readonly at = computed(() => Math.min(Math.max(0, this.page()), this.pages() - 1));
  protected readonly end = computed(() => Math.min((this.at() + 1) * this.size(), this.total()));
  /** Page indexes to show: the first, the last, and the ones beside the current page; -1 is a gap. */
  protected readonly numbers = computed(() => {
    const n = this.pages(),
      at = this.at();
    const keep = [...new Set([0, n - 1, at - 1, at, at + 1])].filter((i) => i >= 0 && i < n).sort((a, b) => a - b);
    return keep.flatMap((i, k) => (k && i - keep[k - 1] > 1 ? [-1, i] : [i]));
  });
}

/** The list card's look (add after BOARD_STYLES): the card edge to edge, the toolbar, the table and its footer. */
export const TABLE_STYLES = `
  .tcard { padding: 0; gap: 0; overflow: visible; }
  .tcard > .bhead { padding: var(--s-4) var(--s-5) 0; justify-content: flex-start; }
  .tcard > .bhead .bnote { margin-left: auto; }
  .tcount { padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--muted); font-size: var(--fs-xs); font-weight: 500; line-height: 1.6; }
  .ttools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-5); border-bottom: 1px solid var(--line); }
  /* The list's loading, empty or error note; when there is none it takes no room. */
  .tcard app-list-state:not(:empty) { display: block; padding: var(--s-4) var(--s-5); }
  .tsort:hover { border-color: var(--brand-200); background: var(--brand-wash); }
  .tlist th { padding: var(--s-2); background: var(--paper); border-bottom: 1px solid var(--line); font-size: var(--fs-2xs); font-weight: 500; letter-spacing: .04em; text-transform: uppercase; line-height: 1.3; vertical-align: bottom; }
  .tlist td { padding: var(--s-3) var(--s-2); border-bottom: 1px solid var(--line); }
  /* Owner (12 Dec 2026): each column's values sit in its centre; the barangay column stays at the left. */
  .tlist th, .tlist td { text-align: center; }
  .tlist th:first-child, .tlist td:first-child { padding-left: var(--s-5); text-align: left; }
  .tlist .tgo { padding-left: 0; }
  .tlist th:last-child, .tlist td:last-child { padding-right: var(--s-5); }
  .tlist tbody tr { border-left: 0; transition: background .12s; }
  .tlist tbody tr:hover { background: var(--paper); }
  .tlist tbody tr.on { background: var(--brand-50); }
  .tlist tbody tr.on td:first-child { box-shadow: inset 3px 0 0 var(--brand); }
  .tname { display: flex; align-items: center; gap: var(--s-3); min-width: 0; }
  .tav { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-tile); display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 600; }
  .tdot { display: inline-flex; align-items: center; gap: var(--s-2); color: var(--ink); white-space: nowrap; }
  .tdot::before { content: ''; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--dot, var(--muted)); }
  .tdot.high { --dot: var(--rose); } .tdot.moderate { --dot: var(--gold); } .tdot.low { --dot: var(--green); } .tdot.unassessed { --dot: var(--muted); }
  .tpips { display: inline-flex; gap: var(--s-0); vertical-align: middle; margin-right: var(--s-2); }
  .tpips i { width: 14px; height: 6px; border-radius: var(--r-pill); background: var(--slate-50); border: 1px solid var(--line); }
  .tpips i.complete { background: var(--green); border-color: var(--green); }
  .tpips i.open { background: var(--gold); border-color: var(--gold); }
  .tpips.faded { opacity: .45; }
  .tfrac { font-variant-numeric: tabular-nums; color: var(--ink); font-weight: 500; white-space: nowrap; }
  .tfrac small { color: var(--muted); font-size: inherit; font-weight: 400; }
  .tgo { width: var(--s-8); }
  .tgo span { display: grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); color: var(--ink); visibility: hidden; }
  .tlist tbody tr:hover .tgo span, .tlist tbody tr.on .tgo span, .tlist tbody tr:focus-within .tgo span { visibility: visible; background: var(--white); border: 1px solid var(--line); }
  /* C7 (25 Dec 2026): below 60rem the rows are cards (styles.css, .as-cards.wide). Each fact is one short line in step with
     the toolbar, and the arrow, seen only under a pointer, takes no line of its own. */
  @media (max-width: 960px) {
    .tlist td { padding: 0 var(--s-1); border-bottom: 0; }
    .tlist td.tgo { display: none; }
    .tlist tbody tr { padding-inline: var(--s-4); }
    .tlist td:first-child { padding-left: var(--s-1); }
  }
`;
