import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Shape, serverSummary } from '../../core/overview';
import { AccessService, canOpenSub } from '../../core/access';
import { manilaDate } from '../../core/residents-api';
import { Kpi, changeInWords, daysIn, medianDays, rowRuns, seriesLine, figuresOf, formatCount, isAre, kpi, plural, sentence, summaryOf, toWeeks, wasWere } from '../../core/overview';
import { PeopleAnalyticsApi } from '../../core/people-analytics-api';
import { QueueRow, ResidentsApi } from '../../core/residents-api';
import { toneOf } from '../../core/ui';
import { RouterLink } from '@angular/router';
import { previous } from '../../core/sakuna-analytics-api';
import { days, waitDays } from '../../core/service-analytics-api';
import { BarList, TrendColumns } from '../live/sakuna-charts';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame } from './overview-frame';

const MIN_N = 5;
const AGE_BANDS: Record<string, string> = { under_1_day: 'Under 1 day', '1_to_2_days': '1 to 2 days', '3_to_6_days': '3 to 6 days', '7_days_or_more': '7 days or more' };
const SUPPRESSION = "Counts are protected barangay by barangay so no one can be singled out; a figure that can't be shown exactly appears as a range, such as 12–20.";

/**
 * Residents overview (DB-31, OVERVIEW-SPEC §7.4) from `resident-analytics`. "Registered residents · N" and counts per
 * barangay only: no population, census or per-100 figure (Q-52). Digital IDs claimed and the registration channel are
 * recorded from a start date (Q-53) and read "Recorded since …"; older records are "Not recorded", never guessed.
 * Age × sex is suppressed on the server (Q-17) and shown as sent.
 */
@Component({
  selector: 'app-residents-overview',
  imports: [OverviewFrame, OverviewBlock, BarList, TrendColumns, RouterLink],
  template: `
    <app-overview-frame section="residents" [ctl]="ctl" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [generated]="[r.data()?.generated_at]">
      @if (rows()[0].show) {
      <app-overview-block heading="Waiting for verification" subject="Residents waiting for verification" [state]="verState()" [source]="ver()" [error]="r.error()" (retry)="r.retry()"
        caption="Pending Review and Resubmitted now, by how long they have waited" emptyText="No one is waiting for verification." [link]="queueLink()">
        @if (v(); as d) {
          <app-bar-list caption="Waiting" unit="residents" [rows]="ageRows()" [limit]="4" />
          <p class="line">@for (s of statusRows(); track s.key; let last = $last) { <b>{{ s.label }}</b> {{ s.value }}{{ last ? '' : ' · ' }} }</p>
          @if (oldest().length) {
            <div class="scroll-x"><table class="as-cards"><thead><tr><th>Resident number</th><th>Barangay</th><th>Status</th><th>Waiting</th></tr></thead>
              <tbody>@for (o of oldest(); track o.id) { <tr><td><a class="ref" [routerLink]="['/residents/verification', o.id]">{{ o.resident_no }}</a></td><td data-label="Barangay">{{ o.barangay }}</td><td data-label="Status"><span [class]="'pill tone-' + tone(o.status)">{{ o.status }}</span></td><td data-label="Waiting">{{ wait(o.waiting_days) }}</td></tr> }</tbody>
            </table></div>
          }
        }
      </app-overview-block>

      <app-overview-block heading="Registered residents over time" subject="Registration figures" [state]="growthState()" [source]="reg()" [error]="r.error()" (retry)="r.retry()"
        caption="New resident accounts per week" emptyText="No one registered in this range.">
        @if (trend(); as t) {
          <app-trend-columns caption="New registrations" [bucket]="t.bucket" [points]="t.points" />
          @if (growthLine()) { <p class="muted">{{ growthLine() }}</p> }
        }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="From sign-up to Digital ID" subject="Funnel figures" [state]="funnelState()" [source]="fun()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Accounts created in this range, followed through each step">
        <ol class="funnel">
          @for (s of steps(); track s.label) {
            <li><span class="lab">{{ s.label }}</span><b>{{ s.count }}</b>@if (s.share) { <span class="muted">{{ s.share }}</span> }</li>
          }
        </ol>
        @if (claimNote()) { <p class="muted">{{ claimNote() }}</p> }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <app-overview-block heading="Registered residents by barangay" subject="Barangay figures" [state]="barangayState()" [source]="reg()" [error]="r.error()" (retry)="r.retry()"
        caption="Counts only, in your barangays, biggest first" emptyText="No registered residents in your barangays.">
        @if (barangayRows().length === 1) {
          <p class="line"><b>{{ ctl.choices().fixed ? 'Your barangay' : 'Barangay' }}: {{ barangayRows()[0].label }}</b> · {{ plural(barangayRows()[0].value, 'registered resident', 'registered residents') }}</p>
        } @else {
          <app-bar-list caption="Registered residents" unit="residents" [rows]="barangayWith()" [limit]="27" />
          @if (barangayZero()) { <p class="muted">{{ barangayZero() }} {{ barangayZero() === 1 ? 'barangay' : 'barangays' }}: none</p> }
        }
      </app-overview-block>

      <app-overview-block heading="How residents registered" subject="Channel figures" [state]="channelState()" [source]="chan()" [error]="r.error()" (retry)="r.retry()"
        [caption]="channelCaption()" emptyText="No registrations in this range.">
        <app-bar-list caption="Resident accounts · created in the app" unit="accounts" [rows]="accountRows()" [limit]="1" />
        <app-bar-list [caption]="memberCaption()" unit="people" [rows]="memberRows()" [limit]="3" />
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }

      @if (rows()[3].show) {
      <app-overview-block heading="Age and sex" subject="Age and sex figures" [state]="demoState()" [source]="demo()" [error]="r.error()" (retry)="r.retry()" [caption]="suppression" [wide]="true">
        @if (table()?.hidden_table || nothingToShow()) {
          @if (table()!.hidden_table) {
            <p class="line" role="status">{{ table()!.sentence || 'Too few residents in this selection to show safely' }}</p>
            <p class="muted">Registered residents: {{ formatCount(table()!.total) }}.</p>
          } @else {
            <p class="line" role="status">Too few registered residents to show age and sex without singling anyone out. {{ plural(table()!.total, 'resident', 'residents') }} in all.</p>
          }
        } @else if (table(); as t) {
          <div class="scroll-x" tabindex="0" role="region" aria-label="Age and sex table; scroll sideways for every column"><table class="age">
            <thead><tr><th>Age</th>@for (c of t.columns; track c; let j = $index) { @if (keep()[j]) { <th>{{ colWord(c) }}</th> } }<th>All</th></tr></thead>
            <tbody>
              @for (row of t.rows; track row; let i = $index) {
                <tr><td>{{ band(row) }}</td>@for (c of t.columns; track c; let j = $index) { @if (keep()[j]) { <td class="num">{{ t.cells[i][j].display }}</td> } }<td class="num">{{ t.row_totals[i].display }}</td></tr>
              }
              <tr><td><b>All ages</b></td>@for (c of t.columns; track c; let j = $index) { @if (keep()[j]) { <td class="num">{{ t.column_totals[j].display }}</td> } }<td><b>{{ formatCount(t.total) }}</b></td></tr>
            </tbody>
          </table></div>
          @if (droppedLine()) { <p class="muted">{{ droppedLine() }}</p> }
          <p class="muted">Age today, in Manila, of registered residents.</p>
        }
      </app-overview-block>
      } @else if (rows()[3].note) { <p class="muted rowfold">{{ rows()[3].note }}</p> }
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } td { font-variant-numeric: tabular-nums; } .rowfold { grid-column: 1 / -1; } table.age td:not(:first-child), table.age th:not(:first-child) { text-align: right; } td.num { white-space: nowrap; }
    .line { font-size: var(--fs-sm); color: var(--text); } .line b { font-weight: 500; color: var(--ink); }
    .ref { white-space: nowrap; } .funnel { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }
    .funnel li { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); }
    .funnel .lab { font-size: var(--fs-sm); color: var(--slate); } .funnel b { font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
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
  readonly r = this.ctl.reader((q, s) => this.api.residents(q, s), (d) => ({
    registrations: { registered: 'number', registered_in_range: 'number', by_barangay: 'array', 'by_week.points': 'array' },
    verification: { waiting: 'number', by_status: 'object', waiting_by_age: 'array', verified_in_range: 'number', 'time_to_verify.n': 'number' },
    funnel: { signed_up: 'number', submitted_verification: 'number', verified: 'number' },
    digital_id: { issued: 'number', claimed: 'number?', not_recorded: 'number', recorded_since: 'string?' },
    channels: { 'resident_accounts.app': 'number', 'staff_entered_people.walk_in': 'number', 'staff_entered_people.outreach': 'number', 'staff_entered_people.not_recorded': 'number', recorded_since: 'string?' },
    demographics: (d as { demographics?: { data?: { age_by_sex?: { hidden_table?: boolean } } } }).demographics?.data?.age_by_sex?.hidden_table
      ? ({ 'age_by_sex.total': 'number' } as Shape)
      : ({ 'age_by_sex.rows': 'array', 'age_by_sex.columns': 'array', 'age_by_sex.cells': 'array', 'age_by_sex.row_totals': 'array', 'age_by_sex.column_totals': 'array', 'age_by_sex.total': 'number' } as Shape),
  }));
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
  readonly channelState = computed(() => stateFrom(this.r, this.chan(), (d) => d.resident_accounts.app + d.staff_entered_people.walk_in + d.staff_entered_people.outreach + d.staff_entered_people.not_recorded === 0));
  readonly demoState = computed(() => stateFrom(this.r, this.demo()));

  private readonly links = computed(() => {
    const me = this.access.current(), f = this.ctl.filters();
    const q: Record<string, string> = { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}) };
    return {
      registry: canOpenSub(me, 'residents', 'resident-registry') ? { path: '/residents/resident-registry', query: (f.barangay ? { barangay: f.barangay } : {}) as Record<string, string> } : null,
      queue: canOpenSub(me, 'residents', 'verification-queue') ? { path: '/residents/verification-queue', query: (f.barangay ? { barangay: f.barangay } : {}) as Record<string, string> } : null,
      verified: canOpenSub(me, 'residents', 'verification-queue') ? { path: '/residents/verification-queue', query: { ...q, status: 'Approved' } } : null,
      ids: canOpenSub(me, 'digital-id', 'resident-ids') ? { path: '/digital-id/resident-ids' } : null,
    };
  });
  protected readonly queueLink = computed(() => (this.links().queue ? { label: 'Open the verification queue', ...this.links().queue! } : null));

  readonly kpis = computed<Kpi[]>(() => {
    const a = this.r.data(), w = this.ctl.words(), e = this.r.error() ? 'x' : '', l = this.links(), v = this.v();
    const registered = kpi('registered', 'Registered residents', this.reg(), { error: e, value: (d) => d.registered, sub: () => 'Resident accounts in your access', link: l.registry });
    const waiting = kpi('waiting', 'Waiting for verification', this.ver(), { error: e, value: (d) => d.waiting, sub: (d) => (d.oldest_waiting_days === null ? undefined : 'Oldest waiting ' + waitDays(d.oldest_waiting_days)), link: l.queue });
    const verified = kpi('verified', 'Verified', this.ver(), { error: e, value: (d) => d.verified_in_range, sub: () => 'In range',
      change: v ? changeInWords(v.verified_in_range, previous(a, 'verification', 'verified_in_range'), { kind: 'count', words: w }) : null, link: l.verified });
    const toVerify = kpi('time', 'Median time to verify', this.ver(), { error: e, value: (d) => d.time_to_verify.n });
    if (v && (toVerify.state === 'ok' || toVerify.state === 'partial')) {
      const t = v.time_to_verify;
      toVerify.sub = 'Submitted to verified · n=' + t.n;
      if (t.n < MIN_N || t.median_days === null) toVerify.say = 'Too few cases to measure';
      else toVerify.value = medianDays(t.median_days);
      // v0.7: compare carries n, so the n ≥ 5 rule applies to both periods (§1.4).
      toVerify.change = toVerify.state === 'ok' && !toVerify.say ? changeInWords(t.median_days, previous(a, 'verification', 'time_to_verify.median_days'), { kind: 'median', unit: 'days', words: w, n: [t.n, previous(a, 'verification', 'time_to_verify.n')] }) : null;
    }
    const issued = kpi('issued', 'Resident IDs issued', this.ids(), { error: e, value: (d) => d.issued, link: l.ids });
    const claimed = kpi('claimed', 'Digital IDs claimed', this.ids(), { error: e, value: (d) => d.claimed, nullAs: { state: 'not_recorded', sub: 'Not recorded yet' },
      sub: (d) => 'Opened by the resident at least once' + (d.recorded_since ? ' · Recorded since ' + manilaDate(d.recorded_since) : '') + (d.not_recorded ? ' · ' + formatCount(d.not_recorded) + ' not recorded' : '') });
    return [registered, waiting, verified, toVerify, issued, claimed];
  });

  /** v0.7: the server's sentences when it sends them (they are also the export's); otherwise the page's own. */
  readonly summary = computed(() => serverSummary([this.r.data()]) ?? this.localSummary());
  private readonly localSummary = computed(() => {
    const reg = figuresOf(this.reg()), v = this.v();
    const rs = stateFrom(this.r, this.reg()), vs = stateFrom(this.r, this.ver());
    return summaryOf([
      sentence([rs], () => (reg!.registered === 0 ? 'No residents are registered.' : plural(reg!.registered, 'resident', 'residents') + ' ' + isAre(reg!.registered) + ' registered.')),
      sentence([vs], () => (v!.waiting === 0 ? 'No one is waiting for verification.' : formatCount(v!.waiting) + ' ' + isAre(v!.waiting) + ' waiting for verification' + (v!.oldest_waiting_days === null ? '.' : '; the oldest has waited ' + waitDays(v!.oldest_waiting_days) + '.'))),
      sentence([vs], () => (v!.verified_in_range === 0 ? 'None were verified in this range.' : formatCount(v!.verified_in_range) + ' ' + wasWere(v!.verified_in_range) + ' verified in this range.')),
    ]);
  });
  readonly allTest = computed(() => this.r.data()?.test_data === true);

  protected readonly ageRows = computed(() => (this.v()?.waiting_by_age ?? []).map((b) => ({ key: b.band, label: AGE_BANDS[b.band] ?? b.band, value: b.count })));
  protected readonly statusRows = computed(() => Object.entries(this.v()?.by_status ?? {}).map(([key, value]) => ({ key, label: key, value })));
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
    const shareOf = (n: number | null, prev: number | null) => (n === null || prev === null || prev === 0 ? '' : Math.round((n / prev) * 100) + '% of the step before');
    const say = (n: number | null, reason: string | null) => (n !== null ? formatCount(n) : reason === 'NO_ACCESS' ? 'Not in your access' : reason === 'DIGITAL_ID_SCOPE_NARROWER' ? 'Not shown: your Digital ID access covers fewer barangays' : 'Not recorded');
    const beforeRecording = !!sinceDay && this.ctl.filters().from < sinceDay;
    return [
      { label: 'Signed up', count: formatCount(f.signed_up), share: '' },
      { label: 'Submitted for verification', count: formatCount(f.submitted_verification), share: shareOf(f.submitted_verification, f.signed_up) },
      { label: 'Verified', count: formatCount(f.verified), share: shareOf(f.verified, f.submitted_verification) },
      { label: 'ID issued', count: say(f.id_issued, f.id_issued_reason), share: shareOf(f.id_issued, f.verified) },
      { label: 'Claimed', count: say(f.id_claimed, f.id_claimed_reason), share: beforeRecording ? '' : shareOf(f.id_claimed, f.id_issued), since },
    ];
  });
  protected readonly claimNote = computed(() => {
    const f = figuresOf(this.fun());
    if (!f?.id_claimed_recorded_since) return '';
    const day = manilaDate(f.id_claimed_recorded_since);
    return this.ctl.filters().from < f.id_claimed_recorded_since.slice(0, 10) ? 'Claimed: recorded since ' + day + ', so no share is shown.' : 'Claimed: recorded since ' + day + '.';
  });
  protected readonly barangayRows = computed(() => {
    const f = this.ctl.filters();
    return (figuresOf(this.reg())?.by_barangay ?? []).filter((b) => !f.barangay || b.barangay === f.barangay)
      .map((b) => ({ key: b.barangay, label: b.barangay, value: b.registered })).sort((x, y) => y.value - x.value || x.label.localeCompare(y.label));
  });
  protected readonly channelRows = computed(() => {
    const c = figuresOf(this.chan());
    if (!c) return [];
    return [
      { key: 'app', label: 'App', value: c.resident_accounts.app },
      { key: 'walk_in', label: 'Walk-in', value: c.staff_entered_people.walk_in },
      { key: 'outreach', label: 'Outreach', value: c.staff_entered_people.outreach },
      { key: 'not_recorded', label: 'Not recorded', value: c.staff_entered_people.not_recorded },
    ];
  });
  protected readonly channelCaption = computed(() => 'Totals now, not filtered by the dates above.');
  protected readonly accountRows = computed(() => this.channelRows().filter((r) => r.key === 'app'));
  protected readonly memberRows = computed(() => this.channelRows().filter((r) => r.key !== 'app'));
  protected readonly memberCaption = computed(() => {
    const c = figuresOf(this.chan());
    return 'Household members added by staff' + (c?.recorded_since ? ' · recorded since ' + manilaDate(c.recorded_since) : '');
  });
  /** UX-41a: every cell is hidden, or a range from 0 to the whole total, so the table would say nothing. */
  protected readonly nothingToShow = computed(() => {
    const t = this.table();
    if (!t || t.hidden_table || !t.cells.length) return false;
    return t.cells.every((row) => row.every((c) => c.value === null && (c.suppressed === 'hidden' || (c.suppressed === 'range' && !!c.range && c.range.min === 0 && c.range.max >= t.total))));
  });
  protected readonly table = computed(() => figuresOf(this.demo())?.age_by_sex ?? null);
  constructor() {
    effect(() => {
      const b = this.ctl.filters().barangay, may = canOpenSub(this.access.current(), 'residents', 'verification-queue'), n = this.phone() ? 5 : 10;
      untracked(() => {
        if (!may) { this.oldest.set([]); return; }
        this.queueApi.queue({ status: 'open', limit: n, ...(b ? { barangay: b } : {}) }).then((p) => this.oldest.set(p.items.slice(0, n)), () => this.oldest.set([]));
      });
    });
  }
  /** UX-17: a column that is 0 in every row is dropped (a zero can't single anyone out), and said in words. */
  protected readonly keep = computed(() => {
    const t = this.table();
    if (!t) return [];
    return t.columns.map((c, j) => !(['Prefer not', 'Prefer not to say', 'Not recorded'].includes(c) && t.rows.every((_, i) => t.cells[i][j].display === '0') && t.column_totals[j].display === '0'));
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
    return 'Counts are protected barangay by barangay, then added up' + (d.hidden_barangays ? '; ' + plural(d.hidden_barangays, 'barangay has', 'barangays have') + ' too few residents to show' : '') + '. A range such as 12–20 is all that the barangay figures allow.';
  });
  protected colWord(c: string) { return c === 'Prefer not' ? 'Prefer not to say' : c; }
  protected band(r: string) { return r === '60+' ? '60 and over' : r.replace('-', '–'); }
  /** UX-16 */
  protected readonly barangayWith = computed(() => this.barangayRows().filter((b) => b.value > 0));
  protected readonly barangayZero = computed(() => this.barangayRows().filter((b) => b.value === 0).length);
  /** UX-23 */
  protected readonly growthLine = computed(() => { const t = this.trend(); return t ? seriesLine(t.points, ['new account', 'new accounts'], t.bucket) : ''; });
  /** UX-20: desktop rows. */
  protected readonly rows = computed(() => rowRuns([[this.verState(), this.growthState()], [this.funnelState()], [this.barangayState(), this.channelState()], [this.demoState()]]));
}
