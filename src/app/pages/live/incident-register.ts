import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { CommandApi } from '../../core/command-api';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { noAnswer } from '../../core/lost-answer';
import {
  BarangayIds,
  INCIDENT_TYPE_LABELS,
  IncidentRegisterApi,
  PHASE_CHOICES,
  RegisterFilters,
  RegisterItem,
  RegisterPage,
  RegisterSource,
  StoreMatch,
  receivedSplit,
  recordRoute,
  residentStatus,
  sourceLabel,
  sourceReason,
  sourceTone,
  statusLabel,
  statusTone,
  typeLabel,
} from '../../core/incident-register-api';
import { tabByKey } from '../../core/nav';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { AsOf, CursorPager, LIST_STYLES, ListState, noAccessText } from './live-bits';
import { IncidentAnalytics, SakunaAnalyticsApi, blockState, last90, usable } from '../../core/sakuna-analytics-api';
import { IncidentSummary } from './incident-summary';
import { ExportButtons } from './export-buttons';
import { keepInAddress, recallPages, rememberPages } from '../../core/address-filters';
import { ListSearches, keepSearch } from '../../core/list-search';
import { readOverviewQuery } from '../../core/list-filters';
import { fmtDate, realDate, shownFrom } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { importedIncidentRange } from './import-kinds';
import { LEGACY_STATUSES, PHASE_LABELS } from '../../core/status';

/** Rows a page (docs/STYLE.md: tables show 10 rows a page). */
const REGISTER_PAGE = 10;
/**
 * Edge matrix Q3 (25 Dec 2026): with no dates the server lists the last 90 days, so a report open longer than that was
 * counted on the Overview and missing from its list. A list of open reports with no dates asks from this day instead,
 * before the first report this portal could hold.
 */
const OPEN_SINCE = '2000-01-01';
const CLOSED_STEPS = ['closed', 'legacy_closed'];
/** Open reports, no dates chosen, and no disaster (whose reports the server already lists from any day). */
const openAnyDay = (f: RegisterFilters) =>
  !f.from &&
  !f.to &&
  (!f.event_id || f.event_id === 'none') &&
  (!!f.open_only || (!!f.phase && !CLOSED_STEPS.includes(f.phase)) || (!!f.legacy_status && f.legacy_status !== 'Closed'));
/** How long typing pauses before the search is sent. */
const SEARCH_PAUSE_MS = 350;
/** Pages of disaster names read for the Disaster filter (50 a page). */
const DISASTER_PAGES = 10;
/** A disaster the filter and the Disaster column can name. */
export interface DisasterName {
  id: string;
  name: string;
  started_on: string;
}

/**
 * Sakuna › Incident reports in API builds (Sakuna v2 §2): every report the person may see, from both stores, newest
 * first. Resident app reports, staff-entered reports and older-app reports are labelled apart. Each row opens its own
 * record: a command case under Command & response, or an older-app report at `/sakuna/incident-reports/<id>`.
 * Nothing here is sample data: a store the person cannot read is named, never shown as zero.
 */
@Component({
  selector: 'app-live-incident-register',
  imports: [PageFrame, AsOf, ListState, CursorPager, Icon, RouterLink, IncidentSummary, ExportButtons],
  template: `
    <app-page-frame [tab]="tab" active="incident-reports" title="Incident reports" [live]="true" [stats]="figures()"
      desc="Reports from residents and staff, newest first." />

    @if (figuresIgnore() && view() === 'list') { <p class="muted" role="status">{{ figuresIgnore() }}</p> }
    @if (figuresNote(); as why) { <p class="muted wrap" role="status">{{ why }} @if (aError()) { <button type="button" class="btn small" [disabled]="aLoading()" (click)="loadAnalytics()">Try again</button> }</p> }
    <div class="toolbar rise" role="group" aria-label="Filter reports">
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by source">
        @for (s of sources; track s[0]) {
          <button type="button" class="filter" [class.on]="filters().source === s[0]" [attr.aria-pressed]="filters().source === s[0]" (click)="pickSource(s[0])">{{ s[1] }}</button>
        }
      </div>
      <label class="pick"><span class="sr-only">Status</span>
        <select [value]="statusValue()" (change)="setStatus($any($event.target).value)">
          <option value="">Any status</option>
          <optgroup label="Command & response">
            @for (p of phases; track p[0]) { <option [value]="'phase:' + p[0]" [selected]="statusValue() === 'phase:' + p[0]">{{ p[1] }}</option> }
          </optgroup>
          <optgroup label="Older app reports">
            @for (s of legacyStatuses; track s) { <option [value]="'legacy:' + s" [selected]="statusValue() === 'legacy:' + s">{{ s }}</option> }
          </optgroup>
        </select>
      </label>
      <label class="pick"><span class="sr-only">Type</span>
        <select [value]="filters().type ?? ''" (change)="set({ type: $any($event.target).value })">
          <option value="">Any type</option>
          @for (t of types; track t[0]) { <option [value]="t[0]" [selected]="filters().type === t[0]">{{ t[1] }}</option> }
        </select>
      </label>
      <!-- Owner (17 Dec 2026): with no disaster recorded the filter could only say "not linked", so it shows once there is one. -->
      @if (disasters().length || filters().event_id) {
      <label class="pick"><span class="sr-only">Disaster</span>
        <select [value]="filters().event_id ?? ''" (change)="setDisaster($any($event.target).value)">
          <option value="" [selected]="!filters().event_id">All reports</option>
          <option value="none" [selected]="filters().event_id === 'none'">Not linked to a disaster</option>
          @if (eventUnknown()) { <option [value]="filters().event_id" selected>The chosen disaster</option> }
          @for (d of disasters(); track d.id) { <option [value]="d.id" [selected]="filters().event_id === d.id">{{ d.name }}</option> }
        </select>
      </label>
      }
      <label class="pick date">From<input type="date" [value]="filters().from ?? ''" [max]="filters().to || null" (change)="set({ from: $any($event.target).value })" /></label>
      <label class="pick date">To<input type="date" [value]="filters().to ?? ''" [min]="filters().from || null" (change)="set({ to: $any($event.target).value })" /></label>
      <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search reports</span>
        <input type="search" placeholder="Search ref, title, place" [value]="filters().q ?? ''" (input)="searchSoon($any($event.target).value)" (keyup.enter)="searchNow($any($event.target).value)" /></label>
      @if (filtered()) { <button type="button" class="btn small" (click)="clearFilters()">Clear filters</button> }
    </div>

    <div class="views" role="tablist" aria-label="Incident reports views">
      <button type="button" role="tab" [attr.aria-selected]="view() === 'list'" [class.on]="view() === 'list'" (click)="view.set('list')">List</button>
      <button type="button" role="tab" [attr.aria-selected]="view() === 'summary'" [class.on]="view() === 'summary'" (click)="view.set('summary')">Summary</button>
    </div>

    @if (view() === 'summary') {
      <section class="card stack rise" style="gap: var(--s-3)" aria-labelledby="ir-sum" [attr.aria-busy]="aLoading()">
        <div class="wrap" style="justify-content: space-between"><h2 id="ir-sum">Summary</h2><app-as-of [at]="figuresAt()" [busy]="reading()" label="Refresh the summary" (again)="refresh()" /></div>
        @if (listOnly()) { <p class="muted">The status, disaster and search filters apply to the list only; the summary uses the dates, source, type and barangay.</p> }
        @if (aDenied()) { <p class="note warn" role="status">{{ aDenied() }}</p> }
        @if (aFailure()) { <app-list-state [error]="aFailure()" [count]="1" (retry)="loadAnalytics()" /> }
        <app-incident-summary [data]="analytics()" [loading]="aLoading()" />
        @if (analytics()) { <app-export-buttons dataset="incident-analytics" [query]="analyticsQuery()" label="Export this summary" /> }
      </section>
    } @else {
    @if (addressNote()) { <p class="note warn" role="status">{{ addressNote() }}</p> }
    @for (n of sourceNotes(); track n) { <p class="note warn" role="status">{{ n }}</p> }
    @if (canExport()) { <app-export-buttons dataset="incident-register" [query]="exportQuery()" label="Export this list (every matching report, not just this page)" /> }

    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="ir-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="ir-h">Reports</h2>
        @if (!paged()) { <span class="muted">{{ countText() }}</span> }
        <app-as-of [at]="readAt()" [busy]="reading()" label="Refresh the reports" (again)="refresh()" />
        <app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="matched()" [size]="pageSize" [busy]="loading()" label="Pages of incident reports" (prev)="prev()" (next)="more()" />
      </div>
      @if (rangeText()) { <p class="muted" role="status">{{ rangeText() }}</p> }
      <!-- Sakuna review (23 Dec 2026): "Link an incident" on a disaster opens this list; say how a report is linked. -->
      @if (filters().event_id === 'none') {
        <p class="note link-how" role="note">These reports are not linked to a disaster. To link one, open it, choose the disaster in its Disaster box, then press Save.</p>
      }
      @if (denied()) {
        <p class="note warn" role="status">{{ denied() }}</p>
      } @else {
        <app-list-state [loading]="loading()" [error]="failure()" [count]="rows().length" what="incident reports" [empty]="emptyText()" (retry)="refresh()" />
      }
      @if (rows().length) {
        <div class="scroll-x"><table style="min-width: 860px"><caption class="sr-only">Reports</caption>
          <thead><tr><th>Report</th><th>What happened</th><th>Barangay</th><th>Source</th><th>Disaster</th><th>Status</th><th>Received</th><th>Evidence</th></tr></thead>
          <tbody>@for (x of rows(); track x.kind + x.id) {
            <tr>
              <td class="nowrap"><a class="link" [routerLink]="route(x)">{{ x.ref }}</a></td>
              <td><span class="title">{{ x.title || 'Untitled' }}</span><span class="muted">{{ typeLabel(x.type) }}@if (x.reporter_name) { · {{ x.reporter_name }} }</span></td>
              <td>{{ x.barangay || 'Not recorded' }}</td>
              <td><span [class]="'pill plain tone-' + sourceTone(x)">{{ sourceLabel(x) }}</span></td>
              <td class="disaster">{{ disasterLabel(x) }}</td>
              <td><span [class]="'pill tone-' + statusTone(x)">{{ statusLabel(x) }}</span>@if (residentStatus(x); as app) { <span class="appword">App: {{ app }}</span> }</td>
              <td class="nowrap">{{ date(x.received_at) }}</td>
              <td>{{ x.evidence_count ? x.evidence_count + (x.evidence_count === 1 ? ' file' : ' files') : 'None' }}</td>
            </tr>
          }</tbody>
        </table></div>
      }
    </section>
    }
  `,
  styles:
    LIST_STYLES +
    `.pick { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .pick select, .pick input { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.link-how { background: var(--processing-50); color: var(--processing-700); }
    .title { display: block; color: var(--ink); } td .muted { display: block; }
    .nowrap { white-space: nowrap; }
    .appword { display: block; margin-top: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .views { display: flex; gap: var(--s-1); }
    .views button { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; }
    .views button.on { border-color: var(--brand); background: var(--brand); color: var(--white); font-weight: 500; }`,
})
export class LiveIncidentRegister {
  private readonly api = inject(IncidentRegisterApi);
  private readonly ids = inject(BarangayIds);
  protected readonly serverClock = inject(ServerClock);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly analyticsApi = inject(SakunaAnalyticsApi);
  /** The list, or the Summary (Sakuna v2 §3). */
  readonly view = signal<'list' | 'summary'>('list');
  readonly analytics = signal<IncidentAnalytics | null>(null);
  /** The query the figures were read with, for the summary export. */
  readonly analyticsQuery = signal<object>({});
  /** The top-bar barangay as its server id, once resolved, for the list export. */
  private readonly scopeId = signal<string | undefined>(undefined);
  readonly exportQuery = computed(() => ({ ...this.asked(this.filters()), barangay_id: this.scopeId() }));
  /** The filters as the server is asked: open reports with no dates are listed from any day. */
  private asked(f: RegisterFilters): RegisterFilters {
    return openAnyDay(f) ? { ...f, from: OPEN_SINCE } : { ...f };
  }
  /** Record exports need Export reports on the sub that owns the rows (API-CONTRACT §3); the server checks it per store. */
  readonly canExport = computed(() => {
    const me = this.access.current();
    return can(me, 'sakuna', 'Incident reports', 'Export reports') || can(me, 'sakuna', 'Command & response', 'Export reports');
  });
  readonly aLoading = signal(false);
  /** Why the figures could not be read; Try again reads them. */
  readonly aError = signal('');
  /** The figures aren't in the person's access: there is nothing to try again. */
  readonly aDenied = signal('');
  /** When the figures on the screen were read; '' while none were. */
  readonly figuresAt = signal('');
  /** Whose figures these are, for which dates, source, type and barangay. */
  private figuresFor = '';
  /** P3-7 (26 Dec 2026): the figures read before stay when a refresh fails, and the reason says from when they are. */
  readonly aFailure = computed(() => (this.aError() ? this.aError() + shownFrom(this.figuresAt()) : ''));
  /** Above the list: only the figures could not be read. When the list could not either, its own message covers both. */
  readonly figuresNote = computed(() =>
    this.view() === 'list' && !this.loading() && !this.error() && !this.denied() ? this.aDenied() || this.aFailure() : '',
  );
  /**
   * The four figures above the list, from the analytics over the same dates, source, type and barangay. A store the
   * person cannot read shows a dash and says so: never a zero.
   */
  readonly figures = computed<string[][]>(() => {
    const a = this.analytics();
    if (!a) return [];
    const cmd = usable(a.command),
      leg = usable(a.legacy),
      src = this.filters().source ?? '';
    // Why a figure is empty: the person's own filter rules it out, or their access does not include it (QA R2).
    const cmdOff = blockState(a.command),
      legOff = blockState(a.legacy);
    // Access comes first: a store the person cannot read is said so even when their filter would also rule it out.
    const say = (state: ReturnType<typeof blockState>, filtered = false) =>
      state === 'closed'
        ? ': not in your access'
        : filtered || state === 'filtered'
          ? ': not included by your filter'
          : state === 'unavailable'
            ? ': not available'
            : '';
    const val = (v: number | undefined | null, ok: boolean) => (ok && v !== undefined && v !== null ? String(v) : '—');
    const total = cmd || leg ? String((cmd?.total ?? 0) + (leg?.total ?? 0)) : '—';
    const partOfAccess = cmdOff === 'closed' || legOff === 'closed';
    const residentsOut = src === 'staff' || src === 'legacy',
      staffOut = src === 'resident' || src === 'legacy';
    return [
      ['Reports in range' + (partOfAccess && (cmd || leg) ? ' (your access)' : '') + (src ? ' (your filter)' : ''), total, 'alert', 'blue'],
      [
        'From residents (app)' + say(cmdOff, residentsOut),
        val(cmd?.by_source['resident_app'] ?? 0, !!cmd && !residentsOut),
        'users',
        'blue',
      ],
      ['Entered by staff' + say(cmdOff, staffOut), val(cmd?.by_source['staff_intake'] ?? 0, !!cmd && !staffOut), 'shield', 'blue'],
      ['From the older app' + say(legOff), val(leg?.total, !!leg), 'doc', 'blue'],
    ];
  });
  /** The figures use the dates, source, type and barangay; the status and search filters apply to the list only (QA R3). */
  readonly figuresIgnore = computed(() =>
    this.listOnly()
      ? 'The figures above count the dates, source, type and barangay only. The status, disaster and search filters narrow the list below, not the figures.' +
        (openAnyDay(this.filters()) ? ' The figures cover the last 90 days; the list has open reports from any day.' : '')
      : '',
  );
  /** Filters the list applies but the figures and the summary do not. */
  readonly listOnly = computed(() => {
    const f = this.filters();
    return !!(f.phase || f.legacy_status || f.open_only || f.q || f.event_id);
  });
  readonly tab = tabByKey('sakuna')!;
  readonly pageSize = REGISTER_PAGE;
  readonly sources: [RegisterFilters['source'], string][] = [
    ['', 'All sources'],
    ['resident', 'Residents (app)'],
    ['staff', 'Staff'],
    ['imported', 'Imported'],
  ];
  readonly phases = PHASE_CHOICES;
  readonly legacyStatuses = LEGACY_STATUSES;
  readonly types = Object.entries(INCIDENT_TYPE_LABELS);
  readonly typeLabel = typeLabel;
  readonly sourceLabel = sourceLabel;
  readonly sourceTone = sourceTone;
  readonly statusLabel = statusLabel;
  readonly statusTone = statusTone;
  readonly residentStatus = residentStatus;
  readonly route = recordRoute;
  readonly date = fmtDate;

  /** Command & response holders see the merged list too: each store is still filtered by the server. */
  readonly allowed = computed(() => {
    const me = this.access.current();
    return !!this.access.signedIn() && (canOpenSub(me, 'sakuna', 'incident-reports') || canOpenSub(me, 'sakuna', 'command-and-response'));
  });
  private readonly routeNow = inject(ActivatedRoute);
  readonly filters = signal<RegisterFilters>(this.readAddress(this.routeNow.snapshot?.queryParamMap));
  /**
   * The filters an address asks for: an overview tile's link, an import's "See the imported incident reports"
   * (`?source=imported`), a disaster's Incidents tab (`?event=<id>` or `none`), or this list's own address (edge matrix
   * O2, 25 Dec 2026: Back from a report opened the first page with no filters). Anything it can't use is left out, and
   * said (`linkProblem`). N11 (25 Dec 2026): `legacy` is no longer a choice in Source, so a link can't filter by it behind
   * "All sources"; one date alone filters too, as it does in the Filters panel.
   */
  private readAddress(q: ParamMap | null | undefined): RegisterFilters {
    const g = (k: string) => (q?.get(k) ?? '').trim();
    const source = g('source') as NonNullable<RegisterFilters['source']>,
      phase = g('phase'),
      older = g('older'),
      event = g('event'),
      words = g('q').slice(0, 100);
    const day = (k: string) => (realDate(g(k)) ? g(k) : '');
    let from = day('from'),
      to = day('to');
    if (from && to && from > to) from = to = '';
    // Imported reports are past ones: with no dates asked for, the list looks back 10 years.
    if (source === 'imported' && !from && !to) ({ from, to } = importedIncidentRange(this.serverClock.near()));
    return {
      source: ['resident', 'staff', 'imported'].includes(source) ? source : '',
      ...(phase in PHASE_LABELS && phase !== 'legacy_closed'
        ? { phase }
        : (LEGACY_STATUSES as readonly string[]).includes(older)
          ? { legacy_status: older }
          : // Test matrix C3.4: `?status=open` (the overview's Active incidents) lists the reports not closed yet.
            !phase && g('status') === 'open'
            ? { open_only: 'true' as const }
            : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(g('type') in INCIDENT_TYPE_LABELS ? { type: g('type') } : {}),
      ...(/^[A-Za-z0-9-]{1,64}$/.test(event) ? { event_id: event } : {}),
      ...(words ? { q: words } : {}),
    };
  }
  /**
   * The same filters as an address keeps them; null leaves one out. The search is always left out: staff look for a
   * reporter by name (`core/list-search.ts`).
   */
  private asAddress(f: RegisterFilters): Record<string, string | null> {
    return {
      source: f.source || null,
      phase: f.phase || null,
      older: f.legacy_status || null,
      status: f.open_only ? 'open' : null,
      type: f.type || null,
      from: f.from || null,
      to: f.to || null,
      event: f.event_id || null,
      q: null,
    };
  }
  /** Everything the list is narrowed by, the search too. */
  private whole(f: RegisterFilters): string {
    return JSON.stringify([this.asAddress(f), f.q?.trim() || null]);
  }
  /** N11 (25 Dec 2026): the parts of a link's own filter that can't be used, said until the person changes the filters; else ''. */
  readonly addressNote = signal(this.linkProblem(this.routeNow.snapshot?.queryParamMap));
  private linkProblem(q: ParamMap | null | undefined): string {
    const f = this.readAddress(q),
      asked = (k: string) => (q?.get(k) ?? '').trim();
    const bad = [
      asked('source') && !f.source ? 'source' : '',
      asked('phase') && !f.phase ? 'phase' : '',
      asked('type') && !f.type ? 'type' : '',
      (asked('from') && f.from !== asked('from')) || (asked('to') && f.to !== asked('to')) ? 'dates' : '',
    ].filter(Boolean);
    if (!bad.length) return '';
    const named = bad.length === 1 ? bad[0] : bad.slice(0, -1).join(', ') + ' and ' + bad.at(-1);
    return (
      'The ' +
      named +
      " in this link can't be used, so the list is not filtered by " +
      (bad.length > 1 || named === 'dates' ? 'them' : 'it') +
      '.'
    );
  }
  readonly loading = signal(false);
  readonly error = signal('');
  readonly denied = signal('');
  readonly result = signal<RegisterPage | null>(null);
  /** P3-7 (26 Dec 2026): the list the reports on the screen belong to, the page of it they are, and when they were read. */
  private readonly shown = signal<{ list: string; trail: (string | null)[]; cursor: string | null; at: string } | null>(null);
  readonly readAt = computed(() => this.shown()?.at ?? '');
  /** Why the reports could not be read, and from when those still shown are. */
  readonly failure = computed(() => (this.error() ? this.error() + shownFrom(this.readAt()) : ''));
  readonly reading = computed(() => this.loading() || this.aLoading());
  readonly rows = computed(() => this.result()?.items ?? []);
  readonly next = computed(() => this.result()?.next_cursor ?? null);
  /** Cursors of the pages before this one (page 0 has none). */
  private readonly trail = signal<(string | null)[]>([]);
  readonly page = computed(() => this.trail().length);
  /** More than one page: the pager shows the range ("1–20 of 45"), so the count beside it is not repeated. */
  readonly paged = computed(() => this.page() > 0 || !!this.next());
  private cursor: string | null = null;
  private readonly searches = inject(ListSearches);
  /**
   * Whose list this is: the person, the barangay chosen at the top, the filters and the search. The page number belongs to
   * it. With a search it is held in memory only.
   */
  private listKey() {
    return JSON.stringify([
      'incident-reports',
      this.access.current().id,
      this.access.signedIn()?.id ?? '',
      this.access.scopeFilter(),
      this.whole(this.filters()),
    ]);
  }
  private firstPage() {
    this.trail.set([]);
    this.cursor = null;
  }
  /** Takes the reports off the screen: another list was asked for, or the person may not see them. */
  private clearList() {
    this.result.set(null);
    this.shown.set(null);
    this.receivedNote.set('');
  }
  /**
   * P3-7 (26 Dec 2026): the reports, the figures and the disasters' names are read again. A new report came in only after
   * the whole page was loaded again. What is shown stays until the answer is there, and when there is none.
   */
  refresh() {
    void this.load();
    void this.loadAnalytics();
    void this.loadDisasters();
  }

  readonly filtered = computed(() => {
    const f = this.filters();
    return !!(f.source || f.phase || f.legacy_status || f.open_only || f.type || f.from || f.to || f.q || f.event_id);
  });
  /**
   * Test matrix E5.3: the phase the list is narrowed to (open, or one command phase), so the page says so beside a
   * "Show all reports" button; '' when no phase is chosen.
   */
  readonly chosenStatus = computed(() => {
    const f = this.filters();
    return f.open_only
      ? 'Only open reports (not closed yet).'
      : f.phase
        ? 'Only reports in the ' + (PHASE_LABELS[f.phase] ?? f.phase) + ' phase.'
        : '';
  });
  /** The empty list's line: none open, none matching the filters, or (with no filter at all) none yet (test matrix E5.3). */
  readonly emptyText = computed(() => {
    const f = this.filters();
    if (!this.filtered()) return 'No incident reports yet. Reports residents send from the app, and reports staff enter, show up here.';
    if (!f.open_only) return 'No reports match these filters.';
    return f.source || f.type || f.from || f.to || f.q || f.event_id
      ? 'No open reports match these filters.'
      : 'No open reports right now.';
  });
  /**
   * On the list of received reports (the Awaiting validation tile opens it): how many wait for validation and how many are
   * reviewed and only need closing, so the list and the tile agree. '' when there is nothing to explain.
   */
  readonly receivedNote = signal('');
  private async readReceived(filters: RegisterFilters, page: RegisterPage, epoch: number, signal: AbortSignal) {
    // A server that sends no decision with its rows can't split them either: it isn't asked.
    if (filters.phase !== 'received' || !page.items.some((x) => x.decision !== undefined)) return this.receivedNote.set('');
    try {
      const counts = await this.api.counts(filters, signal);
      if (epoch === this.epoch) this.receivedNote.set(receivedSplit(counts));
    } catch {
      // The list is shown all the same; only the line is left out.
      if (epoch === this.epoch) this.receivedNote.set('');
    }
  }
  /** "Show all reports" beside the phase line: drops the phase (or open-only) filter and keeps the others. */
  clearStatus() {
    this.setStatus('');
  }

  /**
   * Sakuna step 6: the disasters a report can be linked to, newest first, for the Disaster filter and column. Read
   * from Command & response (`GET /staff/command-events`); without that access, or when the read fails, the filter
   * keeps "All reports" and "Not linked to a disaster", and a linked report reads "Linked".
   */
  private readonly commandApi = inject(CommandApi);
  private readonly toasts = inject(Toasts);
  readonly disasters = signal<DisasterName[]>([]);
  private readonly disasterNames = computed(() => new Map(this.disasters().map((d) => [d.id, d.name])));
  /** A disaster chosen (from a link) that is not among the names read. */
  readonly eventUnknown = computed(() => {
    const e = this.filters().event_id;
    return !!e && e !== 'none' && !this.disasterNames().has(e);
  });
  disasterLabel(x: Pick<RegisterItem, 'event_id'>): string {
    return x.event_id ? (this.disasterNames().get(x.event_id) ?? 'Linked') : 'Not linked';
  }
  setDisaster(v: string) {
    this.set({ event_id: v || undefined });
  }
  /** The disaster the list is filtered to, by name, so the page says so (test matrix A3); '' when none is chosen. */
  readonly chosenDisaster = computed(() => {
    const e = this.filters().event_id;
    return e && e !== 'none' ? (this.disasterNames().get(e) ?? 'the chosen disaster') : '';
  });
  /**
   * FI-39 (24 Dec 2026): a disaster's "Link an incident" opens the not-linked list with `?link_to=<id>`; staff who may
   * edit Command & response then tick reports and link them all to it at once, the same link each report's Disaster box
   * saves. Older-app reports are linked on their own pages.
   */
  readonly linkTarget = (() => {
    const v = inject(ActivatedRoute).snapshot?.queryParamMap?.get('link_to') ?? '';
    return /^[A-Za-z0-9-]{1,64}$/.test(v) ? v : '';
  })();
  readonly linkName = computed(() => (this.linkTarget ? (this.disasterNames().get(this.linkTarget) ?? '') : ''));
  readonly canBulkLink = computed(
    () =>
      this.filters().event_id === 'none' &&
      !!this.linkName() &&
      canOpenSub(this.access.current(), 'sakuna', 'command-and-response') &&
      can(this.access.current(), 'sakuna', 'Command & response', 'Edit'),
  );
  readonly ticked = signal<ReadonlySet<string>>(new Set());
  readonly tickedRows = computed(() => this.rows().filter((x) => x.kind === 'command' && !x.event_id && this.ticked().has(x.id)));
  readonly linking = signal(false);
  readonly linkNote = signal('');
  tick(x: RegisterItem, on: boolean) {
    const next = new Set(this.ticked());
    if (on) next.add(x.id);
    else next.delete(x.id);
    this.ticked.set(next);
  }
  async linkTicked() {
    const target = this.linkTarget,
      name = this.linkName(),
      rows = this.tickedRows();
    if (!this.canBulkLink() || !rows.length || this.linking()) return;
    this.linking.set(true);
    this.linkNote.set('');
    const failed: string[] = [],
      unclear: string[] = [];
    let done = 0;
    for (const x of rows) {
      try {
        await this.commandApi.linkDisaster(x.id, { client_uuid: crypto.randomUUID(), expected_version: x.version, event_id: target });
        done++;
        // R4 (25 Dec 2026): only a linked report loses its tick; one that could not be linked keeps it, to press again.
        this.tick(x, false);
      } catch (e) {
        // 30 Dec 2026: without an answer it may be linked all the same, so it isn't called "not linked".
        if (noAnswer(e)) unclear.push(x.ref);
        else failed.push(x.ref + ': ' + describeError(e));
      }
    }
    this.linking.set(false);
    this.linkNote.set(
      (done ? done + (done === 1 ? ' report linked to ' : ' reports linked to ') + name + '. ' : '') +
        (unclear.length ? 'No answer came back for ' + unclear.join(', ') + '. If it still says Not linked below, link it again. ' : '') +
        (failed.length ? 'Not linked: ' + failed.join('; ') : ''),
    );
    const linked = done ? done + (done === 1 ? ' report is' : ' reports are') + ' linked to ' + name + '. ' : '',
      left =
        (failed.length ? failed.length + ' could not be linked. ' : '') +
        (unclear.length ? 'For ' + unclear.length + ' no answer came back. ' : '');
    if (left) this.toasts.error(linked + left + 'See above the list.');
    else this.toasts.success(linked.trim());
    await this.load();
  }
  private dEpoch = 0;
  private namesFor = '';
  async loadDisasters() {
    const epoch = ++this.dEpoch,
      who = this.access.current().id + '|' + (this.access.signedIn()?.id ?? '');
    if (!this.access.signedIn() || !canOpenSub(this.access.current(), 'sakuna', 'command-and-response')) {
      this.disasters.set([]);
      return;
    }
    // Another person's names go at once; the same person's stay until the new ones are there.
    if (who !== this.namesFor) this.disasters.set([]);
    this.namesFor = who;
    const out: DisasterName[] = [];
    try {
      let cursor: string | undefined;
      for (let i = 0; i < DISASTER_PAGES; i++) {
        const page = await this.commandApi.events(cursor);
        if (epoch !== this.dEpoch) return;
        out.push(...page.items.map(({ id, name, started_on }) => ({ id, name, started_on })));
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
    } catch {
      if (epoch !== this.dEpoch) return;
      // Keep what was read, now or before; the others read "Linked".
      out.push(...this.disasters().filter((d) => !out.some((x) => x.id === d.id)));
    }
    this.disasters.set(out.sort((a, b) => b.started_on.localeCompare(a.started_on) || a.name.localeCompare(b.name)));
  }
  readonly statusValue = computed(() =>
    this.filters().phase
      ? 'phase:' + this.filters().phase
      : this.filters().legacy_status
        ? 'legacy:' + this.filters().legacy_status
        : this.filters().open_only
          ? 'open'
          : '',
  );
  /** Rows matched across the stores that answered completely; null when either store is denied or partial. */
  readonly matched = computed<number | null>(() => {
    const s = this.result()?.sources;
    if (!s) return null;
    const blocks = [s.command, s.legacy].filter((b) => b.status !== 'denied');
    if (!blocks.length || blocks.some((b) => b.status !== 'available' || !b.data)) return null;
    return blocks.reduce((n, b) => n + (b.data?.matched ?? 0), 0);
  });
  readonly countText = computed(() => {
    if (!this.result()) return '';
    const m = this.matched();
    return m === null ? this.rows().length + ' shown' : m + (m === 1 ? ' report' : ' reports');
  });
  /** The dates the list covers, as the server applied them (the last 90 days when no dates are chosen). */
  readonly rangeText = computed(() => {
    const r = this.result()?.range;
    if (!r) return '';
    if (openAnyDay(this.filters())) return 'Reports received on any day.';
    const span =
      r.from && r.to
        ? fmtDate(r.from) + ' to ' + fmtDate(r.to)
        : r.from
          ? 'from ' + fmtDate(r.from)
          : r.to
            ? 'up to ' + fmtDate(r.to)
            : 'all dates';
    return 'Reports received ' + span + (r.defaulted ? ' (the last 90 days; choose dates to see older reports)' : '') + '.';
  });
  /** One line per store that is not fully readable, so a missing store never looks like "no reports". */
  readonly sourceNotes = computed(() => {
    const s = this.result()?.sources;
    if (!s) return [];
    const out: string[] = [];
    const say = (b: RegisterSource<StoreMatch>, what: string, denied: string) => {
      if (b.data?.excluded_by_filter) return; // the person's own filter rules this store out: nothing to warn about
      if (b.status === 'denied' && b.reasons.some((r) => r !== 'NO_ACCESS'))
        out.push(what + ' are not listed: ' + b.reasons.map(sourceReason).join('; ') + '.');
      else if (b.status === 'denied') out.push(denied);
      else if (b.status === 'unavailable') out.push(what + ' could not be listed: ' + b.reasons.map(sourceReason).join('; ') + '.');
      else if (b.status === 'partial' || !b.complete)
        out.push(what + ' are only partly listed' + (b.reasons.length ? ': ' + b.reasons.map(sourceReason).join('; ') : '') + '.');
    };
    say(
      s.command,
      'App and staff reports',
      'Reports from the app and from staff are handled in Command & response, and your access does not include them. Only older-app reports are listed.',
    );
    say(
      s.legacy,
      'Older-app reports',
      'Older-app reports need Incident reports access, which yours does not include. Only Command & response reports are listed.',
    );
    return out;
  });

  private epoch = 0;
  private abort: AbortController | null = null;

  constructor() {
    // A work-queue or bookmark link `?open=<ref>` goes straight to that record.
    const open = inject(ActivatedRoute).snapshot.queryParamMap.get('open');
    if (open && /^[A-Za-z0-9-]+$/.test(open)) void this.router.navigate(['/sakuna/incident-reports', open], { replaceUrl: true });
    // §9: the barangay from an overview tile's link; `readAddress` reads the rest of the address.
    readOverviewQuery(this.routeNow, this.access, 'sakuna');
    keepSearch(
      'incident-reports',
      () => this.filters().q ?? '',
      (words) => this.set({ q: words || undefined }),
    );
    // O2: Back or a reload opens the page of the list the address names, when this tab has been on it.
    let list = untracked(() => this.listKey());
    const at = Number(this.routeNow.snapshot?.queryParamMap?.get('page'));
    const pages = untracked(this.filters).q ? this.searches.recallPages(list, at) : recallPages(list, at);
    if (pages) {
      this.trail.set(pages.slice(0, -1));
      this.cursor = pages[pages.length - 1];
    }
    effect(() => {
      this.access.current();
      this.access.signedIn();
      untracked(() => void this.loadDisasters());
    });
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.scopeFilter();
      this.filters();
      untracked(() => {
        // Another list starts on its first page; the same list read again stays where it is.
        const next = this.listKey();
        if (next !== list) this.firstPage();
        list = next;
        void this.load();
        void this.loadAnalytics();
      });
    });
    keepInAddress(
      () => ({ ...this.asAddress(this.filters()), page: this.page() ? String(this.page() + 1) : null }),
      (q) => {
        // A link to this list while it is open (the side menu, an overview tile): the list it asks for.
        const asked = this.readAddress(q);
        this.addressNote.set(this.linkProblem(q));
        if (this.whole(asked) !== this.whole(this.filters())) this.filters.set(asked);
        else if (this.page() && !q.get('page')) {
          this.firstPage();
          void this.load();
        }
      },
    );
    inject(DestroyRef).onDestroy(() => {
      this.dEpoch++;
      this.epoch++;
      this.abort?.abort();
      this.aEpoch++;
      this.aAbort?.abort();
      if (this.searchTimer) clearTimeout(this.searchTimer);
    });
  }

  /** E2E1-15: the search applies as the person types, after a short pause; Enter applies it at once. */
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  searchSoon(q: string) {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.searchNow(q), SEARCH_PAUSE_MS);
  }
  searchNow(q: string) {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if ((this.filters().q ?? '') !== q) this.set({ q });
  }
  set(patch: Partial<RegisterFilters>) {
    if (['source', 'phase', 'type', 'from', 'to'].some((k) => k in patch)) this.addressNote.set('');
    this.filters.update((f) => ({ ...f, ...patch }));
  }
  /**
   * Test matrix F6.9 (24 Dec 2026): imported reports are past ones, so Imported with no dates chosen looks back 10 years
   * (the default 90 days showed none); the dates are shown and can be changed.
   */
  pickSource(source: RegisterFilters['source']) {
    const f = this.filters();
    this.set(source === 'imported' && !f.from && !f.to ? { source, ...importedIncidentRange(this.serverClock.near()) } : { source });
  }
  setStatus(v: string) {
    const [kind, value] = v.split(':');
    this.set({
      phase: kind === 'phase' ? value : undefined,
      legacy_status: kind === 'legacy' ? value : undefined,
      open_only: kind === 'open' ? 'true' : undefined,
    });
  }
  clearFilters() {
    this.addressNote.set('');
    this.filters.set({ source: '' });
  }
  more() {
    const n = this.next();
    if (!n) return;
    this.trail.update((t) => [...t, this.cursor]);
    this.cursor = n;
    const opened = [...this.trail(), n];
    if (this.filters().q?.trim()) this.searches.keepPages(this.listKey(), opened);
    else rememberPages(this.listKey(), opened);
    void this.load();
  }
  prev() {
    const t = this.trail();
    if (!t.length) return;
    this.cursor = t[t.length - 1];
    this.trail.set(t.slice(0, -1));
    void this.load();
  }

  private aEpoch = 0;
  private aAbort: AbortController | null = null;
  private clearFigures() {
    this.analytics.set(null);
    this.figuresAt.set('');
  }
  /** The analytics for the same filters. With no dates chosen, the register's own 90 days, so the figures match the list. */
  async loadAnalytics() {
    this.aEpoch++;
    this.aAbort?.abort();
    this.aError.set('');
    this.aDenied.set('');
    if (!this.allowed()) {
      this.clearFigures();
      this.aLoading.set(false);
      return;
    }
    const epoch = this.aEpoch,
      owner = this.access.current(),
      scope = this.access.scopeFilter(),
      by = this.filters();
    // Figures of other dates, another source, type, barangay or person aren't the ones asked for: they go at once.
    const asked = JSON.stringify(
      [owner.id, this.access.signedIn()?.id ?? '', scope, by.from, by.to, by.source, by.type].map((v) => v || ''),
    );
    if (asked !== this.figuresFor) this.clearFigures();
    this.figuresFor = asked;
    const abort = (this.aAbort = new AbortController());
    const current = () => epoch === this.aEpoch && owner === this.access.current() && scope === this.access.scopeFilter();
    this.aLoading.set(true);
    try {
      const f = this.filters();
      const range = f.from || f.to ? { from: f.from, to: f.to } : last90(this.serverClock.near());
      const query = {
        ...range,
        source: f.source || undefined,
        type: f.type || undefined,
        barangay_id: scope !== 'ALL' ? (await this.ids.byName()).get(scope) : undefined,
      };
      if (scope !== 'ALL' && !query.barangay_id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'Barangay not found');
      const a = await this.analyticsApi.incidents(query, abort.signal);
      if (current()) {
        this.analytics.set(a);
        this.analyticsQuery.set(query);
        this.figuresAt.set(new Date().toISOString());
      }
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && (e.code === 'OUT_OF_SCOPE' || e.status === 403)) {
        this.clearFigures();
        this.aDenied.set(e.code === 'OUT_OF_SCOPE' ? noAccessText(scope, 'figures') : 'Your access does not include these figures.');
      } else this.aError.set('The figures could not be loaded. ' + describeError(e));
    } finally {
      if (epoch === this.aEpoch) this.aLoading.set(false);
    }
  }

  async load() {
    this.epoch++;
    this.abort?.abort();
    this.error.set('');
    this.denied.set('');
    // Reports of other filters, another barangay or person don't belong to the list asked for now: they go at once.
    const list = this.listKey();
    if (this.shown() && this.shown()!.list !== list) this.clearList();
    if (this.filters().phase !== 'received') this.receivedNote.set('');
    if (!this.allowed()) {
      this.clearList();
      this.loading.set(false);
      this.denied.set('Your access does not include incident reports.');
      return;
    }
    const epoch = this.epoch,
      owner = this.access.current(),
      actor = this.access.signedIn(),
      scope = this.access.scopeFilter();
    const abort = (this.abort = new AbortController());
    const current = () =>
      epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && scope === this.access.scopeFilter();
    this.loading.set(true);
    try {
      const filters: RegisterFilters = this.asked(this.filters());
      if (scope !== 'ALL') {
        const id = (await this.ids.byName()).get(scope);
        if (!id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'Barangay not found');
        filters.barangay_id = id;
      }
      this.scopeId.set(filters.barangay_id);
      const trail = this.trail(),
        cursor = this.cursor;
      const page = await this.api.list(filters, cursor, REGISTER_PAGE, abort.signal);
      // The reports of a later page have left this list since: its first page, not an empty one.
      if (current() && !page.items.length && this.page()) {
        this.firstPage();
        return void (await this.load());
      }
      if (current()) {
        this.result.set(page);
        this.shown.set({ list, trail, cursor, at: new Date().toISOString() });
        void this.readReceived(filters, page, epoch, abort.signal);
      }
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      // P3-7: the reports read before stay, with their time. When it was the next page that didn't come, the pager goes
      // back to the page still shown.
      const was = this.shown();
      if (was) {
        this.trail.set(was.trail);
        this.cursor = was.cursor;
      }
      if (e instanceof ApiError && (e.code === 'OUT_OF_SCOPE' || e.status === 403)) {
        this.clearList();
        this.denied.set(
          e.code === 'OUT_OF_SCOPE'
            ? noAccessText(scope, 'incident reports')
            : 'Your access does not include incident reports. No records are shown.',
        );
      } else if (e instanceof ApiError && e.code === 'REGISTER_LOCAL_LIMIT')
        this.error.set('Too many reports match. Choose a shorter date range.');
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
}

export type { RegisterItem };
