import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { serverSummary } from '../../core/overview';
import { AccessService, canOpenSub } from '../../core/access';
import { seesAllItems } from '../../core/overview';
import { Kpi, changeInWords, daysIn, medianWorkingDays, pesoWhole, rowRuns, seriesLine, figuresOf, formatCount, isAre, kpi, plural, sentence, summaryOf, toWeeks, wasWere } from '../../core/overview';
import { ServiceAnalyticsApi, ServiceRowFigures, days, releaseBuckets, waitDays } from '../../core/service-analytics-api';
/** UX-48: "1 service of 20 has one", "3 services of 20 have one". */
const servicesHave = (k: number, s: number, what: string) => (k === 1 ? '1 service of ' + s + ' has ' : k + ' services of ' + s + ' have ') + what;
import { previous } from '../../core/sakuna-analytics-api';
import { peso } from '../../core/services-api';
import { BarList, TrendColumns } from '../live/sakuna-charts';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';
import { StageStrip } from './stage-strip';

const MIN_N = 5;
const WORKING_DAYS = "Working days, Monday to Friday. Holidays aren't stored, so they count as working days.";

/**
 * Dokyu overview (DB-22, OVERVIEW-SPEC §7.3) from `service-analytics?kind=dokyu`. Each service is measured against
 * its own published processing time (Q-48 with Q-58: staff-entered working days); with none there is no chip and no
 * share. Fees are test payments (Q-20). No "Send reminder" action (Q-06).
 */
@Component({
  selector: 'app-dokyu-overview',
  imports: [OverviewFrame, OverviewBlock, BarList, TrendColumns, StageStrip],
  template: `
    <app-overview-frame section="dokyu" [ctl]="ctl" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [sectionFilter]="serviceFilter()" [generated]="[r.data()?.generated_at]">
      @if (rows()[0].show) {
      <app-overview-block heading="Where open requests are" subject="Request figures" [state]="queueState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Open requests now, by stored status, in workflow order" [notes]="scopeNote()">
        @if (q(); as d) { <app-stage-strip [stages]="d.stages" /> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="How each document service is doing" span="two" subject="Service figures" [state]="serviceState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        [caption]="workingDays" emptyText="No requests for these services in this range.">
        <div class="scroll-x"><table class="as-cards">
          <thead><tr><th>Document service</th><th>Open</th><th>Median to release</th><th>Published time</th><th>Within published time</th><th>Waiting on papers</th></tr></thead>
          <tbody>@for (s of serviceRows(); track s.key) {
            <tr><td>{{ s.name }}</td><td data-label="Open">{{ s.open }}</td><td data-label="Median to release" [class.na]="!s.median">{{ s.median }}</td><td data-label="Published time" [class.na]="!s.target">{{ s.target }}</td>
              <td data-label="Within published time" [class.na]="!s.within && !s.chip">@if (s.chip) { <span class="pill plain" [class]="'pill plain ' + s.chipTone">{{ s.chip }}</span> } {{ s.within }}</td><td data-label="Waiting on papers">{{ s.flags }}</td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>

      <app-overview-block heading="Mark to Release, waiting for pickup" span="one" subject="Requests waiting for pickup" [state]="pickupState()" [source]="pickup()" [error]="r.error()" (retry)="r.retry()"
        caption="Oldest first · reference numbers only" emptyText="Nothing is waiting for pickup." [link]="pickupLink()">
        <div class="scroll-x"><table class="as-cards">
          <thead><tr><th>Reference</th><th>Document service</th><th>Barangay</th><th>Days waiting</th></tr></thead>
          <tbody>@for (w of pickupRows(); track w.id) { <tr><td><span class="ref">{{ w.reference_no }}</span></td><td data-label="Document service">{{ w.type_name }}</td><td data-label="Barangay">{{ w.barangay }}</td><td data-label="Days waiting">{{ d(w.days_waiting) }}</td></tr> }</tbody>
        </table></div>
        @if (pickupMore()) { <p class="muted">{{ pickupMore() }} more on Release & pickup.</p> }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <app-overview-block heading="Requests by day" span="one" subject="Request figures" [state]="filedState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" emptyText="No requests filed in this range.">
        @if (trend(); as t) {
          <app-trend-columns caption="Requests filed" [bucket]="t.bucket" [points]="t.points" />
          @if (filedLine()) { <p class="muted">{{ filedLine() }}</p> }
        }
      </app-overview-block>

      <app-overview-block heading="How long releases take" span="two" subject="Release figures" [state]="releaseState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [caption]="workingDays"
        emptyText="Nothing was released in this range.">
        <app-bar-list caption="Request to Released" unit="releases" [rows]="buckets()" [limit]="8" />
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }
    </app-overview-frame>
  `,
  styles: `:host { display: block; } td { font-variant-numeric: tabular-nums; } td .pill { margin-right: var(--s-1); } .ref { white-space: nowrap; } .rowfold { grid-column: 1 / -1; }
    @media (max-width: 480px) { td.na { display: none !important; } }`,
})
export class DokyuOverview {
  private readonly api = inject(ServiceAnalyticsApi);
  private readonly access = inject(AccessService);
  protected readonly workingDays = WORKING_DAYS;
  /** Services seen in an unfiltered reply: the section filter lists the person's own services. */
  private readonly known = signal<{ value: string; label: string }[]>([]);
  readonly ctl = new OverviewController('dokyu', { apiSectionKey: 'service_key' });
  // QA2-04: a reply without the figures the page reads is the blocks' error state.
  readonly r = this.ctl.reader((q, s) => this.api.get('dokyu', q, s), { queue: { open: 'number', total: 'number', by_status: 'object', stages: 'array', services: 'array', filed_in_range: 'number', 'filed_trend.points': 'array', 'decided_in_range.total': 'number', 'time_to_decide.n': 'number', released_in_range: 'number', 'turnaround.n': 'number', 'turnaround.distribution_working_days': 'array' }, pickup: { waiting: 'number', oldest: 'array' }, fees: { net_centavos: 'number' } });
  private readonly phone = phoneWidth();
  protected d = (n: number) => waitDays(n);

  constructor() {
    effect(() => {
      const d = this.q();
      if (d && !this.ctl.filters().section) untracked(() => this.known.set(d.services.map((s) => ({ value: s.service_key, label: s.item }))));
    });
  }
  readonly serviceFilter = computed<SectionFilter>(() => {
    const f = this.ctl.filters().section, opts = this.known();
    return { label: 'Document service', all: 'All document services', options: f && !opts.some((o) => o.value === f) ? [...opts, { value: f, label: f }] : opts };
  });

  readonly queue = computed(() => sourceFrom(this.r, (d) => d.queue));
  readonly pickup = computed(() => sourceFrom(this.r, (d) => d.pickup));
  readonly fees = computed(() => sourceFrom(this.r, (d) => d.fees));
  protected readonly q = computed(() => figuresOf(this.queue()));
  readonly queueState = computed(() => stateFrom(this.r, this.queue()));
  readonly serviceState = computed(() => stateFrom(this.r, this.queue(), (d) => !d.services.some((s) => s.open || s.released_in_range)));
  readonly pickupState = computed(() => stateFrom(this.r, this.pickup(), (d) => d.waiting === 0));
  readonly filedState = computed(() => stateFrom(this.r, this.queue(), (d) => d.filed_in_range === 0));
  readonly releaseState = computed(() => stateFrom(this.r, this.queue(), (d) => d.released_in_range === 0));
  /** QA2-21: said only when the person can view some of the section's services, not all of them. */
  readonly scopeNote = computed(() => (seesAllItems(this.access.current(), 'dokyu') ? [] : ['Covers the ' + plural(this.q()?.services.length ?? 0, 'document service', 'document services') + ' in your access.']));

  private readonly list = computed(() => {
    const f = this.ctl.filters(), me = this.access.current();
    const base: Record<string, string> = { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}), ...(f.section ? { service: f.section } : {}) };
    return {
      queue: canOpenSub(me, 'dokyu', 'request-queue') ? (status?: string) => ({ path: '/dokyu/request-queue', query: status ? { ...base, status } : base }) : null,
      pickup: canOpenSub(me, 'dokyu', 'release-and-pickup') ? { path: '/dokyu/release-and-pickup' } : null,
      payments: canOpenSub(me, 'payments', 'transactions') ? { path: '/payments/transactions', query: { from: f.from, to: f.to, status: 'paid', ...(f.barangay ? { barangay: f.barangay } : {}) } } : null,
    };
  });
  protected readonly pickupLink = computed(() => (this.list().pickup ? { label: 'Open Release & pickup', path: '/dokyu/release-and-pickup' } : null));

  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(), a = this.r.data(), e = this.r.error() ? 'x' : '', l = this.list();
    const q = this.q();
    const open = kpi('open', 'Open requests', this.queue(), { error: e, value: (d) => d.open, sub: (d) => plural(d.services.length, 'document service', 'document services'), link: l.queue?.() ?? null });
    const released = kpi('released', 'Released', this.queue(), { error: e, value: (d) => d.released_in_range, sub: () => 'In range',
      change: q ? changeInWords(q.released_in_range, previous(a, 'queue', 'released_in_range'), { kind: 'count', words: w }) : null, link: l.queue?.('Released') ?? null });
    const mtr = kpi('mtr', 'Mark to Release', this.pickup(), { error: e, value: (d) => d.waiting, sub: (d) => (d.oldest[0] ? 'Longest waiting ' + waitDays(d.oldest[0].days_waiting) : undefined), link: l.pickup });
    const ready = !!q?.to_ready, tk = ready ? 'to_ready' : 'turnaround';
    const turn = kpi('turn', 'Median turnaround', this.queue(), { error: e, value: (d) => (d.to_ready ?? d.turnaround).n, link: l.queue?.(ready ? 'Mark to Release' : 'Released') ?? null });
    if (q && (turn.state === 'ok' || turn.state === 'partial')) {
      const t = q.to_ready ?? q.turnaround;
      turn.sub = (ready ? 'Request to Mark to Release' : 'Request to Released') + ' · n=' + t.n;
      if (t.n < MIN_N || t.median_working_days === null) turn.say = 'Too few cases to measure';
      else turn.value = medianWorkingDays(t.median_working_days);
      // v0.7: compare carries n, so the n ≥ 5 rule applies to both periods (§1.4).
      turn.change = turn.state === 'ok' && !turn.say ? changeInWords(t.median_working_days, previous(a, 'queue', tk + '.median_working_days'), { kind: 'median', unit: 'working days', words: w, n: [t.n, previous(a, 'queue', tk + '.n')] }) : null;
    }
    const within = kpi('within', 'Within published time', this.queue(), { error: e, value: (d) => (d.within_published_time && d.within_published_time.n ? Math.round((d.within_published_time.count / d.within_published_time.n) * 100) : null),
      format: (n) => n + '%', sub: (d) => servicesHave(d.services.filter((x) => x.target_working_days !== null).length, d.services.length, 'a published time'),
      nullAs: { state: 'not_recorded', sub: 'No published processing times entered' } });
    const withTime = q?.services.filter((x) => x.target_working_days !== null).length ?? 0;
    if (q && within.state === 'not_recorded' && withTime > 0) Object.assign(within, { state: 'ok', say: 'None to measure', sub: 'Nothing reached Mark to Release in this range for a service with a published time · ' + servicesHave(withTime, q.services.length, 'one') });
    const fees = kpi('fees', 'Fees collected', this.fees(), { error: e, value: (d) => d.net_centavos, format: (n) => pesoWhole(n), sub: () => 'Paid, net of refunds', chips: ['Test data'],
      change: figuresOf(this.fees()) ? changeInWords(figuresOf(this.fees())!.net_centavos, previous(a, 'fees', 'net_centavos'), { kind: 'peso', words: w }) : null, link: l.payments });
    return [open, released, mtr, turn, within, fees];
  });

  /** v0.7: the server's sentences when it sends them (they are also the export's); otherwise the page's own. */
  readonly summary = computed(() => serverSummary([this.r.data()]) ?? this.localSummary());
  private readonly localSummary = computed(() => {
    const q = this.q(), p = figuresOf(this.pickup());
    const qs = this.queueState(), ps = this.pickupState();
    const at = q ? [...q.stages].sort((x, y) => y.open - x.open)[0] : null;
    return summaryOf([
      sentence([qs], () => (q!.open === 0 ? 'No requests are open.' : plural(q!.open, 'request', 'requests') + ' ' + isAre(q!.open) + ' open' + (at && at.open ? '; ' + formatCount(at.open) + ' of them ' + isAre(at.open) + ' at ' + at.status + '.' : '.'))),
      sentence([qs], () => {
        const n = q!.released_in_range, t = q!.turnaround;
        if (n === 0) return 'No requests were released in this range.';
        if (t.n < MIN_N || t.median_working_days === null) return null;
        return plural(n, 'request', 'requests') + ' ' + wasWere(n) + ' released in this range, with a median of ' + days(t.median_working_days, 'working days') + ' from request to release.';
      }),
      sentence([ps], () => (p!.waiting === 0 ? 'No documents are waiting for pickup.' : plural(p!.waiting, 'document', 'documents') + ' ' + isAre(p!.waiting) + ' marked to release and waiting for pickup; the longest has waited ' + days(p!.oldest[0]?.days_waiting ?? 0) + '.')),
    ]);
  });
  readonly allTest = computed(() => this.r.data()?.test_data === true);

  protected readonly serviceRows = computed(() => {
    const rows = [...(this.q()?.services ?? [])].sort((a, b) => b.open - a.open || a.item.localeCompare(b.item));
    const shown = rows.slice(0, 7).map((s) => this.row(s));
    const rest = rows.slice(7);
    if (rest.length) shown.push({ key: '_rest', name: plural(rest.length, 'other service', 'other services'), open: formatCount(rest.reduce((n, s) => n + s.open, 0)), median: '', target: '', within: '', chip: '', chipTone: '', flags: formatCount(rest.reduce((n, s) => n + s.open_with_flags, 0)) });
    return shown;
  });
  private row(s: ServiceRowFigures) {
    const median = s.released_in_range === 0 ? 'None released' : s.released_in_range < MIN_N || s.median_working_days === null ? 'Too few cases to measure' : days(s.median_working_days, 'working days');
    // v0.7: a published time is measured to Mark to Release (ready), not to the release.
    const ready = s.ready_in_range ?? s.released_in_range, toReady = s.median_working_days_to_ready ?? s.median_working_days;
    const share = s.target_working_days !== null && s.within_target && s.within_target.n ? Math.round((s.within_target.count / s.within_target.n) * 100) : null;
    const measured = s.target_working_days !== null && toReady !== null && toReady !== undefined && ready >= MIN_N;
    return {
      key: s.service_key, name: s.item, open: formatCount(s.open), median, flags: formatCount(s.open_with_flags),
      target: s.target_working_days === null ? 'Not entered' : days(s.target_working_days, 'working days'),
      chip: measured ? (toReady! <= s.target_working_days! ? 'Within published time' : 'Over published time') : '',
      chipTone: measured ? (toReady! <= s.target_working_days! ? 'tone-green' : 'tone-rose') : '',
      within: share !== null ? share + '% within' : s.target_working_days !== null && s.within_target?.n === 0 ? 'None to measure' : 'Not measured',
    };
  }
  protected readonly pickupRows = computed(() => (figuresOf(this.pickup())?.oldest ?? []).slice(0, this.phone() ? 5 : 10));
  protected readonly pickupMore = computed(() => Math.max(0, (figuresOf(this.pickup())?.waiting ?? 0) - this.pickupRows().length));
  protected readonly trend = computed(() => {
    const t = this.q()?.filed_trend;
    if (!t) return null;
    const weekly = this.phone() && t.bucket === 'day' && daysIn(this.ctl.filters().from, this.ctl.filters().to) > 31;
    return weekly ? { bucket: 'week' as const, points: toWeeks(t.points) } : t;
  });
  protected readonly buckets = computed(() => releaseBuckets(this.q()?.turnaround.distribution_working_days ?? []));
  /** UX-20: desktop rows; a row whose every block is denied folds into one line. */
  protected readonly rows = computed(() => rowRuns([[this.queueState()], [this.serviceState(), this.pickupState()], [this.filedState(), this.releaseState()]]));
  /** UX-23 */
  protected readonly filedLine = computed(() => { const t = this.trend(); return t ? seriesLine(t.points, ['request filed', 'requests filed'], t.bucket) : ''; });
}
