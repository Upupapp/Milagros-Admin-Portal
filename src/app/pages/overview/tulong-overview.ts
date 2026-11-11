import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { serverSummary } from '../../core/overview';
import { AccessService, can, canOpenSub } from '../../core/access';
import { seesAllItems } from '../../core/overview';
import { Kpi, changeInWords, medianDays, pesoWhole, rowRuns, figuresOf, formatCount, isAre, kpi, plural, rangeText, sentence, summaryOf, wasWere } from '../../core/overview';
import { ServiceAnalyticsApi, days, waitDays } from '../../core/service-analytics-api';
import { manilaDate } from '../../core/residents-api';
import { previous } from '../../core/sakuna-analytics-api';
import { peso } from '../../core/services-api';
import { BarList } from '../live/sakuna-charts';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';
import { StageStrip } from './stage-strip';
import { toneOf } from '../../core/ui';

const MIN_N = 5;
/** The four outcome statuses of the decision bar (stored words, all in app_status.dart); the rest are one "Other" part. */
const OUTCOMES: [string, string][] = [['Approved', 'var(--green)'], ['Waiting Requirements', 'var(--gold-600)'], ['Under Review', 'var(--processing)'], ['Rejected', 'var(--rose)']];
const CLASSES = ['Senior Citizen', 'Person with Disability (PWD)', 'Solo Parent', '4Ps Beneficiary'];

/**
 * Tulong overview (DB-23, OVERVIEW-SPEC §7.2) from `service-analytics?kind=tulong`. The queue leads. Only cash payouts
 * carry pesos; goods and services have none. Budgets are an optional staff input (Q-49): without one the programme
 * says "No budget entered for this program", set-aside amounts aren't stored, and there is no pace or projection.
 */
@Component({
  selector: 'app-tulong-overview',
  imports: [OverviewFrame, OverviewBlock, BarList, StageStrip],
  template: `
    <app-overview-frame section="tulong" [ctl]="ctl" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [sectionFilter]="programFilter()" [generated]="[r.data()?.generated_at]">
      @if (rows()[0].show) {
      <app-overview-block heading="Where open applications are" subject="Application figures" [state]="openState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Open applications now, by stored status, in workflow order" emptyText="No open applications." [notes]="scopeNote()">
        @if (q(); as d) { <app-stage-strip [stages]="d.stages" label="Open applications by stage" /> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="Budget by program" span="two" subject="Budget figures" [state]="budgetState()" [source]="budgetsSrc()" [error]="r.error()" (retry)="r.retry()"
        caption="Budgets entered by program staff · each counts within its own budget period, not the dates above" [emptyText]="budgetEmpty()" [link]="budgetLink()">
        <div class="scroll-x"><table class="as-cards">
          <thead><tr><th>Program</th><th>Budget period</th><th>Budget</th><th>Cash released</th><th>Set aside</th><th>Remaining</th><th>Released of budget</th></tr></thead>
          <tbody>@for (b of budgetedRows(); track b.key) {
            <tr><td>{{ b.name }}</td><td data-label="Budget period">{{ b.x.period }}</td><td data-label="Budget">{{ b.x.amount }}</td><td data-label="Cash released">{{ b.x.released }}</td>
              <td data-label="Set aside">{{ b.x.setAside }}</td><td data-label="Remaining">{{ b.x.remaining }}</td>
              <td data-label="Released of budget"><span class="track meter" role="img" [attr.aria-label]="b.x.released + ' released of ' + b.x.amount"><span [style.width.%]="b.x.pct"></span></span></td></tr>
          }</tbody>
        </table></div>
        @if (unbudgeted().length) { <p class="line">No budget for this period for {{ plural(unbudgeted().length, 'program', 'programs') }}: {{ unbudgeted().join(', ') }}.</p> }
        <p class="muted">Set-aside amounts aren't recorded, so Remaining doesn't subtract approved applications.</p>
      </app-overview-block>

      <app-overview-block heading="Applications by status" span="one" subject="Application figures" [state]="decisionState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        [caption]="statusCaption()" [emptyText]="statusEmpty()">
        <div class="bar" role="img" [attr.aria-label]="barLabel()">
          @for (p of outcome(); track p.label) { @if (p.pct > 0) { <span [style.width.%]="p.pct" [style.background]="p.tone" [title]="p.label + ': ' + p.value"></span> } }
        </div>
        <table class="as-cards"><thead><tr><th>Status</th><th>Applications</th><th>Per 100</th></tr></thead>
          <tbody>@for (p of outcome(); track p.label) { <tr><td><span class="sw" [style.background]="p.tone"></span> {{ p.label }}</td><td data-label="Applications">{{ p.value }}</td><td data-label="Per 100">{{ p.per100 }}</td></tr> }</tbody>
        </table>
        @if (decided(); as dd) { <p class="muted">Decided in this range: {{ dd.approved }} Approved · {{ dd.rejected }} Rejected.</p> }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <app-overview-block heading="Who received assistance" subject="Class figures" [state]="classState()" [source]="classesSrc()" [error]="r.error()" (retry)="r.retry()"
        caption="Approved applicants in this range, by the classes on their resident profile" emptyText="No approved applications in this range."
        footnote="A person may be in more than one class, so these don't add up to the total.">
        <app-bar-list caption="Approved applicants" unit="people" [rows]="classRows()" [limit]="6" />
      </app-overview-block>

      <app-overview-block heading="Approved, waiting for release" subject="Applications waiting for release" [state]="waitState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        caption="Approved or Mark to Release, oldest approval first · reference numbers only" emptyText="Nothing approved is waiting for release." [link]="payoutsLink()"
        footnote="Amount: Not recorded. The amount is fixed only when the payout is recorded.">
        <div class="scroll-x"><table class="as-cards">
          <thead><tr><th>Reference</th><th>Program</th><th>Barangay</th><th>Status</th><th>Days waiting</th></tr></thead>
          <tbody>@for (w of waitRows(); track w.id) { <tr><td><span class="ref">{{ w.reference_no }}</span></td><td data-label="Program">{{ w.type_name }}</td><td data-label="Barangay">{{ w.barangay }}</td><td data-label="Status"><span [class]="'pill tone-' + tone(w.status)">{{ w.status }}</span></td><td data-label="Days waiting">{{ d(w.days_waiting) }}</td></tr> }</tbody>
        </table></div>
        @if (waitMore()) { <p class="muted">{{ waitMore() }} more on Payouts.</p> }
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } td { font-variant-numeric: tabular-nums; } .rowfold { grid-column: 1 / -1; } .ref { white-space: nowrap; } .meter { display: block; min-width: calc(var(--s-8) * 2); } .line { font-size: var(--fs-sm); } .line b { font-weight: 500; }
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
    queue: { open: 'number', total: 'number', by_status: 'object', stages: 'array', services: 'array', filed_in_range: 'number', 'filed_trend.points': 'array', 'decided_in_range.total': 'number', 'time_to_decide.n': 'number', released_in_range: 'number', 'turnaround.n': 'number', 'turnaround.distribution_working_days': 'array' }, pickup: { waiting: 'number', oldest: 'array' },
    cash: { cash_released_centavos: 'number', cash_payouts_without_amount: 'number' }, classes: { approved_applicants: 'number', by_class: 'object', with_none_of_these: 'number' }, budgets: { programmes: 'array' },
  });
  private readonly phone = phoneWidth();
  protected d = (n: number) => waitDays(n);

  constructor() {
    effect(() => {
      const d = this.q();
      if (d && !this.ctl.filters().section) untracked(() => this.known.set(d.services.map((s) => ({ value: s.service_key, label: s.item }))));
    });
  }
  readonly programFilter = computed<SectionFilter>(() => {
    const f = this.ctl.filters().section, opts = this.known();
    return { label: 'Program', all: 'All programs', options: f && !opts.some((o) => o.value === f) ? [...opts, { value: f, label: f }] : opts };
  });

  readonly queue = computed(() => sourceFrom(this.r, (d) => d.queue));
  readonly pickup = computed(() => sourceFrom(this.r, (d) => d.pickup));
  readonly cash = computed(() => sourceFrom(this.r, (d) => d.cash));
  readonly classesSrc = computed(() => sourceFrom(this.r, (d) => d.classes));
  readonly budgetsSrc = computed(() => sourceFrom(this.r, (d) => d.budgets));
  protected readonly q = computed(() => figuresOf(this.queue()));
  readonly openState = computed(() => stateFrom(this.r, this.queue(), (d) => d.open === 0));
  readonly decisionState = computed(() => stateFrom(this.r, this.queue(), (d) => (d.filed_by_status ? Object.values(d.filed_by_status).reduce((n, v) => n + v, 0) : d.total) === 0));
  protected readonly statusCaption = computed(() => (this.q()?.filed_by_status ? 'Applications filed in this range, by their status now.' : 'All applications in your access, by status now; not filtered by the dates above.'));
  protected readonly statusEmpty = computed(() => (this.q()?.filed_by_status ? 'No applications filed in this range.' : 'No applications in your access.'));
  readonly budgetState = computed(() => stateFrom(this.r, this.budgetsSrc(), (d) => !d.programmes.some((p) => p.budget)));
  readonly classState = computed(() => stateFrom(this.r, this.classesSrc(), (d) => d.approved_applicants === 0));
  /** Waiting for release is Approved (not yet marked) plus Mark to Release, as the KPI counts it. */
  readonly waitState = computed(() => stateFrom(this.r, this.queue(), (d) => (d.awaiting_release?.total ?? 0) === 0));
  protected readonly approvedWaiting = computed(() => { const s = this.q()?.stages.find((x) => x.status === 'Approved'); return s && s.open ? s : null; });
  /** QA2-21: said only when the person can view some of the section's services, not all of them. */
  readonly scopeNote = computed(() => (seesAllItems(this.access.current(), 'tulong') ? [] : ['Covers the ' + plural(this.q()?.services.length ?? 0, 'program', 'programs') + ' in your access.']));
  protected readonly decided = computed(() => this.q()?.decided_in_range ?? null);

  private readonly list = computed(() => {
    const f = this.ctl.filters(), me = this.access.current();
    const base: Record<string, string> = { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}), ...(f.section ? { service: f.section } : {}) };
    return {
      apps: canOpenSub(me, 'tulong', 'applications') ? (status?: string) => ({ path: '/tulong/applications', query: status ? { ...base, status } : base }) : null,
      payouts: canOpenSub(me, 'tulong', 'payouts') ? { path: '/tulong/payouts' } : null,
    };
  });
  protected readonly payoutsLink = computed(() => (this.list().payouts ? { label: 'Open Payouts', path: '/tulong/payouts' } : null));

  /** Programmes with a budget, read only when every budget covers the whole LGU (a scoped viewer's share would mislead). */
  private readonly budgetUse = computed(() => {
    const b = figuresOf(this.budgetsSrc());
    if (!b) return null;
    const set = b.programmes.filter((p) => p.budget);
    return { set, total: b.programmes.length, scoped: set.some((p) => p.budget!.cash_released_scope !== 'whole_lgu' || p.budget!.remaining_centavos === null) };
  });

  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(), a = this.r.data(), e = this.r.error() ? 'x' : '', l = this.list(), q = this.q();
    const open = kpi('open', 'Open applications', this.queue(), { error: e, value: (d) => d.open, sub: () => 'All open statuses', link: l.apps?.() ?? null });
    const decided = kpi('decided', 'Decided', this.queue(), { error: e, value: (d) => d.decided_in_range.total, sub: () => 'Approved or Rejected in range',
      change: q ? changeInWords(q.decided_in_range.total, previous(a, 'queue', 'decided_in_range.total'), { kind: 'count', words: w }) : null, link: l.apps?.() ?? null });
    const c = figuresOf(this.cash());
    const cash = kpi('cash', 'Cash released', this.cash(), { error: e, value: (d) => d.cash_released_centavos, format: (n) => pesoWhole(n), sub: (d) => 'Cash payouts in range; goods and services have no peso value' + (d.cash_payouts_without_amount ? ' · ' + plural(d.cash_payouts_without_amount, 'cash payout has', 'cash payouts have') + ' no amount recorded' : ''),
      change: c ? changeInWords(c.cash_released_centavos, previous(a, 'cash', 'cash_released_centavos'), { kind: 'peso', words: w }) : null, link: l.payouts });
    const decide = kpi('decide', 'Median days to decide', this.queue(), { error: e, value: (d) => d.time_to_decide.n });
    if (q && (decide.state === 'ok' || decide.state === 'partial')) {
      const t = q.time_to_decide;
      decide.sub = 'Application to first decision · n=' + t.n;
      if (t.n < MIN_N || t.median_days === null) decide.say = 'Too few cases to measure';
      else decide.value = medianDays(t.median_days);
      // v0.7: compare carries n, so the n ≥ 5 rule applies to both periods (§1.4).
      decide.change = decide.state === 'ok' && !decide.say ? changeInWords(t.median_days, previous(a, 'queue', 'time_to_decide.median_days'), { kind: 'median', unit: 'days', words: w, n: [t.n, previous(a, 'queue', 'time_to_decide.n')] }) : null;
    }
    const waiting = kpi('waiting', 'Waiting for release', this.queue(), { error: e, value: (d) => (d.by_status['Approved'] ?? 0) + (d.by_status['Mark to Release'] ?? 0), sub: () => 'Approved or Mark to Release', link: l.payouts });
    const u = this.budgetUse(), bs = this.budgetState();
    let budget: Kpi;
    if (!u) budget = { key: 'budget', label: 'Budget used', state: bs === 'empty' ? 'not_recorded' : bs === 'loading' ? 'loading' : bs === 'error' ? 'error' : bs === 'denied' ? 'denied' : 'unavailable', sub: bs === 'empty' ? 'No budget entered' : undefined };
    else if (!u.set.length) budget = { key: 'budget', label: 'Budget used', state: 'not_recorded', sub: 'No budget entered' };
    else if (u.scoped) budget = { key: 'budget', label: 'Budget used', state: 'unavailable', sub: 'Shown to LGU-wide staff only; your figures cover your barangays' };
    else {
      const amount = u.set.reduce((n, p) => n + p.budget!.amount_centavos, 0), released = u.set.reduce((n, p) => n + p.budget!.cash_released_centavos, 0);
      budget = { key: 'budget', label: 'Budget used', state: bs === 'partial' ? 'partial' : 'ok', value: amount ? Math.round((released / amount) * 100) + '%' : '0%',
        sub: pesoWhole(released) + ' of ' + pesoWhole(amount) + ' · ' + u.set.length + ' of ' + u.total + ' programs have a budget' };
    }
    return [open, decided, cash, decide, waiting, budget];
  });

  /** v0.7: the server's sentences when it sends them (they are also the export's); otherwise the page's own. */
  readonly summary = computed(() => serverSummary([this.r.data()]) ?? this.localSummary());
  private readonly localSummary = computed(() => {
    const q = this.q(), c = figuresOf(this.cash()), qs = this.decisionState();
    return summaryOf([
      sentence([qs], () => (q!.open === 0 ? 'No applications are open, and ' : plural(q!.open, 'application', 'applications') + ' ' + isAre(q!.open) + ' open, and ') + (q!.decided_in_range.total === 0 ? 'none were' : formatCount(q!.decided_in_range.total) + ' ' + wasWere(q!.decided_in_range.total)) + ' decided in this range.'),
      sentence([qs], () => {
        const n = (q!.by_status['Approved'] ?? 0) + (q!.by_status['Mark to Release'] ?? 0);
        return n === 0 ? 'No approved applications are waiting for release.' : plural(n, 'approved application', 'approved applications') + ' ' + isAre(n) + ' waiting for release.';
      }),
      sentence([stateFrom(this.r, this.cash())], () => (c!.cash_released_centavos === 0 && c!.cash_payouts_without_amount === 0 ? 'No cash was released in this range.' : c!.cash_payouts_without_amount ? null : peso(c!.cash_released_centavos) + ' in cash was released in this range.')),
    ]);
  });
  readonly allTest = computed(() => this.r.data()?.test_data === true);

  protected readonly outcome = computed(() => {
    const f = this.q()?.filed_by_status;
    const s = f ?? this.q()?.by_status ?? {}, total = f ? Object.values(f).reduce((n, v) => n + v, 0) : this.q()?.total ?? 0;
    const parts = OUTCOMES.map(([label, tone]) => ({ label, tone, value: s[label] ?? 0 }));
    const other = total - parts.reduce((n, p) => n + p.value, 0);
    if (other > 0) parts.push({ label: 'Other statuses', tone: 'var(--slate)', value: other });
    return parts.map((p) => ({ ...p, pct: total ? (p.value / total) * 100 : 0, per100: total ? formatCount(Math.round((p.value / total) * 100)) : '0' }));
  });
  protected readonly barLabel = computed(() => 'Applications by status: ' + this.outcome().map((p) => p.label + ' ' + p.value).join(', '));
  protected readonly classRows = computed(() => {
    const c = figuresOf(this.classesSrc());
    if (!c) return [];
    return [...CLASSES.map((k) => ({ key: k, label: k, value: c.by_class[k] ?? 0 })), { key: '_none', label: 'No class recorded', value: c.with_none_of_these }];
  });
  protected readonly budgetRows = computed(() => {
    const me = this.access.current();
    return (figuresOf(this.budgetsSrc())?.programmes ?? []).map((p) => {
      const b = p.budget;
      return {
        key: p.service_key, name: p.item, manage: me.superAdmin || can(me, 'tulong', p.item, 'Approve'),
        budget: b ? {
          period: rangeText(b.period.from, b.period.to), amount: pesoWhole(b.amount_centavos),
          released: pesoWhole(b.cash_released_centavos) + (b.cash_released_scope === 'your_barangays' ? ' (your barangays)' : '') + (b.cash_payouts_without_amount ? ' · ' + plural(b.cash_payouts_without_amount, 'payout', 'payouts') + ' with no amount' : ''),
          setAside: b.set_aside_centavos === null ? 'Not recorded' : pesoWhole(b.set_aside_centavos),
          remaining: b.remaining_centavos === null ? (b.remaining_reason === 'SCOPED_TO_BARANGAYS' ? 'Shown to LGU-wide staff only' : 'Not recorded') : pesoWhole(b.remaining_centavos),
          pct: b.amount_centavos ? Math.min(100, (b.cash_released_centavos / b.amount_centavos) * 100) : 0,
        } : null,
      };
    });
  });
  /** UX-14a: programs with a budget as rows; the rest in one line. */
  protected readonly budgetedRows = computed(() => this.budgetRows().filter((b) => !!b.budget).map((b) => ({ ...b, x: b.budget! })));
  protected readonly unbudgeted = computed(() => this.budgetRows().filter((b) => !b.budget).map((b) => b.name));
  protected readonly budgetEmpty = computed(() => 'No program has a budget for a period that includes ' + manilaDate(this.ctl.filters().to) + '.');
  protected readonly budgetLink = computed(() => (this.budgetRows().some((b) => b.manage) && canOpenSub(this.access.current(), 'tulong', 'programs') ? { label: 'Enter a budget', path: '/tulong/programs' } : null));
  /** UX-20: desktop rows. */
  protected readonly rows = computed(() => rowRuns([[this.openState()], [this.budgetState(), this.decisionState()], [this.classState(), this.waitState()]]));
  protected readonly plural = plural;
  protected readonly waitRows = computed(() => (this.q()?.awaiting_release?.items ?? []).slice(0, this.phone() ? 5 : 10));
  protected readonly tone = toneOf;
  protected readonly waitMore = computed(() => Math.max(0, (this.q()?.awaiting_release?.total ?? 0) - this.waitRows().length));
}
