import { Component, computed, inject } from '@angular/core';
import { serverSummary } from '../../core/overview';
import { AccessService, canOpenSub } from '../../core/access';
import { INCIDENT_TYPE_LABELS, PHASE_LABELS } from '../../core/incident-register-api';
import {
  BlockState, Kpi, Source, changeInWords, combineStates, filtered, kpi, rowBlock, figuresOf, formatCount, plural, readable, tileState, toWeeks, blockSentence, daysIn, rowRuns, seriesLine, rangeText,
} from '../../core/overview';
import { SakunaOverviewApi, StepTiming, Timing, barRows, duration, previous } from '../../core/sakuna-analytics-api';
import { BarList, Donut, TrendColumns } from '../live/sakuna-charts';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';

const STEP_LABELS: Record<string, string> = {
  received_to_validated: 'Received → Validated', validated_to_dispatched: 'Validated → Dispatched', dispatched_to_responding: 'Dispatched → Responding',
  responding_to_closure_review: 'Responding → Closure review', closure_review_to_closed: 'Closure review → Closed',
};
const PHASES = ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'];
const LEVELS: [string, string][] = [['danger', 'Danger'], ['warning', 'Warning'], ['info', 'Info']];
/** The Sakuna board's level tiles: Danger rose, Warning gold, Info blue (the level word is printed on each). */
const LEVEL_TONE: Record<string, string> = { danger: 'tone-rose', warning: 'tone-gold', info: 'tone-blue' };

/**
 * Sakuna overview (DB-13, OVERVIEW-SPEC §7.1) from the Sakuna v2 analytics and DB-10 to DB-12. Command (app and staff)
 * and older-app reports stay separate layers and are added only where both are readable. People checked in and people
 * reported by hand are never summed. One dispatch definition (report → first dispatch). Every block reads its own
 * source and says when it can't; a scoped person sees only their barangays.
 */
@Component({
  selector: 'app-sakuna-overview',
  imports: [OverviewFrame, OverviewBlock, BarList, TrendColumns, Donut],
  template: `
    <app-overview-frame section="sakuna" [ctl]="ctl" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [sectionFilter]="typeFilter" [generated]="generated()" [chip]="eventChip()">

      @if (rows()[0].show) {
      <app-overview-block heading="Incident trend" subject="Incident figures" [state]="incState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()" span="two"
        caption="Reports received per day · command and older-app reports are separate series, never added" emptyText="No incident reports in this range.">
        @if (trendPaired()) {
          <app-trend-columns caption="Reports received" [bucket]="trend().bucket" [points]="trend().a" [second]="trend().b" [names]="['App and staff (command)', 'Older app']" />
        } @else {
          <app-trend-columns [caption]="trend().name" [bucket]="trend().bucket" [points]="trend().a" />
        }
        @if (trendLine()) { <p class="muted">{{ trendLine() }}</p> }
      </app-overview-block>

      <app-overview-block heading="Incident pipeline" span="one" subject="Incident figures" [state]="pipeState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()"
        caption="Phases of the cases received in this range, as recorded" emptyText="No command cases in this range.">
        @if (c(); as d) { <app-bar-list caption="Command cases by phase" unit="cases" [rows]="phaseRows()" [limit]="8" /> }
        @if (l(); as d) { <p class="line"><b>Older app:</b> {{ legacyLine() }}</p> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="Where it is happening" span="two" subject="Incident figures" [state]="whereState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()"
        caption="App, staff and older-app reports, by barangay" [emptyText]="whereEmpty()" [footnote]="tileNote()">
        @if (tiles().length === 1) {
          <p class="line"><b>{{ ctl.choices().fixed ? 'Your barangay' : 'Barangay' }}: {{ tiles()[0].name }}</b> · {{ reports(tiles()[0].count) }}</p>
        } @else {
          <ul class="tiles" aria-label="Reports per barangay">
            @for (t of tiles(); track t.name) { <li [class]="'b' + t.band" [class.zero]="!t.count"><span>{{ t.name }}</span><b>{{ t.count }}</b></li> }
          </ul>
          @if (zeroCount()) { <p class="muted zeros">{{ zeroCount() }} {{ zeroCount() === 1 ? 'barangay' : 'barangays' }}: none</p> }
        }
      </app-overview-block>

      <app-overview-block heading="By type and source" span="one" subject="Incident figures" [state]="incState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()">
        <app-donut caption="By type" unit="reports" [rows]="typeRows()" [fallback]="typeFallback()" />
        <app-bar-list caption="By source" unit="reports" [rows]="sourceRows()" [note]="sourceNote()" />
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <app-overview-block heading="Evacuation centres" subject="Evacuation centre figures" [state]="centreState()" [source]="managed()" [error]="cen.error()" (retry)="cen.retry()" [wide]="true"
        caption="Approved centres in your access, fullest first · not filtered by incident type" emptyText="No centre has people checked in." [chips]="['Sample']"
        footnote="Centre names are samples until the LGU confirms them. Used is people present plus places reserved, out of approved capacity; the hatched part of each bar is the places reserved.">
        <div class="scroll-x fit" tabindex="0" role="region" aria-label="Evacuation centres table; scroll sideways for every column"><table class="as-cards">
          <thead><tr><th>Centre</th><th>Used</th><th>Present / capacity</th><th>Reserved <span class="muted">(held places)</span></th><th>Families</th></tr></thead>
          <tbody>@for (r of centreRows(); track r.id) {
            <tr><td>{{ r.name }}</td><td data-label="Used" class="usedc">@if (r.pPct !== null) { <span class="occ" aria-hidden="true"><span class="fill" [style.width.%]="r.pPct"></span><span class="held" [style.left.%]="r.pPct" [style.width.%]="r.rPct"></span></span> }<b>{{ r.used }}</b></td><td data-label="Present / capacity">{{ r.present }} / {{ r.capacity }}</td><td data-label="Reserved">{{ r.reserved }}</td><td data-label="Families">{{ r.families }}</td></tr>
          }</tbody>
        </table></div>
        @if (excludedLine()) { <p class="muted">{{ excludedLine() }}</p> }
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }

      @if (rows()[3].show) {
      <app-overview-block heading="Evacuee flows" subject="Evacuee flow figures" [state]="flowState()" [source]="flows()" [error]="cen.error()" (retry)="cen.retry()"
        caption="People, by when each movement was recorded · not filtered by incident type" emptyText="No arrivals or check-outs in this range.">
        @if (flowTotals(); as t) {
          <app-trend-columns caption="Movements" [bucket]="flowSeries().bucket" [points]="flowSeries().a" [second]="flowSeries().b" [names]="flowNames" [table]="false" />
          <dl class="kv">
            <div><dt>Arrived</dt><dd>{{ t.arrived }}</dd></div><div><dt>Transfer in</dt><dd>{{ t.tin }}</dd></div>
            <div><dt>Checked out</dt><dd>{{ t.out }}</dd></div><div><dt>Transfer out</dt><dd>{{ t.tout }}</dd></div>
            <div><dt>Net</dt><dd><b>{{ t.net > 0 ? '+' : '' }}{{ t.net }}</b> people</dd></div>
          </dl>
          <details><summary class="muted">Show as a table</summary>
            <div class="scroll-x fit" tabindex="0" role="region" aria-label="Evacuee flows by day table; scroll sideways for every column"><table><thead><tr><th>Day</th><th>Arrived</th><th>Transfer in</th><th>Checked out</th><th>Transfer out</th><th>Net</th></tr></thead>
              <tbody>@for (p of flowDays(); track p.start) { <tr><td>{{ day(p.start) }}</td><td>{{ p.arrived_people }}</td><td>{{ p.transfer_received_people }}</td><td>{{ p.checked_out_people }}</td><td>{{ p.transfer_departed_people }}</td><td>{{ net(p) }}</td></tr> }</tbody></table></div>
          </details>
        }
      </app-overview-block>

      <app-overview-block heading="Response times" subject="Response times" [state]="stepState()" [source]="cmd()" [error]="inc.error()" (retry)="inc.retry()"
        caption="App and staff (command) cases received in this range · median and 90th percentile, from recorded times"
        footnote="Older-app cases adopted into command are left out. The steps are a breakdown; they don't add up to the time to dispatch above.">
        <div class="scroll-x fit tight" tabindex="0" role="region" aria-label="Response times table; scroll sideways for every column"><table class="as-cards">
          <thead><tr><th>Step</th><th>Median</th><th>90% within</th><th>Cases</th></tr></thead>
          <tbody>@for (s of steps(); track s.step) {
            <tr><td>{{ s.label }}</td>
              @if (s.median !== null) { <td data-label="Median">{{ s.median }}</td><td data-label="90% within">{{ s.p90 }}</td> } @else { <td colspan="2" data-label="Median" class="muted">Too few cases to measure</td> }
              <td data-label="Cases">n={{ s.n }}</td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>
      } @else if (rows()[3].note) { <p class="muted rowfold">{{ rows()[3].note }}</p> }

      @if (rows()[4].show) {
      <app-overview-block heading="Advisories" subject="Advisory figures" [state]="advState()" [source]="advManaged() ?? advLegacy()" [error]="adv.error()" [notes]="advNotes()" (retry)="adv.retry()"
        caption="States as stored · not filtered by barangay or incident type" emptyText="No advisories in effect.">
        @if (am(); as a) {
          <p class="cap">In effect now, by level</p>
          <ul class="levels">@for (l of levelRows(); track l.key) { <li [class]="'lv ' + l.tone"><b>{{ l.value }}</b><span>{{ l.label }}</span></li> }</ul>
          <app-bar-list caption="Created in this range, by state" unit="advisories" [rows]="stateRows()" empty="None created in this range." />
          <app-trend-columns caption="Published" [bucket]="a.published_trend.bucket" [points]="a.published_trend.points" />
          <p class="muted">{{ plural(a.published_in_range ?? sumOf(a.published_trend.points), 'advisory', 'advisories') }} published in this range.</p>
        }
        @if (al(); as a) { <p class="line"><b>Older app:</b> {{ plural(a.in_effect_now, 'advisory', 'advisories') }} in effect, counted separately.</p> }
      </app-overview-block>

      <app-overview-block heading="Relief and stock" subject="Relief figures" [state]="reliefState()" [source]="relief() ?? stock()" [error]="sum.error()" [notes]="reliefNotes()" (retry)="sum.retry()"
        caption="Releases, low stock and relief requests waiting for review · not filtered by incident type"
        emptyText="No relief requests are waiting for review, no releases in this range and no stock below its low-stock line." [chips]="['Test stock']" [link]="reliefLink()">
        <dl class="kv stats">
          @if (rel(); as r) { <div><dt>Waiting for review</dt><dd>{{ pendingReview(r) }}</dd></div><div><dt>Releases in range</dt><dd>{{ r.releases_in_range }}</dd></div> }
          @if (stk(); as s) { <div><dt>Lots below the low-stock line</dt><dd>{{ s.low_stock_lots }} of {{ s.lots }}</dd></div> }
        </dl>
        @if (stk(); as s) {
          @if (s.items_low.length) {
            <ul class="low">@for (i of s.items_low.slice(0, listMax()); track i.lot_id) { <li><b>{{ i.item }}</b> · {{ i.warehouse }} · {{ i.available ?? 'Not recorded' }} of a {{ i.line }} {{ i.unit_code }} line</li> }</ul>
            @if (s.items_low.length > listMax()) { <p class="muted">{{ s.items_low.length - listMax() }} more on the stock page.</p> }
          }
        }
      </app-overview-block>
      } @else if (rows()[4].note) { <p class="muted rowfold">{{ rows()[4].note }}</p> }
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; }
    .line { font-size: var(--fs-sm); color: var(--text); } .line b { font-weight: 500; color: var(--ink); }
    .tiles { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-1); grid-template-columns: repeat(auto-fill, minmax(min(100%, 9.5rem), 1fr)); }
    .tiles li { display: flex; flex-direction: column; justify-content: space-between; gap: var(--s-1); min-height: calc(var(--s-8) + var(--s-4) + var(--s-0)); padding: var(--s-2); border-radius: var(--r-tile); font-size: var(--fs-xs); line-height: 1.2; border: 1px solid var(--line); }
    .tiles li b { font-size: var(--fs-lg); }
    .tiles li span { overflow-wrap: normal; word-break: normal; hyphens: manual; } .tiles li b { font-weight: 600; font-variant-numeric: tabular-nums; }
    .b0 { background: var(--white); color: var(--muted); } .b1 { background: var(--brand-100); border-color: var(--brand-100); } .b2 { background: var(--brand-300); border-color: var(--brand-300); } .b3 { background: var(--brand); border-color: var(--brand); color: var(--white); }
    .zeros { display: none; }
    @media (max-width: 480px) { .tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); } .tiles li.zero { display: none; } .zeros { display: block; } }
    .low { margin: 0; padding-left: var(--s-4); font-size: var(--fs-sm); display: flex; flex-direction: column; gap: var(--s-1); } .low b { font-weight: 500; }
    td { font-variant-numeric: tabular-nums; }
    .usedc { min-width: 11rem; } .usedc b { font-weight: 600; }
    .occ { position: relative; display: inline-block; vertical-align: middle; width: calc(100% - 3.5rem); max-width: 14rem; height: 10px; margin-right: var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .occ .fill { position: absolute; left: 0; top: 0; bottom: 0; background: var(--brand); }
    .occ .held { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(135deg, var(--brand) 0 3px, var(--brand-clear) 3px 6px); }
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .levels { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 6.5rem), 1fr)); gap: var(--s-2); }
    .lv { display: flex; flex-direction: column; gap: var(--s-0); padding: calc(var(--s-2) + var(--s-0)) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-xs); }
    .lv b { font-size: var(--fs-2xl); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .kv.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.5rem), 1fr)); gap: var(--s-2); margin: 0; }
    .kv.stats > div { display: flex; flex-direction: column-reverse; justify-content: flex-end; gap: var(--s-0); padding: calc(var(--s-2) + var(--s-0)) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); }
    .kv.stats dt { font-size: var(--fs-xs); color: var(--muted); } .kv.stats dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .rowfold { grid-column: 1 / -1; }
  `,
})
export class SakunaOverview {
  private readonly api = inject(SakunaOverviewApi);
  private readonly access = inject(AccessService);
  protected readonly plural = plural;
  readonly ctl = new OverviewController('sakuna', { apiSectionKey: 'type', sectionValues: () => Object.keys(INCIDENT_TYPE_LABELS) });
  // QA2-04: each reply is checked for the figures the page reads; anything else is the blocks' error state.
  readonly inc = this.ctl.reader((q, s) => this.api.incidents(q, s), {
    command: { total: 'number', by_phase: 'object', by_type: 'object', by_barangay: 'array', by_source: 'object', 'trend.points': 'array', timings: 'object', active_now: 'number?' },
    legacy: { total: 'number', by_status: 'object', by_type: 'object', by_barangay: 'array', 'trend.points': 'array', open_now: 'number' },
  });
  readonly cen = this.ctl.reader((q, s) => this.api.centres(q, s), {
    listing: { 'manual_occupancy.items': 'array' }, roster: { present_people: 'number', by_centre: 'array' }, managed: { by_centre: 'array', excluded: 'array' }, flows: { points: 'array' },
  });
  readonly adv = this.ctl.reader((q, s) => this.api.advisories(q, s), {
    managed: { in_effect_now: 'number', created_in_range: 'number', by_state: 'object', 'published_trend.points': 'array' }, legacy: { in_effect_now: 'number', created_in_range: 'number' },
  });
  readonly sum = this.ctl.reader((q, s) => this.api.summary(q, s), {
    stock: { lots: 'number', low_stock_lots: 'number', items_low: 'array' }, relief: { releases_in_range: 'number' },
  });
  private readonly phone = phoneWidth();
  protected readonly listMax = computed(() => (this.phone() ? 5 : 10));
  protected readonly typeFilter: SectionFilter = { label: 'Incident type', all: 'All incident types', options: Object.entries(INCIDENT_TYPE_LABELS).map(([value, label]) => ({ value, label })) };

  // ------------------------------------------------------------ sources and states
  readonly cmd = computed(() => sourceFrom(this.inc, (d) => d.command));
  readonly leg = computed(() => sourceFrom(this.inc, (d) => d.legacy));
  readonly listing = computed(() => sourceFrom(this.cen, (d) => d.listing));
  readonly roster = computed(() => sourceFrom(this.cen, (d) => d.roster));
  readonly managed = computed(() => sourceFrom(this.cen, (d) => d.managed));
  readonly flows = computed(() => sourceFrom(this.cen, (d) => d.flows));
  readonly advManaged = computed(() => sourceFrom(this.adv, (d) => d.managed));
  readonly advLegacy = computed(() => sourceFrom(this.adv, (d) => d.legacy));
  readonly stock = computed(() => sourceFrom(this.sum, (d) => d.stock));
  readonly relief = computed(() => sourceFrom(this.sum, (d) => d.relief));
  protected readonly c = computed(() => figuresOf(this.cmd()));
  protected readonly l = computed(() => figuresOf(this.leg()));
  protected readonly am = computed(() => figuresOf(this.advManaged()));
  protected readonly al = computed(() => figuresOf(this.advLegacy()));
  protected readonly rel = computed(() => figuresOf(this.relief()));
  protected readonly stk = computed(() => figuresOf(this.stock()));

  private readonly cmdState = computed(() => stateFrom(this.inc, this.cmd(), (d) => d.total === 0));
  private readonly legState = computed(() => stateFrom(this.inc, this.leg(), (d) => d.total === 0));
  readonly incState = computed(() => combineStates([this.cmdState(), this.legState()]));
  /** The pipeline's empty sentence is about command cases: with command unreadable, the older-app line is the body. */
  readonly pipeState = computed(() => (!readable(this.cmdState()) && readable(this.legState()) ? (this.legState() === 'partial' ? 'partial' : 'ok') : combineStates([this.cmdState(), this.legState()])));
  readonly whereState = this.incState;
  readonly centreState = computed(() => stateFrom(this.cen, this.managed(), (d) => !d.by_centre.some((c) => (c.present ?? 0) > 0)));
  readonly flowState = computed(() => stateFrom(this.cen, this.flows(), (d) => this.totalsOf(d.points).moved === 0));
  readonly stepState = computed(() => stateFrom(this.inc, this.cmd(), (d) => !d.step_timings?.length));
  private readonly advMState = computed(() => stateFrom(this.adv, this.advManaged(), (d) => d.in_effect_now === 0 && d.created_in_range === 0));
  private readonly advLState = computed(() => stateFrom(this.adv, this.advLegacy(), (d) => d.in_effect_now === 0 && d.created_in_range === 0));
  readonly advState = computed(() => combineStates([this.advMState(), this.advLState()]));
  private readonly relState = computed(() => stateFrom(this.sum, this.relief(), (d) => d.releases_in_range === 0 && d.pending_review === 0));
  private readonly stkState = computed(() => stateFrom(this.sum, this.stock(), (d) => d.low_stock_lots === 0));
  readonly reliefState = computed(() => combineStates([this.relState(), this.stkState()]));

  /** A store the person can't read, named in the block (never counted). */
  readonly storeNotes = computed(() => [this.note(this.cmdState(), 'App and staff reports (command)', this.cmd()), this.note(this.legState(), 'Older-app reports', this.leg())].filter(Boolean));
  readonly advNotes = computed(() => [this.note(this.advMState(), 'Advisories', this.advManaged()), this.note(this.advLState(), 'Older-app advisories', this.advLegacy())].filter(Boolean));
  readonly reliefNotes = computed(() => [this.note(this.relState(), 'Relief release figures', this.relief()), this.note(this.stkState(), 'Stock figures', this.stock())].filter(Boolean));
  private note(s: BlockState, subject: string, src: Source<unknown> | null): string {
    return s === 'denied' || s === 'unavailable' ? blockSentence(s, subject, src) : '';
  }

  // ------------------------------------------------------------ KPIs
  private links = computed(() => {
    const me = this.access.current(), f = this.ctl.filters();
    const q: Record<string, string> = { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}), ...(f.section ? { type: f.section } : {}) };
    const open = (sub: string) => canOpenSub(me, 'sakuna', sub);
    return {
      incidents: open('incident-reports') || open('command-and-response') ? { path: '/sakuna/incident-reports', query: q } : null,
      sos: open('incident-reports') || open('command-and-response') ? { path: '/sakuna/incident-reports', query: { ...q, type: 'sos' } } : null,
      evacuees: open('evacuee-monitoring') ? { path: '/sakuna/evacuee-monitoring' } : null,
      readiness: open('centre-readiness') ? { path: '/sakuna/centre-readiness' } : null,
      advisories: open('advisories-and-alerts') ? { path: '/sakuna/advisories-and-alerts' } : null,
    };
  });
  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(), i = this.inc.data();
    const c = this.c(), l = this.l();
    // v0.8 (QA3-B02): active is now, whatever the dates: command cases active now and older-app reports open now, as two
    // figures added only when both are readable. No change line: the previous range has no "now".
    const cs = tileState(this.cmdState()), ls = tileState(this.legState());
    const cNow = c?.active_now ?? null, lNow = l?.open_now ?? null;
    const tooMany = 'Too many active cases to count here';
    let active: Kpi;
    if (cs === 'loading' || ls === 'loading') active = { key: 'active', label: 'Active incidents', state: 'loading' };
    else if ((cs === 'ok' || cs === 'partial') && (ls === 'ok' || ls === 'partial')) {
      const part = cs === 'partial' || ls === 'partial', n = (cNow ?? 0) + (lNow ?? 0);
      active = cNow === null
        ? { key: 'active', label: 'Active incidents', state: 'unavailable', sub: tooMany + ' now; ' + formatCount(lNow ?? 0) + ' older-app ' + (lNow === 1 ? 'report is' : 'reports are') + ' open now', link: this.links().incidents }
        : { key: 'active', label: 'Active incidents', state: part ? 'partial' : 'ok', value: formatCount(n),
          sub: part ? 'At least ' + formatCount(n) + ' now; some records could not be read' : 'Now · ' + formatCount(cNow) + ' command · ' + formatCount(lNow ?? 0) + ' from the older app', link: this.links().incidents };
    } else if (cs === 'ok' || cs === 'partial') {
      active = kpi('active', 'Active incidents', this.cmd(), { value: (d) => d.active_now, sub: () => 'Now · command only; older-app reports are not in your access', nullAs: { state: 'unavailable', sub: tooMany }, link: this.links().incidents });
    } else if (ls === 'ok' || ls === 'partial') {
      active = kpi('active', 'Active incidents', this.leg(), { value: (d) => d.open_now ?? null, sub: () => 'Now · older app only; command reports are not in your access', link: this.links().incidents });
    } else active = { key: 'active', label: 'Active incidents', state: cs === 'error' || ls === 'error' ? 'error' : cs === 'unavailable' || ls === 'unavailable' ? 'unavailable' : 'denied' };

    const sos = kpi('sos', 'SOS in range', this.cmd(), { error: this.inc.error() ? 'x' : '', value: (d) => d.by_type['sos'] ?? 0, sub: () => 'App and staff reports',
      change: c ? changeInWords(c.by_type['sos'] ?? 0, previous(i, 'command', 'by_type.sos'), { kind: 'count', words: w }) : null, link: this.links().sos });

    const manual = figuresOf(this.listing())?.manual_occupancy.items.reduce((n, x) => n + (x.reported_occupancy ?? 0), 0);
    const people = kpi('people', 'People in centres', this.roster(), { error: this.cen.error() ? 'x' : '', value: (d) => d.present_people, unit: 'checked in',
      sub: () => (manual === undefined ? undefined : 'plus ' + formatCount(manual) + ' reported by hand, not checked in'), link: this.links().evacuees });

    const capacity = kpi('capacity', 'Capacity left', this.managed(), { error: this.cen.error() ? 'x' : '', value: (d) => d.capacity_residual_people,
      sub: (d) => (d.approved_capacity_people === null ? undefined : 'of ' + formatCount(d.approved_capacity_people) + ' approved places'),
      nullAs: { state: 'not_recorded', sub: 'No approved capacity is recorded for your centres' }, link: this.links().readiness });

    const am = this.am(), al = this.al();
    const lv = (k: string) => (am?.in_effect_by_level?.[k] ?? 0) + (al?.in_effect_by_level?.[k] ?? 0);
    const advisories = combineStates([this.advMState(), this.advLState()]);
    const inEffect: Kpi = !readable(advisories) ? { key: 'adv', label: 'Advisories in effect', state: tileState(advisories) } : {
      key: 'adv', label: 'Advisories in effect', state: advisories === 'partial' ? 'partial' : 'ok', value: formatCount((am?.in_effect_now ?? 0) + (al?.in_effect_now ?? 0)),
      sub: lv('danger') + ' Danger · ' + lv('warning') + ' Warning · ' + lv('info') + ' Info' + (am && al ? '' : am ? ' · older app not in your access' : ' · older app only'),
      link: this.links().advisories,
    };

    const t = c?.timings['to_first_dispatch'] as Timing | undefined;
    const dispatch = kpi('dispatch', 'Median time to dispatch', this.cmd(), { error: this.inc.error() ? 'x' : '', value: () => (t ? t.n : null),
      nullAs: { state: 'unavailable', sub: 'Not available from the server' }, link: this.links().incidents });
    if (t && (dispatch.state === 'ok' || dispatch.state === 'partial')) {
      dispatch.sub = 'Report to first dispatch · n=' + t.n;
      if (t.n < 5 || t.median_minutes === null) { dispatch.say = 'Too few cases to measure'; dispatch.change = null; }
      else {
        dispatch.value = duration(t.median_minutes);
        dispatch.change = dispatch.state === 'ok' ? changeInWords(t.median_minutes, previous(i, 'command', 'timings.to_first_dispatch.median_minutes'), {
          kind: 'median', unit: 'min', words: w, n: [t.n, previous(i, 'command', 'timings.to_first_dispatch.n')] }) : null;
      }
    }
    return [active, sos, people, capacity, inEffect, dispatch];
  });

  // ------------------------------------------------------------ the summary (Q-51)
  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
  readonly summary = computed(() => serverSummary([this.inc.data(), this.cen.data(), this.adv.data()]));
  readonly allTest = computed(() => {
    const replies = [this.inc.data(), this.cen.data(), this.adv.data(), this.sum.data()].filter((r) => !!r);
    return replies.length > 0 && replies.every((r) => r!.test_data === true);
  });
  readonly generated = computed(() => [this.inc.data(), this.cen.data(), this.adv.data(), this.sum.data()].map((r) => r?.generated_at));

  // ------------------------------------------------------------ blocks
  protected readonly trendPaired = computed(() => !!this.c() && !!this.l());
  protected readonly trend = computed(() => {
    const c = this.c()?.trend, l = this.l()?.trend;
    const bucket = c?.bucket ?? l?.bucket ?? 'day';
    const weekly = this.phone() && bucket === 'day' && daysIn(this.ctl.filters().from, this.ctl.filters().to) > 31;
    const pts = (p: { start: string; count: number }[] | undefined) => (weekly ? toWeeks(p ?? []) : p ?? []);
    return { bucket: weekly ? ('week' as const) : bucket, a: pts(c?.points ?? (c ? [] : l?.points)), b: pts(l?.points), name: c ? 'App and staff (command) reports' : 'Older-app reports' };
  });
  protected readonly phaseRows = computed(() => {
    const p = this.c()?.by_phase ?? {};
    const rows = PHASES.map((k) => ({ key: k, label: PHASE_LABELS[k], value: p[k] ?? 0 }));
    return (p['legacy_closed'] ?? 0) > 0 ? [...rows, { key: 'legacy_closed', label: PHASE_LABELS['legacy_closed'], value: p['legacy_closed'] }] : rows;
  });
  protected readonly legacyLine = computed(() => {
    const s = this.l()?.by_status ?? {};
    return ['New', 'Acknowledged', 'Closed'].map((k) => (s[k] ?? 0) + ' ' + k).join(' · ');
  });
  protected reports(n: number) { return plural(n, 'report', 'reports'); }
  /** Zero-filled within the person's own barangays only; another barangay is never drawn as 0. */
  protected readonly tiles = computed(() => {
    const f = this.ctl.filters(), names = f.barangay ? [f.barangay] : this.ctl.choices().names;
    const m = new Map<string, number>(names.map((n) => [n, 0]));
    for (const b of [...(this.c()?.by_barangay ?? []), ...(this.l()?.by_barangay ?? [])]) if (m.has(b.barangay)) m.set(b.barangay, m.get(b.barangay)! + b.count);
    const max = Math.max(1, ...m.values());
    return [...m.entries()].map(([name, count]) => ({ name, count, band: count ? Math.min(3, Math.ceil((count / max) * 3)) : 0 })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  });
  protected readonly zeroCount = computed(() => this.tiles().filter((t) => !t.count).length);
  protected readonly typeRows = computed(() => {
    const m: Record<string, number> = {};
    for (const s of [this.c()?.by_type, this.l()?.by_type]) for (const [k, v] of Object.entries(s ?? {})) m[k] = (m[k] ?? 0) + v;
    // Fixed order, so each type keeps its colour whatever its rank.
    return Object.keys(INCIDENT_TYPE_LABELS).filter((k) => m[k]).map((k) => ({ key: k, label: INCIDENT_TYPE_LABELS[k], value: m[k] }))
      .concat(Object.keys(m).filter((k) => !(k in INCIDENT_TYPE_LABELS) && m[k]).map((k) => ({ key: k, label: k, value: m[k] })));
  });
  protected readonly typeFallback = computed(() => this.typeRows().map((r) => r.label + ' ' + r.value).join(' · ') || 'No reports of any type.');
  protected readonly sourceNote = computed(() => (this.c() && this.l() ? '' : 'Not drawn: part of the whole is not in your access or not available, so the split would hide it.'));
  protected readonly sourceRows = computed(() => {
    const c = this.c(), l = this.l();
    return [
      { key: 'resident_app', label: 'Resident (app)', value: c?.by_source['resident_app'] ?? 0 },
      { key: 'staff_intake', label: 'Staff', value: c?.by_source['staff_intake'] ?? 0 },
      { key: 'older_app', label: 'Older app (incl. adopted)', value: (l?.total ?? 0) + (c?.by_source['legacy_adopted'] ?? 0) },
    ];
  });
  protected readonly centreRows = computed(() => {
    const m = figuresOf(this.managed()), roster = figuresOf(this.roster());
    const fam = new Map((roster?.by_centre ?? []).map((r) => [r.centre_id, r.present_families]));
    const show = (n: number | null | undefined) => (n === null || n === undefined ? 'Not recorded' : formatCount(n));
    return (m?.by_centre ?? []).map((r) => {
      const used = r.capacity ? (((r.present ?? 0) + (r.reserved ?? 0)) / r.capacity) * 100 : null;
      const pPct = r.capacity ? Math.min(100, ((r.present ?? 0) / r.capacity) * 100) : null, rPct = r.capacity && pPct !== null ? Math.min(100 - pPct, ((r.reserved ?? 0) / r.capacity) * 100) : 0;
      return { id: r.centre_id, name: r.name, usedN: used ?? -1, used: used === null ? 'Not recorded' : Math.round(used) + '%', pPct, rPct, present: show(r.present), capacity: show(r.capacity), reserved: show(r.reserved),
        families: show(r.families_present ?? fam.get(r.centre_id)) };
    }).sort((a, b) => b.usedN - a.usedN || a.name.localeCompare(b.name)).slice(0, this.listMax());
  });
  protected readonly excludedLine = computed(() => {
    const ex = figuresOf(this.managed())?.excluded ?? [];
    return ex.length ? 'Excludes ' + plural(ex.length, 'assigned centre', 'assigned centres') + ': ' + ex.map((e) => e.label).join(', ') + '.' : '';
  });
  private totalsOf(points: { arrived_people: number; checked_out_people: number; transfer_departed_people: number; transfer_received_people: number }[]) {
    const s = (k: 'arrived_people' | 'checked_out_people' | 'transfer_departed_people' | 'transfer_received_people') => points.reduce((n, p) => n + p[k], 0);
    const arrived = s('arrived_people'), tin = s('transfer_received_people'), out = s('checked_out_people'), tout = s('transfer_departed_people');
    return { arrived, tin, out, tout, net: arrived + tin - out - tout, moved: arrived + tin + out + tout };
  }
  protected readonly flowTotals = computed(() => { const f = figuresOf(this.flows()); return f ? this.totalsOf(f.points) : null; });
  protected readonly flowDays = computed(() => (figuresOf(this.flows())?.points ?? []).filter((p) => p.arrived_people + p.checked_out_people + p.transfer_departed_people + p.transfer_received_people > 0));
  protected readonly steps = computed(() => (this.c()?.step_timings ?? []).map((s: StepTiming) => ({
    step: s.step, label: STEP_LABELS[s.step] ?? s.step, n: s.n,
    median: s.median_minutes === null || s.n < (this.c()?.step_timings_min_n ?? 5) ? null : duration(s.median_minutes), p90: duration(s.p90_minutes),
  })));
  protected readonly levelRows = computed(() => LEVELS.map(([k, label]) => ({ key: k, label, value: this.am()?.in_effect_by_level?.[k] ?? 0, tone: LEVEL_TONE[k] })));
  protected readonly stateRows = computed(() => barRows(this.am()?.by_state));
  protected readonly filteredOut = computed(() => filtered(this.cmd()) && filtered(this.leg()));
  /** UX-20: the desktop rows; a row whose every block is denied folds into one line. */
  protected readonly rows = computed(() => rowRuns([
    [rowBlock(this.incState(), 'Incident trend', this.cmd() ?? this.leg()), rowBlock(this.pipeState(), 'Incident pipeline', this.cmd() ?? this.leg())],
    [rowBlock(this.whereState(), 'Where it is happening', this.cmd() ?? this.leg()), rowBlock(this.incState(), 'By type and source', this.cmd() ?? this.leg())], [rowBlock(this.centreState(), 'Evacuation centres', this.managed())],
    [rowBlock(this.flowState(), 'Evacuee flows', this.flows()), rowBlock(this.stepState(), 'Response times', this.cmd())],
    [rowBlock(this.advState(), 'Advisories', this.advManaged() ?? this.advLegacy()), rowBlock(this.reliefState(), 'Relief and stock', this.relief() ?? this.stock())],
  ]));
  /** UX-19: one barangay reads by name. */
  protected readonly whereEmpty = computed(() => (this.tiles().length === 1 ? this.tiles()[0].name + ': no incident reported in this range.' : 'No barangay reported an incident in this range.'));
  /** UX-23: one line from the figures under the trend. */
  protected readonly trendLine = computed(() => {
    const t = this.trend(), m = new Map<string, number>();
    for (const p of [...t.a, ...(this.trendPaired() ? t.b : [])]) m.set(p.start, (m.get(p.start) ?? 0) + p.count);
    return seriesLine([...m.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([start, count]) => ({ start, count })), ['report', 'reports'], t.bucket);
  });
  protected sumOf(points: { count: number }[]) { return points.reduce((n, p) => n + p.count, 0); }
  protected readonly flowNames = ['Arrived and transferred in', 'Checked out and transferred out'];
  /** UX-24: movements in and out per day (weekly on a phone over 31 days), never added together. */
  protected readonly flowSeries = computed(() => {
    const f = figuresOf(this.flows());
    const pts = f?.points ?? [];
    const a = pts.map((p) => ({ start: p.start, count: p.arrived_people + p.transfer_received_people }));
    const b = pts.map((p) => ({ start: p.start, count: p.checked_out_people + p.transfer_departed_people }));
    const weekly = this.phone() && (f?.bucket ?? 'day') === 'day' && daysIn(this.ctl.filters().from, this.ctl.filters().to) > 31;
    return weekly ? { bucket: 'week' as const, a: toWeeks(a), b: toWeeks(b) } : { bucket: f?.bucket ?? ('day' as const), a, b };
  });
  protected net(p: { arrived_people: number; checked_out_people: number; transfer_departed_people: number; transfer_received_people: number }) {
    const n = p.arrived_people + p.transfer_received_people - p.checked_out_people - p.transfer_departed_people;
    return (n > 0 ? '+' : '') + n;
  }
  protected day(d: string) { return rangeText(d, d); }
  /** v0.7: events have no "active" state of their own; the chip names the events with active cases in scope. */
  protected readonly eventChip = computed(() => {
    const ev = this.c()?.active_events ?? [];
    if (!ev.length) return '';
    const names = ev.slice(0, 2).map((e) => e.name).join(', ') + (ev.length > 2 ? ' and ' + (ev.length - 2) + ' more' : '');
    return (ev.length === 1 ? 'Event with active cases now: ' : 'Events with active cases now: ') + names;
  });
  protected pendingReview(r: { pending_review?: number | null; pending_review_reason?: string | null }) {
    if (typeof r.pending_review === 'number') return formatCount(r.pending_review);
    return r.pending_review_reason === 'NOT_BY_BARANGAY' ? 'Not counted by barangay' : r.pending_review_reason === 'ANALYTICS_LOCAL_LIMIT' ? 'Too many to count; choose a shorter date range' : 'Not available';
  }
  protected readonly tileNote = computed(() => (this.whereState() === 'ok' && this.tiles().length > 1 ? 'Each tile shows its count. Darker tiles have more reports, compared with the busiest barangay in this range.' : ''));
  protected readonly reliefLink = computed(() => (canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') ? { label: 'Open Relief & logistics', path: '/sakuna/relief-and-logistics' } : null));
}
