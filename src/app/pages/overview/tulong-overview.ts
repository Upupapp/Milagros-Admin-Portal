import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { serverSummary } from '../../core/overview';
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
import { ServiceAnalyticsApi, waitDays } from '../../core/service-analytics-api';
import { manilaDate } from '../../core/residents-api';
import { previous } from '../../core/sakuna-analytics-api';
import { RouterLink } from '@angular/router';
import { Legend, LegendItem, LineChart, LineSeries, Pictogram, Waffle, dayShort } from './charts';
import { BudgetMonths, readableData, seriesOf, sparkPoints, weekAgoChange, withSpark } from '../../core/board-series';
import { pickupBand } from './bands';
import { SectionCard } from './section-cards';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';
import { StageStrip } from './stage-strip';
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

/**
 * Tulong overview (DB-23, OVERVIEW-SPEC §7.2) from `service-analytics?kind=tulong`. The queue leads. Only cash payouts
 * carry pesos; goods and services have none. Budgets are an optional staff input (Q-49): without one the programme
 * says "No budget entered for this program", set-aside amounts aren't stored, and there is no pace or projection.
 */
@Component({
  selector: 'app-tulong-overview',
  imports: [OverviewFrame, OverviewBlock, StageStrip, Waffle, Pictogram, Legend, RouterLink, LineChart],
  template: `
    <app-overview-frame section="tulong" [ctl]="ctl" [serverExport]="canExportFlag()" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [sectionFilter]="programFilter()" [generated]="[r.data()?.generated_at]" [sections]="sections()">

      @if (rows()[0].show) {
      <!-- GF-08 (T-1), Kim-approved substitute 4: the board's rows and released bars; no set-aside segment, no year marker (Q-49). -->
      <app-overview-block heading="Budget by program" span="two" subject="Budget figures" [state]="budgetState()" [source]="budgetsSrc()" [error]="r.error()" (retry)="r.retry()"
        [aside]="budgetAside()" caption="Budgets entered by program staff · each counts within its own budget period, not the dates above" [emptyText]="budgetEmpty()">
        <ul class="brows">@for (b of budgetedRows(); track b.key) {
          <li><span class="bn"><b>{{ b.name }}</b><span class="muted">{{ b.x.amount }} budget</span></span>
            @if (b.x.scoped) { <span class="btr" aria-hidden="true"></span> } @else { <span class="btr" role="img" [attr.aria-label]="b.name + ': ' + b.x.used + ' used, ' + b.x.released + ' released of ' + b.x.amount"><span [style.width.%]="b.x.pct"></span></span> }
            <span class="bv">@if (b.x.scoped) { <span class="muted">Share used: shown to LGU-wide staff only</span> } @else { <b>{{ b.x.used }} used</b> }<span class="muted">{{ b.x.released }} released</span><span class="muted">Set aside: {{ b.x.setAsideWord }}</span></span></li>
        }</ul>
        @if (unbudgeted().length) { <p class="line">No budget entered for {{ plural(unbudgeted().length, 'program', 'programs') }}: {{ unbudgeted().join(', ') }}.@if (budgetLink(); as l) {&nbsp;<a [routerLink]="l.path">{{ l.label }}</a> }</p> }
        <app-legend [items]="budgetLegend" />
        <p class="muted">Set-aside amounts aren't recorded, so "used" counts cash released only.</p>
      </app-overview-block>

      <!-- GF-08 (T-2): the board's 10 × 10 waffle; squares rounded to 100 by largest remainder, the legend prints the real counts. -->
      <app-overview-block heading="Out of every 100 applications" span="one" subject="Application figures" [state]="decisionState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        [caption]="statusCaption()" [emptyText]="statusEmpty()">
        <app-waffle name="Applications by status, out of every 100" [parts]="outcome()" [cell]="phone() ? 22 : 18" />
        @if (decided(); as dd) { <p class="muted">Decided in this range: {{ dd.approved }} Approved · {{ dd.rejected }} Rejected.</p> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <!-- GF-32 (T-3): the board's cumulative released line with its area and end dot; no even-pace line (Q-49). -->
      <app-overview-block [heading]="relTitle()" span="two" subject="Cash released figures" [state]="relState()" [source]="cash()" [error]="r.error()" (retry)="r.retry()" [caption]="relCaption()"
        emptyText="No cash was released in this period.">
        @if (rel(); as x) { <span head><app-legend [items]="relLegend" /></span> }
        @if (rel(); as x) {
          <app-line-chart [name]="relTitle()" [series]="x.series" [labels]="x.labels" [height]="230" [yFormat]="pesoAxis" [bucket]="x.bucket" [emptyMax]="300000" />
          <dl class="kv rtiles">@for (t of x.tiles; track t.label) { <div><dt>{{ t.label }}</dt><dd>{{ t.value }}</dd></div> }</dl>
        }
      </app-overview-block>

      <!-- GF-08 (T-4), Kim-approved substitute 5: the board's pictogram with the classes the profile records, "of N approved". -->
      <app-overview-block heading="Who received assistance" span="one" subject="Class figures" [state]="classState()" [source]="classesSrc()" [error]="r.error()" (retry)="r.retry()" aside="In this range"
        caption="Approved applicants in this range, by the classes on their resident profile" emptyText="No approved applications in this range.">
        <app-pictogram name="Who received assistance" [rows]="pictoRows()" />
        @if (approvedN(); as n) { <p class="muted">{{ plural(n, 'approved applicant', 'approved applicants') }} in this range. A person can be in more than one class, so the rows add up to more than {{ formatCount(n) }}.</p> }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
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
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }
      <!-- Not on the board: after the board's blocks (coordinator, 11 Nov 2026). -->
      @if (rows()[3].show) {
      <app-overview-block heading="Where open applications are" subject="Application figures" [state]="openState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Open applications now, by stored status, in workflow order" emptyText="No open applications." [notes]="scopeNote()">
        @if (q(); as d) { <app-stage-strip [stages]="d.stages" label="Open applications by stage" /> }
      </app-overview-block>
      } @else if (rows()[3].note) { <p class="muted rowfold">{{ rows()[3].note }}</p> }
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
  `,
})
export class TulongOverview {
  private readonly api = inject(ServiceAnalyticsApi);
  private readonly access = inject(AccessService);
  private readonly known = signal<{ value: string; label: string }[]>([]);
  readonly ctl = new OverviewController('tulong', { apiSectionKey: 'service_key' });
  // QA2-04: a reply without the figures the page reads is the blocks' error state.
  readonly r = this.ctl.reader((q, s) => this.api.get('tulong', q, s), {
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
    classes: { approved_applicants: 'number', by_class: 'object', with_none_of_these: 'number' },
    budgets: { programmes: 'array' },
  });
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
  readonly openState = computed(() => stateFrom(this.r, this.queue(), (d) => d.open === 0));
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

  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(),
      a = this.r.data(),
      e = this.r.error() ? 'x' : '',
      l = this.list(),
      q = this.q();
    const open = kpi('open', 'Open applications', this.queue(), {
      error: e,
      value: (d) => d.open,
      sub: () => 'All open statuses',
      link: l.apps?.() ?? null,
    });
    const decided = kpi('decided', 'Decided', this.queue(), {
      error: e,
      value: (d) => d.decided_in_range.total,
      sub: () => 'Approved or Rejected in range',
      change: q
        ? changeInWords(q.decided_in_range.total, previous(a, 'queue', 'decided_in_range.total'), { kind: 'count', words: w })
        : null,
      link: l.apps?.() ?? null,
    });
    const c = figuresOf(this.cash());
    const cash = kpi('cash', 'Cash released', this.cash(), {
      error: e,
      value: (d) => d.cash_released_centavos,
      format: (n) => pesoWhole(n),
      sub: (d) =>
        'Cash payouts in range; goods and services have no peso value' +
        (d.cash_payouts_without_amount
          ? ' · ' + plural(d.cash_payouts_without_amount, 'cash payout has', 'cash payouts have') + ' no amount recorded'
          : ''),
      change: c ? changeInWords(c.cash_released_centavos, previous(a, 'cash', 'cash_released_centavos'), { kind: 'peso', words: w }) : null,
      link: l.payouts,
    });
    const decide = kpi('decide', 'Median days to decide', this.queue(), { error: e, value: (d) => d.time_to_decide.n });
    if (q && (decide.state === 'ok' || decide.state === 'partial')) {
      const t = q.time_to_decide;
      decide.sub = 'Application to first decision · n=' + t.n;
      if (t.n < MIN_N || t.median_days === null) decide.say = 'Too few cases to measure';
      else decide.value = medianDays(t.median_days);
      // v0.7: compare carries n, so the n ≥ 5 rule applies to both periods (§1.4).
      decide.change =
        decide.state === 'ok' && !decide.say
          ? changeInWords(t.median_days, previous(a, 'queue', 'time_to_decide.median_days'), {
              kind: 'median',
              unit: 'days',
              words: w,
              n: [t.n, previous(a, 'queue', 'time_to_decide.n')],
            })
          : null;
    }
    const waiting = kpi('waiting', 'Waiting for release', this.queue(), {
      error: e,
      value: (d) => (d.by_status['Approved'] ?? 0) + (d.by_status['Mark to Release'] ?? 0),
      sub: () => 'Approved or Mark to Release',
      link: l.payouts,
    });
    const u = this.budgetUse(),
      bs = this.budgetState();
    let budget: Kpi;
    if (!u)
      budget = {
        key: 'budget',
        label: 'Budget used',
        state:
          bs === 'empty'
            ? 'not_recorded'
            : bs === 'loading'
              ? 'loading'
              : bs === 'error'
                ? 'error'
                : bs === 'denied'
                  ? 'denied'
                  : 'unavailable',
        sub: bs === 'empty' ? 'No budget entered' : undefined,
      };
    else if (!u.set.length) budget = { key: 'budget', label: 'Budget used', state: 'not_recorded', sub: 'No budget entered' };
    else if (u.scoped)
      budget = {
        key: 'budget',
        label: 'Budget used',
        state: 'unavailable',
        sub: 'Shown to LGU-wide staff only; your figures cover your barangays',
      };
    else {
      const amount = u.set.reduce((n, p) => n + p.budget!.amount_centavos, 0),
        released = u.set.reduce((n, p) => n + p.budget!.cash_released_centavos, 0);
      budget = {
        key: 'budget',
        label: 'Budget used',
        state: bs === 'partial' ? 'partial' : 'ok',
        value: amount ? Math.round((released / amount) * 100) + '%' : '0%',
        sub: pesoWhole(released) + ' of ' + pesoWhole(amount) + ' · ' + u.set.length + ' of ' + u.total + ' programs have a budget',
      };
    }
    // GF-30: the board's order (open, decided, cash, budget used, median to decide, waiting) and each card's daily series.
    const s = seriesOf(a),
      live = (k: Kpi) => k.state === 'ok' || k.state === 'partial';
    if (live(open)) {
      withSpark(open, s, 'open');
      open.change ??= weekAgoChange(s, ['open'], q?.open);
    }
    if (live(decided)) withSpark(decided, s, 'decided');
    if (live(cash)) withSpark(cash, s, 'cash');
    if (live(budget)) {
      withSpark(budget, s, 'budget_used');
      budget.change ??= weekAgoChange(s, ['budget_used'], budget.value ? parseFloat(budget.value) : null, 'share');
    }
    if (live(decide) && !decide.say) withSpark(decide, s, 'median_to_decide');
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
    return [open, decided, cash, budget, decide, waiting];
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
  protected readonly rows = computed(() =>
    rowRuns([
      [
        rowBlock(this.budgetState(), 'Budget by program', this.budgetsSrc()),
        rowBlock(this.decisionState(), 'Out of every 100 applications', this.queue()),
      ],
      [rowBlock(this.relState(), this.relTitle(), this.cash()), rowBlock(this.classState(), 'Who received assistance', this.classesSrc())],
      [rowBlock(this.waitState(), 'Approved, waiting for release', this.queue())],
      [rowBlock(this.openState(), 'Where open applications are', this.queue())],
    ]),
  );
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
