import { Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { tabByKey } from '../../core/nav';
import { BannerFigure, PageFrame } from '../page-frame';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { CurrentRound, canStartRound } from '../../core/relief-current-round';
import { fmtDate } from '../../core/dates';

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
/** Older tab names some pages still pass: Inventory and Ledger are both the Stock tab now (owner's pick A, 17 Dec 2026). */
export type ReliefTabInput = ReliefTabKey | 'inventory' | 'ledger';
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
    heading: 'Requests',
    pages: [{ key: 'rules', label: 'Program rules', path: 'program-rules' }],
  },
  {
    group: 'stock',
    heading: 'Stock',
    pages: [
      { key: 'setup', label: 'Warehouses, items & rounds', path: 'inventory', fragment: 'relief-references' },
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
    <app-page-frame [tab]="sakuna" active="relief-and-logistics" title="Relief & logistics" [board]="true" [live]="true" icon="box" [figures]="figures()" [desc]="bannerDesc()">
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
          <button type="button" class="btn small" [class.open]="open()" [attr.aria-expanded]="open()" aria-controls="relief-pages" (click)="open.set(!open())">
            <app-icon name="list" [size]="16" />More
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
    @if (rounds().length) {
      <!-- Owner (17 Dec 2026, "for even a beginner"): which round new requests go into, on every relief page. -->
      <div class="roundstrip" role="note">
        <app-icon name="calendar" [size]="16" />
        <span class="rt">
          @for (r of rounds(); track r.cycleId; let last = $last) {
            Current round: <b>{{ r.label }}</b> · {{ day(r.opens_at) }} {{ openEnded(r) ? 'until the next round' : 'to ' + day(r.closes_at) }}@if (rounds().length > 1) { ({{ r.programs }}) }@if (!last) {<br />}
          }
          <small>New requests go into this round. The program's rule says how much a family can get in it.</small>
        </span>
        <span class="sp"></span>
        @if (sub() !== 'next-round' && canStart()) {
          <a class="btn small" [routerLink]="base + '/next-round'">Start the next round</a>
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
    .rmenu .btn.open { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); }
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
    .roundstrip b { color: var(--ink); font-weight: 600; }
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
  /** The tab to mark: Inventory and Ledger pages are the Stock tab. */
  readonly tab = computed<ReliefTabKey>(() => {
    const a = this.active();
    return a === 'inventory' || a === 'ledger' ? 'stock' : a;
  });
  protected readonly bannerDesc = computed(() => this.desc() || DESC[this.tab()]);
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
  protected readonly day = fmtDate;
  /** A typhoon or disaster round stays open until the next round starts (it is made to close a year on). */
  protected openEnded(r: { opens_at: string; closes_at: string }) {
    return Date.parse(r.closes_at) - Date.parse(r.opens_at) > 200 * 86400_000;
  }
  /** The current round of each relief program, one line per round (programs sharing a round share its line). */
  protected readonly rounds = computed(() => {
    const byCycle = new Map<string, { cycleId: string; label: string; opens_at: string; closes_at: string; programs: string }>();
    for (const r of this.current.rows() ?? []) {
      const had = byCycle.get(r.cycleId);
      if (had) had.programs += ', ' + r.program.label;
      else
        byCycle.set(r.cycleId, {
          cycleId: r.cycleId,
          label: r.label,
          opens_at: r.opens_at,
          closes_at: r.closes_at,
          programs: r.program.label,
        });
    }
    return [...byCycle.values()];
  });
  constructor() {
    if (this.config.mode === 'api' && this.access.signedIn()) void this.current.load();
  }
  /** Start the next round shows only to someone who can make a round and publish every program's rule (plan B2). */
  protected readonly canStart = computed(() => canStartRound(reliefCatalogueShown(this.access, this.config), this.current.rows()));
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
  .rcard { padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  .rcard h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
  .rcard h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
  .rcard p { margin: 0; }
  .rtitle { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .rtitle .sp { flex: 1 1 auto; }
  .rsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem); gap: var(--s-3); align-items: start; }
  @media (max-width: 1100px) { .rsplit { grid-template-columns: minmax(0, 1fr); } }
  .rsteps { list-style: none; margin: 0; padding: 0 0 var(--s-3); display: flex; align-items: center; gap: var(--s-3); border-bottom: 1px solid var(--line); }
  .rsteps li { display: flex; align-items: center; gap: var(--s-2); color: var(--text); font-size: var(--fs-md); white-space: nowrap; }
  .rsteps li:not(:last-child)::after { content: ''; width: 4rem; flex: 1 1 auto; height: 2px; background: var(--brand-100); margin-left: var(--s-2); }
  .rsteps li:not(:last-child) { flex: 1 1 auto; }
  .rsteps .n { width: 24px; height: 24px; flex: none; border-radius: 50%; border: 1px solid var(--brand-200); display: grid; place-items: center; font-size: var(--fs-xs); font-weight: 600; color: var(--text); background: var(--white); }
  .rsteps .now { color: var(--ink); font-weight: 500; }
  .rsteps .now .n { background: var(--brand); border-color: var(--brand); color: var(--white); }
  .rsteps .done .n { background: var(--brand); border-color: var(--brand); color: var(--white); }
  @media (max-width: 640px) { .rsteps li:not(.now) .lab { display: none; } }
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
