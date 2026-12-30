import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub, visibleBarangays } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { BARANGAYS } from '../../core/barangays';
import { centresInside, placesOf } from '../../core/centres-inside';
import { Clock } from '../../core/clock';
import { dateTime, dayTime, realDate, shownFrom } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { NO_STATES, eventChoice, openFirst } from '../../core/disaster-states';
import { PinnedDisasters } from '../../core/disasters-api';
import { exportFileName, nameFor } from '../../core/file-names';
import { BarangayIds, RegisterSource, filterQuery } from '../../core/incident-register-api';
import { num } from '../../core/money';
import { tabByKey } from '../../core/nav';
import { plural, rangeText } from '../../core/overview';
import { plainKey } from '../../core/plain-words';
import { PrintSection, printSheet } from '../../core/print';
import { seesAllRelief } from '../../core/relief-catalogue-access';
import { ReliefDistribution, ReliefDistributionApi } from '../../core/relief-distribution-api';
import { INCIDENT_STEPS, Step, cellsOf, countCells, stockAmount, stockUnit } from '../../core/report-view';
import {
  AnalyticsHead,
  CentreAnalytics,
  IncidentAnalytics,
  NotAvailable,
  SakunaOverviewApi,
  SakunaSummary,
  askFigures,
  blockState,
  duration,
  openReportsLine,
  usable,
} from '../../core/sakuna-analytics-api';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { exportError, fileNameOf, saveBlob } from '../live/export-buttons';
import { AsOf } from '../live/live-bits';
import { ActionMenu, ReportPop, ReportsHead, Squares, Steps } from '../live/report-kit';

/** Barangay preparedness in the summary (GF-31), which the shared type does not name. */
type Preparedness = RegisterSource<{ barangays_in_scope: number; by_group?: Record<string, number>; current: number }>;
/** The four sets of figures on the page: incidents, centers, the summary (damage, preparedness, stock) and relief. */
type Part = 'inc' | 'cen' | 'sum' | 'relief';
interface Line {
  title: string;
  sub: string;
}
/**
 * 28 Dec 2026: what the server cannot measure, for someone who reads the figures and not the records ("Arrival server
 * time" and "Legacy occupancy as admissions" stood here). `null` is a note about how things are stored that explains no
 * figure on this page: it is left out. A note this list doesn't know shows the server's own sentence.
 */
const FIGURE_NOTES: Record<string, Line | null> = {
  incident_occurred_at: { title: 'Incidents', sub: 'counted from when the report came in, not from when it happened.' },
  arrival_server_time: { title: 'Arrival of a team', sub: 'the time staff typed in, so it can differ a little from the real one.' },
  people_served: { title: 'Relief given', sub: 'counted by hand-out and by family, not by person.' },
  historical_capacity_series: null,
  legacy_occupancy_as_admissions: null,
};
interface Bar {
  name: string;
  value: string;
  share: number;
  /** Has a count, though its bar stands empty: people in a center with no approved places. */
  on?: boolean;
}
const DASH = '–';
/** Said in Details and on both printed sheets, so counts nobody has confirmed never pass as final. */
const STOCK_NOTE = 'Stock counts are not final until the LGU confirms them.';
/** For anyone but the Super Admin: the relief figures leave out every other warehouse (see `ownRelief`). */
const OWN_NOTE = 'Only the warehouses assigned to you are counted.';
/** Finding 11 (25 Dec 2026): others read the sheets (the Mayor, government offices), so there "you" is whoever printed them. */
const PRINTER = 'the person who printed this page';
const OWN_NOTE_PRINTED = 'Only the warehouses assigned to ' + PRINTER + ' are counted.';
/** The page's other words that say "you", as its sheets say them. */
const printed = (s: string) =>
  s
    .replace('your warehouses', 'those warehouses')
    .replace('your access', 'the access of ' + PRINTER)
    .replace('assigned to you', 'assigned to ' + PRINTER);
const DAY = 86400_000;
const show = (v: number | null | undefined) => (v === null || v === undefined ? DASH : num(v));
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * FI-56 (24 Dec 2026): the days a period covers, counted from `today` (a Manila day): the last 7, 30 or 90 days, the last
 * calendar month (for the monthly report to the council), or this quarter so far. Null for chosen dates.
 */
export function periodRange(v: string, today: string): { from: string; to: string } | null {
  const t = Date.parse(today + 'T00:00:00Z');
  const [y, m] = today.split('-').map(Number);
  if (v === 'month') return { from: dayOf(Date.UTC(y, m - 2, 1)), to: dayOf(Date.UTC(y, m - 1, 0)) };
  if (v === 'quarter') return { from: dayOf(Date.UTC(y, Math.floor((m - 1) / 3) * 3, 1)), to: today };
  const n = Number(v);
  return ['7', '30', '90'].includes(v) ? { from: dayOf(t - (n - 1) * DAY), to: today } : null;
}

/**
 * Sakuna › Reports & executive › Overview (API builds). One screen for the Mayor and council (owner, 18 Dec 2026): the
 * incidents, the people in centers, damage reports, preparedness, low stock and the relief given, as charts that keep
 * their size and place when they are empty. The figures are the Sakuna analytics (`GET /staff/sakuna-analytics/incidents`,
 * `/evacuation-centres`, `/summary` and `/relief-distribution`). The relief report had its own page; it is the last card
 * here, with its Print, Excel and PDF. A block the person can't read says so and is never 0. The server's own caveats are
 * in Details. Saved reports are the other tab (live/executive-live.ts).
 */
@Component({
  selector: 'app-reports-board',
  imports: [ReportsHead, ReportPop, ActionMenu, AsOf, Squares, Steps, RouterLink, Icon],
  template: `
    <app-reports-head selected="overview" [canMake]="canGenerate()" [chip]="eventChip()">
      @if (canView()) {
        <label class="vfield"><span>Period</span><select aria-label="Period" (change)="setPeriod($any($event.target).value)">
          @for (p of periods; track p.value) { <option [value]="p.value" [selected]="p.value === period()">{{ p.label }}</option> }
        </select></label>
        <!-- Connected modules (23 Dec 2026): the figures for one disaster; a disaster's Reports tab opens here with it. -->
        @if (disasters().length || eventId()) {
          <label class="vfield"><span>Disaster</span><select aria-label="Disaster" (change)="eventId.set($any($event.target).value)">
            <option value="" [selected]="!eventId()">All</option>
            @for (d of disasters(); track d.id) { <option [value]="d.id" [selected]="d.id === eventId()">{{ d.label }}</option> }
            @if (eventId() && !knownEvent()) { <option [value]="eventId()" selected>{{ unnamed }}</option> }
          </select></label>
        }
        @if (period() === 'custom') {
          <label class="vfield day"><span>From</span><input type="date" [value]="from()" [max]="to() < today() ? to() : today()" (change)="setDay('from', $any($event.target).value)" /></label>
          <label class="vfield day"><span>To</span><input type="date" [value]="to()" [min]="from()" [max]="today()" (change)="setDay('to', $any($event.target).value)" /></label>
        }
        <label class="vfield"><span>Barangay</span><select aria-label="Barangay" (change)="barangay.set($any($event.target).value)">
          <option value="" [selected]="!barangay()">All {{ barangays().length || '' }}</option>
          @for (b of barangays(); track b.id) { <option [value]="b.id" [selected]="b.id === barangay()">{{ b.name }}</option> }
        </select></label>
        <button type="button" class="act" (click)="pop.set('details')"><app-icon name="info" [size]="16" />Details</button>
        <!-- FI-56: every card on one printed sheet, with the period, disaster and barangay chosen. -->
        <button type="button" class="act" title="Print every card on one sheet" [disabled]="busy() && first()" (click)="printAll()"><app-icon name="print" [size]="16" />Print all</button>
        @if (busy() && first()) { <small class="sm">Printing waits for the figures to load.</small> }
      }
      <!-- In a block of its own, so it goes to its place on the tabs' line. -->
      @if (canView()) { <app-as-of [at]="readAt()" [busy]="busy()" label="Refresh the figures" (again)="load()" /> }
    </app-reports-head>
    @if (!canView()) {
      <p class="say">This page needs Reports &amp; executive access. Ask an administrator for it.</p>
    } @else {
      @if (error()) { <p class="say bad" role="alert">{{ error() }}</p> }
      @if (failure()) { <p class="say bad" role="alert">{{ failure() }} <button type="button" class="btn small" (click)="load()">Try again</button></p> }
      <div class="rx" [attr.aria-busy]="busy()">
        <section class="c green strip" aria-labelledby="rb-i">
          <header><h2 id="rb-i">@if (open('incident-reports'); as to) { <a [routerLink]="to" [queryParams]="incidentQuery()">Incidents</a> } @else { Incidents }</h2></header>
          <p class="big">@if (incidents(); as i) { <b>{{ i.active }}</b> active now } @else { <b class="words">{{ state(inc()?.command, 'inc') }}</b> }</p>
          <app-steps class="slim" [steps]="steps()" />
          <div class="facts">
            @if (incidents(); as i) {
              <span><app-icon name="tick" [size]="18" />{{ i.closed }} closed</span>
              @if (i.older) { <span><app-icon name="doc" [size]="18" />{{ i.older }} from the older app</span> }
              <span><app-icon name="clock" [size]="18" />Slowest step: {{ slowest() }}</span>
            } @else { <span><app-icon name="clock" [size]="18" />No figures to show</span> }
          </div>
        </section>

        <section class="c duo" aria-labelledby="rb-c">
          <header><h2 id="rb-c">@if (open('evacuee-monitoring'); as to) { <a [routerLink]="to">People in centers</a> } @else { People in centers }</h2><p class="big pn" [class.on]="people().apart"><b>{{ people().present }}</b> {{ people().words }}</p><span class="ico"><app-icon name="building" [size]="20" /></span></header>
          <div class="gauge">
            <div class="ring">
              <svg viewBox="0 0 118 118" aria-hidden="true"><circle cx="59" cy="59" r="52" />@if (people().share; as s) { <circle class="v" cx="59" cy="59" r="52" [attr.stroke-dasharray]="s * 326.7 + ' 326.7'" transform="rotate(-90 59 59)" /> }</svg>
              <div><b>{{ people().ring }}</b><small>{{ people().of }}</small></div>
            </div>
            <ul class="trio"><li>Places left<b>{{ people().left }}</b></li><li>Families<b>{{ people().families }}</b></li><li>Open centers<b>{{ people().open }}</b></li></ul>
          </div>
          @if (people().said) { <p class="sm">{{ people().said }}</p> }
          <ul class="bars">
            @for (c of people().centres; track $index) { <li [class.off]="!c.share && !c.on"><span>{{ c.name }}<b>{{ c.value }}</b></span><div><i [style.width.%]="c.share * 100"></i></div></li> }
          </ul>
        </section>

        <section class="c w6" aria-labelledby="rb-d">
          <header><h2 id="rb-d">@if (open('damage-and-needs'); as to) { <a [routerLink]="to" [queryParams]="eventId() ? { event: eventId() } : {}">Damage reports</a> } @else { Damage reports }</h2><p class="big pn">@if (damage(); as d) { <b>{{ d.barangays_assessed }}</b> of {{ d.barangays_in_scope }} {{ d.barangays_in_scope === 1 ? 'barangay' : 'barangays' }} } @else { <b class="words">{{ state(sum()?.damage, 'sum') }}</b> }</p><span class="ico"><app-icon name="home" [size]="20" /></span></header>
          <app-squares [cells]="damageCells()" />
          <div class="lgd"><span><i></i>Reported</span><span><i class="none"></i>No report</span></div>
        </section>

        <section class="c w6" aria-labelledby="rb-p">
          <header><h2 id="rb-p">@if (open('barangay-preparedness'); as to) { <a [routerLink]="to">Barangay preparedness</a> } @else { Barangay preparedness }</h2><p class="big pn">@if (ready(); as p) { <b>{{ p.on }}</b> of {{ p.all }} ready } @else { <b class="words">{{ state(preparedness()) }}</b> }</p><span class="ico"><app-icon name="shield" [size]="20" /></span></header>
          <app-squares [cells]="readyCells()" />
          <div class="lgd"><span><i></i>Ready</span><span><i class="half"></i>In review</span>@if (ready()?.old) { <span><i class="gold"></i>Review expired</span> }<span><i class="none"></i>Not assessed</span></div>
        </section>

        <section class="c w6" aria-labelledby="rb-s">
          <header><h2 id="rb-s">@if (open('relief-and-logistics'); as to) { <a [routerLink]="to">Low relief stock</a> } @else { Low relief stock }</h2><p class="big pn">@if (stock(); as s) { <b>{{ s.low_stock_lots }}</b> of {{ s.lots }} {{ s.lots === 1 ? 'batch' : 'batches' }} } @else { <b class="words">{{ state(sum()?.stock, 'sum') }}</b> }</p><span class="ico"><app-icon name="layers" [size]="20" /></span></header>
          <div class="stock" [class.many]="low().length > 1">
            @for (x of low(); track x.key) {
              <p>{{ x.name }}@if (low().length > 1) { <small>{{ x.left }}</small> }</p>
              <div class="gaugebar"><i [style.width.%]="x.share * 100"></i><u style="left: 80%"></u></div>
            } @empty {
              <p>{{ noneLow() }}</p>
              <div class="gaugebar"><u style="left: 80%"></u></div>
            }
          </div>
          <div class="lgd"><span><i class="gold"></i>{{ low().length === 1 ? low()[0].left : 'Left' }}</span><span><i class="line"></i>{{ low().length === 1 ? 'Low below ' + low()[0].line : 'Low below this line' }}</span></div>
        </section>

        <section class="c w12" aria-labelledby="rb-r">
          <header><h2 id="rb-r">Relief given</h2>
            @if (relief()) {
              <app-action-menu class="end" [label]="working() ? 'Preparing…' : 'Download'">
                <button type="button" (click)="print()">Print</button>
                @if (canExport()) {
                  <button type="button" [disabled]="!!working()" (click)="download('xlsx')">Excel</button>
                  <button type="button" [disabled]="!!working()" (click)="download('pdf')">PDF</button>
                }
              </app-action-menu>
            } @else { <span class="ico"><app-icon name="heart" [size]="20" /></span> }
          </header>
          @if (reliefSay()) { <p class="say" role="status">{{ reliefSay() }}</p> }
          <div class="relief">
            <div class="nums">
              @for (t of totals(); track t.icon) { <div><span class="ico"><app-icon [name]="t.icon" [size]="18" /></span><p><b>{{ t.value }}</b><small>{{ t.label }}</small></p></div> }
            </div>
            <div class="col">
              <div class="hd">Handed out by<div class="two" role="group" aria-label="Handed out by"><button type="button" [attr.aria-pressed]="by() === 'barangay'" (click)="by.set('barangay')">Barangay</button><button type="button" [attr.aria-pressed]="by() === 'item'" (click)="by.set('item')">Item</button></div></div>
              <ul class="bars">
                @for (r of releases(); track $index) { <li [class.off]="!r.share"><span>{{ r.name }}<b>{{ r.value }}</b></span><div><i [style.width.%]="r.share * 100"></i></div></li> }
              </ul>
            </div>
            <div class="col">
              <div class="hd">Newest @if (newest().length) { <button type="button" class="lk" (click)="pop.set('relief')">See all</button> }</div>
              <ul class="news">
                @for (r of newest(); track $index) { <li><span class="ico"><app-icon name="box" [size]="16" /></span><p><b>{{ r.barangay }}</b>{{ r.item }} · {{ amount(r.quantity) }} {{ unit(r.unit, r.quantity) }}</p><time>{{ day(r.recorded_at) }}</time></li> }
                @for (x of blanks(); track x) { <li class="none"><span class="ico"><app-icon name="box" [size]="16" /></span><p><b>{{ !relief() ? 'Not shown' : newest().length ? 'No other hand-out' : ownRelief() ? 'No hand-out yet from your warehouses' : 'No hand-out yet' }}</b></p></li> }
              </ul>
            </div>
          </div>
          @if (relief() && ownRelief()) { <div class="lgd"><span>{{ ownNote }}</span></div> }
        </section>
      </div>
    }

    @if (pop() === 'details') {
      <app-report-pop heading="Details" (closed)="pop.set('')">
        <div class="sec"><h3>What the period covers</h3><p>{{ rangeWords() }}. Closed incidents, the slowest step, damage reports and relief follow it. The rest is as of now.</p></div>
        @if (waiting()) { <div class="sec"><h3>Waiting</h3><p>{{ waiting() }}</p></div> }
        @if (unknowns().length) { <div class="sec"><h3>How to read these figures</h3><ul class="notes">@for (l of unknowns(); track $index) { <li>@if (l.title) {<b>{{ l.title }}: </b>}{{ l.sub }}</li> }</ul></div> }
        <div class="sec"><h3>Relief</h3>@if (ownRelief()) { <p>{{ ownNote }}</p> }<p>{{ stockNote }}</p>@if (leftOut()) { <p>{{ leftOut() }}</p> }</div>
      </app-report-pop>
    }
    @if (pop() === 'relief') {
      @if (relief(); as d) {
        <app-report-pop heading="Relief given" [wide]="true" (closed)="pop.set('')">
          <div class="sec"><h3>By barangay</h3><div class="tbl"><table><thead><tr><th scope="col">Barangay</th><th scope="col">Hand-outs</th><th scope="col">Families</th><th scope="col">Items</th></tr></thead>
            <tbody>@for (b of d.by_barangay; track b.barangay_id) { <tr><th scope="row">{{ b.barangay }}</th><td>{{ n(b.releases) }}</td><td>{{ n(b.families) }}</td><td>@for (i of b.items; track $index) { <div>{{ i.item }}, {{ amount(i.quantity) }} {{ unit(i.unit, i.quantity) }}</div> }</td></tr> }</tbody></table></div></div>
          <div class="sec"><h3>By item</h3><div class="tbl"><table><thead><tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Hand-outs</th><th scope="col">Families</th><th scope="col">Barangays</th></tr></thead>
            <tbody>@for (i of d.by_item; track $index) { <tr><th scope="row">{{ i.item }}</th><td>{{ amount(i.quantity) }} {{ unit(i.unit, i.quantity) }}</td><td>{{ n(i.releases) }}</td><td>{{ n(i.families) }}</td><td>{{ n(i.barangays) }}</td></tr> }</tbody></table></div></div>
          <div class="sec"><h3>Newest</h3><div class="tbl"><table><thead><tr><th scope="col">Recorded</th><th scope="col">Barangay</th><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Warehouse</th></tr></thead>
            <tbody>@for (r of d.newest; track $index) { <tr><td>{{ when(r.recorded_at) }}</td><th scope="row">{{ r.barangay }}</th><td>{{ r.item }}</td><td>{{ amount(r.quantity) }} {{ unit(r.unit, r.quantity) }}</td><td>{{ r.warehouse }}</td></tr> }</tbody></table></div></div>
        </app-report-pop>
      }
    }
  `,
  styleUrls: ['../live/reports.css', '../live/report-forms.css'],
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-4); }
    .vfield select { max-width: 16rem; text-overflow: ellipsis; }
    /* EC-1: with people in a center that can't take families now, the ring keeps the approved places and everyone stands
       beside the title, on a wide screen too. What the count covers goes under both halves of the card. */
    .duo .pn.on { display: flex; margin-right: auto; }
    .duo > .sm { grid-column: 1 / -1; }
    .day { border-color: var(--muted); }
    .day input { min-height: calc(var(--ctl-sm) - var(--s-1)); padding: 0 var(--s-2) 0 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-sm); box-shadow: none; }
  `,
})
export class ReportsBoard {
  protected readonly stockNote = STOCK_NOTE;
  private readonly access = inject(AccessService);
  private readonly api = inject(SakunaOverviewApi);
  private readonly reliefApi = inject(ReliefDistributionApi);
  private readonly client = inject(ApiClient);
  private readonly ids = inject(BarangayIds);
  private readonly toasts = inject(Toasts);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly clock = inject(Clock);
  private readonly serverClock = inject(ServerClock);
  /** Today in Manila by the server's clock, also past midnight on a page left open and on a computer whose date is wrong. */
  protected readonly today = computed(() => this.serverClock.today(this.clock.now()));
  /** The address the page was opened with: `?period=`, `?from=` and `?to=` (chosen dates), `?event=` and `?barangay=`. */
  private readonly asked = this.route.snapshot?.queryParamMap;
  protected readonly when = dateTime;
  protected readonly day = dayTime;
  protected readonly n = num;
  protected readonly amount = stockAmount;
  protected readonly unit = stockUnit;

  private allows(action: string) {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'reports-and-executive') && can(p, 'sakuna', 'Reports & executive', action);
  }
  protected readonly canView = computed(() => this.allows('View'));
  protected readonly canGenerate = computed(() => this.canView() && this.allows('Generate reports'));
  /** Excel and PDF: Export reports, as the saved reports' downloads. The server checks it again. */
  protected readonly canExport = computed(() => this.canView() && this.allows('Export reports'));

  protected readonly periods = [
    { value: '7', label: 'Last 7 days' },
    { value: '30', label: 'Last 30 days' },
    { value: '90', label: 'Last 90 days' },
    { value: 'month', label: 'Last calendar month' },
    { value: 'quarter', label: 'This quarter' },
    { value: 'custom', label: 'Choose dates' },
  ];
  /** FI-56: the period, disaster and barangay stay in the address, so a reload or a shared link shows the same figures. */
  readonly period = signal(this.startPeriod());
  readonly from = signal(this.startDay('from'));
  readonly to = signal(this.startDay('to'));
  /** One barangay's id, or '' for every barangay in the person's access. */
  readonly barangay = signal('');
  readonly by = signal<'barangay' | 'item'>('barangay');
  readonly pop = signal<'' | 'details' | 'relief'>('');

  protected readonly inc = signal<(IncidentAnalytics & AnalyticsHead) | null>(null);
  protected readonly cen = signal<(CentreAnalytics & AnalyticsHead) | null>(null);
  protected readonly sum = signal<SakunaSummary | null>(null);
  readonly relief = signal<ReliefDistribution | null>(null);
  protected readonly reliefSay = signal('');
  protected readonly busy = signal(false);
  /** Dates that can't be read, or a download that failed. */
  protected readonly error = signal('');
  /** Why the figures could not be read, and from when those still shown are; Try again reads them. */
  protected readonly failure = signal('');
  protected readonly working = signal<'' | 'xlsx' | 'pdf'>('');
  private epoch = 0;
  /** When each set of figures on the screen was read (epoch milliseconds). */
  private readonly times = signal<Partial<Record<Part, number>>>({});
  /** P3-7 (26 Dec 2026): "As of" is the oldest of them: a set that could not be read again keeps its figures and its time. */
  protected readonly readAt = computed(() => {
    const all = Object.values(this.times());
    return all.length ? Math.min(...all) : null;
  });
  /** The figures for what is chosen were not all answered yet: printing waits. */
  protected readonly first = signal(true);
  /** What the figures on the screen were asked for. */
  private askedFor = '';
  private askedPeriod = '';

  private readonly idOf = signal<Map<string, string>>(new Map());
  /** The barangays in the person's Sakuna scope, A to Z, by the server's ids. */
  protected readonly barangays = computed(() => {
    const names = visibleBarangays(this.access.current(), tabByKey('sakuna')!) ?? BARANGAYS.map((b) => b.name),
      ids = this.idOf();
    return names.flatMap((name) => (ids.has(name) ? [{ id: ids.get(name)!, name }] : [])).sort((a, b) => a.name.localeCompare(b.name));
  });
  /** The barangays the squares and the empty bars stand for. */
  private readonly names = computed(() =>
    this.barangays()
      .filter((b) => !this.barangay() || b.id === this.barangay())
      .map((b) => b.name),
  );
  private readonly places = computed(() => this.names().length || BARANGAYS.length);
  private readonly pinned = inject(PinnedDisasters);
  /** The disaster the figures are for ('' for all); `?event=` from a disaster's Reports tab. */
  readonly eventId = signal(this.asked?.get('event') ?? '');
  /** `?barangay=<name>` until the barangays' ids are read; then the Barangay box holds its id. */
  private wantBarangay = (this.asked?.get('barangay') ?? '').trim();
  /** Incident reports opens on the same disaster, dates and barangay (the register reads `event`, `from`, `to`, `barangay`). */
  protected readonly incidentQuery = computed(() => {
    const name = this.barangays().find((b) => b.id === this.barangay())?.name;
    return {
      from: this.from(),
      to: this.to(),
      ...(this.eventId() ? { event: this.eventId() } : {}),
      ...(name ? { barangay: name } : {}),
    };
  });
  /** N7 (25 Dec 2026): the ones going on first, then the ended ones, marked: a report is mostly made after a disaster ends. */
  protected readonly disasters = computed(() =>
    openFirst(this.pinned.every(), NO_STATES).map((d) => ({ id: d.id, name: d.name, label: eventChoice(d, NO_STATES) })),
  );
  protected readonly knownEvent = computed(() => this.disasters().some((d) => d.id === this.eventId()));
  /** A wrong link, or a list this person can't read. */
  protected readonly unnamed = 'A disaster not in your list';
  /** The line every sheet names its disaster with (P4). */
  private readonly disasterLine = computed(() =>
    this.eventId() ? 'Disaster: ' + (this.disasters().find((d) => d.id === this.eventId())?.label ?? this.unnamed) : 'Every disaster',
  );
  readonly query = computed(() => ({
    from: this.from(),
    to: this.to(),
    ...(this.barangay() ? { barangay_id: this.barangay() } : {}),
    ...(this.eventId() ? { event_id: this.eventId() } : {}),
  }));
  private readonly reliefQuery = computed(() => ({
    from: this.from(),
    to: this.to(),
    ...(this.barangay() ? { barangay_ids: this.barangay() } : {}),
    ...(this.eventId() ? { event_id: this.eventId() } : {}),
  }));
  protected readonly rangeWords = computed(() => rangeText(this.from(), this.to()));

  protected readonly eventChip = computed(() => openReportsLine(usable(this.inc()?.command)?.active_events));
  protected open(sub: string) {
    return canOpenSub(this.access.current(), 'sakuna', sub) ? '/sakuna/' + sub : null;
  }
  /** What stands where a figure would, when the person or the server can't give one. */
  /** Figure sets the server refused (403): they read "Not in your access", never an error with Try again. */
  private readonly refused = signal<ReadonlySet<Part>>(new Set());
  protected state(b: RegisterSource<unknown> | null | undefined, part?: Part) {
    if (!b) return this.busy() ? 'Loading…' : part && this.refused().has(part) ? 'Not in your access' : 'Not available now';
    return blockState(b) === 'closed' ? 'Not in your access' : 'Not available now';
  }

  protected readonly incidents = computed(() => {
    const cmd = usable(this.inc()?.command),
      older = usable(this.inc()?.legacy)?.open_now ?? 0;
    if (!cmd) return null;
    return {
      active: num((cmd.active_now ?? 0) + older),
      older,
      closed: num((cmd.by_phase['closed'] ?? 0) + (cmd.by_phase['legacy_closed'] ?? 0)),
    };
  });
  /** Where each active incident is now; from the period's cases when the server lists too many to count here. */
  protected readonly steps = computed<Step[]>(() => {
    const cmd = usable(this.inc()?.command),
      now = this.inc()?.active,
      all = now && now.items.length >= now.total ? now.items.filter((x) => x.source !== 'legacy') : null;
    return INCIDENT_STEPS.map((s) => ({
      label: s.label,
      value: cmd ? num(all ? all.filter((x) => x.phase === s.phase).length : (cmd.by_phase[s.phase] ?? 0)) : DASH,
    }));
  });
  protected readonly slowest = computed(() => {
    const cmd = usable(this.inc()?.command),
      min = cmd?.step_timings_min_n ?? 5;
    const s = (cmd?.step_timings ?? [])
      .filter((x) => x.n >= min && x.median_minutes !== null)
      .sort((a, b) => b.median_minutes! - a.median_minutes!)[0];
    return s
      ? plainKey(s.from_phase) + ' to ' + plainKey(s.to_phase).toLowerCase() + ', ' + duration(s.median_minutes)
      : 'shows after ' + min + ' cases';
  });

  /** E1 and EC-1 (25 Dec 2026): who is inside, with a center whose approval ended too, and what the count leaves out. */
  private readonly inside = computed(() =>
    centresInside(this.cen(), { everyOffice: this.access.current().superAdmin, area: this.barangay() ? this.names().join(', ') : '' }),
  );
  protected readonly people = computed(() => {
    const c = this.inside(),
      present = show(c?.people),
      placed = c?.placed ?? 0,
      places = c?.places ?? null,
      // Not everyone is in the approved places, so the total is never "of" them ("160 of 60").
      apart = !!c?.mixed && places !== null;
    const centres: Bar[] = (c?.centres ?? []).slice(0, 3).map((x) => ({
      name: x.name.replace(/^Sample Cent(?:re|er):\s*/i, ''),
      value: (x.present === null ? 'Not counted' : num(x.present)) + (x.capacity === null ? '' : ' of ' + num(x.capacity)),
      share: x.present && x.capacity ? Math.min(1, x.present / x.capacity) : 0,
      on: !!x.present,
    }));
    const other = centres.length ? 'No other center' : 'No center',
      none = !c ? 'Not shown' : !c.complete ? other + ' to show' : centres.length ? other : other + ' yet';
    // Sakuna review (23 Dec 2026): one line says there is no other center, not the same words twice.
    if (centres.length < 3) centres.push({ name: none, value: DASH, share: 0 });
    return {
      present,
      words:
        places !== null && !apart
          ? 'of ' + num(places) + ' places filled'
          : c?.floor && c.people !== null
            ? 'or more people inside'
            : c?.people === 1
              ? 'person inside'
              : 'people inside',
      apart,
      ring: apart ? num(placed) : present,
      of: places === null ? 'people' : 'of ' + num(places),
      share: placed && places ? Math.max(0.02, Math.min(1, placed / places)) : 0,
      left: show(c?.left),
      families: show(c?.families),
      open: show(c?.open ?? this.cen()?.open_centres),
      said: c ? c.notes.join(' ') : !this.cen() ? (this.refused().has('cen') ? 'Not in your access' : '') : this.state(this.cen()?.managed),
      centres,
    };
  });

  protected readonly damage = computed(() => usable(this.sum()?.damage));
  protected readonly damageCells = computed(() => {
    const d = this.damage();
    return cellsOf(
      [{ state: 'on', names: (d?.by_barangay ?? []).map((b) => b.barangay) }],
      this.names(),
      d?.barangays_in_scope ?? this.places(),
    );
  });
  protected readonly preparedness = computed(() => (this.sum() as { preparedness?: Preparedness } | null)?.preparedness);
  protected readonly ready = computed(() => {
    const p = usable(this.preparedness()),
      g = p?.by_group ?? {};
    return p ? { on: g['validated'] ?? p.current, half: g['pending'] ?? 0, old: g['stale'] ?? 0, all: p.barangays_in_scope } : null;
  });
  protected readonly readyCells = computed(() => {
    const p = this.ready();
    return countCells(
      [
        ['on', p?.on ?? 0],
        ['half', p?.half ?? 0],
        ['old', p?.old ?? 0],
      ],
      p?.all ?? this.places(),
    );
  });

  protected readonly stock = computed(() => usable(this.sum()?.stock));
  /**
   * D2 (25 Dec 2026): stock and releases are counted from the warehouses the person is assigned to; another office's are
   * left out of an ordinary answer. Only the Super Admin is sent every warehouse, so anyone else reads whose figures
   * these are, on the cards and on both sheets.
   */
  protected readonly ownRelief = computed(() => !seesAllRelief(this.access));
  protected readonly ownNote = OWN_NOTE;
  protected readonly noneLow = computed(() => {
    const s = this.stock();
    return !s ? 'Not shown' : (s.lots ? 'Nothing is low' : 'No stock yet') + (this.ownRelief() ? ' in your warehouses' : '');
  });
  /** The lowest three, the emptiest first. The line for "low" stands at four fifths of the bar. */
  protected readonly low = computed(() => {
    const items = this.stock()?.items_low ?? [];
    // Sakuna review (23 Dec 2026): two batches of one item read "Family food pack" twice; each then names its place
    // (and its batch, when both are in one place) so the two can be told apart.
    const twice = (x: (typeof items)[number]) => items.filter((y) => y.item === x.item).length > 1;
    const sameShelf = (x: (typeof items)[number]) => items.filter((y) => y.item === x.item && y.warehouse === x.warehouse).length > 1;
    return items
      .map((x) => ({
        key: x.lot_id,
        name: !twice(x) ? x.item : x.item + ' · ' + (sameShelf(x) ? x.lot_code : x.warehouse),
        // Test matrix F4.5 (24 Dec 2026): "0 packs left" read as if the whole warehouse were out; it is this batch.
        left:
          (x.lot_code ? 'Batch ' + x.lot_code + ': ' : 'This batch: ') +
          (x.available === null ? 'not counted' : stockAmount(x.available) + ' ' + stockUnit(x.unit_code, x.available) + ' left'),
        line: stockAmount(x.line),
        share: Number(x.line) > 0 ? Math.min(1, (Number(x.available ?? 0) / Number(x.line)) * 0.8) : 0,
      }))
      .sort((a, b) => a.share - b.share)
      .slice(0, 3);
  });

  protected readonly totals = computed(() => {
    const t = this.relief()?.totals;
    return [
      { icon: 'box', value: show(t?.releases), label: t?.releases === 1 ? 'hand-out' : 'hand-outs' },
      { icon: 'users', value: show(t?.families), label: t?.families === 1 ? 'family' : 'families' },
      { icon: 'home', value: show(t?.barangays), label: t?.barangays === 1 ? 'barangay' : 'barangays' },
    ];
  });
  /** The five with the most releases. With fewer, barangays without one follow; with no item at all, five empty bars. */
  protected readonly releases = computed<Bar[]>(() => {
    const d = this.relief(),
      rows =
        this.by() === 'barangay'
          ? (d?.by_barangay ?? []).map((b) => ({ name: b.barangay, n: b.releases }))
          : (d?.by_item ?? []).map((i) => ({
              name: i.item + ', ' + stockAmount(i.quantity) + ' ' + stockUnit(i.unit, i.quantity),
              n: i.releases,
            })),
      first = rows.sort((a, b) => b.n - a.n).slice(0, 5),
      others = this.by() === 'barangay' ? this.names().filter((x) => !rows.some((r) => r.name === x)) : [];
    if (this.by() === 'item' && !first.length) others.push(...Array<string>(5).fill(d ? 'No item yet' : 'Not shown'));
    return [
      ...first.map((r) => ({ name: r.name, value: num(r.n), share: r.n / first[0].n })),
      ...others.slice(0, 5 - first.length).map((name) => ({ name, value: d ? '0' : DASH, share: 0 })),
    ];
  });
  protected readonly newest = computed(() => (this.relief()?.newest ?? []).slice(0, 4));
  protected readonly blanks = computed(() => Array.from({ length: 4 - this.newest().length }, (_, i) => i));
  protected readonly leftOut = computed(() => {
    const d = this.relief();
    if (!d) return '';
    const l = d.left_out,
      alone = d.totals.releases_without_family,
      parts = [
        l.no_barangay_recorded ? plural(l.no_barangay_recorded, 'hand-out has', 'hand-outs have') + ' no barangay recorded' : '',
        l.outside_your_barangays
          ? plural(l.outside_your_barangays, 'hand-out went', 'hand-outs went') + ' to barangays outside your access'
          : '',
      ].filter(Boolean);
    return [
      parts.length ? 'Not in these figures: ' + parts.join('; ') + '.' : '',
      alone ? plural(alone, 'hand-out has', 'hand-outs have') + ' no family recorded.' : '',
    ]
      .filter(Boolean)
      .join(' ');
  });
  protected readonly waiting = computed(() => {
    const p = usable(this.sum()?.relief)?.pending_review;
    return p ? plural(p, 'relief request is', 'relief requests are') + ' waiting for review.' : '';
  });

  /** What the server says it cannot show: figures it does not record, and blocks this person cannot read. */
  protected readonly unknowns = computed<Line[]>(() => {
    const seen = new Set<string>(),
      out: Line[] = [];
    const blocks: [string, RegisterSource<unknown> | undefined][] = [
      ['Incidents', this.inc()?.command],
      ['Older incident reports', this.inc()?.legacy],
      ['Center readiness', this.cen()?.managed],
      ['People in centers', this.cen()?.roster],
      ['Damage reports', this.sum()?.damage],
      ['Barangay preparedness', this.preparedness()],
      ['Stock', this.sum()?.stock],
    ];
    for (const [title, b] of blocks) {
      if (b?.status === 'denied') out.push({ title, sub: 'Not in your access, so it is left out.' });
      if (b?.status === 'unavailable') out.push({ title, sub: 'Not available from the server right now.' });
    }
    const add = (list: NotAvailable[] | undefined) => {
      for (const x of list ?? []) {
        // The relief note already says the stock counts are not final.
        if (seen.has(x.metric) || x.metric === 'stock_authority') continue;
        seen.add(x.metric);
        const told = FIGURE_NOTES[x.metric];
        if (told) out.push(told);
        else if (told === undefined && x.reason) out.push({ title: '', sub: x.reason.replace(/[.\s]*$/, '.') });
      }
    };
    add(this.inc()?.not_available);
    add(this.cen()?.not_available);
    add(this.sum()?.not_available);
    return out;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    void this.pinned.refresh();
    this.ids.byName().then(
      (m) => {
        this.idOf.set(m);
        const want = this.barangays().find((b) => b.name === this.wantBarangay);
        if (want) this.barangay.set(want.id);
        this.wantBarangay = '';
      },
      () => this.idOf.set(new Map()),
    );
    // FI-56: the choices go back into the address (the defaults leave it bare), replacing the entry, not adding one.
    effect(() => {
      const p = this.period(),
        from = this.from(),
        to = this.to(),
        ev = this.eventId(),
        b = this.barangay(),
        list = this.barangays();
      untracked(() => {
        const q = this.route.snapshot?.queryParamMap;
        if (!q) return;
        const want: Record<string, string | null> = {
          period: p === '90' ? null : p,
          from: p === 'custom' ? from : null,
          to: p === 'custom' ? to : null,
          event: ev || null,
          barangay: this.wantBarangay || list.find((x) => x.id === b)?.name || null,
        };
        if (Object.entries(want).every(([k, v]) => q.get(k) === v)) return;
        void this.router.navigate([], { relativeTo: this.route, queryParams: want, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
    effect(() => {
      this.access.current();
      untracked(() => {
        // Another person's figures never stay on screen.
        this.clearFigures();
        this.pop.set('');
      });
    });
    // Edge matrix J36 (25 Dec 2026): "Last 7 days" on a page left open keeps ending today, past midnight too.
    effect(() => {
      this.today();
      untracked(() => this.setPeriod(this.period()));
    });
    effect(() => {
      this.access.current();
      this.query();
      untracked(() => void this.load());
    });
  }

  setPeriod(v: string) {
    this.period.set(v);
    const r = periodRange(v, this.serverClock.today());
    if (!r) return;
    this.to.set(r.to);
    this.from.set(r.from);
  }
  private startPeriod() {
    const v = this.asked?.get('period') ?? '';
    if (v === 'custom') return realDate(this.asked?.get('from') ?? '') && realDate(this.asked?.get('to') ?? '') ? v : '90';
    return this.periods.some((p) => p.value === v) ? v : '90';
  }
  private startDay(k: 'from' | 'to') {
    const p = this.startPeriod();
    if (p === 'custom') return this.asked!.get(k)!;
    return periodRange(p, this.serverClock.today())![k];
  }
  setDay(k: 'from' | 'to', v: string) {
    if (realDate(v)) (k === 'from' ? this.from : this.to).set(v);
  }

  private clearFigures() {
    this.inc.set(null);
    this.cen.set(null);
    this.sum.set(null);
    this.relief.set(null);
    this.reliefSay.set('');
    this.refused.set(new Set());
    this.times.set({});
    this.first.set(true);
  }
  /**
   * Reads the four sets of figures. P3-7 (26 Dec 2026): what is shown stays while they are read again, and when that
   * fails; figures of other dates, another disaster or barangay go at once. "Last 7 days" is the same choice past midnight.
   */
  async load() {
    const epoch = ++this.epoch,
      q = this.query(),
      asked = JSON.stringify(q),
      period = ['7', '30', '90'].includes(this.period()) ? [this.period(), this.barangay(), this.eventId()].join('|') : '';
    if (asked !== this.askedFor && (!period || period !== this.askedPeriod)) this.clearFigures();
    this.askedFor = asked;
    this.askedPeriod = period;
    this.error.set('');
    this.failure.set('');
    this.busy.set(false);
    if (!this.canView()) return;
    if (this.from() > this.to()) {
      this.error.set('The first day must come before the last day.');
      return;
    }
    // Days ahead have no figures; they would show as empty days and run on in the print.
    if (this.to() > this.serverClock.today()) {
      this.error.set('The last day can’t be after today.');
      return;
    }
    this.busy.set(true);
    const errors: string[] = [],
      kept: number[] = [];
    const take = async <T>(part: Part, reply: Promise<T>, set: (v: T | null, refused?: ApiError) => void) => {
      const settle = (at: number | null) => {
        this.times.update((t) => ({ ...Object.fromEntries(Object.entries(t).filter(([k]) => k !== part)), ...(at ? { [part]: at } : {}) }));
        this.refused.update((r) => new Set([...[...r].filter((x) => x !== part), ...(at ? [] : [part])]));
      };
      try {
        const v = await reply;
        if (epoch !== this.epoch) return;
        set(v);
        settle(Date.now());
      } catch (e) {
        if (epoch !== this.epoch) return;
        if (e instanceof ApiError && e.status === 403) {
          set(null, e);
          settle(null);
          return;
        }
        errors.push(describeError(e));
        const at = this.times()[part];
        if (at) kept.push(at);
      }
    };
    // Figures the person's access doesn't cover are not asked for (live run H2.TGT.4); their cards say so.
    const who = this.access.current();
    await Promise.all([
      take(
        'inc',
        askFigures(who, 'incidents', () => this.api.incidents(q)),
        (v) => this.inc.set(v),
      ),
      take(
        'cen',
        askFigures(who, 'centres', () => this.api.centres(q)),
        (v) => this.cen.set(v),
      ),
      take('sum', this.api.summary(q), (v) => this.sum.set(v)),
      // Refused (no View, no relief office, a barangay outside the person's access): the reason, never 0.
      take(
        'relief',
        askFigures(who, 'relief', () => this.reliefApi.get(this.reliefQuery())),
        (v, no) => {
          this.relief.set(v);
          this.reliefSay.set(
            !no
              ? ''
              : no.code === 'RELIEF_OFFICE_UNASSIGNED'
                ? 'Not shown: no relief office is assigned to you.'
                : 'Not shown: your access does not include relief.',
          );
        },
      ),
    ]);
    if (epoch !== this.epoch) return;
    if (errors.length) this.failure.set(errors[0] + (kept.length ? shownFrom(Math.min(...kept)) : ''));
    this.first.set(false);
    this.busy.set(false);
  }

  async download(format: 'xlsx' | 'pdf') {
    if (this.working() || !this.canExport()) return;
    this.error.set('');
    this.working.set(format);
    try {
      const r = await this.client.download('/staff/sakuna-exports/relief-distribution', {
        query: { ...filterQuery(this.reliefQuery()), format },
      });
      const chosen = this.disasters().find((d) => d.id === this.eventId())?.name ?? '';
      const name = nameFor(fileNameOf(r.headers, exportFileName('sakuna-relief-distribution', format)), chosen);
      saveBlob(r.blob, name);
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.error.set(exportError(e));
    } finally {
      this.working.set('');
    }
  }

  /**
   * FI-56 (24 Dec 2026): "Print this page": every card on one A4 sheet, as the screen shows it (the Mayor's copy matches
   * the screen). A card the person can't read says so, never 0. Nothing is sent or stored.
   */
  printAll() {
    const inc = this.incidents(),
      ppl = this.people(),
      inside = this.inside(),
      dmg = this.damage(),
      prep = this.ready(),
      st = this.stock(),
      rel = this.relief();
    const sections: PrintSection[] = [
      {
        title: 'Incidents',
        lines: [
          inc
            ? inc.active + ' active now · ' + inc.closed + ' closed in the period · slowest step: ' + this.slowest()
            : this.state(this.inc()?.command, 'inc'),
        ],
        heads: ['Step', 'Active incidents'],
        rows: inc ? this.steps().map((s) => [s.label, s.value]) : [],
        empty: 'No figures to show.',
      },
      {
        title: 'People in centers',
        lines: [
          !inside && ppl.said
            ? ppl.said
            : ppl.present +
              ' ' +
              ppl.words +
              (ppl.apart ? ' · ' + ppl.ring + ' ' + ppl.of + ' places filled' : '') +
              ' · ' +
              ppl.left +
              ' places left · ' +
              ppl.families +
              ' families · ' +
              ppl.open +
              ' open centers',
          ...(inside?.printNotes ?? []),
        ],
        heads: ['Center', 'People', 'Places'],
        rows: (inside?.centres ?? []).map((c) => [c.name, c.present === null ? 'Not counted' : num(c.present), placesOf(c)]),
        empty: !inside ? 'Not shown.' : inside.complete ? 'No center yet.' : 'No center to show.',
      },
      {
        title: 'Damage reports',
        lines: [
          dmg
            ? dmg.barangays_assessed +
              ' of ' +
              dmg.barangays_in_scope +
              (dmg.barangays_in_scope === 1 ? ' barangay' : ' barangays') +
              ' reported'
            : this.state(this.sum()?.damage, 'sum'),
        ],
        heads: ['Barangay', 'Reports'],
        rows: (dmg?.by_barangay ?? []).map((b) => [b.barangay, num(b.submitted)]),
        empty: dmg ? 'No damage report in this period.' : 'Not shown.',
      },
      {
        title: 'Barangay preparedness',
        lines: [prep ? prep.on + ' of ' + prep.all + ' ready' : this.state(this.preparedness())],
        heads: ['State', 'Barangays'],
        rows: prep
          ? [
              ['Ready', prep.on],
              ['In review', prep.half],
              ['Review expired', prep.old],
              ['Not assessed', Math.max(0, prep.all - prep.on - prep.half - prep.old)],
            ]
          : [],
        empty: 'Not shown.',
      },
      {
        title: 'Low relief stock',
        lines: [
          st
            ? st.low_stock_lots + ' of ' + st.lots + (st.lots === 1 ? ' batch' : ' batches') + ' low'
            : this.state(this.sum()?.stock, 'sum'),
          st && this.ownRelief() ? OWN_NOTE_PRINTED : '',
          st ? STOCK_NOTE : '',
        ],
        heads: ['Item', 'Where', 'Left', 'Low below'],
        rows: (st?.items_low ?? []).map((x) => [
          x.item,
          x.warehouse,
          x.available === null ? 'Not counted' : stockAmount(x.available) + ' ' + stockUnit(x.unit_code, x.available),
          stockAmount(x.line),
        ]),
        empty: this.noneLow() + '.',
      },
      {
        title: 'Relief given',
        lines: [
          rel
            ? plural(rel.totals.releases, 'hand-out', 'hand-outs') + ' · ' + plural(rel.totals.families, 'family', 'families') + ' reached'
            : this.reliefSay() || 'Not shown.',
          rel && this.ownRelief() ? OWN_NOTE_PRINTED : '',
          this.leftOut(),
        ],
        heads: ['Barangay', 'Hand-outs', 'Families'],
        rows: (rel?.by_barangay ?? []).map((b) => [b.barangay, num(b.releases), num(b.families)]),
        empty: rel ? this.noneReleased() : 'Not shown.',
      },
    ];
    printSheet({
      title: 'Sakuna report',
      lines: [
        this.rangeWords(),
        this.disasterLine(),
        this.placeLine(),
        // 25 Dec 2026: a sheet for last month gave today's people in centers and stock under last month's dates; only Details said so.
        'Active incidents, people in centers, preparedness and stock are as of ' +
          dayTime(this.readAt() ?? Date.now()) +
          '. The rest is for the dates above.',
      ],
      heads: [],
      rows: [],
      empty: '',
      by: this.access.current().role,
      sections: sections.map((s) => ({ ...s, lines: s.lines?.map(printed), empty: printed(s.empty) })),
    });
  }

  /** Which barangays a sheet covers. */
  private placeLine() {
    if (this.barangay()) return 'Barangay: ' + this.names().join(', ');
    const all = visibleBarangays(this.access.current(), tabByKey('sakuna')!) === null;
    return 'Every barangay' + (all ? '' : ' in the access of ' + PRINTER);
  }
  private noneReleased() {
    return this.ownRelief() ? 'No relief was handed out from your warehouses in this period.' : 'No relief was handed out in this period.';
  }

  /** The relief figures on screen, on A4: by barangay and item, then the totals. Nothing is sent or stored. */
  print() {
    const d = this.relief();
    if (!d) return;
    printSheet({
      title: 'Relief distribution',
      lines: [
        rangeText(d.range.from, d.range.to),
        this.disasterLine(),
        this.placeLine(),
        plural(d.totals.releases, 'hand-out', 'hand-outs') + ' · ' + plural(d.totals.families, 'family', 'families') + ' reached',
        // 26 Dec 2026: figures stay when they can't be read again, and the foot gives only the time of printing.
        'These figures are as of ' + dayTime(this.times().relief ?? Date.now()) + '.',
        this.ownRelief() ? OWN_NOTE_PRINTED : '',
        STOCK_NOTE,
        printed(this.leftOut()),
      ],
      heads: ['Barangay', 'Item', 'Quantity', 'Hand-outs', 'Families'],
      rows: d.by_barangay.flatMap((b): (string | number)[][] => [
        ...b.items.map((i) => [b.barangay, i.item, stockAmount(i.quantity) + ' ' + stockUnit(i.unit, i.quantity), i.releases, '']),
        [b.barangay, 'All items', '', b.releases, b.families],
      ]),
      empty: printed(this.noneReleased()),
      by: this.access.current().role,
    });
  }
}
