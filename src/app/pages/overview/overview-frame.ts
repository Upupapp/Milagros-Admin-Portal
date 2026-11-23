import { Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { tabByKey } from '../../core/nav';
import {
  FIXED_SUMMARY,
  Kpi,
  medianDays,
  pesoWhole,
  moreDenied,
  plainlyDenied,
  OVERVIEW_TITLE,
  OverviewSection,
  PRESETS,
  RangePreset,
  canExportOverview,
  clockTime,
  rangeProblem,
  rangeText,
  MAX_RANGE_DAYS_OF,
} from '../../core/overview';
import { PageFrame } from '../page-frame';
import { Icon } from '../../core/ui';
import { Sparkline } from './charts';
import { duration } from '../../core/sakuna-analytics-api';
import { SectionCard, SectionCards } from './section-cards';
import { OverviewController, rangeWords } from './overview-controller';
import { OverviewExport } from './overview-export';

export interface SectionFilter {
  label: string;
  all: string;
  options: { value: string; label: string }[];
}

/**
 * Kim's boards: each key figure's tinted icon tile, in the boards' tone map (brand, gold, blue, rose, green, slate). The
 * tile is decorative; the label says what the figure is, so no meaning rests on the colour.
 */
const LOOK: Record<string, { icon: string; tone: string }> = {
  'sakuna:active': { icon: 'alert', tone: 'tone-rose' },
  'sakuna:sos': { icon: 'bell', tone: 'tone-rose' },
  'sakuna:people': { icon: 'users', tone: 'tone-brand-soft' },
  'sakuna:capacity': { icon: 'home', tone: 'tone-gold' },
  'sakuna:adv': { icon: 'megaphone', tone: 'tone-gold' },
  'sakuna:dispatch': { icon: 'clock', tone: 'tone-brand-soft' },
  'tulong:open': { icon: 'heart', tone: 'tone-brand-soft' },
  'tulong:decided': { icon: 'check', tone: 'tone-green' },
  'tulong:cash': { icon: 'box', tone: 'tone-green' },
  'tulong:budget': { icon: 'peso', tone: 'tone-brand-soft' },
  'tulong:decide': { icon: 'clock', tone: 'tone-brand-soft' },
  'tulong:waiting': { icon: 'box', tone: 'tone-gold' },
  'dokyu:open': { icon: 'doc', tone: 'tone-brand-soft' },
  'dokyu:released': { icon: 'box', tone: 'tone-green' },
  'dokyu:mtr': { icon: 'box', tone: 'tone-gold' },
  'dokyu:turn': { icon: 'clock', tone: 'tone-brand-soft' },
  'dokyu:within': { icon: 'calendar', tone: 'tone-brand-soft' },
  'dokyu:waitreq': { icon: 'alert', tone: 'tone-gold' },
  'dokyu:fees': { icon: 'peso', tone: 'tone-brand-soft' },
  'residents:registered': { icon: 'users', tone: 'tone-brand-soft' },
  'residents:waiting': { icon: 'clock', tone: 'tone-gold' },
  'residents:verified': { icon: 'check', tone: 'tone-green' },
  'residents:time': { icon: 'clock', tone: 'tone-brand-soft' },
  'residents:issued': { icon: 'id', tone: 'tone-brand-soft' },
  'residents:claimed': { icon: 'id', tone: 'tone-brand-soft' },
  'residents:resub': { icon: 'doc', tone: 'tone-gold' },
  'payments:collected': { icon: 'peso', tone: 'tone-brand-soft' },
  'payments:payments': { icon: 'card', tone: 'tone-brand-soft' },
  'payments:pending': { icon: 'clock', tone: 'tone-gold' },
  'payments:failed': { icon: 'x', tone: 'tone-rose' },
  'payments:expired': { icon: 'clock', tone: 'tone-slate' },
  'payments:refunded': { icon: 'back', tone: 'tone-slate' },
  'payments:matched': { icon: 'check', tone: 'tone-green' },
  'payments:ewallet': { icon: 'card', tone: 'tone-brand-soft' },
};

/** GF-02: for each figure, which way is worse (the boards' change colours). Unlisted figures: more is worse. */
const WORSE_WHEN: Record<string, 'up' | 'down'> = {
  'sakuna:capacity': 'down',
  'dokyu:released': 'down',
  'dokyu:within': 'down',
  'dokyu:fees': 'down',
  'tulong:decided': 'down',
  'tulong:cash': 'down',
  'tulong:budget': 'down',
  'residents:registered': 'down',
  'residents:verified': 'down',
  'residents:issued': 'down',
  'residents:claimed': 'down',
  'payments:collected': 'down',
  'payments:payments': 'down',
  'payments:ewallet': 'down',
  'payments:matched': 'down',
};

/**
 * The shared frame of a section overview (OVERVIEW-SPEC §1, DB-01): banner with the template summary and Export, the
 * filter bar (dates, barangay, one section filter), the KPI row, the "Open a section" links and the
 * blocks (projected). Each page brings its own controller, tiles and blocks.
 */
/** The change badge says "no change" (or there is none). */
const badge0 = (c: { arrow: string } | null | undefined) => !c || c.arrow === '=';

@Component({
  selector: 'app-overview-frame',
  imports: [PageFrame, RouterLink, NgTemplateOutlet, OverviewExport, Icon, Sparkline, SectionCards],
  template: `
    <app-page-frame [tab]="tab()" active="overview" [title]="title()" [desc]="desc()" [live]="true" [pill]="pill()" [chip]="chip()"
      [action]="canExport() ? 'Export summary' : ''" [actionExpanded]="canExport() ? exporting() : null" actionControls="ov-export" (act)="toggleExport()">
      <!-- Kim's boards: the date range is a white pill in the banner, with the range and barangay under the preset. -->
      <label inBanner class="datepill"><app-icon name="calendar" [size]="16" />
        <span class="dp"><select aria-label="Dates" [value]="ctl().filters().preset" (change)="preset($any($event.target).value)">
          @for (p of presets; track p.key) { <option [value]="p.key" [selected]="p.key === shownPreset()">{{ p.label }}</option> }
        </select><span class="dsub">{{ dateSub() }}</span></span>
        <span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
      </label>
      @if (testPayments()) {
        <p afterBanner class="sample-bar" role="note"><b>Test payments only.</b> Live payments are not switched on, so every figure here comes from test payments.</p>
      }
    </app-page-frame>
    @if (exporting() && canExport()) {
      <app-overview-export id="ov-export" [section]="section()" [filtersLine]="filtersLine()" [query]="queryFn" [range]="ctl().filters()" (closed)="closeExport()" />
    }
    <!-- Q-56: who may export the Dokyu, Tulong and Payments overviews is not decided; Export is absent there (spec §1.6). -->
    <!-- Kim's boards: one row of pill filters. Each select keeps its name (aria-label). -->
    <div class="fbar">
      <form class="filters" role="search" aria-label="Filter the overview" (submit)="$event.preventDefault()">
        @if (shownPreset() === 'custom') {
          <label class="fp"><span class="pl">From</span><input type="date" [value]="customPicked() ? from() : ctl().filters().from" (change)="edit('from', $any($event.target).value)" /></label>
          <label class="fp"><span class="pl">To</span><input type="date" [value]="customPicked() ? to() : ctl().filters().to" (change)="edit('to', $any($event.target).value)" /></label>
        }
        @if (ctl().choices().fixed) {
          <p class="fp fixed"><app-icon name="pin" [size]="15" />Barangay: <b>{{ ctl().choices().names[0] }}</b></p>
        } @else {
          <label class="fp"><app-icon name="pin" [size]="15" />
            <select aria-label="Barangay" [value]="ctl().filters().barangay" (change)="ctl().set({ barangay: $any($event.target).value })">
              <option value="">{{ ctl().choices().all }}</option>
              @for (b of ctl().choices().names; track b) { <option [value]="b" [selected]="b === ctl().filters().barangay">{{ b }}</option> }
            </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
          </label>
        }
        @if (sectionFilter(); as s) {
          <label class="fp">
            <select [attr.aria-label]="s.label" [value]="ctl().filters().section" (change)="ctl().set({ section: $any($event.target).value })">
              <option value="">{{ s.all }}</option>
              @for (o of s.options; track o.value) { <option [value]="o.value" [selected]="o.value === ctl().filters().section">{{ o.label }}</option> }
            </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
          </label>
        }
      </form>
      @if (refreshLine()) { <p class="asof" role="status">{{ refreshLine() }}</p> }
    </div>
    @if (customProblem()) { <p class="note bad" role="alert">{{ customProblem() }}</p> }
    @if (ctl().addressProblem() && !customProblem()) { <p class="note warn" role="status">{{ ctl().addressProblem() }}</p> }
    <p class="sr-only" role="status" aria-live="polite">{{ ctl().announce() }}</p>

    @if (kpis().length) {
      <section class="kpis" aria-label="Key figures" [style.--cols]="kpiCols()">
        @for (k of shownKpis(); track k.key) {
          @if (k.link && (k.state === 'ok' || k.state === 'partial')) {
            <a class="tile lift" [routerLink]="k.link.path" [queryParams]="k.link.query ?? null"><ng-container *ngTemplateOutlet="tile; context: { $implicit: k }" /></a>
          } @else {
            <div class="tile"><ng-container *ngTemplateOutlet="tile; context: { $implicit: k }" /></div>
          }
        }
      </section>
    }
    @if (foldedKpis()) { <p class="muted">{{ foldedKpis() }}</p> }
    <ng-template #tile let-k>
      <span class="lab">@if (look(k); as o) { <span [class]="'kpi-ico ' + o.tone" aria-hidden="true"><app-icon [name]="o.icon" [size]="17" /></span> }<span class="name">{{ k.label }}</span>@if (k.state === 'partial') { <span class="pill tone-gold">Partial data</span> }</span>
      @switch (k.state) {
        @case ('ok') { @if (k.say) { <span class="say">{{ k.say }}</span> } @else { <b class="val" [class.words]="inWords(k)">{{ k.value }}@if (k.unit) { <span class="unit">{{ k.unit }}</span> }</b> } }
        @case ('partial') { @if (k.say) { <span class="say">{{ k.say }}</span> } @else { <b class="val" [class.words]="inWords(k)">{{ k.value }}@if (k.unit) { <span class="unit">{{ k.unit }}</span> }</b> } }
        @case ('loading') { <span class="say">Loading…</span> }
        @case ('denied') { <span class="say">{{ k.say || 'Not in your access' }}</span> }
        @case ('unavailable') { <span class="say">Not available</span> }
        @case ('error') { <span class="say">Could not load</span> }
        @case ('not_recorded') { <span class="say">Not recorded</span> }
      }
      @if (k.sub && k.state !== 'error') { <span class="sub">{{ k.sub }}</span> }
      @if (k.chips?.length) { <span class="chips">@for (c of k.chips; track c) { <span class="pill plain tone-slate">{{ c }}</span> }</span> }
      <!-- GF-02: the boards' footer: the change at the left in its good-or-bad colour, the sparkline slot at the right. -->
      @if (k.state === 'ok' || k.state === 'partial') {
        <span class="foot">
          @if (flat(k)) {
            <span class="chg">No change</span>
          } @else {
            @if (badge(k); as c) { <span [class]="'chg ' + c.tone" [attr.title]="c.words"><span aria-hidden="true">{{ c.arrow }} {{ c.short }}</span><span class="sr-only">{{ c.words }}</span></span> } @else { <span></span> }
            <app-sparkline [points]="k.spark ?? []" [tone]="badge(k)?.fill ?? 'var(--brand)'" [label]="sparkLabel(k)" />
          }
        </span>
      }
    </ng-template>

    <!-- GF-03: "Open a section" as the boards' section cards, each with its figure and mini chart, only for pages the person can open. -->
    @if (sections().length) { <app-section-cards [cards]="sections()" /> }
    <div class="blocks"><ng-content /></div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .sample-bar { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); } .sample-bar b { font-weight: 600; }
    .fbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-4); }
    .filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); min-width: 0; }
    .fp { position: relative; display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); max-width: 100%; margin: 0; }
    .fp:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; border-color: var(--brand); box-shadow: var(--focus-ring); }
    .fp select { appearance: none; -webkit-appearance: none; border: 0; background: transparent; color: var(--ink); font: inherit; padding: 0 var(--s-5) 0 0; min-height: var(--ctl-sm); max-width: 100%; cursor: pointer; }
    .fp select:focus-visible, .fp input:focus-visible { outline: none; }
    .fp input { border: 0; background: transparent; color: var(--ink); font: inherit; min-height: var(--ctl-sm); }
    .fp .pl { color: var(--muted); } .fp > app-icon { color: var(--slate); flex: none; }
    .chev { position: absolute; right: var(--s-3); pointer-events: none; display: inline-flex; color: var(--slate); }
    .asof { margin: 0; font-size: var(--fs-sm); color: var(--gold-800); }
    .datepill { position: relative; display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-lg); padding: var(--s-1) var(--s-3); border-radius: var(--r-md); background: var(--white); color: var(--ink); max-width: 100%; }
    .datepill:focus-within { outline: 2px solid var(--white); outline-offset: 2px; }
    .datepill .dp { display: flex; flex-direction: column; min-width: 0; }
    .datepill select { appearance: none; -webkit-appearance: none; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-sm); font-weight: 500; padding: 0 var(--s-6) 0 0; cursor: pointer; }
    .datepill select:focus-visible { outline: none; } .datepill .dsub { font-size: var(--fs-xs); color: var(--muted); padding-right: var(--s-6); } .datepill > app-icon { color: var(--slate); }
    .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .fixed { flex-direction: row; align-items: center; min-height: var(--ctl); } .fixed b { color: var(--ink); font-weight: 500; }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .kpis { display: grid; gap: var(--s-3); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @media (min-width: 768px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (min-width: 1280px) { .kpis { grid-template-columns: repeat(min(6, var(--cols)), minmax(0, 1fr)); } }
    .tile { display: flex; flex-direction: column; gap: calc(var(--s-1) + var(--s-0)); padding: calc(var(--s-3) + var(--s-0)) var(--s-4) var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); color: var(--ink); text-decoration: none; min-width: 0; }
    .lab { font-size: var(--fs-sm); color: var(--muted); display: flex; align-items: center; gap: var(--s-2) calc(var(--s-2) + var(--s-0)); min-height: calc(var(--s-7) + var(--s-0)); line-height: 1.3; flex-wrap: wrap; } .lab .pill { margin-left: auto; flex: none; } .lab .name { flex: 1 1 5rem; min-width: 0; overflow-wrap: break-word; }
    .val { font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -.7px; line-height: 1.1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .unit { margin-left: var(--s-1); font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    .val.words { font-size: var(--fs-xl); letter-spacing: -.4px; line-height: 1.25; overflow-wrap: normal; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .say { font-size: var(--fs-sm); color: var(--text); }
    .sub { font-size: var(--fs-xs); color: var(--muted); overflow-wrap: anywhere; line-height: 1.4; }
    .foot { margin-top: auto; padding-top: var(--s-2); border-top: 1px solid var(--slate-50); display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); min-height: 26px; }
    .chg { font-size: var(--fs-xs); font-weight: 600; white-space: nowrap; color: var(--muted); } .chg.green { color: var(--green); } .chg.rose { color: var(--rose); }
    .blocks { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1000px) { .blocks { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
    @media (max-width: 480px) { .filters { flex-direction: column; align-items: stretch; } .fp { min-height: var(--ctl-lg); } .fp select { flex: 1; width: 100%; } .datepill { flex: 1 1 100%; } }
  `,
})
export class OverviewFrame {
  protected look(k: Kpi) {
    return LOOK[this.section() + ':' + k.key] ?? null;
  }
  /**
   * GF-02: the board's change badge. The colour follows whether the move is good or bad for this figure (rose when more
   * is worse: incidents, waits, pending; green when more is better: released, verified, collected). The arrow and the
   * words say the direction, so nothing rests on the colour.
   */
  /** QA5-09: "Open requests, day by day: 0 on 5 Nov to 2 on 11 Nov, highest 2; 3 days with no figure". */
  /** A figure written in words ("Same day", "Under 1 hour"), not a count or an amount. */
  protected inWords(k: Kpi): boolean {
    return /[a-z]{3}/i.test(String(k.value ?? ''));
  }

  /** Nothing moved: no change against the earlier range and the same value every day. */
  protected flat(k: Kpi): boolean {
    const p = (k.spark ?? []).filter((v): v is number => typeof v === 'number');
    return badge0(this.badge(k)) && p.length > 1 && p.every((v) => v === p[0]);
  }

  protected sparkLabel(k: Kpi): string {
    const p = k.spark ?? [],
      d = k.sparkDates ?? [];
    const known = p.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
    if (!known.length) return '';
    const u = k.sparkUnit ?? '',
      f = (n: number) =>
        u === 'centavos'
          ? pesoWhole(n)
          : u === 'percent'
            ? Math.round(n * 10) / 10 + '%'
            : u === 'minutes'
              ? duration(n)
              : u === 'days' || u === 'working_days'
                ? medianDays(n).replace(/ days?$/, '') + (u === 'working_days' ? ' working days' : ' days')
                : n.toLocaleString('en-PH');
    const day = (i: number) =>
      d[i] ? ' on ' + new Date(d[i] + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
    const a = known[0],
      b = known[known.length - 1],
      gaps = p.length - known.length;
    return (
      k.label +
      ', day by day: ' +
      f(a.v) +
      day(a.i) +
      (known.length > 1 ? ' to ' + f(b.v) + day(b.i) : '') +
      ', highest ' +
      f(Math.max(...known.map((x) => x.v))) +
      (gaps ? '; ' + gaps + (gaps === 1 ? ' day' : ' days') + ' with no figure' : '')
    );
  }
  protected badge(k: Kpi) {
    const c = k.change;
    if (!c) return null;
    const worse = WORSE_WHEN[this.section() + ':' + k.key] ?? 'up';
    const bad = c.arrow === '=' ? null : (c.arrow === '▲') === (worse === 'up');
    const tone = bad === null ? 'muted' : bad ? 'rose' : 'green';
    return {
      arrow: c.arrow === '▲' ? '↑' : c.arrow === '▼' ? '↓' : '=',
      short: c.short ?? '',
      words: c.text,
      tone,
      fill: tone === 'rose' ? 'var(--rose)' : tone === 'green' ? 'var(--green)' : 'var(--brand)',
    };
  }
  private readonly access = inject(AccessService);
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly section = input.required<OverviewSection>();
  readonly ctl = input.required<OverviewController>();
  readonly kpis = input<Kpi[]>([]);
  /** The template-built sentences (Q-51); none shows the fixed line. */
  readonly summary = input<string[]>([]);
  /** "Test data" when every reply on the page says so; otherwise "Live data". */
  readonly allTest = input(false);
  readonly chip = input('');
  readonly sectionFilter = input<SectionFilter | null>(null);
  /** The `generated_at` of every reply shown. */
  readonly generated = input<(string | null | undefined)[]>([]);
  readonly testPayments = input(false);
  /** Q-56: the server's `can_export` on the page's reply; followed exactly when present, else the portal's rule. */
  readonly serverExport = input<boolean | null | undefined>(undefined);
  /** GF-03: the page's section cards (each page builds its own from its figures). */
  readonly sections = input<SectionCard[]>([]);
  protected readonly presets = PRESETS;
  protected readonly tab = computed(() => tabByKey(this.section())!);
  protected readonly title = computed(() => OVERVIEW_TITLE[this.section()]);
  protected readonly desc = computed(() => (this.summary().length ? this.summary().join(' ') : FIXED_SUMMARY));
  protected readonly pill = computed(() => (this.allTest() ? 'Test data' : 'Live data'));
  protected readonly canExport = computed(() => {
    const s = this.serverExport();
    return typeof s === 'boolean' ? s : canExportOverview(this.access.current(), this.section());
  });
  protected readonly exporting = signal(false);
  /** UX-20: with three or more tiles plainly out of access, only the readable ones are drawn, then one line. */
  private readonly denied = computed(() => this.kpis().filter(plainlyDenied));
  protected readonly shownKpis = computed(() => (this.denied().length >= 3 ? this.kpis().filter((k) => !plainlyDenied(k)) : this.kpis()));
  /** A few readable tiles keep tile width (at least three columns), not one stretched tile. */
  protected readonly kpiCols = computed(() => Math.max(3, this.shownKpis().length));
  protected readonly foldedKpis = computed(() => (this.denied().length >= 3 ? moreDenied(this.denied().length) : ''));
  protected readonly queryFn = () => this.ctl().apiQuery();

  /** The custom range being typed, and whether "Custom" is picked before a valid range exists. */
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly customPicked = signal(false);
  protected readonly shownPreset = computed<RangePreset>(() => (this.customPicked() ? 'custom' : this.ctl().filters().preset));
  protected readonly customProblem = computed(() =>
    this.shownPreset() === 'custom' && this.customPicked() ? rangeProblem(this.from(), this.to(), MAX_RANGE_DAYS_OF[this.section()]) : '',
  );

  protected readonly filtersLine = computed(() => {
    const c = this.ctl(),
      f = c.filters(),
      s = this.sectionFilter();
    const b = f.barangay || c.choices().all;
    const sec = s ? (s.options.find((o) => o.value === f.section)?.label ?? s.all) : '';
    return [rangeWords(c), b, sec].filter(Boolean).join(' · ');
  });
  /** The date pill's second line: the range and the barangay choice, as the boards print it. */
  protected readonly dateSub = computed(() => {
    const c = this.ctl(),
      f = c.filters();
    return rangeText(f.from, f.to) + ' · ' + (f.barangay || c.choices().all.replace(/^All/, 'all'));
  });
  /** FE-16 (owner): no "Figures as of" or timing note; only a failed automatic update is said. */
  protected readonly refreshLine = computed(() => {
    if (!this.ctl().failing()) return '';
    const t = this.generated()
      .filter((g): g is string => !!g)
      .sort()[0];
    return 'Could not update automatically' + (t ? '; showing what was read at ' + clockTime(t) : '') + '. Trying again shortly.';
  });
  protected preset(p: RangePreset) {
    if (p === 'custom') {
      this.from.set(this.ctl().filters().from);
      this.to.set(this.ctl().filters().to);
      this.customPicked.set(true);
      return;
    }
    this.customPicked.set(false);
    this.ctl().set({ preset: p });
  }
  /** A typed custom date: the range is applied as soon as it is valid (at most 366 days; Sakuna 3660). */
  protected edit(end: 'from' | 'to', value: string) {
    if (!this.customPicked()) {
      this.from.set(this.ctl().filters().from);
      this.to.set(this.ctl().filters().to);
      this.customPicked.set(true);
    }
    (end === 'from' ? this.from : this.to).set(value);
    if (rangeProblem(this.from(), this.to(), MAX_RANGE_DAYS_OF[this.section()])) return;
    this.ctl().set({ preset: 'custom', from: this.from(), to: this.to() });
  }
  protected toggleExport() {
    if (this.exporting()) this.closeExport();
    else this.exporting.set(true);
  }
  protected closeExport() {
    this.exporting.set(false);
    // Focus goes back to the Export button (§1.6).
    queueMicrotask(() => (this.host.nativeElement.querySelector('.banner .btn.gold') as HTMLElement | null)?.focus());
  }
}
