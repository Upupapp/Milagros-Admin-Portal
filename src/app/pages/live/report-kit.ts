import { AfterViewInit, Component, DestroyRef, ElementRef, computed, inject, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { tabByKey } from '../../core/nav';
import { Cell, Step } from '../../core/report-view';
import { Icon } from '../../core/ui';
import { BoardTab, BoardTabs } from '../board/board-kit';
import { PageFrame } from '../page-frame';

export const REPORTS_BASE = '/sakuna/reports-and-executive';
/** Where "+ Report" leads from another tab: the Reports tab with the New report pop-up open. */
export const REPORTS_LIBRARY = REPORTS_BASE + '/library';

/**
 * The top of Reports & executive, the same on both of its tabs (owner, 18 Dec 2026): the banner with + Report, the two
 * tabs, and the tab's own filters (projected) at the right end of their row.
 */
@Component({
  selector: 'app-reports-head',
  imports: [PageFrame, BoardTabs, RouterLink, Icon],
  template: `
    <app-page-frame [tab]="tab" active="reports-and-executive" title="Reports" [board]="true" [live]="true" icon="dash" [chip]="chip()"
      desc="What the Mayor and council need now.">
      <div bannerAside class="add">
        @if (canMake()) {
          @if (selected() === 'reports') { <button type="button" class="btn light" (click)="make.emit()"><app-icon name="plus" [size]="16" />Report</button> }
          @else { <a class="btn light" [routerLink]="library" [queryParams]="{ make: 'executive' }"><app-icon name="plus" [size]="16" />Report</a> }
        }
      </div>
    </app-page-frame>
    <div class="viewrow">
      <app-board-tabs label="Report views" [tabs]="tabs" [selected]="selected()" />
      <div class="vfields"><ng-content /></div>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-4); }
    .add { position: relative; z-index: 1; margin-left: auto; } .add:empty { display: none; }
    .vfields:empty { display: none; }
    /* One line while it fits; a disaster's name makes it longer than a tablet's width (live run H1.7), so it wraps, never scrolls the page. */
    .viewrow > .vfields { flex-wrap: wrap; justify-content: flex-end; }
    @media (max-width: 700px) { .viewrow > .vfields { justify-content: flex-start; } }
  `,
})
export class ReportsHead {
  readonly selected = input.required<'overview' | 'reports'>();
  readonly canMake = input(false);
  readonly chip = input('');
  readonly make = output<void>();
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly library = REPORTS_LIBRARY;
  protected readonly tabs: BoardTab[] = [
    { label: 'Overview', link: REPORTS_BASE, value: 'overview' },
    { label: 'Reports', link: REPORTS_LIBRARY, value: 'reports' },
  ];
}

/** One square per barangay: filled, half, out of date or empty. The figures beside it say the same in words. */
@Component({
  selector: 'app-squares',
  template: `@for (c of cells(); track $index) { <i [class]="c.state" [title]="c.name"></i> }`,
  host: { 'aria-hidden': 'true', '[style.--n]': 'columns()' },
  styles: `
    :host { flex: 1; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: var(--s-1); min-height: var(--s-6); }
    i { min-height: var(--s-6); border-radius: var(--s-1); background: var(--brand-50); border: 1px solid var(--brand-200); }
    .on { background: var(--brand); border-color: var(--brand); } .half { background: var(--brand-300); border-color: var(--brand-300); } .old { background: var(--gold); border-color: var(--gold); }
    :host(.tall) i { min-height: var(--ctl-lg); }
  `,
})
export class Squares {
  readonly cells = input.required<Cell[]>();
  protected readonly columns = computed(() => Math.min(9, Math.max(1, this.cells().length)));
}

/** The numbers of an incident's five steps, with their change when the report is compared. */
@Component({
  selector: 'app-steps',
  template: `<ol class="steps">@for (s of steps(); track s.label) {
    <li [class.z]="s.value === '0' || s.value === '–'"><b>{{ s.value }}</b><span>{{ s.label }}@if (s.up) { <em class="up">{{ s.up }}</em> }</span></li>
  }</ol>`,
  styleUrl: './reports.css',
  host: { '[class.lite]': 'lite()' },
  styles: `
    :host { flex: 1; display: grid; } em { font-style: normal; }
    :host(.lite) .steps { padding: var(--s-4) 0; } :host(.lite) b { background: var(--brand); border-color: var(--brand); color: var(--white); }
    :host(.lite) .z b { background: var(--white); color: var(--slate); border-color: var(--brand-200); } :host(.lite) li + li::before { background: var(--brand-200); }
    /* In the Incidents strip on the Overview (owner, 18 Dec 2026): smaller circles, smaller still on a phone. */
    :host(.slim) .steps { --dot: var(--ctl-lg); min-height: 0; } :host(.slim) b { font-size: var(--fs-xl); } :host(.slim) li { gap: var(--s-1); }
    @media (max-width: 700px) { :host(.slim) .steps { --dot: var(--ctl); } :host(.slim) b { font-size: var(--fs-lg); } }
  `,
})
export class Steps {
  readonly steps = input.required<Step[]>();
  readonly lite = input(false);
}

/** A round button that opens a short list of actions (Print, Excel, PDF). A press on one, outside or on Escape closes it. */
@Component({
  selector: 'app-action-menu',
  imports: [Icon],
  host: { '(document:click)': 'outside($event)', '(keydown.escape)': 'shut(true)' },
  template: `
    <details #menu>
      <summary><app-icon [name]="icon()" [size]="16" />{{ label() }}<app-icon name="down" [size]="14" /></summary>
      <div class="list" (click)="shut(false)"><ng-content /></div>
    </details>
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    summary { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-4); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font-size: var(--fs-sm); font-weight: 500; white-space: nowrap; list-style: none; cursor: pointer; }
    summary::-webkit-details-marker { display: none; } summary:hover { border-color: var(--brand-200); background: var(--brand-wash); } summary:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .list { position: absolute; z-index: 30; top: calc(100% + var(--s-1)); right: 0; min-width: 100%; padding: var(--s-1); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); box-shadow: var(--shadow-lift); }
    .list ::ng-deep button { display: flex; align-items: center; width: 100%; min-height: var(--ctl); padding: 0 var(--s-3); border: 0; border-radius: var(--r-sm); background: none; color: var(--ink); font: inherit; font-size: var(--fs-sm); text-align: left; white-space: nowrap; cursor: pointer; }
    .list ::ng-deep button:hover:not(:disabled) { background: var(--brand-50); } .list ::ng-deep button:disabled { opacity: .55; cursor: default; }
    .list ::ng-deep button:focus-visible { outline: 2px solid var(--brand); }
    /* A menu of links (Relief › Inventory's More, 22 Dec 2026) reads as the menu of buttons. */
    .list ::ng-deep a { display: flex; align-items: center; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-sm); color: var(--ink); font-size: var(--fs-sm); text-decoration: none; white-space: nowrap; }
    .list ::ng-deep a:hover { background: var(--brand-50); }
    @media (max-width: 700px) { .list { right: auto; left: 0; } :host(.end) .list { left: auto; right: 0; } }
  `,
})
export class ActionMenu {
  readonly label = input('Download');
  readonly icon = input('download');
  private readonly menu = viewChild.required<ElementRef<HTMLDetailsElement>>('menu');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected outside(e: Event) {
    if (!this.host.nativeElement.contains(e.target as Node)) this.shut(false);
  }
  protected shut(focus: boolean) {
    const d = this.menu().nativeElement;
    if (!d.open) return;
    d.open = false;
    if (focus) d.querySelector('summary')?.focus();
  }
}

let nextId = 0;
/**
 * A pop-up of Reports & executive: a title, a round close button and what the page puts in it. Escape and Close close
 * it, Tab stays inside, and focus goes back to the button that opened it. A form (`form`) keeps open when the person
 * presses beside it, so nothing typed is lost.
 */
@Component({
  selector: 'app-report-pop',
  imports: [Icon],
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="scrim" (click)="form() ? null : closed.emit()"></div>
    <div #box class="box" [class.wide]="wide()" role="dialog" aria-modal="true" [attr.aria-labelledby]="uid">
      <div class="top"><h2 [id]="uid">{{ heading() }}</h2><button #closer type="button" class="round" aria-label="Close" (click)="closed.emit()"><app-icon name="close" [size]="16" /></button></div>
      <div class="body"><ng-content /></div>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-4); }
    .scrim { position: absolute; inset: 0; background: var(--brand-veil); }
    .box { position: relative; display: flex; flex-direction: column; width: min(740px, 100%); max-height: 100%; border-radius: var(--r-xl); background: var(--white); color: var(--ink); box-shadow: var(--shadow-card-on-brand); overflow: hidden; } .box.wide { width: min(920px, 100%); }
    .top { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding: var(--s-4) var(--s-5); } h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; }
    .round { flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); color: var(--ink); cursor: pointer; }
    .body { display: grid; gap: var(--s-4); padding: var(--s-1) var(--s-5) var(--s-5); overflow: auto; }
    @media (max-width: 700px) { :host { padding: var(--s-2); } .top, .body { padding-left: var(--s-4); padding-right: var(--s-4); } }
  `,
})
export class ReportPop implements AfterViewInit {
  readonly heading = input.required<string>();
  readonly wide = input(false);
  readonly form = input(false);
  readonly closed = output<void>();
  protected readonly uid = 'report-pop-' + ++nextId;
  private readonly opener = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly closer = viewChild.required<ElementRef<HTMLButtonElement>>('closer');
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.opener?.isConnected && this.opener !== document.body) this.opener.focus();
    });
  }
  ngAfterViewInit() {
    this.closer().nativeElement.focus();
  }
  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.closed.emit();
      return;
    }
    if (e.key !== 'Tab') return;
    const box = this.box().nativeElement,
      items = Array.from(
        box.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((x) => x.getClientRects().length),
      active = document.activeElement as HTMLElement | null;
    if (!items.length) return;
    const edge = e.shiftKey ? items[0] : items[items.length - 1];
    if (active && box.contains(active) && active !== edge) return;
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0]).focus();
  }
}
