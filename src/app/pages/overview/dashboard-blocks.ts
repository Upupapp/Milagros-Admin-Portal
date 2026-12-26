import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { BlockState, Source, deniedSource, formatCount, plural, shiftDay, stateOf } from '../../core/overview';
import { ServiceAnalytics, ServiceAnalyticsApi, waitDays } from '../../core/service-analytics-api';
const upper = (t: string) => t[0].toUpperCase() + t.slice(1);
import { AutoRefresh } from '../live/live-refresh';
import { LabelBars, LegendItem, LineChart, LineSeries, Legend } from './charts';
import { StaffWorkItem, StaffWorkQueue, workDestination } from '../live/work-queue';
import { staffTotal, workStatus } from '../../core/work-items';
import { OverviewBlock } from './overview-block';
import { statusText, TONE_FILL, toneOf } from '../../core/status';
import { weekday } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';

const validQueue = (q: unknown): q is StaffWorkQueue =>
  !!q && typeof q === 'object' && typeof (q as StaffWorkQueue).total === 'number' && Array.isArray((q as StaffWorkQueue).items);
const waited = (iso: string) => {
  const d = (Date.now() - Date.parse(iso)) / 86_400_000;
  return Number.isFinite(d) ? upper(waitDays(d, d * 24)) : 'Not recorded';
};

/**
 * "Needs action" on the Dashboard (DB-42, OVERVIEW-SPEC §7.6 block 4): the five oldest records in the person's own
 * work queue, above the charts. Reads `/staff/work-queue` (the same as My work queue) and re-reads quietly.
 */
@Component({
  selector: 'app-needs-action',
  imports: [OverviewBlock, RouterLink],
  template: `
    <app-overview-block heading="Needs action" subject="Work queue items" [state]="state()" [error]="error()" (retry)="load(false)" [wide]="true"
      [caption]="caption()" emptyText="Nothing is waiting on an action available to you." [link]="{ label: 'Open my work queue', path: '/dashboard/my-work-queue' }">
      <div class="scroll-x fit tight" tabindex="0" role="region" aria-label="Needs action table; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Needs action</caption>
        <thead><tr><th>Record</th><th>Barangay</th><th>Waiting</th><th>Status</th></tr></thead>
        <tbody>@for (i of rows(); track i.kind + ':' + i.id) {
          <tr><td>@if (dest(i); as d) { <a [routerLink]="d.commands" [queryParams]="d.query ?? null">{{ i.title }} · {{ i.ref }}</a> } @else { {{ i.title }} · {{ i.ref }} }</td>
            <td data-label="Barangay">{{ i.barangay || 'Not recorded' }}</td><td data-label="Waiting">{{ wait(i.since) }}</td><td data-label="Status"><span [class]="'pill tone-' + tone(status(i))">{{ statusText(status(i)) }}</span></td></tr>
        }</tbody>
      </table></div>
    </app-overview-block>
  `,
  // Owner (10 Dec 2026): as tall as the card beside it (Request pipeline), with Open my work queue at the foot.
  styles: `:host { display: flex; flex-direction: column; min-width: 0; } :host > app-overview-block { flex: 1; display: grid; }`,
})
export class NeedsAction {
  protected readonly statusText = statusText;
  private readonly api = inject(ApiClient);
  readonly queue = signal<StaffWorkQueue | null>(null);
  readonly error = signal<unknown>(null);
  private readonly loaded = signal(false);
  protected readonly wait = waited;
  protected readonly tone = toneOf;
  /** UI review FE-05: incident phases in the words Sakuna shows ("Validated", not "validated"). */
  protected readonly status = workStatus;
  protected readonly dest = (i: StaffWorkItem) => workDestination(i);
  readonly state = computed<BlockState>(() => {
    if (this.error()) return this.error() instanceof ApiError && (this.error() as ApiError).status === 403 ? 'denied' : 'error';
    if (!this.loaded()) return 'loading';
    return staffTotal(this.queue()!) === 0 ? 'empty' : 'ok';
  });
  readonly caption = computed(() => (this.queue() ? formatCount(staffTotal(this.queue()!)) + ' for me · oldest first' : 'Oldest first'));
  /** The five oldest that wait for staff: a request that waits for the resident needs nothing from them (dash-16). */
  readonly rows = computed(() => (this.queue()?.items ?? []).filter((i) => i.waiting_for !== 'resident').slice(0, 5));
  private readonly refresher = new AutoRefresh(() => this.load(true));
  constructor() {
    void this.load(false);
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => this.refresher.stop());
  }
  async load(quiet: boolean): Promise<boolean> {
    if (!quiet) {
      // "Try again" shows that it is reading, also when it fails once more.
      this.loaded.set(false);
      this.error.set(null);
    }
    try {
      const q = await this.api.get<unknown>('/staff/work-queue', { query: { limit: 100 } });
      if (!validQueue(q)) throw new Error('The work queue reply was not in the expected form.');
      this.queue.set(q);
      this.error.set(null);
      this.loaded.set(true);
      return true;
    } catch (e) {
      if (!quiet || !this.queue()) {
        this.error.set(e);
        this.queue.set(null);
      }
      return false;
    }
  }
}

const PIPELINE = [
  'Submitted',
  'Pending Review',
  'Resubmitted',
  'Under Verification',
  'Waiting Requirements',
  'Under Review',
  'Approved',
  'Mark to Release',
];
type Kind = 'dokyu' | 'tulong';

/**
 * The Dashboard's request charts (DB-42 blocks 5 and 7, GF-04 M-1 and M-3): requests filed per day this week as the
 * board's two lines (Dokyu `--brand` with its area, Tulong `--gold-600`, one scale, never added), and the current
 * pipeline by stored status in the status colours, with "Released this week" as the last bar, as the board draws it.
 * From service-analytics, only for the kinds the person can open; each kind keeps its own state.
 */
const WEEKDAY = (d: string) => weekday(d.slice(0, 10));
@Component({
  selector: 'app-request-charts',
  imports: [OverviewBlock, LineChart, LabelBars, Legend],
  template: `
    <app-overview-block heading="Requests this week" span="two" subject="Request figures" [state]="state()" [source]="src()" [error]="err()" (retry)="load(false)" [notes]="notes()"
      caption="Filed per day, the last 7 days" emptyText="No requests filed this week.">
      @if (series(); as s) { <span head><app-legend [items]="legend()" /></span> }
      @if (series(); as s) {
        <app-line-chart name="Requests filed per day, the last 7 days" [series]="lines()" [labels]="weekdays()" [height]="250" />
        <p class="muted">{{ weekLine() }}</p>
      }
    </app-overview-block>
    <!-- Kim's Merged board: Open work and Needs action sit between the two request charts (its row order). -->
    <ng-content select="[between]" />
    <app-overview-block heading="Request pipeline" [aside]="title()" [span]="alone() ? 'full' : 'one'" subject="Request figures" [state]="state()" [source]="src()" [error]="err()" (retry)="load(false)" [notes]="notes()"
      caption="Open now, by step; then the requests released this week" emptyText="No requests are open.">
      <app-label-bars name="Request pipeline" [rows]="pipelineBars()" [height]="10" [spread]="true" />
    </app-overview-block>
  `,
  styles: `:host { display: contents; }`,
})
export class RequestCharts {
  /** Nothing sits beside the pipeline (someone without a work queue): it takes the whole row. */
  readonly alone = input(false);
  private readonly api = inject(ServiceAnalyticsApi);
  private readonly access = inject(AccessService);
  readonly replies = signal<Partial<Record<Kind, ServiceAnalytics>>>({});
  readonly errors = signal<Partial<Record<Kind, unknown>>>({});
  readonly kinds = computed<Kind[]>(() => {
    const me = this.access.current();
    return [canOpenSub(me, 'dokyu', 'request-queue') ? 'dokyu' : null, canOpenSub(me, 'tulong', 'applications') ? 'tulong' : null].filter(
      (k): k is Kind => !!k,
    );
  });
  readonly title = computed(() =>
    this.kinds()
      .map((k) => (k === 'dokyu' ? 'Dokyu' : 'Tulong'))
      .join(' and '),
  );
  private srcOf(k: Kind): Source<ServiceAnalytics['queue']['data'] & object> | null {
    const r = this.replies()[k];
    if (r) return r.queue as never;
    const e = this.errors()[k];
    return e instanceof ApiError && e.status === 403 ? deniedSource(e.code) : null;
  }
  private stateOfKind(k: Kind): BlockState {
    return stateOf(this.srcOf(k), { error: this.errors()[k] && !this.srcOf(k) ? 'x' : '' });
  }
  readonly src = computed(
    () =>
      this.kinds()
        .map((k) => this.srcOf(k))
        .find((s) => !!s) ?? null,
  );
  readonly err = computed(() =>
    this.kinds()
      .map((k) => this.errors()[k])
      .find((e) => !!e),
  );
  readonly state = computed<BlockState>(() => {
    const s = this.kinds().map((k) => this.stateOfKind(k));
    if (s.includes('loading')) return 'loading';
    const readable = this.kinds().filter((k) => ['ok', 'empty', 'partial'].includes(this.stateOfKind(k)));
    if (!readable.length) return s.includes('error') ? 'error' : s.every((x) => x === 'denied') ? 'denied' : 'unavailable';
    return readable.some((k) => this.stateOfKind(k) === 'partial') ? 'partial' : 'ok';
  });
  readonly notes = computed(() =>
    this.kinds()
      .filter((k) => !['ok', 'empty', 'partial', 'loading'].includes(this.stateOfKind(k)))
      .map(
        (k) =>
          (k === 'dokyu' ? 'Dokyu requests' : 'Tulong applications') +
          (this.stateOfKind(k) === 'denied' ? ' are not in your access.' : ' could not be read.'),
      ),
  );
  private q(k: Kind) {
    const s = this.srcOf(k);
    return s && (s.status === 'available' || s.status === 'partial') ? s.data : null;
  }
  readonly series = computed(() => {
    const d = this.q('dokyu'),
      t = this.q('tulong');
    if (!d && !t) return null;
    if (d && t) return { a: d.filed_trend.points, b: t.filed_trend.points, names: ['Dokyu', 'Tulong'] };
    return { a: (d ?? t)!.filed_trend.points, b: null, names: [d ? 'Dokyu requests' : 'Tulong applications'] };
  });
  /** UX-23: "Dokyu {a} and Tulong {b} filed in the last 7 days." */
  readonly weekLine = computed(() => {
    const sum = (k: Kind) => (this.q(k)?.filed_trend.points ?? []).reduce((n, p) => n + p.count, 0);
    const d = this.q('dokyu'),
      t = this.q('tulong');
    if (d && t) return 'Dokyu ' + formatCount(sum('dokyu')) + ' and Tulong ' + formatCount(sum('tulong')) + ' filed in the last 7 days.';
    if (d) return kindNoun('dokyu', sum('dokyu')) + ' filed in the last 7 days.';
    if (t) return kindNoun('tulong', sum('tulong')) + ' filed in the last 7 days.';
    return '';
  });
  readonly lines = computed<LineSeries[]>(() => {
    const d = this.q('dokyu'),
      t = this.q('tulong'),
      out: LineSeries[] = [];
    if (d)
      out.push({
        name: 'Dokyu',
        tone: 'var(--brand)',
        values: d.filed_trend.points.map((p) => p.count),
        area: 'var(--brand-100)',
        areaOpacity: 0.6,
      });
    if (t) out.push({ name: 'Tulong', tone: 'var(--gold-600)', values: t.filed_trend.points.map((p) => p.count) });
    return out;
  });
  readonly legend = computed<LegendItem[]>(() => this.lines().map((l) => ({ label: l.name, tone: l.tone, kind: 'line' })));
  readonly weekdays = computed(() => ((this.q('dokyu') ?? this.q('tulong'))?.filed_trend.points ?? []).map((p) => WEEKDAY(p.start)));
  /** M-3: the open statuses in workflow order, then "Released this week" as the last bar (`--brand`), one scale. */
  readonly pipelineBars = computed(() => {
    const rows = this.pipeline().map((r) => ({ ...r, tone: TONE_FILL[toneOf(r.key)] }));
    const readable = this.kinds()
      .map((k) => this.q(k))
      .filter((x) => !!x);
    return readable.length
      ? [
          ...rows,
          {
            key: '_released',
            label: 'Released this week',
            value: readable.reduce((n, x) => n + x!.released_in_range, 0),
            tone: 'var(--brand)',
          },
        ]
      : rows;
  });
  readonly pipeline = computed(() => {
    const sum: Record<string, number> = {};
    for (const k of this.kinds())
      for (const [s, n] of Object.entries(this.q(k)?.by_status ?? {})) if (PIPELINE.includes(s)) sum[s] = (sum[s] ?? 0) + n;
    return PIPELINE.filter((s) => s in sum).map((s) => ({ key: s, label: statusText(s), value: sum[s] }));
  });
  readonly released = computed(() => {
    const readable = this.kinds()
      .map((k) => this.q(k))
      .filter((x) => !!x);
    return readable.length ? formatCount(readable.reduce((n, x) => n + x!.released_in_range, 0)) : 'Not available';
  });
  private readonly refresher = new AutoRefresh(() => this.load(true));
  private readonly serverClock = inject(ServerClock);
  constructor() {
    effect(() => {
      this.kinds();
      untracked(() => void this.load(false));
    });
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => this.refresher.stop());
  }
  async load(quiet: boolean): Promise<boolean> {
    if (!quiet) this.errors.set({}); // "Try again" shows that it is reading, also when it fails once more
    const to = this.serverClock.today(),
      from = shiftDay(to, -6);
    const out = await Promise.all(
      this.kinds().map(async (k) => {
        try {
          const r = await this.api.get(k, { from, to });
          return [k, r, null] as const;
        } catch (e) {
          return [k, null, e] as const;
        }
      }),
    );
    const replies: Partial<Record<Kind, ServiceAnalytics>> = quiet ? { ...this.replies() } : {};
    const errors: Partial<Record<Kind, unknown>> = {};
    let ok = true;
    for (const [k, r, e] of out) {
      if (r && r.queue) replies[k] = r;
      else {
        ok = false;
        if (!quiet || !replies[k]) {
          delete replies[k];
          errors[k] = e ?? new Error(describeError(e));
        }
      }
    }
    this.replies.set(replies);
    this.errors.set(errors);
    return ok;
  }
}

/** "Released this week" etc. need words for a kind. */
const kindNoun = (k: Kind, n: number) => plural(n, k === 'dokyu' ? 'request' : 'application', k === 'dokyu' ? 'requests' : 'applications');
