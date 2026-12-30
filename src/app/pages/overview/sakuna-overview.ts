import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { reasonText } from '../../core/overview';
import { AccessService, canOpenSub } from '../../core/access';
import { ServerClock } from '../../core/server-clock';
import { seesAllRelief } from '../../core/relief-catalogue-access';
import { plainQty, qtyUnit } from '../../core/relief-qty';
import { advisoriesLeftOut, limitedArea, noAdvisoryLine } from '../../core/advisory-scope';
import { INCIDENT_TYPE_LABELS } from '../../core/incident-register-api';
import {
  BlockState,
  Kpi,
  Source,
  combineStates,
  filtered,
  kpi,
  rowBlock,
  figuresOf,
  formatCount,
  plural,
  readable,
  tileState,
  toWeeks,
  blockSentence,
  daysIn,
  rowRuns,
  seriesLine,
  rangeText,
} from '../../core/overview';
import {
  ActiveIncident,
  ActiveIncidents,
  AdvisoryInEffect,
  ReliefByBarangay,
  SakunaOverviewApi,
  StepTiming,
  SupportNeeds,
  Timing,
  askFigures,
  awaitingValidation,
  duration,
  needsLatest,
  newField,
  openReportsLine,
} from '../../core/sakuna-analytics-api';
import { Icon } from '../../core/ui';
import { IncidentMap, MapPin } from '../live/incident-map';
import { waited } from '../board/board-kit';
import { CHARTS, ChartHover, ChartTip, Column, Layer, LegendItem, Part, dayShort, monthShort, shareText } from './charts';
import { readableKeys, seriesOf, weekAgoChange, withSpark } from '../../core/board-series';
import { OCCUPANCY_NOTE, occupancyBand } from './bands';
import { SectionCard } from './section-cards';
import { CoordinationApi } from '../../core/coordination-api';
import { LEVEL_LABEL, PinnedDisasters } from '../../core/disasters-api';
import { sakunaEntries } from '../../core/sakuna-groups';
import { tabByKey } from '../../core/nav';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame, SectionFilter } from './overview-frame';
import { PHASE_LABELS, phaseLabel, phaseTone } from '../../core/status';
import { SakunaUpkeepList, UPKEEP_KINDS, UpkeepKind, UpkeepReader, upkeepShown } from './sakuna-upkeep';
import { SakunaWaitingList, WAITING_KINDS, WaitingKind, WaitingReader, waitingShown } from './sakuna-waiting';

const STEP_LABELS: Record<string, string> = {
  received_to_validated: 'Received → Validated',
  validated_to_dispatched: 'Validated → Dispatched',
  dispatched_to_responding: 'Dispatched → Responding',
  responding_to_closure_review: 'Responding → Closure review',
  closure_review_to_closed: 'Closure review → Closed',
};
const PHASES = ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'];
const LEVELS: [string, string][] = [
  ['danger', 'Danger'],
  ['warning', 'Warning'],
  ['info', 'Info'],
];
/** The level pills of the advisories in effect: Danger rose, Warning gold, Info blue (the level word is printed on each). */
const LEVEL_PILL: Record<string, string> = { danger: 'tone-rose', warning: 'tone-gold', info: 'tone-blue' };
const LEVEL_WORD: Record<string, string> = Object.fromEntries(LEVELS);
/** The pipeline's bars, in the map's phase colours (each bar is named with its count beside it). */
const PHASE_BAR: Record<string, string> = {
  received: 'var(--brand)',
  validated: 'var(--gold)',
  dispatched: 'var(--slate)',
  responding: 'var(--processing)',
  closure_review: 'var(--slate)',
  closed: 'var(--green)',
  legacy_closed: 'var(--green)',
};

/** S-3: the board's display bins of report counts per barangay, with their words (the count is printed on every tile). */
const HEAT_WORDS = ['0', '1–2', '3–5', '6–9', '10 or more'];
const heatBand = (n: number) => (n <= 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 9 ? 3 : 4);
/** S-4: each type keeps its board colour whatever its rank. */
const TYPE_TONE: Record<string, string> = { sos: 'var(--rose)', flood: 'var(--brand)', rescue: 'var(--gold)' };
/**
 * Under a figure counted from the lists below it: since when it is old, that it is a minimum, or what it counts. Look check P2
 * (25 Dec 2026): "some lists could not be read in full" was cut on the card, and wrong when a list was only longer than what
 * is read; the notes under the lists say which and why.
 */
const listsSub = (sub: string, n: number, short: boolean, since: string) =>
  since ? 'Could not update since ' + since : short ? 'At least ' + formatCount(n) + '; not all was read' : sub;
/** GF-03: the section cards' icons, as on the board. */
const SECTION_ICON: Record<string, string> = {
  'incident-reports': 'alert',
  hotlines: 'phone',
  'evacuation-centres': 'home',
  'advisories-and-alerts': 'megaphone',
  'barangay-preparedness': 'shield',
  'relief-and-logistics': 'box',
  'damage-and-needs': 'doc',
  'reports-and-executive': 'dash',
};
/**
 * Sakuna overview (DB-13, OVERVIEW-SPEC §7.1) from the Sakuna v2 analytics and DB-10 to DB-12. Command (app and staff)
 * and older-app reports stay separate layers and are added only where both are readable. People checked in and people
 * reported by hand are never summed. One dispatch definition (report → first dispatch). Every block reads its own
 * source and says when it can't; a scoped person sees only their barangays.
 */
@Component({
  selector: 'app-sakuna-overview',
  imports: [OverviewFrame, OverviewBlock, RouterLink, IncidentMap, Icon, ChartTip, SakunaUpkeepList, SakunaWaitingList, ...CHARTS],
  template: `
    <app-overview-frame section="sakuna" [ctl]="ctl" [serverExport]="canExportFlag()" [kpis]="partKpis()" [allTest]="allTest()" [sectionFilter]="typeFilter" [generated]="generated()" [chip]="eventChip()" [sections]="sections()"
      [parts]="parts" [part]="part()" (partChange)="setPart($event)" [sectionsFolded]="true">
      <!-- Sakuna review (23 Dec 2026): the open disasters lead the overview, each one click from its page. -->
      @if (openDisasters().length) {
        <nav lead class="opendis" aria-label="Open disasters"><span class="odl">Open disasters</span>
          @for (d of openDisasters(); track d.id) {
            <a class="odchip" [routerLink]="['/sakuna/disasters', d.id]"><span [class]="'pill ' + (d.state === 'active' ? 'tone-rose' : 'tone-gold')">{{ d.state === 'active' ? 'Active' : 'Monitoring' }}</span><b>{{ d.name }}</b><span class="muted">{{ levelLabel[d.level] }}</span></a>
          }
        </nav>
      } @else if (disastersUnread()) { <p lead class="muted" role="status">The open disasters could not be read. The page tries again by itself.</p> }

      @if (part() === 'response') {
      @if (rows()[0].show) {
      <!-- FI-60 (24 Dec 2026): the map card is as tall as the pipeline beside it (cards in a row share one height), its link at its foot. -->
      <app-overview-block heading="Incident map" span="two" subject="Incident locations" [state]="activeState()" [source]="activeSrc()" [error]="inc.error()" (retry)="inc.retry()"
        emptyText="No incidents are active now." [link]="activeLink()">
        <app-incident-map class="ovmap" shape="tall" name="Map of active incidents" [pins]="mapPins()" emptyText="No active incident has a location.">
          <span>{{ locationLine() }}</span>
        </app-incident-map>
      </app-overview-block>

      <!-- UI review FE-04 (3 Dec 2026): the open phases count the incidents active now, as the queue and banner do; Closed counts this range. -->
      <app-overview-block heading="Incident pipeline" span="one" subject="Incident figures" [state]="pipeState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()"
        [caption]="pipelineCaption()" emptyText="No incidents are open now, and none closed in this range.">
        @if (sosChip(); as s) {
          <span head>@if (s.link) { <a class="pill tone-rose chipl" [routerLink]="s.link.path" [queryParams]="s.link.query ?? null">{{ s.text }}</a> } @else { <span class="pill tone-rose">{{ s.text }}</span> }</span>
        }
        @if (c(); as d) {
          <app-label-bars name="Incidents by phase" [rows]="phaseBars()" [height]="8" />
          <p class="muted">{{ pipelineLine() }}</p>
          <p class="line">{{ medianLine() }}</p>
        }
        <!-- UI review FE-07: why the older app is counted apart is in the Sakuna FAQ; the line shows only when it has reports. -->
        @if (legacyShown()) { <p class="line"><b>Older app:</b> {{ legacyLine() }}</p> }
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="Incident queue" span="two" subject="Active incidents" [state]="activeState()" [source]="activeSrc()" [error]="inc.error()" (retry)="inc.retry()"
        aside="Newest first" emptyText="No incidents are active now." [link]="activeLink()" [bareEmpty]="true">
        @if (queue().length) {
          <div class="scroll-x"><table class="q"><caption class="sr-only">Newest active incidents</caption>
            <thead><tr><th scope="col">Reference</th><th scope="col">Type</th><th scope="col">Barangay</th><th scope="col">Phase</th><th scope="col">Updated</th></tr></thead>
            <tbody>@for (r of queue(); track r.id) {
              <tr><td>@if (r.link) { <a [routerLink]="r.link">{{ r.ref }}</a> } @else { {{ r.ref }} }</td><td>{{ r.type }} @if (r.sos) { <span class="pill tone-rose plain">SOS</span> }</td><td>{{ r.barangay }}</td>
                <td><span [class]="'pill plain ' + r.tone">{{ r.phase }}</span></td><td class="muted">{{ r.when }}</td></tr>
            }</tbody>
          </table></div>
        }
      </app-overview-block>

      <app-overview-block heading="Advisories in effect" span="one" subject="Advisories in effect" [state]="advItemsState()" [source]="advItemsSrc()" [error]="adv.error()" [notes]="advNotes()" (retry)="adv.retry()"
        [emptyText]="noAdvisories()" [link]="advisoriesLink()" [bareEmpty]="!al()?.in_effect_now && !advNotes().length">
        <ul class="advs">@for (a of advItems(); track a.id) {
          <li>@if (a.link) { <a [routerLink]="a.link"><span class="t">{{ a.title }}</span><span class="s"><span [class]="'pill plain ' + a.tone">{{ a.level }}</span> {{ a.area }}</span></a> }
            @else { <span class="t">{{ a.title }}</span><span class="s"><span [class]="'pill plain ' + a.tone">{{ a.level }}</span> {{ a.area }}</span> }</li>
        }</ul>
        @if (al(); as o) { @if (o.in_effect_now) { <p class="muted">Plus {{ plural(o.in_effect_now, 'older-app advisory', 'older-app advisories') }} in effect, counted separately.</p> } }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }
      } @else if (part() === 'trends') {

      @if (rows()[2].show) {
      <app-overview-block heading="Incident trend" subject="Incident figures" [state]="incState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()" span="two"
        emptyText="No incident reports in this range.">
        <span head class="hx"><app-legend [items]="trendLegend()" /><button type="button" class="linkish" [attr.aria-expanded]="trendTable()" (click)="trendTable.set(!trendTable())">{{ trendTable() ? 'Hide the table' : 'View as table' }}</button></span>
        <app-stacked-columns [name]="'Incident reports per ' + trend().bucket" [bucket]="headOf(trend().bucket)" [columns]="trendCols()" [layers]="trendLayers()" [table]="trendTable()" [fill]="true" [height]="240" />
        <p class="muted">{{ trendLine() }}</p>
      </app-overview-block>

      <app-overview-block heading="By type and source" span="one" subject="Incident figures" [state]="incState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()" aside="In range">
        <div class="tsrc">
          <div>
            <app-donut-chart name="Incident reports by type" unit="incidents" [parts]="typeParts()" [showPct]="true" [size]="148" />
            @if (otherLine()) { <p class="muted">{{ otherLine() }}</p> }
          </div>
          <div>
            <h3 class="cap">By source</h3>
            @if (sourceNote()) { <p class="muted" role="status">{{ sourceNote() }}</p> } @else {
              <app-segment-bar name="Incident reports by source" [segments]="sourceParts()" [height]="10" />
              <app-legend [column]="true" [items]="sourceLegend()" />
            }
          </div>
        </div>
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }

      @if (rows()[3].show) {
      <app-overview-block heading="Where it is happening" span="half" subject="Incident figures" [state]="whereState()" [source]="cmd() ?? leg()" [error]="inc.error()" [filteredOut]="filteredOut()" [notes]="storeNotes()" (retry)="inc.retry()"
        [aside]="whereAside()" [emptyText]="whereEmpty()">
        @if (tiles().length === 1) {
          <p class="line"><b>{{ ctl.choices().fixed ? 'Your barangay' : 'Barangay' }}: {{ tiles()[0].name }}</b> · {{ reports(tiles()[0].count) }}</p>
        } @else {
          <div class="tilebox" #tb (mouseleave)="tileHv.hide()">
            <ul class="tiles" aria-label="Reports per barangay" [class.hov]="tileHv.active() !== null">
              @for (t of tiles(); track t.name; let i = $index) { <li [class]="'b' + t.band" [class.zero]="!t.count" [class.on]="tileHv.active() === i" (mouseenter)="tileTip(tb, i, $event)">@if (tileLink(t); as to) { <a [routerLink]="to.path" [queryParams]="to.query" [attr.aria-label]="t.name + ': ' + reports(t.count)"><span>{{ t.name }}</span><b>{{ t.count }}</b></a> } @else { <span>{{ t.name }}</span><b>{{ t.count }}</b> }</li> }
            </ul>
            <app-chart-tip [hover]="tileHv" />
          </div>
          @if (zeroCount()) { <p class="muted zeros">{{ zeroCount() }} {{ zeroCount() === 1 ? 'barangay' : 'barangays' }}: none</p> }
          <p class="hkey" aria-hidden="true">@for (b of heatKey; track b; let i = $index) { <span [class]="'k b' + i"></span>{{ b }} }</p>
        }
      </app-overview-block>

      <app-overview-block heading="Response times" span="half" subject="Response times" [state]="stepState()" [source]="cmd()" [error]="inc.error()" (retry)="inc.retry()"
        caption="App and staff (command) cases received in this range · median and 90th percentile, from recorded times">
        <span head><app-legend [items]="timeLegend" /></span>
        <dl class="kv stats">
          <div><dt>Report to dispatch, median</dt><dd [class.few]="!isFigure(dispatchTile())">{{ dispatchTile() }}</dd></div>
          <div><dt>Report to responding, median</dt><dd [class.few]="!isFigure(respondTile())">{{ respondTile() }}</dd></div>
          <div><dt>Cases with recorded times</dt><dd>{{ timedCases() }}</dd></div>
        </dl>
        <app-dumbbell [rows]="stepRows()" [spread]="true" />
      </app-overview-block>
      } @else if (rows()[3].note) { <p class="muted rowfold">{{ rows()[3].note }}</p> }
      } @else if (part() === 'mine') {
      <!-- FI-29 (24 Dec 2026): what waits for this person's action across Sakuna, oldest first, each row opening its page. -->
      <app-sakuna-waiting [reader]="waiting" [barangay]="ctl.filters().barangay" />
      } @else if (part() === 'upkeep') {
      <!-- FI-49 (24 Dec 2026): what is due between disasters, from every list the person can open, soonest first. -->
      <app-sakuna-upkeep [reader]="upkeep" [barangay]="ctl.filters().barangay" />
      } @else {

      @if (evRows()[0].show) {
      <app-overview-block heading="Evacuation center occupancy" [span]="needsHidden() ? 'full' : 'two'" subject="Evacuation center figures" [state]="centreState()" [source]="managed()" [error]="cen.error()" (retry)="cen.retry()"
        aside="People present / capacity" emptyText="No center has people checked in." [chips]="sampleCentres() ? ['Sample'] : []" [footnote]="centreFoot()" [link]="evacueesLink()">
        <span head><button type="button" class="linkish" [attr.aria-expanded]="centreTable()" (click)="centreTable.set(!centreTable())">{{ centreTable() ? 'Hide the table' : 'View as table' }}</button></span>
        @if (centreTable()) {
          <div class="scroll-x fit" tabindex="0" role="region" aria-label="Evacuation centers table; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Evacuation centers</caption>
            <thead><tr><th>Center</th><th>Used</th><th>Present / capacity</th><th>Reserved <span class="muted">(held places)</span></th><th>Families</th><th>Band</th></tr></thead>
            <tbody>@for (r of centreRows(); track r.id) {
              <tr><td>{{ r.name }}@if (r.barangay) { <span class="muted sub2">{{ r.barangay }}</span> }</td>
                <td data-label="Used"><b>{{ r.used }}</b></td><td data-label="Present / capacity">{{ r.present }} / {{ r.capacity }}</td><td data-label="Reserved">{{ r.reserved }}</td><td data-label="Families">{{ r.families }}</td>
                <td data-label="Band">@if (r.band; as b) { <span [class]="'pill ' + b.pill">{{ b.word }}</span> } @else { <span class="muted">Not recorded</span> }</td></tr>
            }</tbody>
          </table></div>
        } @else {
          <ul class="occl" aria-label="Centers, fullest first">@for (r of centreRows(); track r.id) {
            <li><span class="nm"><span class="t">{{ r.name }}</span><span class="s">@if (r.barangay) { Brgy. {{ r.barangay }} · }{{ r.families }} {{ r.families === '1' ? 'family' : 'families' }}</span></span>
              @if (r.pPct !== null) { <span class="occ" aria-hidden="true" [style.--band]="r.band?.fill ?? 'var(--brand)'"><span class="fill" [style.width.%]="r.pPct"></span><span class="held" [style.left.%]="r.pPct" [style.width.%]="r.rPct"></span></span> } @else { <span></span> }
              <b>{{ r.present }} / {{ r.capacity }}</b>
              @if (r.band; as b) { <span [class]="'pill ' + b.pill">{{ r.used }} · {{ b.word }}</span> } @else { <span class="muted">Not recorded</span> }</li>
          }</ul>
        }
        @if (centreHead().length) { <p class="sumrow">@for (x of centreHead(); track x) { <span>{{ x }}</span> }</p> }
        @if (excludedLine()) { <p class="muted">{{ excludedLine() }}</p> }
      </app-overview-block>

      @if (!needsHidden()) {
      <app-overview-block heading="Family support needs" span="one" subject="Family support needs" [state]="needsState()" [source]="needsSrc()" [error]="cen.error()" (retry)="cen.retry()"
        [aside]="needsAside()" caption="Recorded needs of families in the centers · a family can have more than one" emptyText="No needs are recorded for the families in the centers." [link]="vulnerabilityLink()">
        <app-label-bars name="Families by recorded need" [rows]="needBars()" [height]="8" />
        @if (needsUnrecorded()) { <p class="muted">{{ needsUnrecorded() }}</p> }
      </app-overview-block>
      }
      } @else if (evRows()[0].note) { <p class="muted rowfold">{{ evRows()[0].note }}</p> }

      @if (evRows()[1].show) {
      <app-overview-block heading="Relief handed out by barangay" [span]="reliefBare() ? 'one' : 'two'" subject="Relief hand-out figures" [state]="reliefBrgyState()" [source]="reliefBrgySrc()" [error]="sum.error()" (retry)="sum.retry()"
        [aside]="reliefBrgyAside()" [emptyText]="ownRelief() ? 'No relief was handed out from your warehouses in this range.' : 'No relief was handed out in this range.'" [link]="reliefLink()" [bareEmpty]="true">
        <app-label-bars name="Relief handed out by barangay" [rows]="reliefBars()" [height]="8" [spread]="reliefBars().length < 5" />
      </app-overview-block>

      <app-overview-block heading="Operational reports" [span]="reliefBare() ? 'two' : 'one'" subject="Operational reports" [state]="reportsState()" emptyText="None of these reports is in your access.">
        <ul class="reps" [class.duo]="reliefBare()">@for (r of opReports(); track r.name) {
          <li><app-icon name="doc" [size]="16" /><span><span class="t">{{ r.name }}</span><span class="s">{{ r.sub }}</span></span><a [routerLink]="r.path" [queryParams]="r.query" [attr.aria-label]="'View ' + r.name">View</a></li>
        }</ul>
      </app-overview-block>
      } @else if (evRows()[1].note) { <p class="muted rowfold">{{ evRows()[1].note }}</p> }

      @if (evRows()[2].show) {
      <app-overview-block heading="Evacuee flows" span="two" subject="Evacuee flow figures" [state]="flowState()" [source]="flows()" [error]="cen.error()" (retry)="cen.retry()"
        caption="People, by when each movement was recorded" emptyText="No arrivals or check-outs in this range.">
        @if (flowTotals(); as t) { <span head class="hx"><app-legend [items]="flowLegend" /><b class="net" [class.up]="t.net > 0" [class.down]="t.net < 0">Net {{ signed(t.net) }}</b></span> }
        @if (flowTotals(); as t) {
          <app-diverging-columns name="Evacuee movements per day" [columns]="flowCols()" [upLayers]="flowUp" [downLayers]="flowDown" />
          <p class="muted">Net {{ signed(t.net) }} in this range: {{ t.arrived }} arrived, {{ t.tin }} transferred in, {{ t.out }} checked out, {{ t.tout }} transferred out.</p>
        }
      </app-overview-block>

      <app-overview-block heading="Relief and stock" span="one" subject="Relief figures" [state]="reliefState()" [source]="reliefSrc()" [error]="sum.error()" [notes]="reliefNotes()" (retry)="sum.retry()"
        [caption]="ownRelief() ? 'Hand-outs and low stock of your warehouses, and relief requests waiting for review' : 'Hand-outs, low stock and relief requests waiting for review'"
        [emptyText]="ownRelief() ? 'No relief requests are waiting for review. Your warehouses have no hand-outs in this range and no stock below its low-stock level.' : 'No relief requests are waiting for review, no hand-outs in this range and no stock below its low-stock level.'" [chips]="stockChips()" [link]="reliefLink()">
        <dl class="kv stats">
          @if (rel(); as r) { <div><dt>Waiting for review</dt><dd>{{ pendingReview(r) }}</dd></div> }
          @if (stk(); as s) { <div><dt>Batches running low</dt><dd>{{ s.low_stock_lots }} of {{ s.lots }}</dd></div> }
          @if (rel(); as r) { <div><dt>Hand-outs in range</dt><dd>{{ r.releases_in_range }}</dd></div> }
        </dl>
        @if (stk(); as s) {
          @if (s.items_low.length) {
            <p class="cap">Below the low-stock level</p>
            <ul class="low">@for (i of s.items_low.slice(0, listMax()); track i.lot_id) { <li><span>{{ i.item }} <span class="muted">· {{ i.warehouse }}</span></span><span class="oh"><b>{{ i.available === null ? 'Not counted' : plainQty(i.available) }}</b> free to give · level {{ qtyUnit(i.line, i.unit_code) }}</span></li> }</ul>
            @if (s.items_low.length > listMax()) { <p class="muted">{{ s.items_low.length - listMax() }} more on the stock page.</p> }
          }
        }
      </app-overview-block>
      } @else if (evRows()[2].note) { <p class="muted rowfold">{{ evRows()[2].note }}</p> }
      }
    </app-overview-frame>
  `,
  styles: `
    .opendis { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .odl { font-size: var(--fs-sm); color: var(--muted); }
    .odchip { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-1) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--ink); text-decoration: none; font-size: var(--fs-sm); }
    .odchip:hover { border-color: var(--brand); }
    .odchip b { font-weight: 500; }
    :host { display: block; }
    .line { font-size: var(--fs-sm); color: var(--text); } .line b { font-weight: 500; color: var(--ink); }
    .hx { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); }
    .linkish { background: none; border: 0; padding: 0; min-height: var(--ctl-sm); color: var(--brand-700); font-size: var(--fs-sm); text-decoration: underline; cursor: pointer; }
    .linkish:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    /* Designer (9 Dec 2026): one-line tiles (name, then the count at the right), so the map is as tall as the card beside it. */
    /* When the card beside it is taller, the tile rows share the spare height evenly (auto rows stretch), so no blank strip is left under the key. */
    .tilebox { position: relative; flex: 1 1 auto; display: flex; flex-direction: column; }
    .tiles { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-1); grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); flex: 1 1 auto; grid-auto-rows: minmax(var(--ctl-sm), auto); align-content: stretch; }
    .tiles li { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); min-height: var(--ctl-sm); padding: var(--s-1) var(--s-2) var(--s-1) calc(var(--s-2) + var(--s-0)); border-radius: var(--r-sm); font-size: var(--fs-xs); line-height: 1.2; border: 1px solid transparent; transition: opacity 0.15s ease, box-shadow 0.15s ease; }
    .tiles li span { min-width: 0; overflow-wrap: normal; word-break: normal; hyphens: manual; } .tiles li b { flex: none; font-size: var(--fs-md); font-weight: 600; font-variant-numeric: tabular-nums; }
    .tiles.hov li:not(.on) { opacity: 0.55; } .tiles li.on { box-shadow: 0 0 0 2px var(--ink); }
    .tiles li a { flex: 1; min-width: 0; align-self: stretch; display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); color: inherit; text-decoration: none; }
    @media (prefers-reduced-motion: reduce) { .tiles li { transition: none; } }
    .b0 { background: var(--white); border-color: var(--line) !important; color: var(--text); } .b1 { background: var(--brand-100); } .b2 { background: var(--brand-300); color: var(--ink); }
    .b3 { background: var(--brand); color: var(--white); } .b4 { background: var(--brand-800); color: var(--white); }
    .hkey { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); margin: 0; font-size: var(--fs-xs); color: var(--text); }
    .hkey .k { width: 12px; height: 12px; border-radius: 3px; border: 1px solid transparent; margin-left: var(--s-1); }
    .zeros { display: none; }
    @media (max-width: 760px) { .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @media (max-width: 480px) { .tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); } .tiles li.zero { display: none; } .zeros { display: block; } }
    .low { list-style: none; margin: 0; padding: 0; font-size: var(--fs-sm); display: flex; flex-direction: column; } .low li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-1) var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); } .low b { font-weight: 600; color: var(--rose); }
    td { font-variant-numeric: tabular-nums; } td b { font-weight: 600; } .sub2 { display: block; font-size: var(--fs-xs); }
    .usedc { min-width: 11rem; }
    .occ { position: relative; display: block; width: 100%; min-width: 8rem; height: 8px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .occ .fill { position: absolute; left: 0; top: 0; bottom: 0; background: var(--band); }
    .occ .held { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(135deg, var(--band) 0 3px, var(--white) 3px 6px); }
    .sumrow { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-5); margin: 0; font-size: var(--fs-sm); color: var(--text); }
    .cap { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    /* 30 Dec 2026 (no dead space): the map takes the height its card shares with the pipeline beside it; alone in its row (a phone, a tablet) it is this tall. */
    .ovmap { --map-min: 14rem; }
    /* 30 Dec 2026 (no dead space): on a tablet this card is as wide as the page, so the types and the sources stand side by side. */
    .tsrc, .tsrc > div { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    @media (min-width: 640px) and (max-width: 999px) { .tsrc { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; column-gap: var(--s-7); } }
    .big { margin: 0; font-size: var(--fs-sm); color: var(--text); } .big b { font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); margin-right: var(--s-1); }
    .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .net { font-size: var(--fs-sm); font-weight: 600; } .net.up { color: var(--green); } .net.down { color: var(--rose); }
    .levels { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); } .levels > * { flex: 1 1 6.5rem; }
    .lv { display: flex; flex-direction: column; gap: var(--s-0); padding: calc(var(--s-2) + var(--s-0)) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-xs); }
    .lv b { font-size: var(--fs-2xl); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; }
    /* Ella (27 Dec 2026): the figures share the card's width; one that goes to the next line takes that whole line, so no cell stays empty. */
    .kv.stats { display: flex; flex-wrap: wrap; gap: var(--s-2); margin: 0; }
    .kv.stats > div { flex: 1 1 6.5rem; min-width: 0; display: flex; flex-direction: column-reverse; justify-content: flex-end; gap: var(--s-0); padding: calc(var(--s-2) + var(--s-0)) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); }
    .kv.stats dt { font-size: var(--fs-xs); color: var(--muted); } .kv.stats dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    /* Designer (9 Dec 2026): "Too few cases" is a note, not a figure: it reads quietly, so the measured figures stand out. */
    .kv.stats dd.few { font-size: var(--fs-md); font-weight: 500; color: var(--muted); }
    .rowfold { grid-column: 1 / -1; }
    .chipl { text-decoration: none; } .chipl:hover { text-decoration: underline; }
    .q { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    .q th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-1) var(--s-2); }
    .q td { padding: var(--s-2); border-top: 1px solid var(--slate-50); color: var(--text); white-space: nowrap; } .q td .pill { margin-left: var(--s-1); } .q td:nth-child(4) .pill { margin-left: 0; }
    @media (max-width: 560px), (min-width: 1001px) and (max-width: 1100px) { .q th, .q td { padding-inline: var(--s-1); } }
    .q a, .q b { font-weight: 500; color: var(--ink); }
    .advs, .occl, .reps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .advs li > a, .advs li { display: flex; flex-direction: column; gap: var(--s-0); }
    .advs li { padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); } .advs li:first-child { border-top: 0; }
    .advs a { color: inherit; text-decoration: none; min-height: var(--ctl-sm); } .advs a:hover .t { text-decoration: underline; }
    .advs .t, .reps .t, .occl .t { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .advs .s, .reps .s, .occl .s { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .occl { gap: var(--s-3); }
    .occl li { display: grid; grid-template-columns: minmax(0, 13rem) minmax(4rem, 1fr) auto auto; align-items: center; gap: var(--s-3); font-size: var(--fs-sm); }
    .occl .nm { display: flex; flex-direction: column; min-width: 0; } .occl b { font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }
    @media (max-width: 640px) { .occl li { grid-template-columns: minmax(0, 1fr) auto; } .occl .occ { grid-column: 1 / -1; grid-row: 2; } .occl li > .pill, .occl li > .muted { grid-column: 1 / -1; justify-self: start; } }
    .reps li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--s-3); padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); } .reps li:first-child { border-top: 0; }
    .reps app-icon { color: var(--brand-700); } .reps .nm { display: flex; flex-direction: column; } .reps a { font-size: var(--fs-sm); font-weight: 500; min-height: var(--ctl-sm); display: inline-flex; align-items: center; }
    .reps li > span { display: flex; flex-direction: column; min-width: 0; }
    /* 30 Dec 2026 (no dead space): beside a relief card with no figures the four reports take the wide place, two by two, as tall as the card. */
    @media (min-width: 1000px) { .reps.duo { flex: 1 1 auto; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--s-7); } .reps.duo li:nth-child(2) { border-top: 0; } }
    /* The same on a tablet, where the card is as wide as the page. */
    @media (min-width: 640px) and (max-width: 999px) { .reps { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--s-7); } .reps li:nth-child(2) { border-top: 0; } }
  `,
})
export class SakunaOverview {
  private readonly api = inject(SakunaOverviewApi);
  private readonly serverClock = inject(ServerClock);
  private readonly access = inject(AccessService);
  protected readonly plural = plural;
  protected readonly plainQty = plainQty;
  protected readonly qtyUnit = qtyUnit;
  readonly ctl = new OverviewController('sakuna', { apiSectionKey: 'type', sectionValues: () => Object.keys(INCIDENT_TYPE_LABELS) });
  // QA2-04: each reply is checked for the figures the page reads; anything else is the blocks' error state.
  // A figures route the person's sub functions don't cover is not asked: its blocks read as not in access.
  readonly inc = this.ctl.reader((q, s) => askFigures(this.access.current(), 'incidents', () => this.api.incidents(q, s)), {
    command: {
      total: 'number',
      by_phase: 'object',
      by_type: 'object',
      by_barangay: 'array',
      by_source: 'object',
      'trend.points': 'array',
      timings: 'object',
      active_now: 'number?',
    },
    legacy: { total: 'number', by_status: 'object', by_type: 'object', by_barangay: 'array', 'trend.points': 'array', open_now: 'number' },
  });
  readonly cen = this.ctl.reader((q, s) => askFigures(this.access.current(), 'centres', () => this.api.centres(q, s)), {
    listing: { 'manual_occupancy.items': 'array' },
    roster: { present_people: 'number', by_centre: 'array' },
    managed: { by_centre: 'array', excluded: 'array' },
    flows: { points: 'array' },
  });
  readonly adv = this.ctl.reader((q, s) => askFigures(this.access.current(), 'advisories', () => this.api.advisories(q, s)), {
    managed: { in_effect_now: 'number', created_in_range: 'number', by_state: 'object', 'published_trend.points': 'array' },
    legacy: { in_effect_now: 'number', created_in_range: 'number' },
  });
  readonly sum = this.ctl.reader((q, s) => askFigures(this.access.current(), 'summary', () => this.api.summary(q, s)), {
    stock: { lots: 'number', low_stock_lots: 'number', items_low: 'array' },
    relief: { releases_in_range: 'number' },
  });
  private readonly phone = phoneWidth();
  protected readonly listMax = computed(() => (this.phone() ? 5 : 10));
  protected readonly typeFilter: SectionFilter = {
    label: 'Incident type',
    all: 'All incident types',
    options: Object.entries(INCIDENT_TYPE_LABELS).map(([value, label]) => ({ value, label })),
  };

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
  /** D2 (25 Dec 2026): releases and stock are counted from the person's own warehouses, so a 0 names whose it is. */
  protected readonly ownRelief = computed(() => !seesAllRelief(this.access));
  protected readonly stk = computed(() => figuresOf(this.stock()));

  private readonly cmdState = computed(() => stateFrom(this.inc, this.cmd(), (d) => d.total === 0));
  private readonly legState = computed(() => stateFrom(this.inc, this.leg(), (d) => d.total === 0));
  readonly incState = computed(() => combineStates([this.cmdState(), this.legState()]));
  /** The pipeline's empty sentence is about command cases: with command unreadable, the older-app line is the body. */
  readonly pipeState = computed(() => {
    const s: BlockState =
      !readable(this.cmdState()) && readable(this.legState())
        ? this.legState() === 'partial'
          ? 'partial'
          : 'ok'
        : combineStates([this.cmdState(), this.legState()]);
    // UI review FE-04: nothing reported in the range is not "empty" while incidents are open now.
    return s === 'empty' && (this.activeNow()?.total ?? 0) > 0 ? 'ok' : s;
  });
  readonly whereState = this.incState;
  readonly centreState = computed(() => stateFrom(this.cen, this.managed(), (d) => !d.by_centre.some((c) => (c.present ?? 0) > 0)));
  readonly flowState = computed(() => stateFrom(this.cen, this.flows(), (d) => this.totalsOf(d.points).moved === 0));
  readonly stepState = computed(() => stateFrom(this.inc, this.cmd(), (d) => !d.step_timings?.length));
  private readonly advMState = computed(() =>
    stateFrom(this.adv, this.advManaged(), (d) => d.in_effect_now === 0 && d.created_in_range === 0),
  );
  private readonly advLState = computed(() =>
    stateFrom(this.adv, this.advLegacy(), (d) => d.in_effect_now === 0 && d.created_in_range === 0),
  );
  private readonly relState = computed(() =>
    stateFrom(this.sum, this.relief(), (d) => d.releases_in_range === 0 && d.pending_review === 0),
  );
  private readonly stkState = computed(() => stateFrom(this.sum, this.stock(), (d) => d.low_stock_lots === 0));
  readonly reliefState = computed(() => combineStates([this.relState(), this.stkState()]));
  /** The half that is only partly read explains the card, or it would say that nobody knows why. */
  protected readonly reliefSrc = computed(() =>
    this.stkState() === 'partial' && this.relState() !== 'partial' ? this.stock() : (this.relief() ?? this.stock()),
  );

  /** A store the person can't read, named in the block (never counted). */
  readonly storeNotes = computed(() =>
    [
      this.note(this.cmdState(), 'App and staff reports (command)', this.cmd()),
      this.note(this.legState(), 'Older-app reports', this.leg()),
    ].filter(Boolean),
  );
  readonly advNotes = computed(() =>
    [
      this.note(this.advMState(), 'Advisories', this.advManaged()),
      this.note(this.advLState(), 'Older-app advisories', this.advLegacy()),
      // M8: with some listed, a limited person is told what the list leaves out (an empty one says it in its own line).
      this.ownArea() && this.advItems().length ? advisoriesLeftOut(this.ownArea()) : '',
    ].filter(Boolean),
  );
  readonly reliefNotes = computed(() =>
    [
      this.note(this.relState(), 'Relief hand-out figures', this.relief()),
      this.note(this.stkState(), 'Stock figures', this.stock()),
    ].filter(Boolean),
  );
  private note(s: BlockState, subject: string, src: Source<unknown> | null): string {
    return s === 'denied' || s === 'unavailable' ? blockSentence(s, subject, src) : '';
  }

  // ------------------------------------------------------------ KPIs
  private links = computed(() => {
    const me = this.access.current(),
      f = this.ctl.filters();
    const q: Record<string, string> = {
      from: f.from,
      to: f.to,
      ...(f.barangay ? { barangay: f.barangay } : {}),
      ...(f.section ? { type: f.section } : {}),
    };
    // FI-19: a figure counted "now" (active, awaiting validation, responding) is not limited to the dates, so its list
    // carries only the barangay and incident type; a figure counted in the range carries the dates too.
    const now: Record<string, string> = { ...(f.barangay ? { barangay: f.barangay } : {}), ...(f.section ? { type: f.section } : {}) };
    const open = (sub: string) => canOpenSub(me, 'sakuna', sub);
    return {
      // Test matrix C3.4: Active incidents counts the reports open now, whatever their day, so it opens the open ones.
      active:
        open('incident-reports') || open('command-and-response')
          ? { path: '/sakuna/incident-reports', query: { status: 'open', ...now } }
          : null,
      sos:
        open('incident-reports') || open('command-and-response')
          ? { path: '/sakuna/incident-reports', query: { ...q, type: 'sos' } }
          : null,
      awaiting:
        open('incident-reports') || open('command-and-response')
          ? { path: '/sakuna/incident-reports', query: { ...now, phase: 'received' } }
          : null,
      responding:
        open('incident-reports') || open('command-and-response')
          ? { path: '/sakuna/incident-reports', query: { ...now, phase: 'responding' } }
          : null,
      evacuees: open('evacuee-monitoring') ? { path: '/sakuna/evacuee-monitoring' } : null,
      // FI-19 (24 Dec 2026): "Centers in use" opens the centers with people inside (the board's `?status=in-use`).
      // Live run H2.ADM.2 (25 Dec 2026): in an API build that page is the center directory, which needs Center profiles.
      centres: open(this.access.mode === 'local' ? 'evacuation-centres' : 'centre-profiles')
        ? { path: '/sakuna/evacuation-centres', query: { status: 'in-use' } }
        : open('evacuee-monitoring')
          ? { path: '/sakuna/evacuee-monitoring' }
          : null,
      readiness: open('centre-readiness') ? { path: '/sakuna/centre-readiness' } : null,
      advisories: open('advisories-and-alerts') ? { path: '/sakuna/advisories-and-alerts' } : null,
      relief: open('relief-and-logistics') ? { path: '/sakuna/relief-and-logistics' } : null,
    };
  });

  // ------------------------------------------------------------ the two parts (owner-approved boards 1 and 2, 30 Nov 2026)
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly parts = [
    { key: 'response', label: 'Response' },
    { key: 'trends', label: 'Trends and response times' },
    { key: 'evacuation', label: 'Evacuation and relief' },
    { key: 'upkeep', label: 'Upkeep' },
    { key: 'mine', label: 'Waiting for me' },
  ];
  private readonly partParam = toSignal(this.route.queryParamMap.pipe(map((m) => m.get('part'))), {
    initialValue: this.route.snapshot?.queryParamMap?.get('part') ?? null,
  });
  /**
   * Response first; `?part=trends`, `?part=evacuation`, `?part=upkeep` or `?part=mine` keeps the part in the address, so
   * Back and links return to it.
   */
  readonly part = computed<'response' | 'trends' | 'evacuation' | 'upkeep' | 'mine'>(() => {
    const p = this.partParam();
    return p === 'evacuation' || p === 'trends' || p === 'upkeep' || p === 'mine' ? p : 'response';
  });
  protected setPart(p: string) {
    void this.router.navigate([], {
      relativeTo: this.route,
      // The upkeep list's Show choice belongs to that part only.
      queryParams: { part: p === 'evacuation' || p === 'trends' || p === 'upkeep' || p === 'mine' ? p : null, show: null },
      queryParamsHandling: 'merge',
      state: { ovOwn: true },
    });
  }
  /** Four key figures per part: response (active, awaiting validation, responding, advisories), then evacuation and relief. */
  /** The trends part keeps the response figures; each page stays about one scroll (owner, 1 Dec 2026). */
  readonly partKpis = computed(() =>
    this.part() === 'mine'
      ? this.waitingKpis()
      : this.part() === 'upkeep'
        ? this.upkeepKpis()
        : this.part() === 'evacuation'
          ? this.kpis().slice(4)
          : this.kpis().slice(0, 4),
  );

  // ------------------------------------------------------------ FI-29: the "Waiting for me" part
  /** The lists are read only when the part is open (a dozen sources, some one read per center or request). */
  readonly waiting = new WaitingReader();
  /** Each figure opens the list below on the rows it counts. */
  private waitingKpi(key: string, label: string, kinds: WaitingKind[] | null, show: string, sub: string, full = ''): Kpi {
    const st = this.waiting.states(),
      want = (kinds ?? WAITING_KINDS.map((k) => k.key)).filter((k) => (st[k]?.state ?? 'off') !== 'off');
    if (!want.length) return { key, label, state: 'denied' };
    if (want.some((k) => st[k]?.state === 'loading')) return { key, label, state: 'loading' };
    if (want.every((k) => st[k]?.state === 'error')) return { key, label, state: 'error' };
    const n = waitingShown(this.waiting.rows(), this.ctl.filters().barangay, show, this.waiting.now()).length;
    const since = this.waiting.staleSince(want),
      short = want.some((k) => st[k]?.state !== 'ok'),
      { show: _was, ...query } = this.allQuery();
    return {
      key,
      label,
      state: short ? 'partial' : 'ok',
      value: formatCount(n),
      sub: listsSub(sub, n, short, since),
      ...(full ? { subFull: listsSub(full, n, short, since) } : {}),
      link: { path: '/sakuna/overview', query: { ...query, part: 'mine', ...(show ? { show } : {}) } },
    };
  }
  readonly waitingKpis = computed<Kpi[]>(() => [
    this.waitingKpi('mine-all', 'Waiting for me', null, '', 'In the list below'),
    this.waitingKpi('mine-old', 'Waiting over a day', null, 'old', 'Oldest first in the list'),
    this.waitingKpi('mine-incidents', 'Incidents', ['reports', 'closures', 'handovers'], 'incidents', 'Reports, closures and handovers'),
    // 30 Dec 2026: the people lists of a disaster (dead, injured, missing) are in this count too, so someone who checks only
    // those sees the figure, not "Not in your access". The note is short enough for two lines; the tooltip names them all.
    this.waitingKpi(
      'mine-approvals',
      'Approvals',
      ['advisories', 'contacts', 'readiness', 'preparedness', 'damage', 'casualties', 'makeup'],
      'approvals',
      'Advisories, centers, damage and more',
      'Advisories, contacts, center readiness, preparedness, damage, dead, injured and missing, make-up packs',
    ),
  ]);

  // ------------------------------------------------------------ FI-49: the upkeep part
  /** The lists are read only when the Upkeep part is open (eight sources, some one read per center or barangay). */
  readonly upkeep = new UpkeepReader();
  private readonly allQuery = toSignal(
    this.route.queryParamMap.pipe(map((m) => Object.fromEntries(m.keys.map((k) => [k, m.get(k) ?? ''])) as Record<string, string>)),
    { initialValue: {} as Record<string, string> },
  );
  /** Each figure opens the list below on the rows it counts (the page's dates and barangay stay in the address). */
  private upkeepKpi(key: string, label: string, kinds: UpkeepKind[] | null, show: string, sub: string): Kpi {
    const st = this.upkeep.states(),
      want = (kinds ?? UPKEEP_KINDS.map((k) => k.key)).filter((k) => (st[k]?.state ?? 'off') !== 'off');
    if (!want.length) return { key, label, state: 'denied' };
    if (want.some((k) => st[k]?.state === 'loading')) return { key, label, state: 'loading' };
    if (want.every((k) => st[k]?.state === 'error')) return { key, label, state: 'error' };
    const n = upkeepShown(this.upkeep.rows(), this.ctl.filters().barangay, show, this.upkeep.today()).length;
    const since = this.upkeep.staleSince(want),
      short = want.some((k) => st[k]?.state !== 'ok');
    return {
      key,
      label,
      state: short ? 'partial' : 'ok',
      value: formatCount(n),
      sub: listsSub(sub, n, short, since),
      link: { path: '/sakuna/overview', query: { ...this.allQuery(), part: 'upkeep', show } },
    };
  }
  readonly upkeepKpis = computed<Kpi[]>(() => [
    this.upkeepKpi('upkeep-late', 'Overdue or due today', null, 'late', 'In the list below'),
    this.upkeepKpi('upkeep-soon', 'Due in the next 30 days', null, 'soon', 'Plan these before they run out'),
    this.upkeepKpi('upkeep-centres', 'Centers not ready', ['readiness'], 'readiness', 'Cannot take people now'),
    this.upkeepKpi('upkeep-stock', 'Stock expiring', ['stock'], 'stock', 'Batches expiring within 60 days'),
  ]);

  // ------------------------------------------------------------ fields added 30 Nov 2026 (older servers: "needs the latest server")
  readonly activeSrc = computed(() => sourceFrom(this.inc, (d) => newField<ActiveIncidents>(d, 'active', ['command'])));
  readonly activeState = computed(() => stateFrom(this.inc, this.activeSrc(), (d) => d.total === 0));
  readonly advItemsSrc = computed(() => sourceFrom(this.adv, (d) => newField<AdvisoryInEffect[]>(d, 'in_effect_items', ['managed'])));
  readonly advItemsState = computed(() => stateFrom(this.adv, this.advItemsSrc(), (d) => !d.length));
  readonly openSrc = computed(() => sourceFrom(this.cen, (d) => newField<number>(d, 'open_centres', ['roster', 'managed'])));
  /** `families_sheltered`, or the managed block's own `present_families` from a server that has it under that name. */
  readonly familiesSrc = computed(() => {
    const f = sourceFrom(this.cen, (d) => newField<number>(d, 'families_sheltered', ['roster', 'managed'])),
      m = this.managed(),
      pf = figuresOf(m)?.present_families;
    return needsLatest(f) && m && typeof pf === 'number' ? { ...m, data: pf } : f;
  });
  readonly needsSrc = computed(() =>
    sourceFrom(this.cen, (d) =>
      newField<SupportNeeds>(
        d,
        'support_needs',
        ['roster', 'managed'],
        (d as { support_needs_reason?: string | null }).support_needs_reason,
      ),
    ),
  );
  /** Without "View evacuee needs" the server sends no needs (NEEDS_NOT_GRANTED): the block is left out, not shown as a dead end. */
  protected readonly needsHidden = computed(() => !!this.needsSrc()?.reasons.includes('NEEDS_NOT_GRANTED'));
  readonly needsState = computed(() => stateFrom(this.cen, this.needsSrc(), (d) => !d.needs.some((n) => n.families > 0)));
  readonly reliefBrgySrc = computed(() => sourceFrom(this.sum, (d) => newField<ReliefByBarangay[]>(d, 'relief_by_barangay', ['relief'])));
  readonly reliefBrgyState = computed(() => stateFrom(this.sum, this.reliefBrgySrc(), (d) => !d.some((r) => r.releases > 0)));

  /** Where a listed incident opens: its command case, or its older-app record, only for someone who can open it. */
  private recordLink(x: ActiveIncident): string[] | null {
    const me = this.access.current();
    if (x.source === 'legacy') return canOpenSub(me, 'sakuna', 'incident-reports') ? ['/sakuna/incident-reports', x.id] : null;
    return canOpenSub(me, 'sakuna', 'command-and-response') ? ['/sakuna/command-and-response/incident', x.id] : null;
  }
  protected readonly mapPins = computed<MapPin[]>(() =>
    (figuresOf(this.activeSrc())?.items ?? []).map((x) => ({
      id: x.id,
      ref: x.reference_no,
      type: INCIDENT_TYPE_LABELS[x.type] ?? x.type,
      barangay: x.barangay,
      phase: x.phase,
      lat: x.lat,
      lng: x.lng,
      updated_at: x.updated_at,
      sos: x.sos,
      link: this.recordLink(x),
    })),
  );
  protected readonly locationLine = computed(() => {
    const d = figuresOf(this.activeSrc());
    if (!d) return '';
    const without = Math.max(0, d.total - d.with_location);
    return (
      formatCount(d.with_location) +
      ' of ' +
      plural(d.total, 'active incident has', 'active incidents have').replace(/^\d[\d,]* /, formatCount(d.total) + ' ') +
      ' a location' +
      (without ? ' · ' + formatCount(without) + ' without one ' + (without === 1 ? 'is' : 'are') + ' in the queue' : '')
    );
  });
  protected readonly queue = computed(() =>
    (figuresOf(this.activeSrc())?.items ?? []).slice(0, 5).map((x) => ({
      id: x.id,
      ref: x.reference_no,
      type: INCIDENT_TYPE_LABELS[x.type] ?? x.type,
      sos: x.sos && x.type !== 'sos',
      barangay: x.barangay || 'Not recorded',
      phase: phaseLabel(x.phase),
      tone: 'tone-' + phaseTone(x.phase),
      when: waited(x.updated_at, this.serverClock.near()) + ' ago',
      link: this.recordLink(x),
    })),
  );
  protected readonly sosChip = computed(() => {
    const c = this.c();
    if (!c) return null;
    const n = c.by_type['sos'] ?? 0;
    return { text: formatCount(n) + ' SOS in range', link: this.links().sos };
  });
  protected readonly medianLine = computed(() => {
    const t = this.dispatchT();
    // UI review FE-07: plain words for the median and its count.
    if (!t) return 'Typical time to dispatch: not available.';
    if (t.n < 5 || t.median_minutes === null) return 'Not enough cases yet to show a typical time to dispatch.';
    return 'Typical time to dispatch: ' + duration(t.median_minutes) + ' (' + plural(t.n, 'incident', 'incidents') + ').';
  });
  /**
   * FI-19 (24 Dec 2026): the incident reports a pipeline bar or a barangay tile counts. An open phase counts the reports
   * open now (no dates) when the active list is read, else those of the range; Closed and a tile count the range.
   */
  private readonly incidentQuery = computed(() => {
    const me = this.access.current();
    if (!canOpenSub(me, 'sakuna', 'incident-reports') && !canOpenSub(me, 'sakuna', 'command-and-response')) return null;
    const f = this.ctl.filters(),
      now: Record<string, string> = { ...(f.barangay ? { barangay: f.barangay } : {}), ...(f.section ? { type: f.section } : {}) };
    return { now, range: { from: f.from, to: f.to, ...now } };
  });
  protected readonly phaseBars = computed(() => {
    const q = this.incidentQuery(),
      act = !!this.activeNow();
    return this.phaseSteps().map((s) => ({
      key: s.key,
      label: s.label,
      value: s.value,
      tone: PHASE_BAR[s.key] ?? 'var(--slate)',
      link:
        !q || s.key === 'legacy_closed'
          ? null
          : { path: '/sakuna/incident-reports', query: { ...(s.done || !act ? q.range : q.now), phase: s.key } },
    }));
  });
  /** FI-19: a barangay tile with reports opens them, for the range and type shown. */
  protected tileLink(t: { name: string; count: number }) {
    const q = this.incidentQuery();
    return q && t.count ? { path: '/sakuna/incident-reports', query: { ...q.range, barangay: t.name } } : null;
  }
  protected readonly advItems = computed(() =>
    (figuresOf(this.advItemsSrc()) ?? []).slice(0, 5).map((a) => ({
      id: a.id,
      title: a.title,
      level: LEVEL_WORD[a.level] ?? a.level,
      tone: LEVEL_PILL[a.level] ?? 'tone-slate',
      area: a.area_label,
      link: canOpenSub(this.access.current(), 'sakuna', 'advisories-and-alerts') ? ['/sakuna/advisories-and-alerts/review', a.id] : null,
    })),
  );
  /** FI-19: the map and the queue show the incidents active now, so their link opens the open ones, not the range. */
  protected readonly activeLink = computed(() => {
    const l = this.links().active;
    return l ? { label: 'Open incident reports', path: l.path, query: l.query } : null;
  });
  protected readonly advisoriesLink = computed(() => {
    const l = this.links().advisories;
    return l ? { label: 'Open Advisories & alerts', path: l.path } : null;
  });
  protected readonly evacueesLink = computed(() => {
    const l = this.links().evacuees;
    return l ? { label: 'Open Evacuee monitoring', path: l.path } : null;
  });
  protected readonly vulnerabilityLink = computed(() =>
    canOpenSub(this.access.current(), 'residents', 'household-vulnerability')
      ? { label: 'Open the vulnerability registry', path: '/residents/household-vulnerability' }
      : null,
  );
  protected readonly needsAside = computed(() => {
    const d = figuresOf(this.needsSrc());
    return d ? plural(d.families_sheltered, 'family sheltered', 'families sheltered') : '';
  });
  protected readonly needBars = computed(() =>
    [...(figuresOf(this.needsSrc())?.needs ?? [])]
      .sort((a, b) => b.families - a.families)
      .map((n) => ({ key: n.key, label: n.label, value: n.families, tone: 'var(--brand)' })),
  );
  protected readonly needsUnrecorded = computed(() => {
    const d = figuresOf(this.needsSrc());
    const n = d ? d.families_sheltered - d.families_with_record : 0;
    return n > 0 ? plural(n, 'family has', 'families have') + ' no needs record yet.' : '';
  });
  protected readonly reliefBrgyAside = computed(() => {
    const d = figuresOf(this.reliefBrgySrc());
    return d
      ? plural(
          d.reduce((n, r) => n + r.releases, 0),
          'hand-out',
          'hand-outs',
        ) + ' in range'
      : '';
  });
  protected readonly reliefBars = computed(() =>
    (figuresOf(this.reliefBrgySrc()) ?? [])
      .filter((r) => r.releases > 0)
      .map((r) => ({
        key: r.barangay_id || r.barangay,
        label: r.barangay,
        value: r.releases,
        tone: 'var(--brand)',
        note: plural(r.families, 'family', 'families'),
      })),
  );
  /** Board 2's operational reports: each opens the report page it names, for someone who can open it (owner, 1 Dec 2026: Relief distribution has its page). */
  protected readonly opReports = computed<{ name: string; sub: string; path: string; query?: Record<string, string> }[]>(() =>
    canOpenSub(this.access.current(), 'sakuna', 'reports-and-executive')
      ? [
          this.sitrepRow(),
          { name: 'Evacuation summary', sub: 'Centers, families and people now', path: '/sakuna/reports-and-executive/evacuation' },
          { name: 'Damage & needs', sub: 'Assessments and requests', path: '/sakuna/reports-and-executive/damage' },
          { name: 'Relief distribution', sub: 'Hand-outs by barangay and item', path: '/sakuna/reports-and-executive/relief' },
        ]
      : [],
  );
  /**
   * 25 Dec 2026: a SitRep is made and kept on its disaster's page. This row opened a new Incidents report, which takes the
   * disaster's next SitRep number and starts its clock again. With one open disaster it opens that one's SitReps.
   */
  private sitrepRow() {
    const open = this.openDisasters(),
      base = '/sakuna/disasters';
    return open.length === 1
      ? { name: 'SitRep', sub: 'On the page of ' + open[0].name, path: base + '/' + open[0].id, query: { tab: 'sitreps' } }
      : { name: 'SitRep', sub: 'On each disaster’s own page', path: base };
  }
  protected readonly reportsState = computed<BlockState>(() => (this.opReports().length ? 'ok' : 'denied'));
  /**
   * 30 Dec 2026 (no dead space): a relief card with no figures holds one sentence, so it takes the narrow place and the
   * reports beside it the wide one. Only for someone who has reports to fill that place.
   */
  protected readonly reliefBare = computed(
    () => this.reportsState() === 'ok' && ['empty', 'denied', 'unavailable'].includes(this.reliefBrgyState()),
  );
  readonly centreTable = signal(false);
  readonly kpis = computed<Kpi[]>(() => {
    const w = this.ctl.words(),
      i = this.inc.data();
    const c = this.c(),
      l = this.l();
    // v0.8 (QA3-B02): active is now, whatever the dates: command cases active now and older-app reports open now, as two
    // figures added only when both are readable. No change line: the previous range has no "now".
    const cs = tileState(this.cmdState()),
      ls = tileState(this.legState());
    const cNow = c?.active_now ?? null,
      lNow = l?.open_now ?? null;
    const tooMany = 'Too many active cases to count here';
    let active: Kpi;
    if (cs === 'loading' || ls === 'loading') active = { key: 'active', label: 'Active incidents', state: 'loading' };
    else if ((cs === 'ok' || cs === 'partial') && (ls === 'ok' || ls === 'partial')) {
      const part = cs === 'partial' || ls === 'partial',
        n = (cNow ?? 0) + (lNow ?? 0);
      active =
        cNow === null
          ? {
              key: 'active',
              label: 'Active incidents',
              state: 'unavailable',
              sub: tooMany + ' now; ' + formatCount(lNow ?? 0) + ' older-app ' + (lNow === 1 ? 'report is' : 'reports are') + ' open now',
              link: this.links().active,
            }
          : {
              key: 'active',
              label: 'Active incidents',
              state: part ? 'partial' : 'ok',
              value: formatCount(n),
              sub: part
                ? 'At least ' + formatCount(n) + ' now; some records could not be read'
                : // UI review FE-07 (3 Dec 2026): "2 open now"; the older app is named only when it has open reports.
                  formatCount(n) + ' open now' + (lNow ? ' · ' + formatCount(lNow) + ' from the older app' : ''),
              link: this.links().active,
            };
    } else if (cs === 'ok' || cs === 'partial') {
      active = kpi('active', 'Active incidents', this.cmd(), {
        value: (d) => d.active_now,
        sub: () => 'Now · command only; older-app reports are not in your access',
        nullAs: { state: 'unavailable', sub: tooMany },
        link: this.links().active,
      });
    } else if (ls === 'ok' || ls === 'partial') {
      active = kpi('active', 'Active incidents', this.leg(), {
        value: (d) => d.open_now ?? null,
        sub: () => 'Now · older app only; command reports are not in your access',
        link: this.links().active,
      });
    } else
      active = {
        key: 'active',
        label: 'Active incidents',
        state: cs === 'error' || ls === 'error' ? 'error' : cs === 'unavailable' || ls === 'unavailable' ? 'unavailable' : 'denied',
      };

    const manual = figuresOf(this.listing())?.manual_occupancy.items.reduce((n, x) => n + (x.reported_occupancy ?? 0), 0);
    const people = kpi('people', 'People in centers', this.roster(), {
      error: this.cen.error() ? 'x' : '',
      value: (d) => d.present_people,
      unit: 'checked in',
      sub: () => (manual === undefined ? undefined : 'plus ' + formatCount(manual) + ' reported by hand, not checked in'),
      link: this.links().evacuees,
    });

    // QA-04 M3: the tile counts the advisories the Advisories & alerts board lists (the managed ones); older-app
    // advisories are named apart, never added. Without the managed ones the tile says why, as the board does.
    const am = this.am(),
      al = this.al(),
      adv = this.advCount();
    const advisories = this.advMState();
    const inEffect: Kpi = !readable(advisories)
      ? { key: 'adv', label: 'Advisories in effect', state: tileState(advisories) }
      : {
          key: 'adv',
          label: 'Advisories in effect',
          state: advisories === 'partial' ? 'partial' : 'ok',
          value: formatCount(adv.now),
          sub:
            adv.lv('danger') +
            ' Danger · ' +
            adv.lv('warning') +
            ' Warning · ' +
            adv.lv('info') +
            ' Info' +
            // No advisory is counted by barangay for a person who sees them all: say so beside a barangay's own figures.
            (!this.ownArea() && this.ctl.filters().barangay ? ' · every barangay' : '') +
            (al?.in_effect_now ? ' · ' + formatCount(al.in_effect_now) + ' older-app not counted' : '') +
            (this.ownArea() ? ' · town-wide ones not counted' : ''),
          link: this.links().advisories,
        };

    // Owner-approved boards (30 Nov 2026): what waits for validation and what a team is on, now, from the active list.
    const act = this.activeSrc(),
      phaseCount = (ph: string) => (d: ActiveIncidents) => d.items.filter((x) => x.phase === ph).length;
    const atLeast = (k: Kpi, d: ActiveIncidents | null, sub: string) => {
      if (d && d.items.length < d.total && (k.state === 'ok' || k.state === 'partial'))
        k.sub = 'At least ' + k.value + '; the newest ' + formatCount(d.items.length) + ' active incidents were counted';
      else if (k.state === 'ok') k.sub = sub;
      return k;
    };
    const ad = figuresOf(act);
    // The server's own count covers every active report, so it is never "at least".
    const awaiting = atLeast(
      kpi('awaiting', 'Awaiting validation', act, {
        error: this.inc.error() ? 'x' : '',
        value: awaitingValidation,
        link: this.links().awaiting,
      }),
      ad?.awaiting_validation == null ? ad : null,
      'Received, not yet validated',
    );
    const responding = atLeast(
      kpi('responding', 'Responding', act, {
        error: this.inc.error() ? 'x' : '',
        value: phaseCount('responding'),
        link: this.links().responding,
      }),
      ad,
      'A team is on the way or on site',
    );
    const open = kpi('open', 'Centers in use', this.openSrc(), {
      error: this.cen.error() ? 'x' : '',
      value: (d) => d,
      sub: () => 'With people checked in',
      link: this.links().centres,
    });
    const families = kpi('families', 'Families sheltered', this.familiesSrc(), {
      error: this.cen.error() ? 'x' : '',
      value: (d) => d,
      sub: () => 'In those centers now',
      link: this.links().evacuees,
    });
    const releases = kpi('releases', 'Relief hand-outs', this.relief(), {
      error: this.sum.error() ? 'x' : '',
      value: (d) => d.releases_in_range,
      sub: () => (this.ownRelief() ? 'From your warehouses, in this range' : 'Recorded in this range'),
      link: this.links().relief,
    });
    // GF-30 (v0.9 §6.2): each card's own daily series. SOS is the command count the card shows; capacity left has no
    // stored history.
    const si = seriesOf(i),
      sc = seriesOf(this.cen.data()),
      sv = seriesOf(this.adv.data());
    const live = (k: Kpi) => k.state === 'ok' || k.state === 'partial';
    // QA5-05 (BE 9cd38c6): the card is command cases plus older-app reports open, so its line adds the two series
    // (`active` + `legacy_open`) when both are readable, or draws the one store the card counts.
    const activeKeys = [c && cNow !== null ? 'active' : '', l ? 'legacy_open' : ''].filter(Boolean);
    const activeNow = (c && cNow !== null ? cNow : 0) + (l ? (l.open_now ?? 0) : 0);
    // Every store the card adds must have its series, or no line is drawn (never half of the figure).
    if (live(active) && activeKeys.length && !(c && cNow === null) && readableKeys(si, ...activeKeys).length === activeKeys.length) {
      withSpark(active, si, ...activeKeys);
      active.change ??= weekAgoChange(si, activeKeys, activeNow);
    }
    if (live(people)) {
      withSpark(people, sc, 'present');
      people.change ??= weekAgoChange(sc, ['present'], figuresOf(this.roster())?.present_people);
    }
    const advKeys = am ? ['in_effect'] : [];
    if (live(inEffect) && advKeys.length) {
      withSpark(inEffect, sv, ...advKeys);
      inEffect.change ??= weekAgoChange(sv, advKeys, adv.now);
    }
    return [active, awaiting, responding, inEffect, open, families, people, releases];
  });

  /** Edge matrix M8 (25 Dec 2026): a limited person isn't given the town-wide advisories, so no figure here speaks for them. */
  private readonly ownArea = computed(() => limitedArea(this.access.current()));
  protected readonly noAdvisories = computed(() => noAdvisoryLine(this.ownArea(), 'No advisories are in effect now.'));
  /** QA-04 M3: advisories in effect as the board counts them: the managed ones only. */
  protected readonly advCount = computed(() => {
    const src = this.am();
    return { now: src?.in_effect_now ?? 0, lv: (k: string) => src?.in_effect_by_level?.[k] ?? 0 };
  });

  // ------------------------------------------------------------ the summary (Q-51)
  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
  /** "Test stock" only when the server says so (reason TEST_STOCK); a demo staging server can turn the labels off. */
  protected readonly stockChips = computed(() => ((this.sum.data()?.test_data_reasons ?? []).includes('TEST_STOCK') ? ['Test stock'] : []));
  readonly allTest = computed(() => {
    const replies = [this.inc.data(), this.cen.data(), this.adv.data(), this.sum.data()].filter((r) => !!r);
    return replies.length > 0 && replies.every((r) => r!.test_data === true);
  });
  readonly generated = computed(() => [this.inc.data(), this.cen.data(), this.adv.data(), this.sum.data()].map((r) => r?.generated_at));
  /** Q-56: the server's export permission, from the first reply that carries it. */
  readonly canExportFlag = computed(() =>
    [this.inc.data(), this.cen.data(), this.adv.data(), this.sum.data()]
      .map((r) => (r as { can_export?: boolean } | null | undefined)?.can_export)
      .find((x) => typeof x === 'boolean'),
  );

  // ------------------------------------------------------------ blocks
  protected readonly trendPaired = computed(() => !!this.c() && !!this.l());
  protected readonly trend = computed(() => {
    const c = this.c()?.trend,
      l = this.l()?.trend;
    const bucket = c?.bucket ?? l?.bucket ?? 'day';
    const weekly = this.phone() && bucket === 'day' && daysIn(this.ctl.filters().from, this.ctl.filters().to) > 31;
    const pts = (p: { start: string; count: number }[] | undefined) => (weekly ? toWeeks(p ?? []) : (p ?? []));
    return {
      bucket: weekly ? ('week' as const) : bucket,
      a: pts(c?.points ?? (c ? [] : l?.points)),
      b: pts(l?.points),
      name: c ? 'App and staff (command) reports' : 'Older-app reports',
    };
  });
  protected readonly legacyLine = computed(() => {
    const s = this.l()?.by_status ?? {};
    return ['New', 'Acknowledged', 'Closed'].map((k) => (s[k] ?? 0) + ' ' + k).join(' · ');
  });
  protected reports(n: number) {
    return plural(n, 'report', 'reports');
  }
  /** Zero-filled within the person's own barangays only; another barangay is never drawn as 0. */
  protected readonly tiles = computed(() => {
    const f = this.ctl.filters(),
      names = f.barangay ? [f.barangay] : this.ctl.choices().names;
    const m = new Map<string, number>(names.map((n) => [n, 0]));
    for (const b of [...(this.c()?.by_barangay ?? []), ...(this.l()?.by_barangay ?? [])])
      if (m.has(b.barangay)) m.set(b.barangay, m.get(b.barangay)! + b.count);
    // GF-05 (S-3): the board's absolute bins of counts (display bins, not LGU policy), in the board's order (by name).
    return [...m.entries()].map(([name, count]) => ({ name, count, band: heatBand(count) })).sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly zeroCount = computed(() => this.tiles().filter((t) => !t.count).length);
  /** Designer (9 Dec 2026): each barangay tile shows its count, its share and its rank under the pointer. */
  protected readonly tileHv = new ChartHover();
  protected tileTip(box: Element, i: number, ev: Event) {
    const all = this.tiles(),
      t = all[i];
    if (!t) return;
    const sum = all.reduce((n, x) => n + x.count, 0),
      rank = t.count ? [...all].sort((a, b) => b.count - a.count).findIndex((x) => x === t) + 1 : 0;
    const share = shareText(t.count, sum);
    this.tileHv.showIn(
      box,
      i,
      {
        title: 'Brgy. ' + t.name,
        rows: [{ label: 'Incident reports', value: String(t.count) }],
        note: t.count
          ? share + ' of the ' + sum + ' in range · rank ' + rank + ' of ' + all.filter((x) => x.count).length
          : 'None in this range',
      },
      ev.currentTarget as Element,
    );
  }
  /** A time ("29 min"), not a note ("Too few cases"). */
  protected isFigure(v: string) {
    return /\d/.test(v);
  }
  protected readonly sourceNote = computed(() =>
    this.c() && this.l() ? '' : 'Not drawn: part of the whole is not in your access or not available, so the split would hide it.',
  );
  protected readonly centreRows = computed(() => {
    const m = figuresOf(this.managed()),
      roster = figuresOf(this.roster());
    const fam = new Map((roster?.by_centre ?? []).map((r) => [r.centre_id, r.present_families]));
    const show = (n: number | null | undefined) => (n === null || n === undefined ? 'Not recorded' : formatCount(n));
    return (m?.by_centre ?? [])
      .map((r) => {
        const used = r.capacity ? (((r.present ?? 0) + (r.reserved ?? 0)) / r.capacity) * 100 : null;
        const pPct = r.capacity ? Math.min(100, ((r.present ?? 0) / r.capacity) * 100) : null,
          rPct = r.capacity && pPct !== null ? Math.min(100 - pPct, ((r.reserved ?? 0) / r.capacity) * 100) : 0;
        return {
          id: r.centre_id,
          name: r.name,
          barangay: r.barangay ?? '',
          band: used === null ? null : occupancyBand(Math.round(used)),
          usedN: used ?? -1,
          used: used === null ? 'Not recorded' : Math.round(used) + '%',
          pPct,
          rPct,
          present: show(r.present),
          capacity: show(r.capacity),
          reserved: show(r.reserved),
          families: show(r.present_families ?? r.families_present ?? fam.get(r.centre_id)),
        };
      })
      .sort((a, b) => b.usedN - a.usedN || a.name.localeCompare(b.name))
      .slice(0, this.listMax());
  });
  protected readonly excludedLine = computed(() => {
    const m = figuresOf(this.managed()),
      ex = m?.excluded ?? [];
    // Owner, 1 Dec 2026: a Super Admin or a whole-LGU scope reads every managed centre, so they are not "assigned".
    const [one, many] = m?.basis === 'lgu_wide' ? ['center', 'centers'] : ['assigned center', 'assigned centers'];
    return ex.length ? 'Excludes ' + plural(ex.length, one, many) + ': ' + ex.map((e) => e.label).join(', ') + '.' : '';
  });
  private totalsOf(
    points: { arrived_people: number; checked_out_people: number; transfer_departed_people: number; transfer_received_people: number }[],
  ) {
    const s = (k: 'arrived_people' | 'checked_out_people' | 'transfer_departed_people' | 'transfer_received_people') =>
      points.reduce((n, p) => n + p[k], 0);
    const arrived = s('arrived_people'),
      tin = s('transfer_received_people'),
      out = s('checked_out_people'),
      tout = s('transfer_departed_people');
    return { arrived, tin, out, tout, net: arrived + tin - out - tout, moved: arrived + tin + out + tout };
  }
  protected readonly flowTotals = computed(() => {
    const f = figuresOf(this.flows());
    return f ? this.totalsOf(f.points) : null;
  });
  protected readonly flowDays = computed(() =>
    (figuresOf(this.flows())?.points ?? []).filter(
      (p) => p.arrived_people + p.checked_out_people + p.transfer_departed_people + p.transfer_received_people > 0,
    ),
  );
  protected readonly filteredOut = computed(() => filtered(this.cmd()) && filtered(this.leg()));
  /** UX-20: the desktop rows; a row whose every block is denied folds into one line. */
  protected readonly rows = computed(() =>
    rowRuns([
      [
        rowBlock(this.activeState(), 'Incident map', this.activeSrc()),
        rowBlock(this.pipeState(), 'Incident pipeline', this.cmd() ?? this.leg()),
      ],
      [
        rowBlock(this.activeState(), 'Incident queue', this.activeSrc()),
        rowBlock(this.advItemsState(), 'Advisories in effect', this.advItemsSrc()),
      ],
      [
        rowBlock(this.incState(), 'Incident trend', this.cmd() ?? this.leg()),
        rowBlock(this.incState(), 'By type and source', this.cmd() ?? this.leg()),
      ],
      [
        rowBlock(this.whereState(), 'Where it is happening', this.cmd() ?? this.leg()),
        rowBlock(this.stepState(), 'Response times', this.cmd()),
      ],
    ]),
  );
  protected readonly evRows = computed(() =>
    rowRuns([
      [
        rowBlock(this.centreState(), 'Evacuation center occupancy', this.managed()),
        ...(this.needsHidden() ? [] : [rowBlock(this.needsState(), 'Family support needs', this.needsSrc())]),
      ],
      [
        rowBlock(this.reliefBrgyState(), 'Relief handed out by barangay', this.reliefBrgySrc()),
        rowBlock(this.reportsState(), 'Operational reports'),
      ],
      [
        rowBlock(this.flowState(), 'Evacuee flows', this.flows()),
        rowBlock(this.reliefState(), 'Relief and stock', this.relief() ?? this.stock()),
      ],
    ]),
  );
  /** UX-19: one barangay reads by name. */
  protected readonly whereEmpty = computed(() =>
    this.tiles().length === 1
      ? this.tiles()[0].name + ': no incident reported in this range.'
      : 'No barangay reported an incident in this range.',
  );
  // ------------------------------------------------------------ GF-05 / GF-06 chart data
  /** S-1: "View as table" in the trend's header, as on the board. */
  readonly trendTable = signal(false);
  protected readonly trendLayers = computed<Layer[]>(() =>
    this.trendPaired()
      ? [
          { name: 'Command', tone: 'var(--brand)' },
          { name: 'Older app', tone: 'var(--brand-300)' },
        ]
      : [{ name: this.c() ? 'Command' : 'Older app', tone: 'var(--brand)' }],
  );
  protected readonly trendLegend = computed<LegendItem[]>(() => this.trendLayers().map((l) => ({ label: l.name, tone: l.tone })));
  protected readonly trendCols = computed<Column[]>(() => {
    const t = this.trend(),
      b = new Map(t.b.map((p) => [p.start, p.count]));
    return t.a.map((p) => ({
      label: t.bucket === 'month' ? monthShort(p.start) : dayShort(p.start),
      parts: this.trendPaired() ? [p.count, b.get(p.start) ?? 0] : [p.count],
    }));
  });
  /** The incidents active now (command cases, received to closure review), the list the queue, map and banner read. */
  protected readonly activeNow = computed(() => figuresOf(this.activeSrc()));
  /**
   * S-2: the command phases in order; Closed is the end of the line. UI review FE-04 (3 Dec 2026): the open phases
   * count the incidents active now, the same list as the queue and the banner; Closed counts the date range. A server
   * without the active list still counts the range, and the caption says so.
   */
  protected readonly phaseSteps = computed(() => {
    const p = this.c()?.by_phase ?? {},
      act = this.activeNow();
    const open = (k: string) => (act ? act.items.filter((x) => x.source !== 'legacy' && x.phase === k).length : (p[k] ?? 0));
    const steps = PHASES.map((k) =>
      k === 'closed'
        ? { key: k, label: 'Closed in this range', value: p[k] ?? 0, done: true }
        : { key: k, label: PHASE_LABELS[k], value: open(k), done: false },
    );
    return (p['legacy_closed'] ?? 0) > 0
      ? [...steps, { key: 'legacy_closed', label: PHASE_LABELS['legacy_closed'], value: p['legacy_closed'], done: true }]
      : steps;
  });
  protected readonly pipelineCaption = computed(() => (this.activeNow() ? 'Open now, by phase' : 'Reported in this range, by phase'));
  /** UI review FE-07: "2 open now, 1 closed in this range." without the sum written out. */
  protected readonly pipelineLine = computed(() => {
    const s = this.phaseSteps(),
      act = this.activeNow(),
      closed = s.filter((x) => x.done).reduce((n, x) => n + x.value, 0);
    const n = s.filter((x) => !x.done).reduce((m, x) => m + x.value, 0);
    const open = act && act.items.length < act.total ? 'At least ' + formatCount(n) + ' open now' : formatCount(n) + ' open now';
    return open + ', ' + formatCount(closed) + ' closed in this range.';
  });
  /** The older-app line shows only with older-app reports to count (or as the block's only figures). */
  protected readonly legacyShown = computed(() => {
    const l = this.l();
    if (!l) return false;
    return !this.c() || Object.values(l.by_status ?? {}).some((n) => (n ?? 0) > 0);
  });
  protected readonly heatKey = HEAT_WORDS;
  protected readonly whereAside = computed(() =>
    this.ctl.filters().barangay
      ? this.ctl.filters().barangay
      : this.ctl.choices().fixed
        ? 'Your barangays'
        : 'All ' + this.ctl.choices().names.length + ' barangays',
  );
  /** S-4: fixed colours by type (SOS rose, Flooding brand, Rescue gold); another type in the top three takes blue; the rest are Other. */
  private readonly typeCounts = computed(() => {
    const m: Record<string, number> = {};
    for (const s of [this.c()?.by_type, this.l()?.by_type]) for (const [k, v] of Object.entries(s ?? {})) m[k] = (m[k] ?? 0) + v;
    return Object.entries(m)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  });
  protected readonly typeParts = computed<Part[]>(() => {
    const rows = this.typeCounts(),
      top = rows.length > 4 ? rows.slice(0, 3) : rows,
      rest = rows.length > 4 ? rows.slice(3) : [];
    let spare = ['var(--processing)', 'var(--brand-300)', 'var(--slate)'];
    const parts: Part[] = top.map(([k, v]) => {
      const fixed = TYPE_TONE[k];
      const tone = fixed ?? spare[0];
      if (!fixed) spare = spare.slice(1);
      return { key: k, label: INCIDENT_TYPE_LABELS[k] ?? k, value: v, tone };
    });
    if (rest.length) parts.push({ key: '_other', label: 'Other', value: rest.reduce((n, [, v]) => n + v, 0), tone: 'var(--slate)' });
    return parts;
  });
  protected readonly otherLine = computed(() => {
    const rows = this.typeCounts();
    return rows.length > 4
      ? 'Other: ' +
          rows
            .slice(3)
            .map(([k, v]) => (INCIDENT_TYPE_LABELS[k] ?? k).toLowerCase() + ' ' + v)
            .join(', ') +
          '.'
      : '';
  });
  /** S-5: the whole split by source, as one 100% bar; drawn only when every part of the whole is readable. */
  private readonly sources = computed(() => {
    const c = this.c(),
      l = this.l();
    return [
      { label: 'Resident app', value: c?.by_source['resident_app'] ?? 0, tone: 'var(--brand)' },
      { label: 'Staff', value: c?.by_source['staff_intake'] ?? 0, tone: 'var(--brand-300)' },
      { label: 'Older app (incl. adopted)', value: (l?.total ?? 0) + (c?.by_source['legacy_adopted'] ?? 0), tone: 'var(--slate)' },
    ];
  });
  protected readonly sourceParts = computed(() => this.sources());
  protected readonly sourceLegend = computed<LegendItem[]>(() =>
    this.sources().map((x) => ({ label: x.label, tone: x.tone, value: formatCount(x.value) })),
  );
  /** S-6: the board's summary row over the centres table, and the bands' note (Q-67). */
  /** Only while a center's own record is a sample: the real head count must not read as a trial (25 Dec 2026). */
  protected readonly sampleCentres = computed(() => (figuresOf(sourceFrom(this.cen, (d) => d.profiles))?.sample_origin ?? 0) > 0);
  protected readonly centreFoot = computed(
    () =>
      (this.sampleCentres() ? 'Center names are samples until the LGU confirms them. ' : '') +
      'Used is people present plus places reserved, out of approved capacity; the hatched part of each bar is the places reserved. ' +
      OCCUPANCY_NOTE,
  );
  protected readonly centreHead = computed(() => {
    const m = figuresOf(this.managed());
    if (!m) return [];
    return [
      plural(m.reported_open_centres, 'center open', 'centers open'),
      m.present_people === null ? '' : formatCount(m.present_people) + ' present',
      m.capacity_residual_people === null || m.approved_capacity_people === null
        ? ''
        : formatCount(m.capacity_residual_people) + ' places left of ' + formatCount(m.approved_capacity_people) + ' approved',
    ].filter(Boolean);
  });
  /** S-7 */
  protected readonly flowLegend: LegendItem[] = [
    { label: 'Arrived', tone: 'var(--brand)' },
    { label: 'Transfer in', tone: 'var(--brand-300)' },
    { label: 'Checked out', tone: 'var(--gold-600)' },
    { label: 'Transfer out', tone: 'var(--gold-300)' },
  ];
  protected readonly flowUp: Layer[] = [
    { name: 'Arrived', tone: 'var(--brand)' },
    { name: 'Transfer in', tone: 'var(--brand-300)' },
  ];
  protected readonly flowDown: Layer[] = [
    { name: 'Checked out', tone: 'var(--gold-600)' },
    { name: 'Transfer out', tone: 'var(--gold-300)' },
  ];
  protected readonly flowCols = computed(() =>
    (figuresOf(this.flows())?.points ?? []).map((p) => ({
      label: dayShort(p.start),
      up: [p.arrived_people, p.transfer_received_people],
      down: [p.checked_out_people, p.transfer_departed_people],
    })),
  );
  protected signed(n: number) {
    return n > 0 ? '+' + formatCount(n) : n < 0 ? '−' + formatCount(-n) : '0';
  }
  /** S-10: the board's tiles (report to responding waits for GF-24) and a dumbbell per step. */
  protected readonly timeLegend: LegendItem[] = [
    { label: 'Median', tone: 'var(--brand)', kind: 'dot' },
    { label: '90th percentile', tone: 'var(--gold-600)', kind: 'ring' },
  ];
  private readonly dispatchT = computed(() => this.c()?.timings['to_first_dispatch'] as Timing | undefined);
  protected readonly dispatchTile = computed(() => {
    const t = this.dispatchT();
    return !t ? 'Not available' : t.n < 5 || t.median_minutes === null ? 'Too few cases' : duration(t.median_minutes);
  });
  /** GF-33 (v0.9 GF-24): receipt to the first server-recorded Responding, the same rules as dispatch. */
  protected readonly respondTile = computed(() => {
    const t = this.c()?.timings['to_first_responding'] as Timing | undefined;
    return !t ? 'Not available' : t.n < 5 || t.median_minutes === null ? 'Too few cases' : duration(t.median_minutes);
  });
  protected readonly timedCases = computed(() => {
    const t = this.dispatchT();
    return t ? formatCount(t.n) : 'Not available';
  });
  protected readonly stepRows = computed(() =>
    (this.c()?.step_timings ?? []).map((s: StepTiming) => {
      const ok = s.median_minutes !== null && s.p90_minutes !== null && s.n >= (this.c()?.step_timings_min_n ?? 5);
      return {
        label: STEP_LABELS[s.step] ?? s.step,
        median: ok ? s.median_minutes : null,
        p90: ok ? s.p90_minutes : null,
        medianText: ok ? duration(s.median_minutes!) : '',
        p90Text: ok ? duration(s.p90_minutes!) : '',
        n: 'n=' + s.n,
      };
    }),
  );
  /** The table's first column for a bucket. */
  protected headOf(b: 'day' | 'week' | 'month') {
    return b === 'month' ? 'Month' : b === 'week' ? 'Week from' : 'Day';
  }

  // ------------------------------------------------------------ GF-03: section cards
  /** QA-04 H5: the contacts live in the app, from the list the app and the Hotlines page read (GET /coordination-contacts). */
  private readonly hotlines = signal<{ live: number; more: boolean } | null>(null);
  private readonly coordination = inject(CoordinationApi);
  private readonly pinnedDisasters = inject(PinnedDisasters);
  /** The open disasters (active first), as the sidebar pins them, for the line above the blocks. */
  protected readonly openDisasters = computed(() => this.pinnedDisasters.ordered());
  /** No answer yet, so whether a disaster is open is not known: the page never says there is none (desk check O3). */
  protected readonly disastersUnread = computed(() => !this.pinnedDisasters.known() && !!this.pinnedDisasters.failed());
  protected readonly levelLabel = LEVEL_LABEL;
  protected readonly sections = computed<SectionCard[]>(() => {
    const me = this.access.current(),
      entries = sakunaEntries(me, this.access.mode === 'local' ? 'local' : 'api', tabByKey('sakuna')!.subs);
    return entries.map((e) => ({
      key: e.key,
      title: e.label,
      icon: SECTION_ICON[e.key] ?? 'alert',
      path: e.path,
      ...this.cardFigures(e.key),
    }));
  });
  /** QA5-07/08 (UX-05 on section cards): an unreadable source says why: its own reason, or "Not in your access". */
  private cardReason(state: BlockState, src: Source<unknown> | null | undefined): Partial<SectionCard> {
    if (state === 'loading') return {};
    const own = (src?.reasons ?? []).filter((r) => r !== 'NO_ACCESS' && r !== 'NOT_IN_SCOPE');
    if (state === 'denied')
      return own.length
        ? {
            say: 'Not shown',
            sub: own
              .map(reasonText)
              .join('; ')
              .replace(/^./, (c) => c.toUpperCase()),
          }
        : { say: 'Not in your access' };
    if (state === 'unavailable')
      return {
        say: 'Not available',
        sub: own
          .map(reasonText)
          .join('; ')
          .replace(/^./, (c) => c.toUpperCase()),
      };
    if (state === 'error') return { say: 'Could not load' };
    return {};
  }
  private cardFigures(key: string): Partial<SectionCard> {
    const denied = { say: 'Not in your access' };
    switch (key) {
      case 'disasters': {
        // Sakuna step 2: the disasters pinned in the sidebar (active and monitoring), from GET /staff/disasters.
        if (!this.pinnedDisasters.known()) return this.disastersUnread() ? { say: 'Could not load' } : {};
        const all = this.pinnedDisasters.items(),
          on = all.filter((d) => d.state === 'active').map((d) => d.name),
          active = on.length,
          watching = all.length - active,
          // 30 Dec 2026: named, so the tile says which ones (two at most, then how many more).
          names = on.slice(0, 2).join(', ') + (active > 2 ? ' and ' + (active - 2) + ' more' : '');
        return {
          value: formatCount(active),
          sub:
            (active === 1 ? 'Active disaster' : 'Active disasters') +
            (names ? ': ' + names : '') +
            (watching ? ' · ' + watching + ' monitoring' : ''),
        };
      }
      case 'incident-reports': {
        if (!readable(this.incState())) return this.incState() === 'denied' ? denied : {};
        const a = this.kpis()[0],
          cols = this.trendCols().slice(-7),
          totals = cols.map((x) => x.parts.reduce((k, v) => k + v, 0)),
          n = totals.reduce((m, v) => m + v, 0);
        return {
          value: a.value ?? '',
          say: a.value ? '' : a.say || 'Not available',
          sub: 'Active · ' + plural(n, 'report', 'reports') + ' in the last ' + cols.length + (' ' + this.trend().bucket + 's'),
          mini: { kind: 'columns', values: totals },
        };
      }
      case 'hotlines': {
        const h = this.hotlines();
        if (!h) return {};
        return {
          value: (h.more ? 'At least ' : '') + formatCount(h.live),
          sub: h.live === 1 && !h.more ? 'Contact live in the app, plus 911' : 'Contacts live in the app, plus 911',
        };
      }
      case 'evacuation-centres': {
        const m = figuresOf(this.managed());
        if (!m) return this.cardReason(this.centreState(), this.managed());
        if (m.capacity_residual_people === null || m.approved_capacity_people === null)
          return { say: 'No approved capacity recorded', sub: plural(m.reported_open_centres, 'center open', 'centers open') };
        const used = m.approved_capacity_people ? ((m.present_people ?? 0) + (m.reserved_people ?? 0)) / m.approved_capacity_people : 0;
        return {
          value: formatCount(m.capacity_residual_people),
          sub: 'Places left · ' + plural(m.reported_open_centres, 'center open', 'centers open'),
          mini: { kind: 'progress', share: used, tone: 'var(--gold)' },
        };
      }
      case 'advisories-and-alerts': {
        if (!this.am()) return this.cardReason(this.advMState(), this.advManaged());
        const { now, lv } = this.advCount();
        return {
          value: formatCount(now),
          sub: 'In effect · ' + lv('danger') + ' danger' + (this.ownArea() ? ' · town-wide ones not counted' : ''),
          mini: {
            kind: 'segments',
            parts: [
              { label: 'Danger', value: lv('danger'), tone: 'var(--rose)' },
              { label: 'Warning', value: lv('warning'), tone: 'var(--gold)' },
              { label: 'Info', value: lv('info'), tone: 'var(--processing)' },
            ],
          },
        };
      }
      case 'relief-and-logistics': {
        const r = this.rel(),
          st = this.stk();
        if (!r && !st) return this.reliefState() === 'denied' ? denied : {};
        const lows = (st?.items_low ?? []).map((i) => {
          const a = parseFloat(i.available ?? ''),
            l = parseFloat(i.line);
          return Number.isFinite(a) && l > 0 ? Math.min(100, (a / l) * 100) : 0;
        });
        return {
          value: r && typeof r.pending_review === 'number' ? formatCount(r.pending_review) : '',
          say: r && typeof r.pending_review !== 'number' ? this.pendingReview(r) : '',
          sub: [
            r ? 'Requests pending' : '',
            st && (st.low_stock_lots || !this.ownRelief()) ? plural(st.low_stock_lots, 'batch low', 'batches low') : '',
          ]
            .filter(Boolean)
            .join(' · '),
          chips: this.stockChips(),
          mini: lows.length ? { kind: 'columns', values: lows.slice(0, 7), highlight: 'none', tone: 'var(--rose)', max: 100 } : null,
        };
      }
      case 'damage-and-needs': {
        const ds = sourceFrom(this.sum, (x) => x.damage),
          d = figuresOf(ds);
        if (!d) return this.cardReason(stateFrom(this.sum, ds), ds);
        return {
          value: formatCount(d.barangays_assessed) + ' of ' + formatCount(d.barangays_in_scope),
          sub: 'Barangays have reported damage',
          mini: { kind: 'progress', share: d.barangays_in_scope ? d.barangays_assessed / d.barangays_in_scope : 0, tone: 'var(--gold)' },
        };
      }
      // GF-31 (v0.9 GF-26): barangays with a current preparedness assessment, and situation reports per day.
      case 'barangay-preparedness': {
        const ps = sourceFrom(
            this.sum,
            (x) => (x as { preparedness?: Source<{ barangays_in_scope: number; current: number }> }).preparedness,
          ),
          p = figuresOf(ps);
        if (!p) return this.cardReason(stateFrom(this.sum, ps), ps);
        return {
          value: formatCount(p.current) + ' of ' + formatCount(p.barangays_in_scope),
          sub: 'Barangays assessed so far',
          mini: { kind: 'progress', share: p.barangays_in_scope ? p.current / p.barangays_in_scope : 0, tone: 'var(--brand)' },
        };
      }
      case 'reports-and-executive': {
        const rs = sourceFrom(
            this.sum,
            (x) => (x as { situation_reports?: Source<{ total: number; points: { start: string; count: number }[] }> }).situation_reports,
          ),
          r = figuresOf(rs);
        if (!r) return this.cardReason(stateFrom(this.sum, rs), rs);
        return {
          value: formatCount(r.total),
          sub: r.total === 1 ? 'Situation report in this range' : 'Situation reports in this range',
          mini: { kind: 'columns', values: r.points.slice(-7).map((x) => x.count), highlight: 'last' },
        };
      }
      default:
        return {};
    }
  }
  constructor() {
    // FI-49: the upkeep lists are read when their part opens, once per person; Try again reads them afresh.
    effect(() => {
      if (this.part() !== 'upkeep') return;
      this.access.current();
      // Edge check R2: past midnight the lists are read again for the new day, so what fell due says so.
      const day = this.ctl.today();
      untracked(() => this.upkeep.load(this.upkeep.today() !== day));
    });
    // FI-29: the waiting lists likewise, when their part opens; viewing as someone else reads them again (as nothing).
    effect(() => {
      if (this.part() !== 'mine') return;
      this.access.current();
      this.access.viewingAs();
      untracked(() => this.waiting.load());
    });
    effect(() => {
      const may = canOpenSub(this.access.current(), 'sakuna', 'hotlines') && this.access.mode !== 'local';
      untracked(() => {
        if (!may) {
          this.hotlines.set(null);
          return;
        }
        this.coordination.publicList({ limit: 50 }).then(
          (r) =>
            this.hotlines.set(
              Array.isArray(r?.items) && r.availability !== 'unavailable' ? { live: r.items.length, more: !!r.next_cursor } : null,
            ),
          () => this.hotlines.set(null),
        );
      });
    });
  }

  /** UX-23: one line from the figures under the trend. */
  protected readonly trendLine = computed(() => {
    const t = this.trend(),
      m = new Map<string, number>();
    for (const p of [...t.a, ...(this.trendPaired() ? t.b : [])]) m.set(p.start, (m.get(p.start) ?? 0) + p.count);
    return seriesLine(
      [...m.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([start, count]) => ({ start, count })),
      ['report', 'reports'],
      t.bucket,
    );
  });
  protected sumOf(points: { count: number }[]) {
    return points.reduce((n, p) => n + p.count, 0);
  }
  protected net(p: {
    arrived_people: number;
    checked_out_people: number;
    transfer_departed_people: number;
    transfer_received_people: number;
  }) {
    const n = p.arrived_people + p.transfer_received_people - p.checked_out_people - p.transfer_departed_people;
    return (n > 0 ? '+' : '') + n;
  }
  protected day(d: string) {
    return rangeText(d, d);
  }
  /** v0.7: events have no "active" state of their own; the chip names the disasters with reports still open in scope. */
  protected readonly eventChip = computed(() => openReportsLine(this.c()?.active_events));
  protected pendingReview(r: { pending_review?: number | null; pending_review_reason?: string | null }) {
    if (typeof r.pending_review === 'number') return formatCount(r.pending_review);
    return r.pending_review_reason === 'NOT_BY_BARANGAY'
      ? 'Not counted by barangay'
      : r.pending_review_reason === 'NOT_BY_EVENT'
        ? 'Not counted by disaster'
        : r.pending_review_reason === 'ANALYTICS_LOCAL_LIMIT'
          ? 'Too many to count; choose a shorter date range'
          : 'Not available';
  }
  protected readonly reliefLink = computed(() =>
    canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics')
      ? { label: 'Open Relief & logistics', path: '/sakuna/relief-and-logistics' }
      : null,
  );
}
