import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { tabByKey } from '../../core/nav';
import { BannerFigure, PageFrame } from '../page-frame';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Clock } from '../../core/clock';
import { CurrentRound } from '../../core/relief-current-round';
import { pendingRuleProgram } from '../../core/relief-rule-model';
import { ScopeMode, ScopeNote } from '../scope-note';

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

export type ReliefTabKey = 'overview' | 'requests' | 'handoff' | 'stock' | 'operations';
/** Older tab names some pages still pass: Inventory and Ledger are both the Stock tab (owner's pick A, 17 Dec 2026). */
export type ReliefTabInput = ReliefTabKey | 'inventory' | 'ledger';
/** Each tab's purpose in one plain line (beginner-clear pass, Ella, 22 Dec 2026: at most about 12 words). */
const DESC: Record<ReliefTabKey, string> = {
  overview: 'What needs you now, and how relief is going.',
  requests: 'Families asking for relief. Review, approve, then hand out.',
  handoff: 'Give approved relief to families.',
  stock: 'All relief goods in your warehouses.',
  operations: 'Each relief operation: what families get, where from, how many handed out.',
};

/**
 * Owner's pick A (17 Dec 2026, "standardize/centralize the ui"): every relief page opens under the same green banner and
 * one row of tabs. Ella (21 Dec 2026): no More menu; every relief page is a tab, daily work first (Overview, Requests,
 * Hand out, Stock), setup last (Operations). Owner, 22 Dec 2026: no Programs tab; what each family gets is seen and set on
 * Operations and an operation's own page ("combine them but still the name is operations"). Inventory is one master table (Ella, 22 Dec
 * 2026): no second row of tabs under it; warehouses, items and a batch's history open from the table. A page puts its buttons in the banner
 * (`inBanner`) and anything that belongs at the right of the tabs (the Overview's period) in `reliefAside`. `stock`
 * false (no stock recording on this server) leaves out the Stock tab.
 */
@Component({
  selector: 'app-relief-tabs',
  imports: [RouterLink, Icon, PageFrame, ScopeNote],
  template: `
    <app-page-frame [tab]="sakuna" active="relief-and-logistics" title="Relief & logistics" [board]="true" [live]="true" icon="box" [figures]="figures()" [desc]="bannerDesc()" [steady]="true">
      <!-- Matrix G M11: beside the title, what this page does with the barangay chosen at the top. -->
      <ng-container ngProjectAs="[inBanner]">@if (noteMode(); as m) { <app-scope-note [mode]="m" [partial]="scopePartial()" /> }<ng-content select="[inBanner]" /></ng-container>
    </app-page-frame>
    <div class="rtrow">
      <nav class="rtabs segbar" aria-label="Relief views">
        @for (t of tabs(); track t.key) {
          <a [routerLink]="t.link" [class.on]="t.key === tab()" [attr.aria-current]="t.key === tab() ? 'page' : null">{{ t.label }}@if (t.count) { <span class="n">{{ t.count }}</span> }</a>
        }
      </nav>
      <span class="sp"></span>
      <ng-content select="[reliefAside]" />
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
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .rtrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    /* Picker B: the relief tabs are one segmented bar (global .segbar). */
    .rtabs { min-width: 0; max-width: 100%; flex-wrap: wrap; }
    .rtabs .n { margin-left: var(--s-1); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-xs); font-weight: 500; }
    .sp { flex: 1 1 auto; }
    /* Review at 1017 px (22 Dec 2026): the calendar stays at the left of the first line; a long line wraps beside it. */
    .roundstrip { display: flex; align-items: flex-start; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--line);
      border-radius: var(--r-md); background: var(--white); color: var(--text); font-size: var(--fs-sm); }
    .roundstrip app-icon { flex: none; margin-top: var(--s-0); color: var(--brand); }
    .roundstrip .rt { flex: 1 1 auto; display: grid; gap: var(--s-0); min-width: 0; }
    .roundstrip b { color: var(--ink); font-weight: 500; }
    .roundstrip small { color: var(--muted); font-size: var(--fs-xs); }
  `,
})
export class ReliefTabs {
  readonly active = input.required<ReliefTabInput>();
  /** The part of the section that is open (needs, rules, operations, batch…): kept for the pages that pass it. */
  readonly sub = input('');
  /** False when the server has no stock recording: the Stock tab is left out. */
  readonly stock = input<boolean | undefined>(undefined);
  /** The banner's figures (the Overview's). */
  readonly figures = input<BannerFigure[]>([]);
  /** The page's own line under the banner title; without it, the tab's line. */
  readonly desc = input('');
  /** False leaves out the "Now giving" line (the Overview names the open operation in its own path). */
  readonly nowGiving = input(true);
  /** A count beside a tab, such as the requests waiting. */
  readonly counts = input<Partial<Record<ReliefTabKey, string | number | null>>>({});
  /**
   * Matrix G M11: whether the page follows the barangay chosen at the top (`applied`) or shows the whole town (`whole`);
   * `none` on one record's own page (a request, a batch), where the filter has nothing to choose.
   */
  readonly scope = input<ScopeMode | 'none'>('whole');
  /** When only part of the page follows the chosen barangay: what does, after the barangay's name. */
  readonly scopePartial = input('');
  protected readonly noteMode = computed<ScopeMode | null>(() => {
    const s = this.scope();
    return s === 'none' ? null : s;
  });
  protected readonly sakuna = tabByKey('sakuna')!;
  /** The tab to mark: Inventory and Ledger pages are the Stock tab. */
  readonly tab = computed<ReliefTabKey>(() => {
    const a = this.active();
    return a === 'inventory' || a === 'ledger' ? 'stock' : a;
  });
  protected readonly bannerDesc = computed(() => this.desc() || DESC[this.tab()]);
  protected readonly tabs = computed(() => {
    const stock = this.stock() !== false,
      n = this.counts();
    const tab = (key: ReliefTabKey, label: string, path: string) => ({ key, label, link: BASE + path, count: n[key] ?? null });
    return [
      tab('overview', 'Overview', ''),
      tab('requests', 'Requests', '/needs'),
      tab('handoff', 'Hand out', '/distribution-lookup'),
      ...(stock ? [tab('stock', 'Inventory', '/inventory')] : []),
      tab('operations', 'Operations', '/operations'),
    ];
  });
  private readonly config = inject(API_CONFIG);
  private readonly access = inject(AccessService);
  private readonly current = inject(CurrentRound);
  private readonly clock = inject(Clock);
  constructor() {
    if (this.config.mode === 'api' && this.access.signedIn()) void this.current.load();
    // D3 (25 Dec 2026): the hand-out desk stays on this one page all day, so its "Now giving" line follows an operation
    // closed or started on another computer. `load` reads again only once its answer is five minutes old.
    effect(() => {
      this.clock.now();
      if (this.tab() === 'handoff' && this.access.signedIn()) untracked(() => void this.current.load());
    });
  }
  /**
   * Each relief program that gives relief now: its operation and its allowance in words (plan 5.1). Not on Inventory's
   * pages (master table, Ella, 22 Dec 2026, pick 3): stock is not what a family gets.
   */
  protected readonly giving = computed(() => {
    if (this.tab() === 'stock' || !this.nowGiving()) return [];
    const summaries = new Map(this.current.summaries().map((p) => [p.key, p.summary]));
    // End-to-end run (22 Dec 2026): a program whose operation was closed (or archived) gives nothing now, so it is not
    // named here; the Overview already said "None giving now".
    return (this.current.rows() ?? [])
      .filter((r) => r.open)
      .map((r) => ({
        key: r.program.key,
        program: r.program.label,
        operation: r.label,
        summary: summaries.get(r.program.key) || 'its allowance is on the operation’s page',
      }));
  });
}

/**
 * A change to a program's allowance this person made and could not confirm (the browser kept its backup): said on
 * Operations and an operation's own page, with the way to that program's allowance, where Check if it was saved runs.
 * It replaces the card the Programs list showed (owner, 22 Dec 2026: no Programs tab).
 */
@Component({
  selector: 'app-relief-rule-pending',
  imports: [RouterLink],
  template: `
    @if (key(); as k) {
      <div class="rnote warn racts" role="status">
        <span><b>We could not confirm your last allowance change</b>{{ label() ? ' (' + label() + ')' : '' }}. Check whether it went through before changing anything else.</span>
        <span class="sp"></span>
        <a class="btn small" [routerLink]="['/sakuna/relief-and-logistics/program-rules', k]">Check it</a>
      </div>
    }
  `,
  styles: `
    /* No box of its own: with nothing to say it leaves no gap in the page's column. */
    :host { display: contents; }
    .rnote { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .rnote b { font-weight: 500; }
    .racts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .sp { flex: 1 1 auto; }
  `,
})
export class ReliefRulePending {
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly current = inject(CurrentRound);
  /** Read once, when the page opens: the backup changes only on the allowance page. */
  readonly key = signal(
    typeof sessionStorage === 'undefined'
      ? null
      : pendingRuleProgram(sessionStorage, this.config.baseUrl ?? 'unconfigured', this.access.current().id),
  );
  protected readonly label = computed(() => this.current.summaries().find((p) => p.key === this.key())?.label ?? '');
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
  /* Review at 1017 px (22 Dec 2026): a step's name stays on one line ("Publis h" broke); the joining lines give way first. */
  .rsteps button { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); max-width: none; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; }
  .rsteps .lab { white-space: nowrap; }
  .rsteps li:not(:last-child)::after { width: auto; flex: 1 1 4rem; min-width: var(--s-3); }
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
  /* Ella (27 Dec 2026): the way back stands on the title's own line, so the top of a page is one line and not three. */
  .rhead > .rlink:first-child { flex: none; padding-right: var(--s-3); border-right: 1px solid var(--line); }
  @media (max-width: 700px) { .rhead > .rlink:first-child { flex: 1 1 100%; padding-right: 0; border-right: 0; } }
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
  .rhint { font-size: var(--fs-xs); color: var(--muted); } .wrap > .rhint { align-self: center; margin-inline-start: var(--s-2); }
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
  /* A round icon button beside a card title (Refresh): the size of a small control. */
  .ibtn { width: var(--ctl-sm); height: var(--ctl-sm); flex: none; border-radius: 50%; border: 1px solid var(--line); background: var(--white); color: var(--brand-700); display: grid; place-items: center; cursor: pointer; }
  .ibtn:disabled { opacity: .5; cursor: not-allowed; }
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
