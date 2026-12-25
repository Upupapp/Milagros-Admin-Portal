import { DokyuServiceState } from '../../core/dokyu-scope';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, canOpenSub } from '../../core/access';
import { seesAllItems } from '../../core/overview';
import {
  Kpi,
  changeInWords,
  daysIn,
  medianWorkingDays,
  rowRuns,
  rowBlock,
  seriesLine,
  kpi,
  figuresOf,
  formatCount,
  plural,
  toWeeks,
  endPoint,
} from '../../core/overview';
import { ServiceAnalyticsApi, ServiceRowFigures, days, releaseBuckets, waitDays } from '../../core/service-analytics-api';
/** UX-48: "1 service of 20 has one", "3 services of 20 have one". */
const servicesHave = (k: number, s: number, what: string) =>
  (k === 1 ? '1 service of ' + s + ' has ' : k + ' services of ' + s + ' have ') + what;
import { previous } from '../../core/sakuna-analytics-api';
import { TrendColumns } from '../live/sakuna-charts';
import { Heatmap, Histogram, Legend, LegendItem, RingGauge, dayShort } from './charts';
import { readableData, seriesOf, sparkPoints, weekAgoChange, withSpark } from '../../core/board-series';
import { Band, CLOSE_WORKING_DAYS, pickupBand, targetBand } from './bands';
import { SectionCard } from './section-cards';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';
import { StageStrip } from './stage-strip';
import { peso } from '../../core/money';

const MIN_N = 5;
const STAGE_ORDER = [
  'Submitted',
  'Pending Review',
  'Resubmitted',
  'Under Verification',
  'Waiting Requirements',
  'Under Review',
  'Approved',
  'Mark to Release',
];
const WORKING_DAYS = 'Working days, Monday to Friday.';

/**
 * Dokyu overview (DB-22, OVERVIEW-SPEC §7.3) from `service-analytics?kind=dokyu`. Each service is measured against
 * its own published processing time (Q-48 with Q-58: staff-entered working days); with none there is no chip and no
 * share. Fees are test payments (Q-20). No "Send reminder" action (Q-06).
 */
@Component({
  selector: 'app-dokyu-overview',
  imports: [OverviewFrame, OverviewBlock, TrendColumns, StageStrip, RingGauge, Legend, Histogram, Heatmap],
  template: `
    <app-overview-frame section="dokyu" [ctl]="ctl" [serverExport]="canExportFlag()" [kpis]="kpis()" [allTest]="allTest()" [sectionFilter]="serviceFilter()" [generated]="[r.data()?.generated_at]" [sections]="sections()">
      @if (rows()[0].show) {
      <app-overview-block heading="Where open requests are" subject="Request figures" [state]="queueState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Open requests now, by step" [aside]="queueAside()" [notes]="scopeNote()">
        @if (q(); as d) { <app-stage-strip [stages]="d.stages" /> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="How each document service is doing" span="two" subject="Service figures" [state]="serviceState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()"
        [caption]="workingDays" [emptyText]="svc.noneText(access.current()) || 'No requests for these services in this range.'">
        <span head><app-legend [items]="bandLegend" /></span>
        <div class="scroll-x fit" tabindex="0" role="region" aria-label="Document services table; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">How each document service is doing</caption>
          <thead><tr><th>Document service</th><th>Open</th><th>Median to release</th><th>Published time</th><th>Within published time</th><th>Waiting on papers</th></tr></thead>
          <tbody>@for (s of serviceRows(); track s.key) {
            <tr><td>{{ s.name }}@if (s.off) { <span class="pill plain tone-slate sw">Switched off</span> }</td><td data-label="Open"><span class="ob"><b>{{ s.open }}</b>@if (s.openPct !== null) { <span class="obt" aria-hidden="true"><span [style.width.%]="s.openPct"></span></span> }</span></td><td data-label="Median to release" [class.na]="!s.median">{{ s.median }}</td><td data-label="Published time" [class.na]="!s.target">{{ s.target }}</td>
              <td data-label="Within published time" [class.na]="!s.within && !s.band"><span class="wc">@if (s.share !== null) { <app-ring-gauge class="r16" [share]="s.share / 100" [tone]="s.band?.fill ?? 'var(--brand)'" [size]="18" [showText]="false" /> }<span>{{ s.within }}</span>@if (s.band; as b) { <span class="bw"><span class="dot" [style.background]="b.fill" aria-hidden="true"></span>{{ b.word }}</span> }</span></td><td data-label="Waiting on papers">{{ s.flags }}</td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>

      <app-overview-block heading="Ready for pickup, waiting for pickup" span="one" subject="Requests waiting for pickup" [state]="pickupState()" [source]="pickup()" [error]="r.error()" (retry)="r.retry()"
        caption="Longest waiting first · reference numbers only" emptyText="Nothing is waiting for pickup." [link]="pickupLink()" [bareEmpty]="true">
        @if (pk(); as p) { <p class="big"><b>{{ p.waiting }}</b> {{ p.waiting === 1 ? 'document' : 'documents' }}, longest waiting first</p> }
        <ul class="wl">@for (w of pickupRows(); track w.id) {
          <li><span class="who"><span class="ref">{{ w.reference_no }}</span><span class="muted">{{ w.type_name }} · {{ w.barangay }}</span></span><span [class]="'pill ' + band(w.days_waiting).pill" [attr.title]="band(w.days_waiting).word">{{ d(w.days_waiting, w.hours_waiting) }} waiting</span></li>
        }</ul>
        @if (pickupMore()) { <p class="muted">{{ pickupMore() }} more on Release & pickup.</p> }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <!-- GF-32 (D-4): the board's heatmap of the last six Monday weeks, whatever the dates above (v0.9 GF-21). -->
      <app-overview-block heading="Requests by day" span="one" subject="Request figures" [state]="heatState()" [source]="heatSrc() ?? queue()" [error]="r.error()" (retry)="r.retry()"
        [aside]="heat() ? 'Weeks starting Monday' : ''" [caption]="heat() ? 'Last 6 weeks; not filtered by the dates above' : ''" emptyText="No requests filed in the last 6 weeks.">
        @if (heat(); as h) {
          <app-heatmap name="Requests filed per day, the last 6 weeks" [rows]="h.rows" [cols]="h.cols" [cells]="h.cells" />
          <p class="muted">{{ h.line }}</p>
        } @else if (trend(); as t) {
          <app-trend-columns caption="Requests filed" [bucket]="t.bucket" [points]="t.points" />
          @if (filedLine()) { <p class="muted">{{ filedLine() }}</p> }
        }
      </app-overview-block>

      <app-overview-block heading="How long releases take" span="two" subject="Release figures" [state]="releaseState()" [source]="queue()" [error]="r.error()" (retry)="r.retry()" [caption]="workingDays"
        emptyText="Nothing was released in this range.">
        <span head><app-legend [items]="histLegend" /></span>
        @if (withinShare(); as w) { <p class="big"><b>{{ w.pct }}%</b> of {{ plural(w.n, 'release', 'releases') }} with a published time were within it</p> }
        @else { <p class="big"><b>{{ releasedN() }}</b> {{ releasedN() === 1 ? 'release' : 'releases' }} in this range, request to Released</p> }
        <!-- GF-32 (D-5, v0.9 GF-22): each bucket split within, over or without its own service's published time; one target line only with one service chosen. -->
        <app-histogram name="How long releases take, request to Released" [buckets]="histogram()" [tones]="histTones" [partNames]="['Within published time', 'Over published time', 'No published time']" [targetAfter]="target().after" [targetLabel]="target().label" />
        <p class="muted">Each bar is the releases that took that many working days, split by each request's own service's published time (measured to Ready for pickup).</p>
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }
    </app-overview-frame>
  `,
  styles: `:host { display: block; } /* UI review FE-14: figures only; the service names and references keep normal hyphens. */ td:not(:first-child) { font-variant-numeric: tabular-nums; } td .pill { margin-right: var(--s-1); } td .pill.sw { margin: 0 0 0 var(--s-1); } .ref { white-space: nowrap; } .rowfold { grid-column: 1 / -1; }
    .ob { display: flex; align-items: center; gap: var(--s-2); } .ob b { font-weight: 500; min-width: 2rem; } .obt { flex: 1; min-width: 3rem; max-width: 6rem; height: 6px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; } .obt span { display: block; height: 100%; border-radius: var(--r-pill); background: var(--brand-300); }
    .wc { display: inline-flex; align-items: center; flex-wrap: wrap; gap: var(--s-1) var(--s-2); } .bw { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--text); } .dot { width: 8px; height: 8px; border-radius: 50%; }
    .big { margin: 0; font-size: var(--fs-sm); color: var(--text); } .big b { font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); margin-right: var(--s-1); }
    .wl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; } .wl li { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); }
    .who { display: flex; flex-direction: column; min-width: 0; } .who .muted { font-size: var(--fs-xs); }
    @media (max-width: 480px) { td.na { display: none !important; } }`,
})
export class DokyuOverview {
  private readonly api = inject(ServiceAnalyticsApi);
  protected readonly access = inject(AccessService);
  /** DOKYU-TWO-SERVICES: switched-off services keep their figures here, marked as such. */
  protected readonly svc = inject(DokyuServiceState);
  protected readonly workingDays = WORKING_DAYS;
  /** Services seen in an unfiltered reply: the section filter lists the person's own services. */
  private readonly known = signal<{ value: string; label: string }[]>([]);
  readonly ctl = new OverviewController('dokyu', { apiSectionKey: 'service_key' });
  // QA2-04: a reply without the figures the page reads is the blocks' error state.
  readonly r = this.ctl.reader((q, s) => this.api.get('dokyu', q, s), {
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
    fees: { net_centavos: 'number' },
  });
  private readonly phone = phoneWidth();
  protected d = waitDays;

  constructor() {
    void this.svc.load();
    effect(() => {
      const d = this.q();
      if (d && !this.ctl.filters().section)
        untracked(() => this.known.set(d.services.map((s) => ({ value: s.service_key, label: s.item }))));
    });
  }
  readonly serviceFilter = computed<SectionFilter>(() => {
    const f = this.ctl.filters().section,
      opts = this.known();
    return {
      label: 'Document service',
      all: 'All document services',
      options: f && !opts.some((o) => o.value === f) ? [...opts, { value: f, label: f }] : opts,
    };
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
  readonly scopeNote = computed(() =>
    this.svc.noneText(this.access.current())
      ? [this.svc.noneText(this.access.current())]
      : seesAllItems(this.access.current(), 'dokyu')
        ? []
        : ['Covers the ' + plural(this.q()?.services.length ?? 0, 'document service', 'document services') + ' in your access.'],
  );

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
      queue: canOpenSub(me, 'dokyu', 'request-queue')
        ? (status?: string) => ({ path: '/dokyu/request-queue', query: status ? { ...base, status } : base })
        : null,
      pickup: canOpenSub(me, 'dokyu', 'release-and-pickup') ? { path: '/dokyu/release-and-pickup' } : null,
      payments: canOpenSub(me, 'payments', 'transactions')
        ? {
            path: '/payments/transactions',
            query: { from: f.from, to: f.to, status: 'paid', ...(f.barangay ? { barangay: f.barangay } : {}) },
          }
        : null,
    };
  });
  protected readonly pickupLink = computed(() =>
    this.list().pickup ? { label: 'Open Release & pickup', path: '/dokyu/release-and-pickup' } : null,
  );

  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(),
      a = this.r.data(),
      e = this.r.error() ? 'x' : '',
      l = this.list();
    const q = this.q();
    const open = kpi('open', 'Open requests', this.queue(), {
      error: e,
      value: (d) => d.open,
      sub: (d) => plural(d.services.length, 'document service', 'document services'),
      link: l.queue?.() ?? null,
    });
    const released = kpi('released', 'Released', this.queue(), {
      error: e,
      value: (d) => d.released_in_range,
      sub: () => 'In range',
      change: q ? changeInWords(q.released_in_range, previous(a, 'queue', 'released_in_range'), { kind: 'count', words: w }) : null,
      link: l.queue?.('Released') ?? null,
    });
    const mtr = kpi('mtr', 'Ready for pickup', this.pickup(), {
      error: e,
      value: (d) => d.waiting,
      sub: (d) => (d.oldest[0] ? 'Longest waiting ' + waitDays(d.oldest[0].days_waiting, d.oldest[0].hours_waiting) : undefined),
      link: l.pickup,
    });
    const ready = !!q?.to_ready,
      tk = ready ? 'to_ready' : 'turnaround';
    const turn = kpi('turn', 'Median turnaround', this.queue(), {
      error: e,
      value: (d) => (d.to_ready ?? d.turnaround).n,
      link: l.queue?.(ready ? 'Mark to Release' : 'Released') ?? null,
    });
    if (q && (turn.state === 'ok' || turn.state === 'partial')) {
      const t = q.to_ready ?? q.turnaround;
      // UI review FE-07 (3 Dec 2026): the count in words, not "n=".
      turn.sub =
        endPoint(t.basis, ready ? 'Request to Ready for pickup' : 'Request to Released') + ' · ' + plural(t.n, 'request', 'requests');
      if (t.n < MIN_N || t.median_working_days === null) turn.say = 'Too few cases to measure';
      else turn.value = medianWorkingDays(t.median_working_days);
      // v0.7: compare carries n, so the n ≥ 5 rule applies to both periods (§1.4).
      turn.change =
        turn.state === 'ok' && !turn.say
          ? changeInWords(t.median_working_days, previous(a, 'queue', tk + '.median_working_days'), {
              kind: 'median',
              unit: 'working days',
              words: w,
              n: [t.n, previous(a, 'queue', tk + '.n')],
            })
          : null;
    }
    const fees = kpi('fees', 'Fees collected', this.fees(), {
      error: e,
      value: (d) => d.net_centavos,
      format: (n) => peso(n),
      sub: () => 'Paid, net of refunds',
      chips: (figuresOf(this.fees()) as { authority?: string } | null)?.authority === 'test_payments' ? ['Test payments'] : [],
      change: figuresOf(this.fees())
        ? changeInWords(figuresOf(this.fees())!.net_centavos, previous(a, 'fees', 'net_centavos'), { kind: 'peso', words: w })
        : null,
      link: l.payments,
    });
    // GF-30: the board's D-k5 is "Waiting requirements"; the share within published time moves to the Document services card.
    const waitReq = kpi('waitreq', 'Waiting requirements', this.queue(), {
      error: e,
      value: (d) => d.services.reduce((n, x) => n + x.open_with_flags, 0),
      sub: () => 'Residents asked for missing papers',
      // A flagged request waits as Under Review, so that is the list it is in (D08).
      link: l.queue?.('Under Review') ?? null,
    });
    const s = seriesOf(a),
      live = (k: Kpi) => k.state === 'ok' || k.state === 'partial';
    if (live(open)) {
      withSpark(open, s, 'open');
      open.change ??= weekAgoChange(s, ['open'], q?.open);
    }
    if (live(released)) withSpark(released, s, 'released');
    if (live(mtr)) {
      withSpark(mtr, s, 'mark_to_release');
      mtr.change ??= weekAgoChange(s, ['mark_to_release'], figuresOf(this.pickup())?.waiting);
    }
    // The series is submitted to Released; drawn only when the card measures the same span.
    if (live(turn) && !turn.say && !ready) withSpark(turn, s, 'median_turnaround');
    if (live(waitReq)) {
      withSpark(waitReq, s, 'waiting_requirements');
      waitReq.change ??= weekAgoChange(
        s,
        ['waiting_requirements'],
        q?.services.reduce((n, x) => n + x.open_with_flags, 0),
      );
    }
    if (live(fees)) withSpark(fees, s, 'fees');
    return [open, released, mtr, turn, waitReq, fees];
  });

  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
  readonly allTest = computed(() => this.r.data()?.test_data === true);
  /** Q-56: the server's export permission on this reply, when it sends one. */
  readonly canExportFlag = computed(() => (this.r.data() as { can_export?: boolean } | null | undefined)?.can_export);

  protected readonly serviceRows = computed(() => {
    const rows = [...(this.q()?.services ?? [])].sort((a, b) => b.open - a.open || a.item.localeCompare(b.item));
    const shown = rows.slice(0, 7).map((s) => this.row(s));
    const rest = rows.slice(7);
    if (rest.length)
      shown.push({
        key: '_rest',
        name: plural(rest.length, 'other service', 'other services'),
        open: formatCount(rest.reduce((n, s) => n + s.open, 0)),
        median: '',
        target: '',
        within: '',
        chip: '',
        chipTone: '',
        off: false,
        band: null,
        share: null,
        openPct: null as number | null,
        flags: formatCount(rest.reduce((n, s) => n + s.open_with_flags, 0)),
      });
    return shown;
  });
  private row(s: ServiceRowFigures) {
    const median =
      s.released_in_range === 0
        ? 'None released'
        : s.released_in_range < MIN_N || s.median_working_days === null
          ? 'Too few cases to measure'
          : days(s.median_working_days, 'working days');
    // v0.7: a published time is measured to Mark to Release (ready), not to the release.
    const ready = s.ready_in_range ?? s.released_in_range,
      toReady = s.median_working_days_to_ready ?? s.median_working_days;
    const share =
      s.target_working_days !== null && s.within_target && s.within_target.n
        ? Math.round((s.within_target.count / s.within_target.n) * 100)
        : null;
    const measured = s.target_working_days !== null && toReady !== null && toReady !== undefined && ready >= MIN_N;
    return {
      key: s.service_key,
      name: s.item,
      off: (s as { switched_off?: boolean }).switched_off ?? this.svc.isOff({ kind: 'dokyu', service_key: s.service_key }),
      open: formatCount(s.open),
      median,
      flags: formatCount(s.open_with_flags),
      target: s.target_working_days === null ? 'Not entered' : days(s.target_working_days, 'working days'),
      chip: '',
      chipTone: '',
      // GF-07 (D-2, Q-69): the median to Mark to Release against the service's own published time: Within, Close or Over, word and colour.
      band: measured ? targetBand(toReady!, s.target_working_days!) : (null as Band | null),
      share,
      openPct: ((100 * s.open) / Math.max(1, ...(this.q()?.services ?? []).map((x) => x.open))) as number | null,
      within:
        share !== null
          ? share + '% within'
          : s.target_working_days !== null && s.within_target?.n === 0
            ? 'None to measure'
            : 'Not measured',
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
  /** D-5: the board's histogram from the stored distribution; the within/over split waits for GF-22, so every bar is one colour. */
  /** D-5: the stored split per bucket (v0.9); a reply without it keeps every release as "no published time", never guessed. */
  protected readonly histogram = computed(() => {
    const dist = (this.q()?.turnaround.distribution_working_days ?? []) as {
      working_days: string;
      count: number;
      within?: number;
      over?: number;
      no_target?: number;
    }[];
    const part = (k: string, f: 'within' | 'over' | 'no_target') =>
      dist
        .filter((d) => (k === '7+' ? d.working_days.endsWith('+') || Number(d.working_days) >= 7 : d.working_days === k))
        .reduce((n, d) => n + (f === 'no_target' ? (d.no_target ?? (d.within === undefined ? d.count : 0)) : (d[f] ?? 0)), 0);
    return this.buckets().map((b) => ({
      label: b.key === '0' ? 'Same day' : b.key === '7+' ? '7+ days' : b.key + (b.key === '1' ? ' day' : ' days'),
      within: part(b.key, 'within'),
      over: part(b.key, 'over'),
      none: part(b.key, 'no_target'),
    }));
  });
  protected readonly histTones: [string, string, string] = ['var(--brand)', 'var(--brand-200)', 'var(--slate)'];
  protected readonly histLegend: LegendItem[] = [
    { label: 'Within published time', tone: 'var(--brand)' },
    { label: 'Over', tone: 'var(--brand-200)' },
    { label: 'No published time', tone: 'var(--slate)' },
  ];
  protected readonly withinShare = computed(() => {
    const h = this.histogram(),
      w = h.reduce((n, b) => n + b.within, 0),
      o = h.reduce((n, b) => n + b.over, 0);
    return w + o ? { pct: Math.round((w / (w + o)) * 100), n: w + o } : null;
  });
  /** One target line, only with one service chosen and its published time inside the buckets drawn. */
  protected readonly target = computed(() => {
    const f = this.ctl.filters().section,
      s = f ? this.q()?.services.find((x) => x.service_key === f) : null,
      t = s?.target_working_days ?? null;
    return t !== null && t >= 0 && t < 7 ? { after: t, label: t + ' working-day published time' } : { after: -1, label: '' };
  });
  protected readonly plural = plural;
  /** D-4 */
  protected readonly heatSrc = computed(() => (seriesOf(this.r.data())?.filed_by_weekday_week ?? null) as never);
  protected readonly heat = computed(() => {
    const h = readableData(seriesOf(this.r.data())?.filed_by_weekday_week);
    if (!h) return null;
    const cells = h.weekdays.map((_, wd) => h.weeks.map((w) => w.days.find((d) => d.weekday === wd + 1)?.count ?? null));
    const all = h.weeks.flatMap((w) => w.days),
      sum = all.reduce((n, d) => n + (d.count ?? 0), 0);
    const top = all.reduce<{ date: string; count: number | null } | null>((m, d) => ((d.count ?? -1) > (m?.count ?? -1) ? d : m), null);
    return {
      rows: h.weekdays,
      cols: h.weeks.map((w) => dayShort(w.start)),
      cells,
      line:
        plural(sum, 'request', 'requests') +
        ' filed in the last 6 weeks' +
        (top && top.count ? '; the busiest day was ' + dayShort(top.date) + ' (' + top.count + ').' : '.'),
    };
  });
  readonly heatState = computed(() => {
    const src = seriesOf(this.r.data())?.filed_by_weekday_week;
    if (!src) return this.filedState();
    const h = this.heat();
    return src.status === 'denied'
      ? 'denied'
      : !h
        ? 'unavailable'
        : h.cells.flat().every((v) => !v)
          ? 'empty'
          : src.status === 'partial'
            ? 'partial'
            : 'ok';
  });
  protected readonly releasedN = computed(() => this.q()?.released_in_range ?? 0);
  protected readonly pk = computed(() => figuresOf(this.pickup()));
  /** D-3 (Q-68): the days-waiting pill bands. */
  protected band(days: number) {
    return pickupBand(days);
  }
  protected readonly bandLegend: LegendItem[] = [
    { label: 'Within', tone: 'var(--green)' },
    { label: 'Close (over by ' + CLOSE_WORKING_DAYS + ' working day or less)', tone: 'var(--gold)' },
    { label: 'Over', tone: 'var(--rose)' },
  ];
  /** The share within published time (Q-48), shown on the Document services card now that D-k5 is Waiting requirements. */
  private readonly withinTile = computed<Kpi>(() => {
    const e = this.r.error() ? 'x' : '',
      q = this.q();
    const within = kpi('within', 'Within published time', this.queue(), {
      error: e,
      value: (d) =>
        d.within_published_time && d.within_published_time.n
          ? Math.round((d.within_published_time.count / d.within_published_time.n) * 100)
          : null,
      format: (n) => n + '%',
      sub: (d) =>
        endPoint(d.within_published_time?.basis, 'Request to Ready for pickup') +
        ' · ' +
        servicesHave(d.services.filter((x) => x.target_working_days !== null).length, d.services.length, 'a published time'),
      nullAs: { state: 'not_recorded', sub: 'No published processing times entered' },
    });
    const withTime = q?.services.filter((x) => x.target_working_days !== null).length ?? 0;
    if (q && within.state === 'not_recorded' && withTime > 0)
      Object.assign(within, {
        state: 'ok',
        say: 'None to measure',
        sub:
          'Nothing reached Ready for pickup in this range for a service with a published time · ' +
          servicesHave(withTime, q.services.length, 'one'),
      });
    return within;
  });
  protected readonly queueAside = computed(() => {
    const q = this.q();
    return q ? formatCount(q.open) + ' open' : '';
  });
  // GF-03 (D-s1 to D-s3): the board's section cards, each only for a page the person can open.
  protected readonly sections = computed<SectionCard[]>(() => {
    const me = this.access.current(),
      q = this.q(),
      p = figuresOf(this.pickup()),
      out: SectionCard[] = [];
    if (canOpenSub(me, 'dokyu', 'request-queue')) {
      const st = q ? [...q.stages].sort((a, b) => STAGE_ORDER.indexOf(a.status) - STAGE_ORDER.indexOf(b.status)) : [];
      out.push({
        key: 'requests',
        title: 'Requests',
        icon: 'doc',
        path: '/dokyu/request-queue',
        value: q ? formatCount(q.open) : '',
        say: q ? '' : this.queueState() === 'denied' ? 'Not in your access' : '',
        sub: q ? 'Open across ' + plural(st.filter((x) => x.open > 0).length, 'stage', 'stages') : '',
        mini: q ? { kind: 'columns', values: st.map((x) => x.open) } : null,
      });
    }
    if (canOpenSub(me, 'dokyu', 'services-catalogue')) {
      const sv = q ? [...q.services].sort((a, b) => b.open - a.open) : [];
      const over = sv.map((x, i) => (this.row(x).band?.word === 'Over' ? i : -1)).filter((i) => i >= 0);
      const withTime = sv.filter((x) => x.target_working_days !== null).length;
      const wt = this.withinTile(),
        within =
          wt && (wt.state === 'ok' || wt.state === 'partial')
            ? wt.value
              ? wt.value + ' within their published time'
              : (wt.say ?? '')
            : '';
      out.push({
        key: 'services',
        title: 'Document services',
        icon: 'layout',
        path: '/dokyu/services-catalogue',
        value: q ? formatCount(sv.length) : '',
        sub: !q
          ? ''
          : !withTime
            ? 'No published times entered'
            : [within, over.length === 1 ? '1 service misses its published time' : over.length + ' services miss their published time']
                .filter(Boolean)
                .join(' · '),
        mini: q ? { kind: 'columns', values: sv.slice(0, 12).map((x) => x.open), highlight: over.filter((i) => i < 12) } : null,
      });
    }
    if (canOpenSub(me, 'dokyu', 'release-and-pickup')) {
      // GF-31 (D-s3): releases per day, from the released card's series.
      const rel = sparkPoints(seriesOf(this.r.data()), 'released');
      out.push({
        key: 'releases',
        title: 'Releases',
        icon: 'box',
        path: '/dokyu/release-and-pickup',
        value: p ? formatCount(p.waiting) : '',
        say: p ? '' : this.pickupState() === 'denied' ? 'Not in your access' : '',
        sub: p ? 'Ready for pickup' + (q ? ' · ' + formatCount(q.released_in_range) + ' released in this range' : '') : '',
        mini: rel ? { kind: 'spark', points: rel, tone: 'var(--brand)' } : null,
      });
    }
    return out;
  });
  /** UX-20: desktop rows; a row whose every block is denied folds into one line. */
  protected readonly rows = computed(() =>
    rowRuns([
      [rowBlock(this.queueState(), 'Where open requests are', this.queue())],
      [
        rowBlock(this.serviceState(), 'How each document service is doing', this.queue()),
        rowBlock(this.pickupState(), 'Ready for pickup, waiting', this.pickup()),
      ],
      [
        rowBlock(this.heatState(), 'Requests by day', this.heatSrc() ?? this.queue()),
        rowBlock(this.releaseState(), 'How long releases take', this.queue()),
      ],
    ]),
  );
  /** UX-23 */
  protected readonly filedLine = computed(() => {
    const t = this.trend();
    return t ? seriesLine(t.points, ['request filed', 'requests filed'], t.bucket) : '';
  });
}
