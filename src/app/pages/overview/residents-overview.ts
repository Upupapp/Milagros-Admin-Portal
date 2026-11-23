import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Shape, serverSummary } from '../../core/overview';
import { AccessService, canOpenSub } from '../../core/access';
import { manilaDate } from '../../core/residents-api';
import {
  Kpi,
  changeInWords,
  daysIn,
  medianDays,
  rowRuns,
  rowBlock,
  seriesLine,
  kpi,
  figuresOf,
  formatCount,
  plural,
  toWeeks,
} from '../../core/overview';
import { PeopleAnalyticsApi } from '../../core/people-analytics-api';
import { QueueRow, ResidentsApi } from '../../core/residents-api';
import { toneOf } from '../../core/ui';
import { RouterLink } from '@angular/router';
import { previous } from '../../core/sakuna-analytics-api';
import { waitDays } from '../../core/service-analytics-api';
import { seriesOf, weekAgoChange, withSpark } from '../../core/board-series';
import {
  Funnel,
  LabelBars,
  Legend,
  LegendItem,
  LineChart,
  LineSeries,
  Lollipop,
  Pyramid,
  PyramidCell,
  Segment,
  SegmentBar,
  dayShort,
} from './charts';
import { verifyBand } from './bands';
import { SectionCard } from './section-cards';
import { Cell } from '../../core/people-analytics-api';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame } from './overview-frame';

const MIN_N = 5;
const AGE_BANDS: Record<string, string> = {
  under_1_day: 'Under 1 day',
  '1_to_2_days': '1 to 2 days',
  '3_to_6_days': '3 to 6 days',
  '7_days_or_more': '7 days or more',
};
const CHANNEL_WORDS: Record<string, string> = { app: 'App', walk_in: 'Walk-in', outreach: 'Outreach', not_recorded: 'Not recorded' };
const SUPPRESSION =
  "Counts are protected barangay by barangay so no one can be singled out; a figure that can't be shown exactly appears as a range, such as 12–20.";

/**
 * Residents overview (DB-31, OVERVIEW-SPEC §7.4) from `resident-analytics`. "Registered residents · N" and counts per
 * barangay only: no population, census or per-100 figure (Q-52). Digital IDs claimed and the registration channel are
 * recorded from a start date (Q-53) and read "Recorded since …"; older records are "Not recorded", never guessed.
 * Age × sex is suppressed on the server (Q-17) and shown as sent.
 */
@Component({
  selector: 'app-residents-overview',
  imports: [OverviewFrame, OverviewBlock, RouterLink, LineChart, Legend, Funnel, SegmentBar, LabelBars, Pyramid, Lollipop],
  template: `
    <app-overview-frame section="residents" [ctl]="ctl" [serverExport]="canExportFlag()" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [generated]="[r.data()?.generated_at]" [sections]="sections()">
      @if (rows()[0].show) {
      <app-overview-block heading="Registered residents over time" span="two" subject="Registration figures" [state]="growthState()" [source]="reg()" [error]="r.error()" (retry)="r.retry()"
        caption="Resident accounts in your access at the end of each {{ trend()?.bucket ?? 'week' }}" emptyText="No one registered in this range.">
        @if (trend()) { <span head><app-legend [items]="regLegend" /></span> }
        @if (trend(); as t) {
          <app-line-chart name="Registered residents over time" [series]="regSeries()" [labels]="regLabels()" [zero]="false" [height]="230" [bucket]="t.bucket === 'week' ? 'Week from' : 'Day'" />
          @if (growthLine()) { <p class="muted">{{ growthLine() }}</p> }
        }
      </app-overview-block>

      <app-overview-block heading="From sign-up to Digital ID" subject="Funnel figures" [state]="funnelState()" [source]="fun()" [error]="r.error()" (retry)="r.retry()" span="one"
        caption="Accounts created in this range, followed through each step">
        <app-funnel name="From sign-up to Digital ID" [steps]="funnelSteps()" />
        @if (claimNote()) { <p class="muted">{{ claimNote() }}</p> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="Registered residents by barangay" span="one" subject="Barangay figures" [state]="barangayState()" [source]="reg()" [error]="r.error()" (retry)="r.retry()" aside="Counts only"
        caption="Registered residents in your barangays, biggest first" emptyText="No registered residents in your barangays.">
        @if (barangayRows().length === 1) {
          <p class="line"><b>{{ ctl.choices().fixed ? 'Your barangay' : 'Barangay' }}: {{ barangayRows()[0].label }}</b> · {{ plural(barangayRows()[0].value, 'registered resident', 'registered residents') }}</p>
        } @else {
          <app-lollipop name="Registered residents by barangay" unit="Registered residents" [rows]="barangayWith()" />
          @if (barangayZero()) { <p class="muted">{{ barangayZero() }} {{ barangayZero() === 1 ? 'barangay' : 'barangays' }}: none</p> }
          <p class="muted">Registered residents in each barangay, biggest first; counts only.</p>
        }
      </app-overview-block>

      <app-overview-block heading="Waiting for verification" span="two" subject="Residents waiting for verification" [state]="verState()" [source]="ver()" [error]="r.error()" (retry)="r.retry()"
        caption="Pending Review and Resubmitted now, by how long they have waited" emptyText="No one is waiting for verification." [link]="queueLink()">
        @if (v(); as d) {
          <p class="big"><b>{{ formatCount(d.waiting) }}</b> {{ d.waiting === 1 ? 'resident' : 'residents' }}@if (d.oldest_waiting_days !== null) {, oldest waiting {{ wait(d.oldest_waiting_days) }}}</p>
          <!-- GF-10, GF-31 (R-4): age tiles over one stacked bar in the board's bands (Today / 1 day / 2 days or more, Q-68). -->
          <ul class="ages">@for (a of ageParts(); track a.label) { <li [style.--t]="a.tone"><b>{{ formatCount(a.value) }}</b><span>{{ a.label }}</span></li> }</ul>
          <app-segment-bar name="Waiting for verification, by how long" [segments]="ageParts()" [height]="24" [inside]="true" />
          <p class="line">@for (s of statusRows(); track s.key; let last = $last) { <b>{{ s.label }}</b> {{ s.value }}{{ last ? '' : ' · ' }} }</p>
          @if (oldest().length) {
            <ul class="wl" aria-label="Oldest waiting verifications">@for (o of oldest(); track o.id) {
              <li><span class="who"><a class="ref" [routerLink]="['/residents/verification', o.id]">{{ o.resident_no }}</a><span class="muted">{{ o.barangay }}</span></span>
                <span class="tags"><span [class]="'pill tone-' + tone(o.status)">{{ o.status }}</span><span [class]="'pill plain ' + vband(o.waiting_days).pill" [attr.title]="vband(o.waiting_days).word">{{ wait(o.waiting_days) }}</span></span></li>
            }</ul>
          }
        }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <app-overview-block heading="Who is on the app" subject="Age and sex figures" [state]="demoState()" [source]="demo()" [error]="r.error()" (retry)="r.retry()" [caption]="table()?.hidden_table ? '' : suppression">
        @if (pyr()) { <span head><app-legend [items]="pyrLegend" /></span> }
        @if (table()?.hidden_table) {
          <p class="line" role="status">{{ hiddenSentence() }}</p>
          <p class="muted">Registered residents: {{ formatCount(table()!.total) }}.</p>
        } @else if (pyr(); as py) {
          <!-- GF-09 (R-5): the board's pyramid; a protected cell is solid to its minimum with a light extension to its maximum, labelled as the server sends it. -->
          <app-pyramid name="Registered residents by age and sex" [bands]="py.bands" [left]="py.left" [right]="py.right" />
          @if (py.others) { <p class="muted">{{ py.others }}</p> }
          <details><summary class="muted">Show as a table</summary>
          @if (table(); as t) {
          <div class="scroll-x" tabindex="0" role="region" aria-label="Age and sex table; scroll sideways for every column"><table class="age"><caption class="sr-only">Registered residents by age and sex</caption>
            <thead><tr><th>Age</th>@for (c of t.columns; track c; let j = $index) { @if (keep()[j]) { <th>{{ colWord(c) }}</th> } }<th>All</th></tr></thead>
            <tbody>
              @for (row of t.rows; track row; let i = $index) {
                <tr><td>{{ band(row) }}</td>@for (c of t.columns; track c; let j = $index) { @if (keep()[j]) { <td class="num">{{ t.cells[i][j].display }}</td> } }<td class="num">{{ t.row_totals[i].display }}</td></tr>
              }
              <tr><td><b>All ages</b></td>@for (c of t.columns; track c; let j = $index) { @if (keep()[j]) { <td class="num">{{ t.column_totals[j].display }}</td> } }<td><b>{{ formatCount(t.total) }}</b></td></tr>
            </tbody>
          </table></div>
          }
          </details>
          @if (droppedLine()) { <p class="muted">{{ droppedLine() }}</p> }
          <p class="muted">Age today, in Manila, of registered residents.</p>
        }
      </app-overview-block>

      <app-overview-block heading="How residents registered" subject="Channel figures" [state]="channelState()" [source]="chan()" [error]="r.error()" (retry)="r.retry()"
        [caption]="channelCaption()" emptyText="No registrations in this range.">
        <!-- GF-10 (R-6): the board's rows with a share bar, in the stored words (UX-42); the two kinds of record are never added. -->
        @for (g of channelGroups(); track g.key) {
          @if (g.missing) { <p class="line"><b>{{ g.caption }}:</b> {{ g.missing }}</p> }
          @else { <h3 class="cap">{{ g.caption }}</h3><app-label-bars [name]="g.caption" [rows]="g.bars" [of]="g.total" /> }
        }
        <!-- QA5-04 (R-6 part two, v0.9 GF-25): what was added in the range, one stacked bar per kind of record, never summed (UX-42). -->
        @if (added().length) {
          <h3 class="cap">Added in this range</h3>
          @for (g of added(); track g.key) {
            <div class="added"><span class="muted">{{ g.caption }}</span>
              @if (g.missing) { <span class="line">{{ g.missing }}</span> } @else {
                <app-segment-bar [name]="'Added in this range, ' + g.caption" [segments]="g.parts" [height]="10" />
                <app-legend [items]="g.legend" />
              }
            </div>
          }
        }
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } td { font-variant-numeric: tabular-nums; } .rowfold { grid-column: 1 / -1; } table.age td:not(:first-child), table.age th:not(:first-child) { text-align: right; } td.num { white-space: nowrap; }
    .line { font-size: var(--fs-sm); color: var(--text); } .line b { font-weight: 500; color: var(--ink); }
    .ref { white-space: nowrap; } .funnel { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }
    .funnel li { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); }
    .funnel .lab { font-size: var(--fs-sm); } .funnel b { font-size: var(--fs-2xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .funnel .st0 { background: var(--brand-800); color: var(--white); } .funnel .st1 { background: var(--brand-700); color: var(--white); } .funnel .st2 { background: var(--brand); color: var(--white); }
    .funnel .st0 .muted, .funnel .st1 .muted, .funnel .st2 .muted { color: var(--brand-100); }
    .funnel .st3 { background: var(--brand-300); color: var(--ink); } .funnel .st4 { background: var(--brand-200); color: var(--ink); } .funnel .st3 .muted, .funnel .st4 .muted { color: var(--text); }
    .big { margin: 0; font-size: var(--fs-sm); color: var(--text); } .big b { font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); margin-right: var(--s-1); }
    .ages { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 6rem), 1fr)); gap: var(--s-2); }
    .ages li { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); border-left: 4px solid var(--t); font-size: var(--fs-xs); color: var(--text); }
    .ages b { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }
    .wl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; } .wl li { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); }
    .who { display: flex; flex-direction: column; min-width: 0; } .who .muted { font-size: var(--fs-xs); } .tags { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-1); }
    .cap { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .added { display: flex; flex-direction: column; gap: var(--s-1); } .added .muted { font-size: var(--fs-xs); }
    details > summary { min-height: var(--ctl-sm); display: list-item; line-height: var(--ctl-sm); cursor: pointer; }
  `,
})
export class ResidentsOverview {
  private readonly api = inject(PeopleAnalyticsApi);
  private readonly queueApi = inject(ResidentsApi);
  protected readonly tone = toneOf;
  protected readonly wait = waitDays;
  /** QA2-24: the oldest waiting verifications, oldest first, from the queue the block links to. */
  protected readonly oldest = signal<QueueRow[]>([]);
  private readonly access = inject(AccessService);
  protected readonly plural = plural;
  protected readonly formatCount = formatCount;
  protected readonly suppression = SUPPRESSION;
  readonly ctl = new OverviewController('residents');
  // QA2-04: a reply without the figures the page reads is the blocks' error state.
  readonly r = this.ctl.reader(
    (q, s) => this.api.residents(q, s),
    (d) => ({
      registrations: { registered: 'number', registered_in_range: 'number', by_barangay: 'array', 'by_week.points': 'array' },
      verification: {
        waiting: 'number',
        by_status: 'object',
        waiting_by_age: 'array',
        verified_in_range: 'number',
        'time_to_verify.n': 'number',
      },
      funnel: { signed_up: 'number', submitted_verification: 'number', verified: 'number' },
      digital_id: { issued: 'number', claimed: 'number?', not_recorded: 'number', recorded_since: 'string?' },
      channels: { 'resident_accounts.app': 'number', groups: 'array', recorded_since: 'string?' },
      demographics: (d as { demographics?: { data?: { age_by_sex?: { hidden_table?: boolean } } } }).demographics?.data?.age_by_sex
        ?.hidden_table
        ? ({ 'age_by_sex.total': 'number' } as Shape)
        : ({
            'age_by_sex.rows': 'array',
            'age_by_sex.columns': 'array',
            'age_by_sex.cells': 'array',
            'age_by_sex.row_totals': 'array',
            'age_by_sex.column_totals': 'array',
            'age_by_sex.total': 'number',
          } as Shape),
    }),
  );
  private readonly phone = phoneWidth();

  readonly reg = computed(() => sourceFrom(this.r, (d) => d.registrations));
  readonly ver = computed(() => sourceFrom(this.r, (d) => d.verification));
  readonly fun = computed(() => sourceFrom(this.r, (d) => d.funnel));
  readonly ids = computed(() => sourceFrom(this.r, (d) => d.digital_id));
  readonly chan = computed(() => sourceFrom(this.r, (d) => d.channels));
  readonly demo = computed(() => sourceFrom(this.r, (d) => d.demographics));
  protected readonly v = computed(() => figuresOf(this.ver()));
  readonly verState = computed(() => stateFrom(this.r, this.ver(), (d) => d.waiting === 0));
  readonly growthState = computed(() => stateFrom(this.r, this.reg(), (d) => d.registered_in_range === 0));
  readonly barangayState = computed(() => stateFrom(this.r, this.reg(), (d) => !d.by_barangay.some((b) => b.registered > 0)));
  readonly funnelState = computed(() => stateFrom(this.r, this.fun()));
  readonly channelState = computed(() => {
    const s = stateFrom(this.r, this.chan(), (d) => d.groups.every((g) => g.rows.every((r) => r.count === 0)));
    // v0.8: partial only because the staff list is past its bound: that list says so and is not drawn, and the App count is
    // exact, so nothing shown is a lower bound.
    const c = this.chan(),
      why = figuresOf(c)?.staff_entered_people.reason;
    return s === 'partial' && why && (c?.reasons ?? []).every((r) => r === why) ? 'ok' : s;
  });
  readonly demoState = computed(() => stateFrom(this.r, this.demo()));

  private readonly links = computed(() => {
    const me = this.access.current(),
      f = this.ctl.filters();
    const q: Record<string, string> = { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}) };
    return {
      registry: canOpenSub(me, 'residents', 'resident-registry')
        ? { path: '/residents/resident-registry', query: (f.barangay ? { barangay: f.barangay } : {}) as Record<string, string> }
        : null,
      queue: canOpenSub(me, 'residents', 'verification-queue')
        ? { path: '/residents/verification-queue', query: (f.barangay ? { barangay: f.barangay } : {}) as Record<string, string> }
        : null,
      verified: canOpenSub(me, 'residents', 'verification-queue')
        ? { path: '/residents/verification-queue', query: { ...q, status: 'Approved' } }
        : null,
      ids: canOpenSub(me, 'digital-id', 'resident-ids') ? { path: '/digital-id/resident-ids' } : null,
    };
  });
  protected readonly queueLink = computed(() =>
    this.links().queue ? { label: 'Open the verification queue', ...this.links().queue! } : null,
  );

  readonly kpis = computed<Kpi[]>(() => {
    const a = this.r.data(),
      w = this.ctl.words(),
      e = this.r.error() ? 'x' : '',
      l = this.links(),
      v = this.v();
    const registered = kpi('registered', 'Registered residents', this.reg(), {
      error: e,
      value: (d) => d.registered,
      sub: () => 'Resident accounts in your access',
      link: l.registry,
    });
    const waiting = kpi('waiting', 'Waiting for verification', this.ver(), {
      error: e,
      value: (d) => d.waiting,
      sub: (d) => (d.oldest_waiting_days === null ? undefined : 'Oldest waiting ' + waitDays(d.oldest_waiting_days)),
      link: l.queue,
    });
    const verified = kpi('verified', 'Verified', this.ver(), {
      error: e,
      value: (d) => d.verified_in_range,
      sub: () => 'In range',
      change: v ? changeInWords(v.verified_in_range, previous(a, 'verification', 'verified_in_range'), { kind: 'count', words: w }) : null,
      link: l.verified,
    });
    const toVerify = kpi('time', 'Median time to verify', this.ver(), { error: e, value: (d) => d.time_to_verify.n });
    if (v && (toVerify.state === 'ok' || toVerify.state === 'partial')) {
      const t = v.time_to_verify;
      toVerify.sub = 'Submitted to verified · n=' + t.n;
      if (t.n < MIN_N || t.median_days === null) toVerify.say = 'Too few cases to measure';
      else toVerify.value = medianDays(t.median_days);
      // v0.7: compare carries n, so the n ≥ 5 rule applies to both periods (§1.4).
      toVerify.change =
        toVerify.state === 'ok' && !toVerify.say
          ? changeInWords(t.median_days, previous(a, 'verification', 'time_to_verify.median_days'), {
              kind: 'median',
              unit: 'days',
              words: w,
              n: [t.n, previous(a, 'verification', 'time_to_verify.n')],
            })
          : null;
    }
    const claimed = kpi('claimed', 'Digital IDs claimed', this.ids(), {
      error: e,
      value: (d) => d.claimed,
      nullAs: { state: 'not_recorded', sub: 'Not recorded yet' },
      sub: (d) =>
        'Opened by the resident at least once' +
        (d.recorded_since ? ' · Recorded since ' + manilaDate(d.recorded_since) : '') +
        (d.not_recorded ? ' · ' + formatCount(d.not_recorded) + ' not recorded' : ''),
    });
    // GF-30: the board's cards in its order; R-k6 is resubmissions (sent back to the resident; reasons aren't recorded).
    const resub = kpi('resub', 'Resubmissions', this.ver(), {
      error: e,
      value: (d) => d.by_status['Resubmitted'] ?? 0,
      sub: () => 'Sent back to the resident, waiting again',
      link: l.queue,
    });
    const s = seriesOf(a),
      live = (k: Kpi) => k.state === 'ok' || k.state === 'partial';
    if (live(registered)) {
      const c = this.cumulative();
      registered.spark = c.length > 1 ? c : null;
      registered.sparkUnit = 'residents';
      registered.sparkDates = (this.trend()?.points ?? []).map((p) => p.start);
    }
    if (live(waiting)) {
      withSpark(waiting, s, 'waiting');
      waiting.change ??= weekAgoChange(s, ['waiting'], v?.waiting);
    }
    if (live(verified)) withSpark(verified, s, 'verified');
    if (live(claimed)) {
      withSpark(claimed, s, 'claimed');
      claimed.change ??= weekAgoChange(s, ['claimed'], figuresOf(this.ids())?.claimed);
    }
    if (live(toVerify) && !toVerify.say) withSpark(toVerify, s, 'median_to_verify');
    if (live(resub)) {
      withSpark(resub, s, 'resubmitted');
      resub.change ??= weekAgoChange(s, ['resubmitted'], v?.by_status['Resubmitted'] ?? 0);
    }
    return [registered, waiting, verified, claimed, toVerify, resub];
  });

  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
  readonly summary = computed(() => serverSummary([this.r.data()]));
  readonly allTest = computed(() => this.r.data()?.test_data === true);
  /** Q-56: the server's export permission on this reply, when it sends one. */
  readonly canExportFlag = computed(() => (this.r.data() as { can_export?: boolean } | null | undefined)?.can_export);

  protected readonly ageRows = computed(() =>
    (this.v()?.waiting_by_age ?? []).map((b) => ({ key: b.band, label: AGE_BANDS[b.band] ?? b.band, value: b.count })),
  );
  protected readonly statusRows = computed(() =>
    Object.entries(this.v()?.by_status ?? {}).map(([key, value]) => ({ key, label: key, value })),
  );
  protected readonly trend = computed(() => {
    const t = figuresOf(this.reg())?.by_week;
    if (!t) return null;
    const weekly = this.phone() && t.bucket === 'day' && daysIn(this.ctl.filters().from, this.ctl.filters().to) > 31;
    return weekly ? { bucket: 'week' as const, points: toWeeks(t.points) } : t;
  });
  /** Funnel steps with the share of the step before; the claimed step has no share when the range starts before recording did. */
  protected readonly steps = computed(() => {
    const f = figuresOf(this.fun());
    if (!f) return [];
    const since = f.id_claimed_recorded_since ? manilaDate(f.id_claimed_recorded_since) : '';
    const sinceDay = f.id_claimed_recorded_since ? f.id_claimed_recorded_since.slice(0, 10) : '';
    const shareOf = (n: number | null, prev: number | null) =>
      n === null || prev === null || prev === 0 ? '' : Math.round((n / prev) * 100) + '% of the step before';
    const say = (n: number | null, reason: string | null) =>
      n !== null
        ? formatCount(n)
        : reason === 'NO_ACCESS'
          ? 'Not in your access'
          : reason === 'DIGITAL_ID_SCOPE_NARROWER'
            ? 'Not shown: your Digital ID access covers fewer barangays'
            : 'Not recorded';
    const beforeRecording = !!sinceDay && this.ctl.filters().from < sinceDay;
    return [
      { label: 'Signed up', count: formatCount(f.signed_up), share: '' },
      {
        label: 'Submitted for verification',
        count: formatCount(f.submitted_verification),
        share: shareOf(f.submitted_verification, f.signed_up),
      },
      { label: 'Verified', count: formatCount(f.verified), share: shareOf(f.verified, f.submitted_verification) },
      { label: 'ID issued', count: say(f.id_issued, f.id_issued_reason), share: shareOf(f.id_issued, f.verified) },
      {
        label: 'Claimed',
        count: say(f.id_claimed, f.id_claimed_reason),
        share: beforeRecording ? '' : shareOf(f.id_claimed, f.id_issued),
        since,
      },
    ];
  });
  protected readonly claimNote = computed(() => {
    const f = figuresOf(this.fun());
    if (!f?.id_claimed_recorded_since) return '';
    const day = manilaDate(f.id_claimed_recorded_since);
    return this.ctl.filters().from < f.id_claimed_recorded_since.slice(0, 10)
      ? 'Claimed: recorded since ' + day + ', so no share is shown.'
      : 'Claimed: recorded since ' + day + '.';
  });
  protected readonly barangayRows = computed(() => {
    const f = this.ctl.filters();
    return (figuresOf(this.reg())?.by_barangay ?? [])
      .filter((b) => !f.barangay || b.barangay === f.barangay)
      .map((b) => ({ key: b.barangay, label: b.barangay, value: b.registered }))
      .sort((x, y) => y.value - x.value || x.label.localeCompare(y.label));
  });
  protected readonly channelCaption = computed(() => 'Totals now, not filtered by the dates above.');
  /** v0.8 (UX-42, QA3-B08): the server's two lists with its own labels; never summed. A list past the bound says so. */
  protected readonly channelGroups = computed(() => {
    const c = figuresOf(this.chan());
    if (!c) return [];
    return c.groups.map((g) => {
      const caption =
        g.label + (g.key === 'staff_entered_people' && g.recorded_since ? ' · recorded since ' + manilaDate(g.recorded_since) : '');
      const unknown = g.rows.some((r) => r.count === null);
      const reason = g.key === 'staff_entered_people' ? c.staff_entered_people.reason : null;
      return {
        key: g.key,
        caption,
        unit: g.key === 'resident_accounts' ? 'accounts' : 'people',
        missing: unknown
          ? reason === 'ANALYTICS_LOCAL_LIMIT'
            ? 'too many household records to count here, so they are not shown'
            : 'not available'
          : '',
        rows: g.rows.map((r) => ({ key: r.channel, label: CHANNEL_WORDS[r.channel] ?? r.channel, value: r.count ?? 0 })),
        total: g.rows.reduce((n, r) => n + (r.count ?? 0), 0),
        bars: g.rows.map((r, i) => {
          const tot = g.rows.reduce((n, x) => n + (x.count ?? 0), 0);
          return {
            key: r.channel,
            label: CHANNEL_WORDS[r.channel] ?? r.channel,
            value: r.count ?? 0,
            tone: ['var(--brand)', 'var(--brand-600)', 'var(--brand-300)', 'var(--slate)'][i] ?? 'var(--slate)',
            note: tot ? Math.round(((r.count ?? 0) / tot) * 100) + '%' : '0%',
          };
        }),
      };
    });
  });
  /** QA5-04: `channels.added_in_range` grouped by kind of record, in the stored words; a null count is said, never a 0. */
  protected readonly added = computed(() => {
    const c = figuresOf(this.chan()) as {
      added_in_range?: { group: string; channel: string; count: number | null }[];
      groups?: { key: string; label: string }[];
    } | null;
    const rows = c?.added_in_range ?? [];
    if (!rows.length) return [];
    const tones = ['var(--brand)', 'var(--brand-600)', 'var(--brand-300)', 'var(--slate)'];
    return [...new Set(rows.map((r) => r.group))].map((key) => {
      const rs = rows.filter((r) => r.group === key),
        caption = c?.groups?.find((g) => g.key === key)?.label ?? key;
      const parts = rs.map((r, i) => ({
        label: CHANNEL_WORDS[r.channel] ?? r.channel,
        value: r.count ?? 0,
        tone: tones[i] ?? 'var(--slate)',
      }));
      return {
        key,
        caption,
        missing: rs.some((r) => r.count === null) ? 'Not available: too many household records to count here' : '',
        parts,
        legend: parts.map((p) => ({ label: p.label, tone: p.tone, value: formatCount(p.value) })),
      };
    });
  });
  /** v0.8 (UX-41, QA3-P10): the server hides a table that would say nothing exact; its sentence is the page's and the export's. */
  protected readonly hiddenSentence = computed(() => {
    const s = this.table()?.sentence || 'Too few residents in this selection to show safely';
    return /[.!?]$/.test(s) ? s : s + '.';
  });
  protected readonly table = computed(() => figuresOf(this.demo())?.age_by_sex ?? null);
  constructor() {
    effect(() => {
      const b = this.ctl.filters().barangay,
        may = canOpenSub(this.access.current(), 'residents', 'verification-queue'),
        n = this.phone() ? 5 : 10;
      untracked(() => {
        if (!may) {
          this.oldest.set([]);
          return;
        }
        this.queueApi.queue({ status: 'open', limit: n, ...(b ? { barangay: b } : {}) }).then(
          (p) => this.oldest.set(p.items.slice(0, n)),
          () => this.oldest.set([]),
        );
      });
    });
  }
  /** UX-17: a column that is 0 in every row is dropped (a zero can't single anyone out), and said in words. */
  protected readonly keep = computed(() => {
    const t = this.table();
    if (!t) return [];
    return t.columns.map(
      (c, j) =>
        !(
          ['Prefer not', 'Prefer not to say', 'Not recorded'].includes(c) &&
          t.rows.every((_, i) => t.cells[i][j].display === '0') &&
          t.column_totals[j].display === '0'
        ),
    );
  });
  protected readonly droppedLine = computed(() => {
    const t = this.table();
    const gone = (t?.columns ?? []).filter((_, j) => !this.keep()[j]).map((c) => this.colWord(c));
    return gone.length ? 'No one is recorded as ' + gone.join(' or ') + '.' : '';
  });
  /** v0.7: the table is suppressed per barangay and summed from the published barangay tables; a range like "12–20" is what they allow. */
  protected readonly unitLine = computed(() => {
    const d = figuresOf(this.demo());
    if (!d || !d.barangays || d.barangays < 2) return '';
    return (
      'Counts are protected barangay by barangay, then added up' +
      (d.hidden_barangays ? '; ' + plural(d.hidden_barangays, 'barangay has', 'barangays have') + ' too few residents to show' : '') +
      '. A range such as 12–20 is all that the barangay figures allow.'
    );
  });
  protected colWord(c: string) {
    return c === 'Prefer not' ? 'Prefer not to say' : c;
  }
  protected band(r: string) {
    return r === '60+' ? '60 and over' : r.replace('-', '–');
  }
  // ------------------------------------------------------------ GF-09 / GF-10 chart data
  /** R-4: the server's age bands as three parts (under 1 day, 1 to 2 days, 3 days or more: the last two bands added, never split). */
  /** GF-31 (R-s2, R-4; v0.9 GF-25, Q-68 decided): the board's bands by calendar days, when served; else the older bands added. */
  protected readonly ageParts = computed<Segment[]>(() => {
    const byDay = (this.v() as { waiting_by_day?: { band: string; count: number }[] } | null)?.waiting_by_day;
    if (byDay?.length) {
      const d = (k: string) => byDay.find((x) => x.band === k)?.count ?? 0;
      return [
        { label: 'Today', value: d('today'), tone: 'var(--brand)' },
        { label: '1 day', value: d('1_day'), tone: 'var(--gold)', ink: 'var(--ink)' },
        { label: '2 days or more', value: d('2_days_or_more'), tone: 'var(--rose)' },
      ];
    }
    const b = (k: string) => this.v()?.waiting_by_age.find((x) => x.band === k)?.count ?? 0;
    return [
      { label: 'Under 1 day', value: b('under_1_day'), tone: 'var(--brand)' },
      { label: '1 to 2 days', value: b('1_to_2_days'), tone: 'var(--gold)', ink: 'var(--ink)' },
      { label: '3 days or more', value: b('3_to_6_days') + b('7_days_or_more'), tone: 'var(--rose)' },
    ];
  });
  /** R-4 list (Q-68): each resident's own wait in the board's bands, word and colour. */
  protected vband(days: number) {
    return verifyBand(days);
  }
  /** R-1: the running total at the end of each bucket, worked back from today's total and each bucket's new accounts. */
  private readonly cumulative = computed(() => {
    const t = this.trend(),
      total = figuresOf(this.reg())?.registered;
    if (!t || total === undefined) return [] as number[];
    const pts = t.points;
    return pts.map((_, i) => total - pts.slice(i + 1).reduce((n, p) => n + p.count, 0));
  });
  protected readonly regLegend: LegendItem[] = [{ label: 'Registered residents', tone: 'var(--brand)' }];
  protected readonly regSeries = computed<LineSeries[]>(() => {
    const c = this.cumulative();
    return [
      {
        name: 'Registered residents',
        tone: 'var(--brand)',
        values: c,
        area: 'var(--brand-100)',
        areaOpacity: 0.6,
        end: 'ring',
        endLabel: c.length ? formatCount(c[c.length - 1]) : '',
      },
    ];
  });
  protected readonly regLabels = computed(() => (this.trend()?.points ?? []).map((p) => dayShort(p.start)));
  /** R-2: the board's funnel; the claimed step keeps "Recorded since" (Q-53). */
  protected readonly funnelSteps = computed(() => {
    const f = figuresOf(this.fun());
    return this.steps().map((s, i) => {
      const raw = [f?.signed_up, f?.submitted_verification, f?.verified, f?.id_issued, f?.id_claimed][i];
      return {
        label: s.label,
        value: raw === undefined || raw === null ? null : raw,
        display: s.count,
        note: s.share || (i === 4 && s.since ? 'Recorded since ' + s.since : ''),
      };
    });
  });
  /** R-5 */
  protected readonly pyrLegend: LegendItem[] = [
    { label: 'Women', tone: 'var(--gold-300)' },
    { label: 'Men', tone: 'var(--brand-700)' },
  ];
  protected readonly pyr = computed(() => {
    const t = this.table();
    if (!t || t.hidden_table) return null;
    const col = (words: string[]) => t.columns.findIndex((c) => words.includes(c));
    const fi = col(['Female', 'Women', 'F']),
      mi = col(['Male', 'Men', 'M']);
    if (fi < 0 || mi < 0) return null;
    const order = t.rows.map((_, i) => i).reverse();
    const cellOf = (c: Cell): PyramidCell | null => {
      if (c.suppressed === null && typeof c.value === 'number') return { min: c.value, max: c.value, display: c.display };
      if (c.range) return { min: c.range.min, max: c.range.max, display: c.display };
      if (c.suppressed === 'under_5') return { min: 1, max: 4, display: c.display };
      return { min: 0, max: 0, display: c.display };
    };
    const side = (j: number, label: string, tone: string, light: string) => ({
      label,
      tone,
      light,
      total: t.column_totals[j].display,
      cells: order.map((i) => cellOf(t.cells[i][j])),
    });
    const others = t.columns
      .map((c, j) => ({ c, j }))
      .filter(({ j }) => j !== fi && j !== mi && this.keep()[j])
      .map(({ c, j }) => this.colWord(c) + ': ' + t.column_totals[j].display)
      .join(' · ');
    // QA3-P10: the server decides what is hidden; a table of ranges is drawn as ranges, never swapped for a sentence here.
    return {
      bands: order.map((i) => this.band(t.rows[i])),
      left: side(fi, 'Women', 'var(--gold-300)', 'var(--gold-50)'),
      right: side(mi, 'Men', 'var(--brand-700)', 'var(--brand-100)'),
      others,
    };
  });
  // GF-03 (R-s1 to R-s3): the board's section cards, each only for a page the person can open.
  protected readonly sections = computed<SectionCard[]>(() => {
    const me = this.access.current(),
      out: SectionCard[] = [],
      reg = figuresOf(this.reg()),
      v = this.v(),
      hh = figuresOf(sourceFrom(this.r, (d) => d.households));
    if (canOpenSub(me, 'residents', 'resident-registry'))
      out.push({
        key: 'registry',
        title: 'Resident registry',
        icon: 'users',
        path: '/residents/resident-registry',
        value: reg ? formatCount(reg.registered) : '',
        say: !reg && this.growthState() === 'denied' ? 'Not in your access' : '',
        sub: reg ? 'Registered · +' + formatCount(reg.registered_in_range) + ' in this range' : '',
        mini: reg && this.cumulative().length > 1 ? { kind: 'spark', points: this.cumulative(), tone: 'var(--brand)' } : null,
      });
    if (canOpenSub(me, 'residents', 'verification-queue'))
      out.push({
        key: 'queue',
        title: 'Verification queue',
        icon: 'check',
        path: '/residents/verification-queue',
        value: v ? formatCount(v.waiting) : '',
        say: !v && this.verState() === 'denied' ? 'Not in your access' : '',
        sub: v ? 'Waiting' + (v.oldest_waiting_days !== null ? ' · oldest ' + waitDays(v.oldest_waiting_days) : '') : '',
        mini: v && v.waiting ? { kind: 'segments', parts: this.ageParts() } : null,
      });
    if (canOpenSub(me, 'residents', 'households'))
      out.push({
        key: 'households',
        title: 'Households',
        icon: 'home',
        path: '/residents/households',
        value: hh ? formatCount(hh.households) : '',
        sub:
          hh && hh.with_another_member_on_the_app !== null
            ? formatCount(hh.with_another_member_on_the_app) + ' have another member on the app'
            : '',
        mini:
          hh && hh.households && hh.with_another_member_on_the_app !== null
            ? { kind: 'ring', share: hh.with_another_member_on_the_app / hh.households }
            : null,
      });
    return out;
  });
  /** UX-16 */
  protected readonly barangayWith = computed(() => this.barangayRows().filter((b) => b.value > 0));
  protected readonly barangayZero = computed(() => this.barangayRows().filter((b) => b.value === 0).length);
  /** UX-23 */
  protected readonly growthLine = computed(() => {
    const t = this.trend();
    return t ? seriesLine(t.points, ['new account', 'new accounts'], t.bucket) : '';
  });
  /** UX-20: desktop rows. */
  protected readonly rows = computed(() =>
    rowRuns([
      [
        rowBlock(this.growthState(), 'Registered residents over time', this.reg()),
        rowBlock(this.funnelState(), 'From sign-up to Digital ID', this.fun()),
      ],
      [
        rowBlock(this.barangayState(), 'Registered residents by barangay', this.reg()),
        rowBlock(this.verState(), 'Waiting for verification', this.ver()),
      ],
      [
        rowBlock(this.demoState(), 'Who is on the app', this.demo()),
        rowBlock(this.channelState(), 'How residents registered', this.chan()),
      ],
    ]),
  );
}
