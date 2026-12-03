import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AGES_NEED_SERVER, Shape, serverSummary } from '../../core/overview';
import { AccessService, can, canOpenSub } from '../../core/access';
import { seesAllItems } from '../../core/overview';
import {
  Kpi,
  changeInWords,
  medianDays,
  pesoWhole,
  rowRuns,
  rowBlock,
  kpi,
  figuresOf,
  formatCount,
  plural,
  rangeText,
} from '../../core/overview';
import { AgeBand, ServiceAnalytics, ServiceAnalyticsApi, waitDays } from '../../core/service-analytics-api';
import { manilaDate } from '../../core/residents-api';
import { previous } from '../../core/sakuna-analytics-api';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { Legend, LegendItem, LineChart, LineSeries, Pictogram, Waffle, dayShort } from './charts';
import { BudgetMonths, readableData, seriesOf, sparkPoints, weekAgoChange, withSpark } from '../../core/board-series';
import { pickupBand } from './bands';
import { SectionCard } from './section-cards';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';
import { StageDone, StageStrip } from './stage-strip';
import { toneOf } from '../../core/ui';

const MIN_N = 5;
/** QA5-02 (BE 9cd38c6, API-DASHBOARDS §6.2): `waiting` is now the card's own measure, Approved + Mark to Release. */
const WAITING_SERIES = 'waiting';
/** The four outcome statuses of the decision bar (stored words, all in app_status.dart); the rest are one "Other" part. */
const OUTCOMES: [string, string][] = [
  ['Approved', 'var(--green)'],
  ['Waiting Requirements', 'var(--gold)'],
  ['Under Review', 'var(--slate)'],
  ['Rejected', 'var(--rose)'],
];
const CLASSES = ['Senior Citizen', 'Person with Disability (PWD)', 'Solo Parent', '4Ps Beneficiary'];
/** People served by age (owner, 30 Nov 2026): the server's bands, the words and the board's tones. */
const AGE_BANDS: [AgeBand, string, string][] = [
  ['0-17', '0–17', 'var(--brand-300)'],
  ['18-59', '18–59', 'var(--brand)'],
  ['60+', '60 and over', 'var(--brand-700)'],
  ['not_recorded', 'Not recorded', 'var(--slate)'],
];
/**
 * The age fields are checked only when the server sends them: an older server has none, and the block then says
 * "Ages need the latest server." (`ageSrc`). Sent, they must have the form of the server's contract (BE, 30 Nov 2026).
 */
function ageShape(d: ServiceAnalytics): Shape {
  const by = d?.classes?.data?.by_age;
  if (by === undefined) return {};
  const cells: Shape = {};
  (Array.isArray(by) ? by : []).forEach((_, i) =>
    Object.assign(cells, {
      ['by_age.' + i + '.band']: 'string',
      ['by_age.' + i + '.count']: 'number?',
      ['by_age.' + i + '.display']: 'string',
    }),
  );
  return { by_age: 'array', by_age_hidden_table: 'boolean', by_age_sentence: 'string?', ...cells };
}
const sentenceOf = (s: string) => (/[.!?]$/.test(s) ? s : s + '.');

/**
 * Tulong overview (DB-23, OVERVIEW-SPEC §7.2) from `service-analytics?kind=tulong`. The queue leads. Only cash payouts
 * carry pesos; goods and services have none. Budgets are an optional staff input (Q-49): without one the programme
 * says "No budget entered for this program", set-aside amounts aren't stored, and there is no pace or projection.
 */
@Component({
  selector: 'app-tulong-overview',
  imports: [OverviewFrame, OverviewBlock, StageStrip, Waffle, Pictogram, Legend, RouterLink, LineChart],
  template: `
    <!-- UI review FE-17 (owner-approved, 3 Dec 2026): the overview in three parts, as on the Sakuna overview, so each fits
         about one scroll. The four key figures stay at the top of every part; ?part=money or ?part=people keeps the part. -->
    <app-overview-frame section="tulong" [ctl]="ctl" [serverExport]="canExportFlag()" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [sectionFilter]="programFilter()" [generated]="[r.data()?.generated_at]" [sections]="sections()"
      [parts]="parts" [part]="part()" (partChange)="setPart($event)">

      @if (part() === 'applications') {
      @if (rows().applications[0].show) {
      <!-- Owner, 30 Nov 2026: what each program released in the range, largest first, and the people served by age. -->
      <app-overview-block heading="Assistance by program" span="two" subject="Program figures" [state]="programState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        [aside]="programAside()" caption="Applications released in this range, by program" emptyText="No applications were released in this range." [link]="programLink()">
        <ul class="hb" aria-label="Applications released in this range, by program">@for (p of programBars(); track p.key) {
          <li><span class="hn">{{ p.label }}</span><span class="ht" aria-hidden="true"><span [style.width.%]="p.pct"></span></span><b class="hv">{{ formatCount(p.value) }}</b></li>
        }</ul>
      </app-overview-block>

      <app-overview-block heading="People served by age" span="one" subject="Age figures" [state]="ageState()" [source]="ageSrc()" [error]="r.error()" (retry)="r.retry()"
        [aside]="ageAside()" caption="Approved applicants in this range, by their age today" emptyText="No approved applications in this range.">
        @if (ages(); as a) {
          @if (a.hidden) { <p class="line" role="status">{{ a.hidden }}</p> }
          @else {
            <ul class="hb ages" aria-label="Approved applicants in this range, by their age today">@for (b of a.bars; track b.key) {
              <li><span class="hn">{{ b.label }}</span><span class="ht" aria-hidden="true">@if (b.few) { <span class="hm" [style.background]="b.tone"></span> } @else { <span [style.width.%]="b.pct" [style.background]="b.tone"></span> }@if (b.extra) { <span class="hx" [style.width.%]="b.extra"></span> }</span><b class="hv">{{ b.text }}</b></li>
            }</ul>
            @if (a.protectedLine) { <p class="muted">{{ a.protectedLine }}</p> }
          }
        }
      </app-overview-block>
      } @else if (rows().applications[0].note) { <p class="muted rowfold">{{ rows().applications[0].note }}</p> }

      <!-- The board's order (owner, 30 Nov 2026): where open applications are, then what waits for release. -->
      @if (rows().applications[1].show) {
      <app-overview-block heading="Where open applications are" subject="Application figures" [state]="openState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Open applications now, by step · then those released in this range" emptyText="No open applications, and none released in this range." [notes]="scopeNote()">
        @if (q(); as d) { <app-stage-strip [stages]="d.stages" label="Applications by stage: open now, then released in this range" [done]="releasedTile()" /> }
      </app-overview-block>
      } @else if (rows().applications[1].note) { <p class="muted rowfold">{{ rows().applications[1].note }}</p> }

      @if (rows().applications[2].show) {
      <!-- GF-08 (T-5), Kim-approved substitute 6: references, "Amount: not recorded" and the decided day pills (Q-68). -->
      <app-overview-block heading="Approved, waiting for release" subject="Applications waiting for release" [state]="waitState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Approved or Mark to Release, oldest approval first · reference numbers only" emptyText="Nothing approved is waiting for release." [link]="payoutsLink()">
        @if (q()?.awaiting_release; as a) { <p class="big"><b>{{ formatCount(a.total) }}</b> {{ a.total === 1 ? 'application' : 'applications' }} · amounts are fixed when the payout is recorded</p> }
        <ul class="wl">@for (w of waitRows(); track w.id) {
          <li><span class="who"><span class="ref">{{ w.reference_no }}</span><span class="muted">{{ w.type_name }} · {{ w.barangay }} · {{ w.status }}</span></span>
            <span class="amt"><span class="muted">Amount: not recorded</span><span [class]="'pill ' + band(w.days_waiting).pill" [attr.title]="band(w.days_waiting).word">{{ d(w.days_waiting) }}</span></span></li>
        }</ul>
        @if (waitMore()) { <p class="muted">{{ waitMore() }} more on Payouts.</p> }
      </app-overview-block>
      } @else if (rows().applications[2].note) { <p class="muted rowfold">{{ rows().applications[2].note }}</p> }
      } @else if (part() === 'money') {

      @if (rows().money[0].show) {
      <!-- GF-08 (T-1), Kim-approved substitute 4: the board's rows and released bars; no set-aside segment, no year marker (Q-49). -->
      <app-overview-block heading="Budget by program" [wide]="true" subject="Budget figures" [state]="budgetState()" [source]="budgetsSrc()" [error]="r.error()" (retry)="r.retry()"
        [aside]="budgetAside()" caption="Budgets entered by program staff · each counts within its own budget period, not the dates above" [emptyText]="budgetEmpty()">
        <ul class="brows">@for (b of budgetedRows(); track b.key) {
          <li><span class="bn"><b>{{ b.name }}</b><span class="muted">{{ b.x.amount }} budget</span></span>
            @if (b.x.scoped) { <span class="btr" aria-hidden="true"></span> } @else { <span class="btr" role="img" [attr.aria-label]="b.name + ': ' + b.x.used + ' used, ' + b.x.released + ' released of ' + b.x.amount"><span [style.width.%]="b.x.pct"></span></span> }
            <span class="bv">@if (b.x.scoped) { <span class="muted">Share used: shown to LGU-wide staff only</span> } @else { <b>{{ b.x.used }} used</b> }<span class="muted">{{ b.x.released }} released</span><span class="muted" title="Set-aside amounts aren't recorded, so &quot;used&quot; counts cash released only.">Set aside: {{ b.x.setAsideWord }}</span></span></li>
        }</ul>
        @if (unbudgeted().length) { <p class="line">No budget entered for {{ plural(unbudgeted().length, 'program', 'programs') }}: {{ unbudgeted().join(', ') }}.@if (budgetLink(); as l) {&nbsp;<a [routerLink]="l.path">{{ l.label }}</a> }</p> }
        <app-legend [items]="budgetLegend" />
      </app-overview-block>
      } @else if (rows().money[0].note) { <p class="muted rowfold">{{ rows().money[0].note }}</p> }

      @if (rows().money[1].show) {
      <!-- GF-32 (T-3): the board's cumulative released line with its area and end dot; no even-pace line (Q-49). -->
      <app-overview-block [heading]="relTitle()" [wide]="true" subject="Cash released figures" [state]="relState()" [source]="cash()" [error]="r.error()" (retry)="r.retry()" [caption]="relCaption()"
        emptyText="No cash was released in this period." [bareEmpty]="true">
        @if (rel(); as x) { <span head><app-legend [items]="relLegend" /></span> }
        @if (rel(); as x) {
          <app-line-chart [name]="relTitle()" [series]="x.series" [labels]="x.labels" [height]="230" [yFormat]="pesoAxis" [bucket]="x.bucket" [emptyMax]="300000" />
          <dl class="kv rtiles">@for (t of x.tiles; track t.label) { <div><dt>{{ t.label }}</dt><dd>{{ t.value }}</dd></div> }</dl>
        }
      </app-overview-block>
      } @else if (rows().money[1].note) { <p class="muted rowfold">{{ rows().money[1].note }}</p> }
      } @else {

      @if (rows().people[0].show) {
      <!-- GF-08 (T-4), Kim-approved substitute 5: the board's pictogram with the classes the profile records, "of N approved". -->
      <app-overview-block heading="Who received assistance" span="half" subject="Class figures" [state]="classState()" [source]="classesSrc()" [error]="r.error()" (retry)="r.retry()" aside="In this range"
        caption="Approved applicants in this range, by the classes on their resident profile" emptyText="No approved applications in this range.">
        <app-pictogram name="Who received assistance" [rows]="pictoRows()" />
        @if (approvedN(); as n) { <p class="muted">{{ plural(n, 'approved applicant', 'approved applicants') }} in this range. A person can be in more than one class, so the rows add up to more than {{ formatCount(n) }}.</p> }
      </app-overview-block>

      <!-- GF-08 (T-2): the board's 10 × 10 waffle; squares rounded to 100 by largest remainder, the legend prints the real counts. -->
      <app-overview-block heading="Out of every 100 applications" span="half" subject="Application figures" [state]="decisionState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        [caption]="statusCaption()" [emptyText]="statusEmpty()">
        <app-waffle name="Applications by status, out of every 100" [parts]="outcome()" [cell]="phone() ? 22 : 18" />
        @if (decided(); as dd) { <p class="muted">Decided in this range: {{ dd.approved }} Approved · {{ dd.rejected }} Rejected.</p> }
        @if (decideLine()) { <p class="muted">{{ decideLine() }}</p> }
      </app-overview-block>
      } @else if (rows().people[0].note) { <p class="muted rowfold">{{ rows().people[0].note }}</p> }
      }
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } td { font-variant-numeric: tabular-nums; }
    .brows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .brows li { display: grid; grid-template-columns: minmax(8rem, 1fr) minmax(6rem, 2fr) minmax(8rem, max-content); align-items: center; gap: var(--s-3) var(--s-4); padding: var(--s-4) 0; border-top: 1px solid var(--slate-50); }
    .bn, .bv { display: flex; flex-direction: column; font-size: var(--fs-xs); } .bn b { font-size: var(--fs-md); font-weight: 500; } .bv { text-align: right; } .bv b { font-size: var(--fs-md); font-weight: 600; }
    .btr { display: block; height: var(--s-5); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; } .btr span { display: block; height: 100%; border-radius: var(--r-pill); background: var(--brand-700); }
    @media (max-width: 480px) { .brows li { grid-template-columns: 1fr auto; } .btr { grid-column: 1 / -1; grid-row: 2; } }
    .rtiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: var(--s-2); margin: 0; }
    .rtiles > div { display: flex; flex-direction: column-reverse; justify-content: flex-end; gap: var(--s-0); padding: calc(var(--s-2) + var(--s-0)) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); }
    .rtiles dt { font-size: var(--fs-xs); color: var(--muted); } .rtiles dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .big { margin: 0; font-size: var(--fs-sm); color: var(--text); } .big b { font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); margin-right: var(--s-1); }
    .wl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; } .wl li { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); }
    .who { display: flex; flex-direction: column; min-width: 0; } .who .muted { font-size: var(--fs-xs); } .amt { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); } .rowfold { grid-column: 1 / -1; } .ref { white-space: nowrap; } .meter { display: block; min-width: calc(var(--s-8) * 2); } .line { font-size: var(--fs-sm); } .line b { font-weight: 500; }
    .bar { display: flex; height: var(--s-4); border-radius: var(--r-pill); overflow: hidden; background: var(--slate-50); }
    .sw { display: inline-block; width: var(--s-3); height: var(--s-3); border-radius: var(--r-sm); vertical-align: middle; }
    .budgets { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); }
    .budgets li { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); font-size: var(--fs-sm); }
    .budgets b { font-weight: 500; } .budgets a { font-size: var(--fs-sm); }
    .hb { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    .hb li { display: grid; grid-template-columns: minmax(6rem, 11rem) minmax(0, 1fr) minmax(var(--s-8), max-content); align-items: center; gap: var(--s-3); font-size: var(--fs-sm); }
    .hb.ages li { grid-template-columns: minmax(5rem, 7rem) minmax(0, 1fr) minmax(var(--s-8), max-content); }
    .hn { min-width: 0; overflow-wrap: anywhere; } .hv { font-weight: 500; text-align: right; font-variant-numeric: tabular-nums; }
    .ht { display: flex; height: var(--s-4); border-radius: var(--r-sm); background: var(--slate-50); overflow: hidden; }
    .ht span { display: block; height: 100%; background: var(--brand); } .ht .hx { background: var(--brand-100); } .ht .hm { width: var(--s-1); }
    @media (max-width: 480px) { .hb li, .hb.ages li { grid-template-columns: 1fr auto; } .hb .ht { grid-column: 1 / -1; grid-row: 2; } }
  `,
})
export class TulongOverview {
  private readonly api = inject(ServiceAnalyticsApi);
  private readonly access = inject(AccessService);
  private readonly known = signal<{ value: string; label: string }[]>([]);
  readonly ctl = new OverviewController('tulong', { apiSectionKey: 'service_key' });
  // QA2-04: a reply without the figures the page reads is the blocks' error state.
  readonly r = this.ctl.reader(
    (q, s) => this.api.get('tulong', q, s),
    (d) => ({
      queue: {
        open: 'number',
        total: 'number',
        by_status: 'object',
        stages: 'array',
        services: 'array',
        filed_in_range: 'number',
        'filed_trend.points': 'array',
        'decided_in_range.total': 'number',
        'time_to_decide.n': 'number',
        released_in_range: 'number',
        'turnaround.n': 'number',
        'turnaround.distribution_working_days': 'array',
      },
      pickup: { waiting: 'number', oldest: 'array' },
      cash: { cash_released_centavos: 'number', cash_payouts_without_amount: 'number' },
      classes: { approved_applicants: 'number', by_class: 'object', with_none_of_these: 'number', ...ageShape(d) },
      budgets: { programmes: 'array' },
    }),
  );
  protected readonly phone = phoneWidth();
  protected d = (n: number) => waitDays(n);

  constructor() {
    effect(() => {
      const d = this.q();
      if (d && !this.ctl.filters().section)
        untracked(() => this.known.set(d.services.map((s) => ({ value: s.service_key, label: s.item }))));
    });
  }
  readonly programFilter = computed<SectionFilter>(() => {
    const f = this.ctl.filters().section,
      opts = this.known();
    return {
      label: 'Program',
      all: 'All programs',
      options: f && !opts.some((o) => o.value === f) ? [...opts, { value: f, label: f }] : opts,
    };
  });

  readonly queue = computed(() => sourceFrom(this.r, (d) => d.queue));
  readonly pickup = computed(() => sourceFrom(this.r, (d) => d.pickup));
  readonly cash = computed(() => sourceFrom(this.r, (d) => d.cash));
  readonly classesSrc = computed(() => sourceFrom(this.r, (d) => d.classes));
  readonly budgetsSrc = computed(() => sourceFrom(this.r, (d) => d.budgets));
  protected readonly q = computed(() => figuresOf(this.queue()));
  readonly openState = computed(() => stateFrom(this.r, this.queue(), (d) => d.open === 0 && !d.released_in_range));
  readonly decisionState = computed(() =>
    stateFrom(
      this.r,
      this.queue(),
      (d) => (d.filed_by_status ? Object.values(d.filed_by_status).reduce((n, v) => n + v, 0) : d.total) === 0,
    ),
  );
  protected readonly statusCaption = computed(() =>
    this.q()?.filed_by_status
      ? 'Applications filed in this range, by their status now.'
      : 'All applications in your access, by status now; not filtered by the dates above.',
  );
  protected readonly statusEmpty = computed(() =>
    this.q()?.filed_by_status ? 'No applications filed in this range.' : 'No applications in your access.',
  );
  readonly budgetState = computed(() => stateFrom(this.r, this.budgetsSrc(), (d) => !d.programmes.some((p) => p.budget)));
  readonly classState = computed(() => stateFrom(this.r, this.classesSrc(), (d) => d.approved_applicants === 0));
  /** Waiting for release is Approved (not yet marked) plus Mark to Release, as the KPI counts it. */
  readonly waitState = computed(() => stateFrom(this.r, this.queue(), (d) => (d.awaiting_release?.total ?? 0) === 0));
  protected readonly approvedWaiting = computed(() => {
    const s = this.q()?.stages.find((x) => x.status === 'Approved');
    return s && s.open ? s : null;
  });
  /** QA2-21: said only when the person can view some of the section's services, not all of them. */
  readonly scopeNote = computed(() =>
    seesAllItems(this.access.current(), 'tulong')
      ? []
      : ['Covers the ' + plural(this.q()?.services.length ?? 0, 'program', 'programs') + ' in your access.'],
  );
  protected readonly decided = computed(() => this.q()?.decided_in_range ?? null);

  private readonly list = computed(() => {
    const f = this.ctl.filters(),
      me = this.access.current();
    const base: Record<string, string> = {
      from: f.from,
      to: f.to,
      ...(f.barangay ? { barangay: f.barangay } : {}),
      ...(f.section ? { service: f.section } : {}),
    };
    return {
      apps: canOpenSub(me, 'tulong', 'applications')
        ? (status?: string) => ({ path: '/tulong/applications', query: status ? { ...base, status } : base })
        : null,
      // Payouts has no server page yet, so an API build hides it (API_HIDDEN_SUBS): what waits for release opens on Applications.
      payouts: canOpenSub(me, 'tulong', 'payouts')
        ? { path: '/tulong/payouts' }
        : canOpenSub(me, 'tulong', 'applications')
          ? { path: '/tulong/applications', query: base }
          : null,
    };
  });
  /**
   * Owner, 1 Dec 2026: the strip ends with the applications released in the range (the server's `released_in_range`,
   * under the same barangay and program filters as the rest of the page), linked to Applications filtered to Released.
   */
  protected readonly releasedTile = computed<StageDone | null>(() => {
    const d = this.q();
    if (!d) return null;
    const apps = this.list().apps;
    return {
      status: 'Released',
      count: d.released_in_range,
      caption: 'Released in this range',
      link: apps ? { label: 'View released applications', ...apps('Released') } : null,
    };
  });
  protected readonly payoutsLink = computed(() => {
    const l = this.list().payouts;
    return l ? { label: l.path === '/tulong/payouts' ? 'Open Payouts' : 'Open applications', ...l } : null;
  });

  /** Programmes with a budget, read only when every budget covers the whole LGU (a scoped viewer's share would mislead). */
  private readonly budgetUse = computed(() => {
    const b = figuresOf(this.budgetsSrc());
    if (!b) return null;
    const set = b.programmes.filter((p) => p.budget);
    return {
      set,
      total: b.programmes.length,
      scoped: set.some((p) => p.budget!.cash_released_scope !== 'whole_lgu' || p.budget!.remaining_centavos === null),
    };
  });

  /**
   * Owner, 30 Nov 2026: four cards in one row: applications filed, people served, cash released and waiting for release.
   * Open, decided, budget used and the median days to decide are read in the blocks below. Each change is on the previous
   * period of the same length, as the server compares it.
   */
  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(),
      a = this.r.data(),
      e = this.r.error() ? 'x' : '',
      l = this.list(),
      q = this.q();
    const filed = kpi('filed', 'Applications filed', this.queue(), {
      error: e,
      value: (d) => d.filed_in_range,
      // "any program" is said only when no Program is chosen above.
      sub: () => (this.ctl.filters().section ? 'Filed in this range, this program' : 'Filed in this range, any program'),
      change: q ? changeInWords(q.filed_in_range, previous(a, 'queue', 'filed_in_range'), { kind: 'count', words: w }) : null,
      link: l.apps?.() ?? null,
    });
    const k = figuresOf(this.classesSrc());
    const people = kpi('people', 'People served', this.classesSrc(), {
      error: e,
      value: (d) => d.approved_applicants,
      sub: () => 'Different people with an approved application',
      change: k ? changeInWords(k.approved_applicants, previous(a, 'classes', 'approved_applicants'), { kind: 'count', words: w }) : null,
    });
    const c = figuresOf(this.cash());
    const cash = kpi('cash', 'Cash released', this.cash(), {
      error: e,
      value: (d) => d.cash_released_centavos,
      format: (n) => pesoWhole(n),
      // UI review FE-09 (3 Dec 2026): a short line that fits two lines of the card; the whole sentence is its tooltip.
      sub: () => 'Cash payouts released in this range',
      change: c ? changeInWords(c.cash_released_centavos, previous(a, 'cash', 'cash_released_centavos'), { kind: 'peso', words: w }) : null,
      link: l.payouts,
    });
    if (c && (cash.state === 'ok' || cash.state === 'partial')) {
      cash.subFull =
        'Cash payouts in range; goods and services have no peso value' +
        (c.cash_payouts_without_amount
          ? ' · ' + plural(c.cash_payouts_without_amount, 'cash payout has', 'cash payouts have') + ' no amount recorded'
          : '');
      // QA2-07: payouts with no amount stay in view beside the figure, as a small label under it.
      if (c.cash_payouts_without_amount)
        cash.chips = [...(cash.chips ?? []), plural(c.cash_payouts_without_amount, 'payout', 'payouts') + ' with no amount'];
    }
    const waiting = kpi('waiting', 'Waiting for release', this.queue(), {
      error: e,
      value: (d) => (d.by_status['Approved'] ?? 0) + (d.by_status['Mark to Release'] ?? 0),
      sub: () => 'Approved or Mark to Release',
      link: l.payouts,
    });
    const s = seriesOf(a),
      live = (x: Kpi) => x.state === 'ok' || x.state === 'partial';
    // The queue's own daily filed counts draw the line when the range is counted by day; the server sends no other.
    const ft = q?.filed_trend;
    if (live(filed) && ft?.bucket === 'day' && ft.points.length > 1) {
      filed.spark = ft.points.map((p) => p.count);
      filed.sparkUnit = 'applications';
      filed.sparkDates = ft.points.map((p) => p.start);
    }
    if (live(cash)) withSpark(cash, s, 'cash');
    // QA5-02: the line and the change are on the card's own measure, Approved + Mark to Release (the series' last point
    // equals queue.awaiting_release.total).
    if (live(waiting)) {
      withSpark(waiting, s, WAITING_SERIES);
      waiting.change ??= weekAgoChange(
        s,
        [WAITING_SERIES],
        q ? (q.by_status['Approved'] ?? 0) + (q.by_status['Mark to Release'] ?? 0) : null,
      );
    }
    return [filed, people, cash, waiting];
  });
  /** The median days to decide, in the "Out of every 100" block: the same figure and n ≥ 5 rule its card had. */
  protected readonly decideLine = computed(() => {
    const t = this.q()?.time_to_decide;
    if (!t) return '';
    // UI review FE-07 (3 Dec 2026): plain words for the median and its count.
    if (t.n < MIN_N || t.median_days === null) return 'Not enough cases yet to show a typical time to decide.';
    const d = medianDays(t.median_days);
    return 'Typical time to decide: ' + d.charAt(0).toLowerCase() + d.slice(1) + ' (' + plural(t.n, 'application', 'applications') + ').';
  });

  // ------------------------------------------------------------ Assistance by program (owner, 30 Nov 2026)
  /** Each program's applications released in range, largest first; only those above 0, and only the Program chosen above. */
  protected readonly programBars = computed(() => {
    const f = this.ctl.filters().section;
    const rows = (this.q()?.services ?? [])
      .filter((x) => x.released_in_range > 0 && (!f || x.service_key === f))
      .sort((x, y) => y.released_in_range - x.released_in_range || x.item.localeCompare(y.item));
    const top = Math.max(1, ...rows.map((x) => x.released_in_range));
    return rows.map((x) => ({
      key: x.service_key,
      label: x.item,
      value: x.released_in_range,
      pct: Math.max(2, (x.released_in_range / top) * 100),
    }));
  });
  readonly programState = computed(() => {
    const base = stateFrom(this.r, this.queue());
    return (base === 'ok' || base === 'partial') && !this.programBars().length ? 'empty' : base;
  });
  protected readonly programAside = computed(() => {
    const n = this.programBars().reduce((t, x) => t + x.value, 0);
    return n ? formatCount(n) + ' released in this range' : '';
  });
  protected readonly programLink = computed(() => {
    const apps = this.list().apps;
    return apps ? { label: 'Open applications', ...apps() } : null;
  });

  // ------------------------------------------------------------ People served by age (owner, 30 Nov 2026)
  /** An older server sends no `by_age`: the block says so in plain words instead of drawing empty bars. */
  readonly ageSrc = computed(() => {
    const src = this.classesSrc(),
      d = figuresOf(src);
    return d && !Array.isArray(d.by_age) ? { ...src!, status: 'unavailable' as const, reasons: [AGES_NEED_SERVER], data: null } : src;
  });
  readonly ageState = computed(() => stateFrom(this.r, this.ageSrc(), (d) => d.approved_applicants === 0));
  protected readonly ageAside = computed(() => {
    const d = figuresOf(this.ageSrc());
    return d && d.approved_applicants ? plural(d.approved_applicants, 'person', 'people') : '';
  });
  /**
   * The bands as the server sends them, under the same small-number rule as the other people figures: a count it
   * cannot show exactly comes as "<5" or a range (drawn solid to its least, pale to its most); a table it hides is said
   * in its own words.
   */
  protected readonly ages = computed(() => {
    const d = figuresOf(this.ageSrc());
    if (!d?.by_age) return null;
    const cells = AGE_BANDS.map(([band, label, tone]) => {
      const c = d.by_age!.find((x) => x.band === band);
      if (!c) return { key: band, label, tone, min: 0, max: 0, few: false, text: '0' };
      // Owner, 30 Nov 2026: a band of 1 to 4 people is "fewer than 5" (as the server words it), never a 0 and never a length.
      const few = c.count === null && c.suppressed === 'under_5';
      return {
        key: band,
        label,
        tone,
        min: few ? null : (c.count ?? c.range?.min ?? null),
        max: few ? null : (c.count ?? c.range?.max ?? null),
        few,
        text: c.count !== null ? formatCount(c.count) : c.display,
      };
    });
    // The whole chart is hidden only when the server says so (fewer than 5 people served), or sends no band at all.
    const hidden =
      d.by_age_hidden_table || cells.every((x) => x.min === null && !x.few)
        ? sentenceOf(d.by_age_sentence || 'Too few people in this selection to show safely')
        : '';
    const top = Math.max(1, ...cells.map((x) => x.max ?? 0));
    const few = cells.find((x) => x.few);
    return {
      hidden,
      bars: cells.map((x) => {
        const lo = x.min ?? 0,
          hi = x.max ?? lo;
        return {
          ...x,
          pct: lo > 0 ? Math.max(2, (lo / top) * 100) : 0,
          extra: hi > lo ? ((hi - lo) / top) * 100 : 0,
        };
      }),
      protectedLine: [
        few ? 'So no one can be singled out, an age band with 1 to 4 people shows as "' + few.text + '".' : '',
        cells.some((x) => !x.few && x.min !== x.max) ? "A count that can't be shown exactly shows as a range." : '',
      ]
        .filter(Boolean)
        .join(' '),
    };
  });

  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
  readonly summary = computed(() => serverSummary([this.r.data()]));
  readonly allTest = computed(() => this.r.data()?.test_data === true);
  /** Q-56: the server's export permission on this reply, when it sends one. */
  readonly canExportFlag = computed(() => (this.r.data() as { can_export?: boolean } | null | undefined)?.can_export);

  protected readonly outcome = computed(() => {
    const f = this.q()?.filed_by_status;
    const s = f ?? this.q()?.by_status ?? {},
      total = f ? Object.values(f).reduce((n, v) => n + v, 0) : (this.q()?.total ?? 0);
    const parts = OUTCOMES.map(([label, tone]) => ({ label, tone, value: s[label] ?? 0 }));
    const other = total - parts.reduce((n, p) => n + p.value, 0);
    if (other > 0) parts.push({ label: 'Other statuses', tone: 'var(--processing)', value: other });
    return parts.map((p) => ({
      ...p,
      pct: total ? (p.value / total) * 100 : 0,
      per100: total ? formatCount(Math.round((p.value / total) * 100)) : '0',
    }));
  });
  protected readonly classRows = computed(() => {
    const c = figuresOf(this.classesSrc());
    if (!c) return [];
    return [
      ...CLASSES.map((k) => ({ key: k, label: k, value: c.by_class[k] ?? 0 })),
      { key: '_none', label: 'No class recorded', value: c.with_none_of_these },
    ];
  });
  protected readonly budgetRows = computed(() => {
    const me = this.access.current();
    return (figuresOf(this.budgetsSrc())?.programmes ?? []).map((p) => {
      const b = p.budget;
      return {
        key: p.service_key,
        name: p.item,
        manage: me.superAdmin || can(me, 'tulong', p.item, 'Approve'),
        budget: b
          ? {
              period: rangeText(b.period.from, b.period.to),
              amount: pesoWhole(b.amount_centavos),
              released:
                pesoWhole(b.cash_released_centavos) +
                (b.cash_released_scope === 'your_barangays' ? ' (your barangays)' : '') +
                (b.cash_payouts_without_amount
                  ? ' · ' + plural(b.cash_payouts_without_amount, 'payout', 'payouts') + ' with no amount'
                  : ''),
              setAside: b.set_aside_centavos === null ? 'Not recorded' : pesoWhole(b.set_aside_centavos),
              remaining:
                b.remaining_centavos === null
                  ? b.remaining_reason === 'SCOPED_TO_BARANGAYS'
                    ? 'Shown to LGU-wide staff only'
                    : 'Not recorded'
                  : pesoWhole(b.remaining_centavos),
              pct: b.amount_centavos ? Math.min(100, (b.cash_released_centavos / b.amount_centavos) * 100) : 0,
              used: b.amount_centavos ? Math.round((b.cash_released_centavos / b.amount_centavos) * 100) + '%' : '0%',
              setAsideWord: b.set_aside_centavos === null ? 'not recorded' : pesoWhole(b.set_aside_centavos),
              periodKey: b.period.from + '/' + b.period.to,
              // A barangay-scoped viewer's released covers only their barangays, so a share of the LGU budget would mislead.
              scoped: b.cash_released_scope !== 'whole_lgu',
            }
          : null,
      };
    });
  });
  /** UX-14a: programs with a budget as rows; the rest in one line. */
  protected readonly budgetedRows = computed(() =>
    this.budgetRows()
      .filter((b) => !!b.budget)
      .map((b) => ({ ...b, x: b.budget! })),
  );
  protected readonly unbudgeted = computed(() =>
    this.budgetRows()
      .filter((b) => !b.budget)
      .map((b) => b.name),
  );
  protected readonly budgetEmpty = computed(
    () => 'No program has a budget for a period that includes ' + manilaDate(this.ctl.filters().to) + '.',
  );
  protected readonly budgetLink = computed(() =>
    this.budgetRows().some((b) => b.manage) && canOpenSub(this.access.current(), 'tulong', 'programs')
      ? { label: 'Enter a budget', path: '/tulong/programs' }
      : null,
  );
  /** UX-20: desktop rows. */
  /** UI review FE-17: each part folds its own out-of-access rows, so a note never lands in another part. */
  protected readonly rows = computed(() => ({
    applications: rowRuns([
      [
        rowBlock(this.programState(), 'Assistance by program', this.queue()),
        rowBlock(this.ageState(), 'People served by age', this.ageSrc()),
      ],
      [rowBlock(this.openState(), 'Where open applications are', this.queue())],
      [rowBlock(this.waitState(), 'Approved, waiting for release', this.queue())],
    ]),
    money: rowRuns([
      [rowBlock(this.budgetState(), 'Budget by program', this.budgetsSrc())],
      [rowBlock(this.relState(), this.relTitle(), this.cash())],
    ]),
    people: rowRuns([
      [
        rowBlock(this.classState(), 'Who received assistance', this.classesSrc()),
        rowBlock(this.decisionState(), 'Out of every 100 applications', this.queue()),
      ],
    ]),
  }));

  // ------------------------------------------------------------ the three parts (UI review FE-17, owner-approved 3 Dec 2026)
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly parts = [
    { key: 'applications', label: 'Applications' },
    { key: 'money', label: 'Money and budget' },
    { key: 'people', label: 'Who we helped' },
  ];
  private readonly partParam = toSignal(this.route.queryParamMap.pipe(map((m) => m.get('part'))), {
    initialValue: this.route.snapshot?.queryParamMap?.get('part') ?? null,
  });
  /** The part chosen on this page, shown at once while the address catches up. */
  private readonly chosen = signal<string | null>(null);
  /** Applications first; `?part=money` or `?part=people` keeps the part in the address, so Back and links return to it. */
  readonly part = computed<'applications' | 'money' | 'people'>(() => {
    const p = this.chosen() ?? this.partParam();
    return p === 'money' || p === 'people' ? p : 'applications';
  });
  protected setPart(p: string) {
    this.chosen.set(p);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { part: p === 'money' || p === 'people' ? p : null },
      queryParamsHandling: 'merge',
      state: { ovOwn: true },
    });
  }
  protected readonly plural = plural;
  // ------------------------------------------------------------ GF-32 (T-3)
  protected readonly relLegend: LegendItem[] = [{ label: 'Released so far', tone: 'var(--brand-700)', kind: 'line' }];
  protected readonly pesoAxis = (c: number) =>
    c >= 100_000_000
      ? '₱' + (c / 100_000_000).toLocaleString('en-PH', { maximumFractionDigits: 1 }) + 'M'
      : c >= 100_000
        ? '₱' + Math.round(c / 100_000) + 'k'
        : '₱' + Math.round(c / 100);
  private readonly months = computed<BudgetMonths | null>(() => {
    const m = readableData(seriesOf(this.r.data())?.budget_cash_by_month);
    return m && m.programmes.length ? m : null;
  });
  /** "Released this year" when every budget is one calendar year; otherwise the budget period; with no budget, this range. */
  protected readonly relTitle = computed(() => {
    const m = this.months();
    if (!m) return 'Cash released in this range';
    const ps = m.programmes.map((p) => p.period),
      y = ps[0].from.slice(0, 4);
    return ps.every((p) => p.from === y + '-01-01' && p.to === y + '-12-31') ? 'Released this year' : 'Released in the budget period';
  });
  protected readonly relCaption = computed(() =>
    this.months()
      ? 'Cash released per month, added up, for the programs with a budget · ' + (this.budgetAside() || '')
      : 'Cash payouts released in this range, added up day by day; no budget is entered',
  );
  readonly relState = computed(() => {
    const r = this.rel(),
      base = stateFrom(this.r, this.cash());
    if (base !== 'ok' && base !== 'partial' && base !== 'empty') return base;
    if (!r) return 'unavailable';
    return r.total === 0 ? 'empty' : base === 'partial' ? 'partial' : 'ok';
  });
  protected readonly rel = computed(() => {
    const m = this.months(),
      mon = (k: string) => new Date(k + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
    if (m) {
      const upto = m.range_to.slice(0, 7),
        keys = [...new Set(m.programmes.flatMap((p) => p.months.map((x) => x.month)))].sort();
      let run = 0;
      const values = keys.map((k) => {
        if (k > upto) return null;
        run += m.programmes.reduce((n, p) => n + (p.months.find((x) => x.month === k)?.cash_released_centavos ?? 0), 0);
        return run;
      });
      const done = keys.filter((k) => k <= upto),
        last = done[done.length - 1];
      const lastMonth = last
        ? m.programmes.reduce((n, p) => n + (p.months.find((x) => x.month === last)?.cash_released_centavos ?? 0), 0)
        : 0;
      const budgets = (figuresOf(this.budgetsSrc())?.programmes ?? []).filter((p) => p.budget);
      const left =
        budgets.length && budgets.every((p) => p.budget!.remaining_centavos !== null)
          ? budgets.reduce((n, p) => n + p.budget!.remaining_centavos!, 0)
          : null;
      const series: LineSeries[] = [{ name: 'Released so far', tone: 'var(--brand-700)', values, area: 'var(--brand-wash)', end: 'dot' }];
      return {
        series,
        labels: keys.map(mon),
        bucket: 'Month',
        total: run,
        tiles: [
          {
            label: last
              ? 'Released in ' + new Date(last + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })
              : 'Released this month',
            value: pesoWhole(lastMonth),
          },
          { label: 'Monthly average so far', value: pesoWhole(done.length ? Math.round(run / done.length) : 0) },
          { label: 'Left in the budgets', value: left === null ? 'Not shown for your access' : pesoWhole(left) },
        ],
      };
    }
    // No budget entered: the line still shows cash released, day by day over the range (Q-49: no pace line).
    const pts = sparkPoints(seriesOf(this.r.data()), 'cash'),
      days = readableData(seriesOf(this.r.data())?.cards['cash'])?.points ?? [];
    if (!pts) return null;
    let run = 0;
    const values = pts.map((v) => (v === null ? null : (run += v)));
    return {
      series: [{ name: 'Released so far', tone: 'var(--brand-700)', values, area: 'var(--brand-wash)', end: 'dot' as const }],
      labels: days.map((d) => dayShort(d.date)),
      bucket: 'Day',
      total: run,
      tiles: [{ label: 'Released in this range', value: pesoWhole(run) }],
    };
  });
  protected readonly formatCount = formatCount;
  protected readonly budgetLegend: LegendItem[] = [{ label: 'Released', tone: 'var(--brand-700)' }];
  /** Substitute 4: one period for every budget is named in the header; otherwise each budget counts within its own. */
  protected readonly budgetAside = computed(() => {
    const rows = this.budgetedRows();
    if (!rows.length) return '';
    const entered = (figuresOf(this.budgetsSrc())?.programmes ?? []).reduce((n, p) => n + (p.budget?.amount_centavos ?? 0), 0);
    const one = new Set(rows.map((b) => b.x.periodKey)).size === 1;
    return (one ? 'Budget period ' + rows[0].x.period + ' · ' : '') + pesoWhole(entered) + ' entered';
  });
  protected readonly approvedN = computed(() => figuresOf(this.classesSrc())?.approved_applicants ?? 0);
  /** Substitute 5: the recorded classes in the board's tones; each row is "of N approved", never a share of 100. */
  protected readonly pictoRows = computed(() => {
    const tones = ['var(--brand)', 'var(--brand-300)', 'var(--processing)', 'var(--gold-600)', 'var(--slate)'],
      n = this.approvedN();
    return this.classRows().map((r, i) => ({
      label: r.label,
      value: r.value,
      tone: tones[i] ?? 'var(--slate)',
      text: 'of ' + formatCount(n) + ' approved',
    }));
  });
  protected readonly waitRows = computed(() => (this.q()?.awaiting_release?.items ?? []).slice(0, this.phone() ? 5 : 10));
  protected readonly tone = toneOf;
  /** T-5 (Q-68): the days-waiting pill bands. */
  protected band(days: number) {
    return pickupBand(days);
  }
  // GF-03 (T-s1 to T-s3): the board's section cards, each only for a page the person can open.
  protected readonly sections = computed<SectionCard[]>(() => {
    const me = this.access.current(),
      q = this.q(),
      out: SectionCard[] = [],
      denied = this.openState() === 'denied' ? 'Not in your access' : '';
    if (canOpenSub(me, 'tulong', 'applications')) {
      const pts = (q?.filed_trend.points ?? []).slice(-7),
        per100 = this.outcome().find((p) => p.label === 'Approved')?.per100;
      out.push({
        key: 'apps',
        title: 'Applications',
        icon: 'heart',
        path: '/tulong/applications',
        value: q ? formatCount(q.open) : '',
        say: q ? '' : denied,
        sub: q ? 'Open' + (per100 ? ' · ' + per100 + ' of every 100 approved' : '') : '',
        mini: q ? { kind: 'columns', values: pts.map((p) => p.count), highlight: 'last' } : null,
      });
    }
    if (canOpenSub(me, 'tulong', 'programs')) {
      const u = this.budgetUse(),
        amount = u?.set.reduce((n, p) => n + p.budget!.amount_centavos, 0) ?? 0,
        released = u?.set.reduce((n, p) => n + p.budget!.cash_released_centavos, 0) ?? 0;
      const card: SectionCard = { key: 'programs', title: 'Programs', icon: 'peso', path: '/tulong/programs' };
      if (!u) card.say = this.budgetState() === 'denied' ? 'Not in your access' : '';
      else if (!u.set.length) Object.assign(card, { say: 'No budget entered', sub: plural(u.total, 'program', 'programs') });
      else if (u.scoped) Object.assign(card, { say: 'Budget use shown to LGU-wide staff only' });
      else
        Object.assign(card, {
          value: amount ? Math.round((released / amount) * 100) + '%' : '0%',
          sub: 'of ' + pesoWhole(amount) + ' used across ' + plural(u.set.length, 'program', 'programs'),
          mini: { kind: 'progress', share: amount ? released / amount : 0, tone: 'var(--brand)' },
        });
      out.push(card);
    }
    const releases = this.list().payouts;
    if (releases) {
      // GF-31 (T-s3): the waiting count at the end of each day, in rose as the board draws it.
      const wpts = sparkPoints(seriesOf(this.r.data()), WAITING_SERIES);
      out.push({
        mini: wpts ? { kind: 'spark', points: wpts, tone: 'var(--rose)' } : null,
        key: 'releases',
        title: 'Releases',
        icon: 'box',
        path: releases.path,
        query: releases.query,
        value: q ? formatCount(q.awaiting_release?.total ?? (q.by_status['Approved'] ?? 0) + (q.by_status['Mark to Release'] ?? 0)) : '',
        say: q ? '' : denied,
        sub: q ? 'Approved or Mark to Release, not yet released' : '',
      });
    }
    return out;
  });
  protected readonly waitMore = computed(() => Math.max(0, (this.q()?.awaiting_release?.total ?? 0) - this.waitRows().length));
}
