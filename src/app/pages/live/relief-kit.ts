import { Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { tabByKey } from '../../core/nav';
import { BannerFigure, PageFrame } from '../page-frame';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { CurrentRound } from '../../core/relief-current-round';

const BASE = '/sakuna/relief-and-logistics';

/**
 * An office's short name for a tight row or card: the acronym in brackets when the name has one, else the initials of
 * a "Municipal … Office" name (Municipal Disaster Risk Reduction and Management Office → MDRRMO), else the name.
 */
export function officeShortName(name: string) {
  const bracket = /\(([A-Z]{2,})\)\s*$/.exec(name)?.[1];
  if (bracket) return bracket;
  if (!/^Municipal\b.*\bOffice$/.test(name.trim())) return name;
  return name
    .replace(/'s\b/g, '')
    .split(/\s+/)
    .filter((w) => /^[A-Z]/.test(w))
    .map((w) => w[0])
    .join('');
}

export type ReliefTabKey = 'overview' | 'requests' | 'stock' | 'handoff';
/**
 * Older tab names some pages still pass: Inventory and Ledger are both the Stock tab now (owner's pick A, 17 Dec 2026).
 * `none` is a page from the More menu (Programs & allowances, Operations): no tab is marked; the More button is.
 */
export type ReliefTabInput = ReliefTabKey | 'inventory' | 'ledger' | 'none';
/** One page of the relief section: its words, its route under the section, and an optional fragment or query. */
export interface ReliefPageLink {
  key: string;
  label: string;
  path: string;
  fragment?: string;
}
/**
 * The relief pages that are not one of the four tabs, in the More menu (owner's pick A, 17 Dec 2026). The tabs' own
 * pages (Requests, Stock, Hand out) and the Stock banner's "Receive stock" and "Correct a count" are not repeated here.
 * Family drafts and Staff draft reviews left the menu in the relief sweep (17 Dec 2026, "no redundant parts"): staff
 * can't send a draft for review, so both were dead ends beside the Requests tab. Their routes still open.
 */
export const RELIEF_PAGES: { group: 'requests' | 'stock'; heading: string; pages: ReliefPageLink[] }[] = [
  {
    group: 'requests',
    heading: 'Setup',
    // Relief plan 5.1 (18 Dec 2026): Programs & allowances (was Program rules) and Operations (was Start the next round).
    pages: [
      { key: 'rules', label: 'Programs & allowances', path: 'program-rules' },
      { key: 'operations', label: 'Operations', path: 'operations' },
    ],
  },
  {
    group: 'stock',
    heading: 'Stock',
    pages: [
      { key: 'setup', label: 'Warehouses & items', path: 'inventory', fragment: 'relief-references' },
      { key: 'batch', label: 'New empty batch', path: 'batch-create' },
    ],
  },
];
const DESC: Record<ReliefTabKey, string> = {
  overview: 'Relief requests, stock and releases.',
  requests: 'Families’ requests for relief. Open one to review it, step by step.',
  stock: 'What each warehouse holds, and every change to it.',
  handoff: 'Scan a family’s relief QR to hand out what was approved.',
};

/**
 * Owner's pick A (17 Dec 2026, "standardize/centralize the ui"): every relief page opens under the same green banner and
 * the same four tabs, Overview, Requests, Stock and Hand out, as Command & response does. A page puts its buttons in
 * the banner (`inBanner`) and anything that belongs at the right of the tabs (the Overview's period) in `reliefAside`.
 * The pages that are not tabs sit in one More menu. `stock` false (no stock recording on this server) leaves out the
 * Stock tab and its pages.
 */
@Component({
  selector: 'app-relief-tabs',
  imports: [RouterLink, Icon, PageFrame],
  host: { '(document:click)': 'outside($event)', '(document:keydown.escape)': 'open.set(false)' },
  template: `
    <app-page-frame [tab]="sakuna" active="relief-and-logistics" title="Relief & logistics" [board]="true" [live]="true" icon="box" [figures]="figures()" [desc]="bannerDesc()" [steady]="true">
      <ng-container ngProjectAs="[inBanner]"><ng-content select="[inBanner]" /></ng-container>
    </app-page-frame>
    <div class="rtrow">
      <nav class="rtabs segbar" aria-label="Relief views">
        @for (t of tabs(); track t.key) {
          <a [routerLink]="t.link" [class.on]="t.key === tab()" [attr.aria-current]="t.key === tab() ? 'page' : null">{{ t.label }}@if (t.count) { <span class="n">{{ t.count }}</span> }</a>
        }
      </nav>
      <span class="sp"></span>
      <ng-content select="[reliefAside]" />
      @if (groups().length) {
        <div class="rmenu">
          <button type="button" class="btn small" [class.open]="open()" [class.here]="tab() === null" [attr.aria-expanded]="open()" aria-controls="relief-pages" (click)="open.set(!open())">
            <app-icon name="list" [size]="16" />More@if (tab() === null) {<span class="sr-only"> (this page is in it)</span>}
          </button>
          @if (open()) {
            <div class="rpop" id="relief-pages" role="group" aria-label="More relief pages">
              @for (g of groups(); track g.group) {
                <p class="rgh">{{ g.heading }}</p>
                @for (p of g.pages; track p.key) {
                  <a [routerLink]="base + '/' + p.path" [fragment]="p.fragment" [class.on]="p.key === sub()" [attr.aria-current]="p.key === sub() ? 'page' : null" (click)="open.set(false)">
                    <span>{{ p.label }}</span>@if (p.key === sub()) { <app-icon name="tick" [size]="14" /> }
                  </a>
                }
              }
            </div>
          }
        </div>
      }
    </div>
    @if (giving().length) {
      <!-- Relief plan 5.1 (18 Dec 2026): what each program gives now, and in which operation, on every relief page. -->
      <div class="roundstrip" role="note">
        <app-icon name="calendar" [size]="16" />
        <span class="rt">
          @for (g of giving().slice(0, 3); track g.key; let last = $last) {
            <span>Now giving: <b>{{ g.operation }}</b> · {{ g.program }}: {{ g.summary }}</span>
          }
          @if (giving().length > 3) {
            <small>and {{ giving().length - 3 }} more</small>
          }
        </span>
        <span class="sp"></span>
        @if (sub() !== 'operations' && sub() !== 'next-round' && catalogue()) {
          <a class="btn small" [routerLink]="base + '/operations'">Manage operation</a>
        }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .rtrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    /* Picker B: the four relief tabs are one segmented bar (global .segbar). */
    .rtabs { min-width: 0; }
    .rtabs .n { margin-left: var(--s-1); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-xs); font-weight: 500; }
    .sp { flex: 1 1 auto; }
    .rmenu { position: relative; }
    .rmenu .btn { display: inline-flex; align-items: center; gap: var(--s-2); }
    /* Open, or one of its pages is the page shown: marked like the tab of the page shown. */
    .rmenu .btn.open, .rmenu .btn.here { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); }
    .rpop { position: absolute; right: 0; top: calc(100% + var(--s-1)); z-index: 20; width: 16rem; padding: var(--s-2); background: var(--white); border: 1px solid var(--line);
      border-radius: var(--r-lg); box-shadow: var(--shadow-lift); display: flex; flex-direction: column; }
    .rgh { margin: 0; padding: var(--s-2) var(--s-3) var(--s-0); font-size: var(--fs-xs); font-weight: 500; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
    .rpop a { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-sm); display: flex; align-items: center; justify-content: space-between; gap: var(--s-2);
      color: var(--text); font-size: var(--fs-sm); text-decoration: none; }
    .rpop a:hover { background: var(--paper); }
    .rpop a.on { background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
    .roundstrip { display: flex; align-items: center; gap: var(--s-2) var(--s-3); flex-wrap: wrap; padding: var(--s-2) var(--s-3); border: 1px solid var(--line);
      border-radius: var(--r-md); background: var(--white); color: var(--text); font-size: var(--fs-sm); }
    .roundstrip app-icon { color: var(--brand); }
    .roundstrip .rt { display: grid; gap: var(--s-0); min-width: 0; }
    .roundstrip b { color: var(--ink); font-weight: 500; }
    .roundstrip small { color: var(--muted); font-size: var(--fs-xs); }
  `,
})
export class ReliefTabs {
  readonly active = input.required<ReliefTabInput>();
  /** The page that is open, by its key in {@link RELIEF_PAGES}: marks it in the More menu. */
  readonly sub = input('');
  /** False when the server has no stock recording: the Stock tab and its pages are left out. */
  readonly stock = input<boolean | undefined>(undefined);
  /** The banner's figures (the Overview's). */
  readonly figures = input<BannerFigure[]>([]);
  /** The page's own line under the banner title; without it, the tab's line. */
  readonly desc = input('');
  /** A count beside a tab, such as the requests waiting. */
  readonly counts = input<Partial<Record<ReliefTabKey, string | number | null>>>({});
  protected readonly base = BASE;
  protected readonly sakuna = tabByKey('sakuna')!;
  protected readonly open = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** The tab to mark: Inventory and Ledger pages are the Stock tab; a More menu page marks none, and the More button instead. */
  readonly tab = computed<ReliefTabKey | null>(() => {
    const a = this.active();
    return a === 'none' ? null : a === 'inventory' || a === 'ledger' ? 'stock' : a;
  });
  protected readonly bannerDesc = computed(() => {
    const t = this.tab();
    return this.desc() || (t ? DESC[t] : DESC.overview);
  });
  protected readonly tabs = computed(() => {
    const stock = this.stock() !== false,
      n = this.counts();
    return [
      { key: 'overview', label: 'Overview', link: BASE, count: n.overview ?? null },
      { key: 'requests', label: 'Requests', link: BASE + '/needs', count: n.requests ?? null },
      ...(stock ? [{ key: 'stock', label: 'Stock', link: BASE + '/inventory', count: n.stock ?? null }] : []),
      { key: 'handoff', label: 'Hand out', link: BASE + '/distribution-lookup', count: n.handoff ?? null },
    ];
  });
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly current = inject(CurrentRound);
  constructor() {
    if (this.config.mode === 'api' && this.access.signedIn()) void this.current.load();
  }
  protected readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  /** Each relief program that gives relief now: its operation and its allowance in words (plan 5.1). */
  protected readonly giving = computed(() => {
    const summaries = new Map(this.current.summaries().map((p) => [p.key, p.summary]));
    return (this.current.rows() ?? []).map((r) => ({
      key: r.program.key,
      program: r.program.label,
      operation: r.label,
      summary: summaries.get(r.program.key) || 'its allowance is under Programs & allowances',
    }));
  });
  /**
   * Groups for the More menu: no Stock pages without stock recording, and no catalogue link for someone who cannot edit
   * it. Relief plan B6 (18 Dec 2026): New empty batch also needs Manage relief catalogue.
   */
  protected readonly groups = computed(() => {
    const catalogue = reliefCatalogueShown(this.access, this.config);
    return RELIEF_PAGES.filter((g) => this.stock() !== false || g.group !== 'stock')
      .map((g) => ({ ...g, pages: g.pages.filter((p) => (p.key !== 'setup' && p.key !== 'batch') || catalogue) }))
      .filter((g) => g.pages.length);
  });
  protected outside(e: Event) {
    if (this.open() && !this.host.contains(e.target as Node)) this.open.set(false);
  }
}

/**
 * The relief step bar (Correct a count's steps, the allowance's parts): numbered circles joined by a line, coloured as
 * the request page's steps are (to do: grey; now: green; done: a tick on pale green). A step may be a button.
 */
export const RELIEF_STEPS = `
  .rsteps { list-style: none; margin: 0; padding: 0 0 var(--s-3); display: flex; align-items: center; gap: var(--s-3); border-bottom: 1px solid var(--line); }
  .rsteps li { display: flex; align-items: center; gap: var(--s-2); color: var(--text); font-size: var(--fs-md); white-space: nowrap; }
  .rsteps li:not(:last-child)::after { content: ''; width: 4rem; flex: 1 1 auto; height: 2px; background: var(--brand-100); margin-left: var(--s-2); }
  .rsteps li:not(:last-child) { flex: 1 1 auto; }
  .rsteps .n { width: var(--s-6); height: var(--s-6); flex: none; border-radius: 50%; display: grid; place-items: center; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); background: var(--slate-50); }
  .rsteps .now { color: var(--ink); font-weight: 500; }
  .rsteps .now .n { background: var(--brand); color: var(--white); }
  .rsteps .done .n { background: var(--brand-50); color: var(--brand-700); }
  .rsteps button { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); max-width: none; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .rsteps button:hover .lab { text-decoration: underline; }
  @media (max-width: 640px) { .rsteps li:not(.now) .lab { display: none; } }
`;
/**
 * Layout shared by the relief pages (add to a page's `styles`): the page head (`.rhead`: H1, a status pill, actions at
 * the right), white cards (`.rcard`), a numbered stepper (`.rsteps`), two-column grey tiles (`.rkv`), label–value rows
 * (`.rrows`), a one-line hint (`.rhint`), and the coloured notes (`.rnote`, `.warn`, `.info`, `.bad`).
 */
export const RELIEF_STYLES = `
  :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  .rhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
  .rhead h1 { margin: 0; font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); letter-spacing: -.01em; }
  .rhead .sp { flex: 1 1 auto; }
  .rhead .lead { color: var(--muted); font-size: var(--fs-sm); }
  .rhead .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
  .rhead .btn, .racts .btn, .rbtn { display: inline-flex; align-items: center; gap: var(--s-2); }
  .rlink { display: inline-flex; align-items: center; gap: var(--s-1); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; text-decoration: none; background: none; border: 0; padding: 0; cursor: pointer; font-family: inherit; }
  .rlink:hover { text-decoration: underline; }
  /* A sub-page's head (New empty batch, Correct a count, New operation): the way back on its own line, then the title. */
  .rhead h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
  .rhead > .rlink:first-child { flex: 1 1 100%; }
  .rcard { padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  .rcard h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
  .rcard h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
  .rcard p { margin: 0; }
  .rtitle { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .rtitle .sp { flex: 1 1 auto; }
  .rsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem); gap: var(--s-3); align-items: start; }
  @media (max-width: 1100px) { .rsplit { grid-template-columns: minmax(0, 1fr); } }
  ${RELIEF_STEPS}
  .rkv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); margin: 0; }
  .rkv > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
  .rkv dt { font-size: var(--fs-xs); color: var(--muted); }
  .rkv dd { margin: 0; font-size: var(--fs-md); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
  .rkv dd small { font-size: var(--fs-xs); font-weight: 400; color: var(--muted); }
  .rrows { margin: 0; display: flex; flex-direction: column; }
  .rrows > div { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--line); }
  .rrows dt { font-size: var(--fs-xs); color: var(--muted); }
  .rrows dd { margin: 0; font-size: var(--fs-sm); color: var(--ink); overflow-wrap: anywhere; }
  .rrows dd.later { color: var(--muted); }
  .rhint { font-size: var(--fs-xs); color: var(--muted); }
  .rmono { font-family: ui-monospace, Menlo, monospace; font-size: var(--fs-xs); color: var(--text); overflow-wrap: anywhere; }
  .rnote { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--text); font-size: var(--fs-sm); }
  .rnote.warn { background: var(--gold-50); color: var(--gold-800); }
  .rnote.info { background: var(--processing-50); color: var(--processing-700); }
  .rnote.bad { background: var(--rose-50); color: var(--rose); }
  .rnote b { font-weight: 500; }
  .rline { display: flex; align-items: flex-start; gap: var(--s-2); }
  .rline app-icon { flex: none; margin-top: var(--s-0); }
  .racts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .racts .sp { flex: 1 1 auto; }
  .rfoot { margin-top: auto; padding-top: var(--s-3); border-top: 1px solid var(--line); }
  .rgrid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
  @media (max-width: 640px) { .rgrid2 { grid-template-columns: minmax(0, 1fr); } }
  .rfield { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; font-size: var(--fs-sm); color: var(--text); }
  /* A required field's red mark sits right after its label, as on every portal form (styles.css .req-mark). */
  .rfield:has(> .req-mark) { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 0; align-content: start; }
  .rfield:has(> .req-mark) > :not(.req-mark) { grid-column: 1 / -1; }
  .rfield > .req-mark { justify-self: start; }
  .rfield input, .rfield select, .rfield textarea { min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white);
    color: var(--ink); font: inherit; font-size: var(--fs-md); min-width: 0; max-width: 100%; width: 100%; box-sizing: border-box; }
  .rfield textarea { padding: var(--s-2) var(--s-3); min-height: 4.5rem; resize: vertical; }
  .rfield input:disabled, .rfield select:disabled, .rfield textarea:disabled { opacity: .6; cursor: not-allowed; }
  .runit { position: relative; display: flex; align-items: center; }
  .runit input { padding-right: 6rem; }
  .runit .u { position: absolute; right: var(--s-2); padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); }
  fieldset { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--s-3); }
  table { width: 100%; border-collapse: collapse; }
  .scroll-x { overflow-x: auto; }
`;
