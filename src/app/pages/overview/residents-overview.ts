import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Shape } from '../../core/overview';
import { AccessService, canOpenSub } from '../../core/access';
import { daysIn, rowRuns, rowBlock, figuresOf, formatCount, plural, toWeeks } from '../../core/overview';
import { PeopleAnalyticsApi } from '../../core/people-analytics-api';
import { QueueRow, ResidentsApi } from '../../core/residents-api';
import { toneOf } from '../../core/status';
import { RouterLink } from '@angular/router';
import { waitDays } from '../../core/service-analytics-api';
import { Funnel, LabelBars, Legend, LegendItem, LineChart, LineSeries, Lollipop, Segment, SegmentBar, dayShort } from './charts';
import { verifyBand } from './bands';
import { SectionCard } from './section-cards';
import { AgeCard, AgeCards, AgeTotal } from '../age-cards';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame } from './overview-frame';
import { fmtDate } from '../../core/dates';
import { NOT_STATED, optionLabel } from '../../core/display-text';
import { ALL_RESIDENTS, SECTOR_FILTER, SECTOR_KEYS, SectorMemory, sectorLabel } from '../../core/sectors';

const AGE_BANDS: Record<string, string> = {
  under_1_day: 'Under 1 day',
  '1_to_2_days': '1 to 2 days',
  '3_to_6_days': '3 to 6 days',
  '7_days_or_more': '7 days or more',
};
/** The server's age bands on the cards: the name, the ages and how tall the figure stands. */
const AGE_WORDS: Record<string, [name: string, ages: string, tall: number]> = {
  '0-17': ['Children', '0–17 years', 20],
  '18-29': ['Youth', '18–29 years', 28],
  '30-44': ['Adults', '30–44 years', 28],
  '45-59': ['Middle age', '45–59 years', 28],
  '60+': ['Seniors', '60 and over', 28],
  'Not recorded': ['No age', 'No birth date', 0],
};
/** The columns for people without "Male" or "Female": one since 2 Jan 2027, two from an older server. */
const NO_SEX = [NOT_STATED, 'Prefer not', 'Prefer not to say', 'Not recorded'];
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
  imports: [
    OverviewFrame,
    OverviewBlock,
    RouterLink,
    LineChart,
    Legend,
    Funnel,
    SegmentBar,
    LabelBars,
    Lollipop,
    AgeCards,
    NgTemplateOutlet,
  ],
  template: `
    <app-overview-frame section="residents" [ctl]="ctl" [serverExport]="canExportFlag()" [allTest]="allTest()" [sectionFilter]="sectorFilter" [generated]="[r.data()?.generated_at]" [sections]="sections()" sectionLook="kpi">
      @if (sectorNote()) { <p class="note warn rowfold" role="status">{{ sectorNote() }}</p> }
      <!-- Designer (9 Dec 2026): a main and a side column on a wide screen, each card at its own height, so a short card is never
           stretched beside a tall one (.ovcols in styles.css). Below 1000px the columns dissolve and the cards keep the board's order. -->
      <div class="ovcols main">
      @if (rows()[0].show) {
      <app-overview-block style="order: 1" heading="Registered residents over time" span="two" subject="Registration figures" [state]="growthState()" [source]="reg()" [error]="r.error()" (retry)="r.retry()"
        emptyText="No one registered in this range.">
        @if (trend()) { <span head><app-legend [items]="regLegend" /></span> }
        @if (trend(); as t) {
          <app-line-chart name="Registered residents over time" [series]="regSeries()" [labels]="regLabels()" [zero]="false" [height]="230" [bucket]="t.bucket === 'week' ? 'Week from' : 'Day'" />
        }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold" style="order: 1">{{ rows()[0].note }}</p> }
      @if (rows()[1].show) {
      <app-overview-block class="own" style="order: 4" heading="Waiting for verification" span="two" subject="Residents waiting for verification" [state]="verState()" [source]="ver()" [error]="r.error()" (retry)="r.retry()"
        emptyText="No one is waiting for verification." [link]="queueLink()" [bareEmpty]="true">
        @if (v(); as d) {
          <p class="big"><b>{{ formatCount(d.waiting) }}</b> {{ d.waiting === 1 ? 'resident' : 'residents' }}@if (d.oldest_waiting_days !== null) {, oldest waiting {{ wait(d.oldest_waiting_days, d.oldest_waiting_hours) }}}</p>
          <!-- GF-10, GF-31 (R-4): age tiles over one stacked bar in the board's bands (Today / 1 day / 2 days or more, Q-68). -->
          <ul class="ages">@for (a of ageParts(); track a.label) { <li [style.--t]="a.tone"><b>{{ formatCount(a.value) }}</b><span>{{ a.label }}</span></li> }</ul>
          <app-segment-bar name="Waiting for verification, by how long" [segments]="ageParts()" [height]="24" [inside]="true" />
          <p class="line">@for (s of statusRows(); track s.key; let last = $last) { <b>{{ s.label }}</b> {{ s.value }}{{ last ? '' : ' · ' }} }</p>
          @if (oldest().length) {
            <ul class="wl" aria-label="Oldest waiting verifications">@for (o of oldest(); track o.id) {
              <li><div class="wr"><span class="who"><a class="ref" [routerLink]="['/residents/verification', o.id]">{{ o.resident_no }}</a><span class="muted">{{ o.barangay }}</span></span>
                <span class="tags"><span [class]="'pill tone-' + tone(o.status)">{{ o.status }}</span><span [class]="'pill plain ' + vband(o.waiting_days).pill" [attr.title]="vband(o.waiting_days).word">{{ waitPill(o.waiting_days) }}</span></span></div></li>
            }</ul>
          }
        }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold" style="order: 3">{{ rows()[1].note }}</p> }
      @if (rows()[2].show) { @if (!agesBelow()) { <ng-container [ngTemplateOutlet]="ages" /> } } @else if (rows()[2].note) { <p class="muted rowfold" style="order: 5">{{ rows()[2].note }}</p> }
      </div>
      <div class="ovcols side">
      @if (rows()[0].show) {
      <app-overview-block style="order: 2" heading="From sign-up to Resident ID" subject="Funnel figures" [state]="funnelState()" [source]="fun()" [error]="r.error()" (retry)="r.retry()" span="one">
        <app-funnel name="From sign-up to Resident ID" [steps]="funnelSteps()" />
      </app-overview-block>
      }
      @if (rows()[2].show) {
      <app-overview-block style="order: 6" heading="How residents registered" subject="Channel figures" [state]="channelState()" [source]="chan()" [error]="r.error()" (retry)="r.retry()"
        [info]="channelCaption()" emptyText="No registrations in this range.">
        <!-- GF-10 (R-6): the board's rows with a share bar, in the stored words (UX-42); the two kinds of record are never added. -->
        <div class="chan">
        @for (g of channelGroups(); track g.key) {
          @if (g.missing) { <p class="line"><b>{{ g.caption }}:</b> {{ g.missing }}</p> }
          @else { <div class="cg"><h3 class="cap">{{ g.caption }}</h3><app-label-bars [name]="g.caption" [rows]="g.bars" [of]="g.total" /></div> }
        }
        <!-- QA5-04 (R-6 part two, v0.9 GF-25): what was added in the range, one stacked bar per kind of record, never summed (UX-42). -->
        @if (added().length) {
          <div class="cg">
          <h3 class="cap">Added in this range</h3>
          @for (g of added(); track g.key) {
            <div class="added"><span class="muted">{{ g.caption }}</span>
              @if (g.missing) { <span class="line">{{ g.missing }}</span> } @else {
                <app-segment-bar [name]="'Added in this range, ' + g.caption" [segments]="g.parts" [height]="10" />
                <app-legend [items]="g.legend" />
              }
            </div>
          }
          </div>
        }
        </div>
      </app-overview-block>
      }
      </div>
      <!-- 30 Dec 2026 (no dead space): over the whole width under both columns, its rows side by side, so no column grows with every barangay
           and both end level, with people waiting or with none. Below 1000px it keeps its place on the board (order). -->
      @if (rows()[1].show) {
      <app-overview-block class="brgy" heading="Registered residents by barangay" span="full" [tight]="true" subject="Barangay figures" [state]="barangayState()" [source]="reg()" [error]="r.error()" (retry)="r.retry()" [aside]="barangayAside()"
        emptyText="No registered residents in your barangays.">
        @if (barangayRows().length === 1) {
          <p class="line"><b>{{ ctl.choices().fixed ? 'Your barangay' : 'Barangay' }}: {{ barangayRows()[0].label }}</b> · {{ plural(barangayRows()[0].value, 'registered resident', 'registered residents') }}</p>
        } @else {
          <app-lollipop name="Registered residents by barangay" unit="Registered residents" [rows]="barangayWith()" [columns]="barangayCols()" />
        }
      </app-overview-block>
      }
      <!-- With three or more people in the list the queue fills its column, so the ages stand here; with fewer they fill the column under it. -->
      @if (rows()[2].show && agesBelow()) { <ng-container [ngTemplateOutlet]="ages" /> }
      <ng-template #ages>
      <app-overview-block class="own" style="order: 5" heading="Who is on the app" span="full" subject="Age and sex figures" [state]="demoState()" [source]="demo()" [error]="r.error()" (retry)="r.retry()" [info]="table() && !table()!.hidden_table ? suppression : ''">
        @if (ageCards().length) { <app-age-cards name="Registered residents by age and sex" [cards]="ageCards()" [total]="ageTotal()" [safe]="table()?.hidden_table ? 'Too few residents to show their ages safely.' : ''" /> }
        @if (statedLine(); as n) { <p class="line" id="ro-not-stated">{{ n }}</p> }
        @if (table() && !table()!.hidden_table) {
          <details><summary><span class="muted">Ages as of today</span><span class="link">Show as a table</span></summary>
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
          @if (droppedLine()) { <p class="muted">{{ droppedLine() }}</p> }
          </details>
        }
      </app-overview-block>
      </ng-template>
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } /* UI review FE-14: figures only. */ td:not(:first-child) { font-variant-numeric: tabular-nums; } .rowfold { grid-column: 1 / -1; } td.num { white-space: nowrap; }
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
    /* Designer (9 Dec 2026): two columns of oldest waiting on a wide card, so the row beside it is not stretched. */
    .wl { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); column-gap: var(--s-5); } .wl li { container-type: inline-size; padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); }
    .wr { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); }
    /* One line for each person where the list is wide; where it is not, the barangay under the number and the days under the status. The same in every row (30 Dec 2026). */
    .who { flex: none; display: flex; align-items: baseline; gap: var(--s-2); } .who .muted { font-size: var(--fs-xs); } .tags { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--s-1); }
    @container (max-width: 26rem) { .who { flex-direction: column; gap: 0; } .tags { flex-direction: column; align-items: flex-end; gap: 0; } .tags .plain { padding: 0; background: none; border: 0; } }
    .cap { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    /* 30 Dec 2026 (no dead space): the height left over in a column goes to its chart, to the steps' bars, and here between the groups; never into boxes (.own) or one blank area. */
    .brgy { order: 3; }
    @media (min-width: 1000px) { .brgy { order: 7; } .ovcols.main > app-overview-block:first-child { flex: 1 1 auto; } .ovcols.main > app-overview-block.own { flex: none; } .ovcols.side > app-overview-block { flex: 1 1 auto; } }
    .chan { flex: 1 1 auto; display: flex; flex-direction: column; justify-content: space-between; gap: var(--s-3); } .cg { display: flex; flex-direction: column; gap: var(--s-3); }
    .added { display: flex; flex-direction: column; gap: var(--s-1); } .added .muted { font-size: var(--fs-xs); }
    details > summary { min-height: var(--ctl-sm); display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); list-style: none; cursor: pointer; } details > summary::-webkit-details-marker { display: none; }
    app-age-cards { flex: 1 0 auto; }
    summary .link { color: var(--brand-700); font-size: var(--fs-sm); text-decoration: underline; }
    .note.warn { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
  `,
})
export class ResidentsOverview {
  private readonly api = inject(PeopleAnalyticsApi);
  private readonly queueApi = inject(ResidentsApi);
  protected readonly tone = toneOf;
  protected readonly wait = waitDays;
  /** On its own in a pill, the wait starts with a capital ("Under 1 hour"); in a sentence it stays as it is. */
  protected waitPill(days: number) {
    const t = waitDays(days);
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  }
  /** QA2-24: the oldest waiting verifications, oldest first, from the queue the block links to. */
  protected readonly oldest = signal<QueueRow[]>([]);
  private readonly access = inject(AccessService);
  protected readonly plural = plural;
  protected readonly formatCount = formatCount;
  protected readonly suppression = SUPPRESSION;
  /**
   * Sectors filter (owner, 7 Dec 2026): beside the barangay, the same pill. Every figure is the server's for that sector
   * (`sector` on resident-analytics), its sentences name it, and every link carries it, so a filtered overview never opens
   * an unfiltered list. The choice is kept for the visit, as the header keeps the barangay.
   */
  protected readonly sectorFilter = { label: 'Sector', all: ALL_RESIDENTS, icon: 'users', options: SECTOR_FILTER };
  readonly ctl = new OverviewController('residents', {
    sectionValues: () => [...SECTOR_KEYS],
    remember: inject(SectorMemory).residents,
  });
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
  readonly chan = computed(() => sourceFrom(this.r, (d) => d.channels));
  readonly demo = computed(() => sourceFrom(this.r, (d) => d.demographics));
  protected readonly v = computed(() => figuresOf(this.ver()));
  readonly verState = computed(() => stateFrom(this.r, this.ver(), (d) => d.waiting === 0));
  /** 30 Dec 2026 (no dead space): the queue's list has three rows or more, which only someone who may open the queue sees. */
  protected readonly agesBelow = computed(
    () => (figuresOf(this.ver())?.waiting ?? 0) >= 3 && canOpenSub(this.access.current(), 'residents', 'verification-queue'),
  );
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

  /** The chosen sector ('' for every resident). */
  protected readonly sector = computed(() => this.ctl.filters().section);
  /** The sector as a link's query, so the list it opens is filtered the same way. */
  private readonly sectorQuery = computed(() => (this.sector() ? { sector: this.sector() } : null));
  /** A reply that does not say it counted the sector asked (an older server) is said, never shown as that sector's. */
  protected readonly sectorNote = computed(() => {
    const s = this.sector(),
      d = this.r.data();
    return s && d && d.sector !== s
      ? 'These figures are for all residents: the server did not apply the ' + sectorLabel(s) + ' filter.'
      : '';
  });

  protected readonly queueLink = computed(() => {
    const b = this.ctl.filters().barangay;
    return canOpenSub(this.access.current(), 'residents', 'verification-queue')
      ? {
          label: 'Open the verification queue',
          path: '/residents/verification-queue',
          query: { ...(b ? { barangay: b } : {}), ...this.sectorQuery() } as Record<string, string>,
        }
      : null;
  });

  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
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
    const since = f.id_claimed_recorded_since ? fmtDate(f.id_claimed_recorded_since) : '';
    const sinceDay = f.id_claimed_recorded_since ? f.id_claimed_recorded_since.slice(0, 10) : '';
    const shareOf = (n: number | null, prev: number | null) =>
      n === null || prev === null || prev === 0 ? '' : Math.round((n / prev) * 100) + '% of the step before';
    const say = (n: number | null, reason: string | null) =>
      n !== null
        ? formatCount(n)
        : reason === 'NO_ACCESS'
          ? 'Not in your access'
          : reason === 'DIGITAL_ID_SCOPE_NARROWER'
            ? 'Not shown: your Resident ID access covers fewer barangays'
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
    const day = fmtDate(f.id_claimed_recorded_since);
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
        g.label + (g.key === 'staff_entered_people' && g.recorded_since ? ' · recorded since ' + fmtDate(g.recorded_since) : '');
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
  /** v0.8 (UX-41, QA3-P10): the server decides what is hidden; the cards then stay without their numbers. */
  protected readonly table = computed(() => figuresOf(this.demo())?.age_by_sex ?? null);
  constructor() {
    effect(() => {
      const b = this.ctl.filters().barangay,
        s = this.sector(),
        may = canOpenSub(this.access.current(), 'residents', 'verification-queue'),
        n = this.phone() ? 5 : 10;
      untracked(() => {
        if (!may) {
          this.oldest.set([]);
          return;
        }
        this.queueApi.queue({ status: 'open', limit: n, ...(b ? { barangay: b } : {}), ...(s ? { sector: s } : {}) }).then(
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
      (c, j) => !(NO_SEX.includes(c) && t.rows.every((_, i) => t.cells[i][j].display === '0') && t.column_totals[j].display === '0'),
    );
  });
  protected readonly droppedLine = computed(() => {
    const t = this.table();
    const gone = (t?.columns ?? []).filter((_, j) => !this.keep()[j]).map((c) => this.colWord(c));
    if (!gone.length) return '';
    const all = t!.columns.filter((c) => NO_SEX.includes(c)).length;
    return gone.length === all ? 'Everyone is recorded as male or female.' : 'No one is recorded as ' + gone.join(' or ') + '.';
  });
  /** Who stands in the "Not stated" column (2 Jan 2027), in the server's words: it protects these numbers as it does the table. */
  protected readonly statedLine = computed(() => (this.table()?.hidden_table ? '' : (figuresOf(this.demo())?.not_stated ?? '')));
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
    return c === 'Prefer not' ? optionLabel(c) : c;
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
        // Round 6: why the claimed step has no share sits in an "i" beside "Claimed".
        tip: i === 4 ? this.claimNote() : '',
      };
    });
  });
  /**
   * Who is on the app as cards (Kim, 18 Dec 2026), from the table as the server protects it: "<5" and ranges read as sent,
   * and a hidden table keeps its cards without numbers, also when the server sends only its total.
   */
  protected readonly ageCards = computed<AgeCard[]>(() => {
    const t = this.table();
    if (!t) return [];
    const fi = this.col(['Female', 'Women', 'F']),
      mi = this.col(['Male', 'Men', 'M']);
    return (t.rows ?? Object.keys(AGE_WORDS)).map((row, i) => {
      const [name, ages, tall] = AGE_WORDS[row] ?? [this.band(row), '', 28];
      const c = t.hidden_table ? null : t.cells[i];
      const extra = (t.columns ?? [])
        .map((word, j) => ({ word, j }))
        .filter(({ j }) => c && j !== fi && j !== mi && !['0', 'hidden'].includes(c[j].display))
        .map(({ word, j }) => c![j].display + ' ' + (word === 'Not recorded' ? 'no sex' : this.colWord(word).toLowerCase()));
      return {
        key: row,
        name,
        ages,
        tall,
        senior: row === '60+',
        out: row === 'Not recorded',
        n: c ? t.row_totals[i].display : 'hidden',
        male: c?.[mi]?.display,
        female: c?.[fi]?.display,
        extra,
      };
    });
  });
  protected readonly ageTotal = computed<AgeTotal | null>(() => {
    const t = this.table();
    if (!t) return null;
    const of = (words: string[]) => (t.hidden_table ? undefined : t.column_totals[this.col(words)]?.display);
    return {
      n: formatCount(t.total),
      words: [t.total === 1 ? 'resident' : 'residents', 'on the app'],
      male: of(['Male', 'Men', 'M']),
      female: of(['Female', 'Women', 'F']),
    };
  });
  private col(words: string[]) {
    return this.table()?.columns?.findIndex((c) => words.includes(c)) ?? -1;
  }
  // GF-03 (R-s1 to R-s3), Residents board (owner, 24 Nov 2026): the section cards lead the page in the key-figure look,
  // each with its chart along the bottom, and only for a page the person can open. The figures are the blocks' own.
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
        tone: 'var(--brand)',
        path: '/residents/resident-registry',
        query: this.sectorQuery(),
        value: reg ? formatCount(reg.registered) : '',
        unit: 'registered',
        delta: reg
          ? { text: '+' + formatCount(reg.registered_in_range) + ' in this range', tone: reg.registered_in_range ? 'green' : 'slate' }
          : null,
        say: !reg && this.growthState() === 'denied' ? 'Not in your access' : '',
        sub: reg ? (this.sector() ? sectorLabel(this.sector()) : 'Resident accounts') + ' in your access' : '',
        // One week or none: the card's faint dashed line, so the three charts still line up.
        chart: reg ? { kind: 'line', points: this.cumulative() } : null,
        open: 'Open the registry',
      });
    if (canOpenSub(me, 'residents', 'verification-queue'))
      out.push({
        key: 'queue',
        title: 'Verification',
        icon: 'check',
        tone: 'var(--gold)',
        path: '/residents/verification-queue',
        query: this.sectorQuery(),
        value: v ? formatCount(v.waiting) : '',
        unit: 'waiting',
        delta:
          v && v.oldest_waiting_days !== null
            ? { text: 'oldest ' + waitDays(v.oldest_waiting_days, v.oldest_waiting_hours), tone: 'gold' }
            : null,
        say: !v && this.verState() === 'denied' ? 'Not in your access' : '',
        sub: v ? 'How long they have waited' : '',
        chart: v ? { kind: 'bars', bars: this.waitBars() } : null,
        open: 'Open the queue',
      });
    if (canOpenSub(me, 'residents', 'households'))
      out.push({
        key: 'households',
        title: 'Households',
        icon: 'home',
        tone: 'var(--brand)',
        path: '/residents/households',
        query: this.sectorQuery(),
        value: hh ? formatCount(hh.households) : '',
        unit: 'households',
        sub:
          hh && hh.with_another_member_on_the_app !== null
            ? formatCount(hh.with_another_member_on_the_app) + ' have another member on the app'
            : '',
        chart:
          hh && hh.households && hh.with_another_member_on_the_app !== null
            ? { kind: 'share', label: 'Another member on the app', share: hh.with_another_member_on_the_app / hh.households }
            : null,
        open: 'Open households',
      });
    return out;
  });
  /** The Verification card's three bars: the waiting block's own bands in short words, each in the color it has there. */
  private readonly waitBars = computed(() => {
    const short: Record<string, string> = {
      '2 days or more': '2+ days',
      'Under 1 day': 'Under 1 day',
      '1 to 2 days': '1–2 days',
      '3 days or more': '3+ days',
    };
    return this.ageParts().map((a) => ({ label: short[a.label] ?? a.label, value: a.value, tone: a.tone }));
  });
  /** UX-16 */
  protected readonly barangayWith = computed(() => this.barangayRows().filter((b) => b.value > 0));
  /** Columns that leave the fewest empty places at the end: one, two or three beside each other, and four as two by two. */
  protected readonly barangayCols = computed(() => {
    const n = this.barangayWith().length;
    return n === 4 ? 2 : Math.min(3, Math.max(1, n));
  });
  /** The barangays without anyone, in words beside the heading, so they need no line of their own. */
  protected readonly barangayAside = computed(() => {
    const none = this.barangayRows().length > 1 && this.barangayWith().length ? this.barangayRows().length - this.barangayWith().length : 0;
    return 'Counts only' + (none ? ' · none yet in ' + plural(none, 'other barangay', 'other barangays') : '');
  });
  /** UX-20: desktop rows. */
  protected readonly rows = computed(() =>
    rowRuns([
      [
        rowBlock(this.growthState(), 'Registered residents over time', this.reg()),
        rowBlock(this.funnelState(), 'From sign-up to Resident ID', this.fun()),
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
