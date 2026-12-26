import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FOR_RELEASE, readOverviewQuery, undatedNote } from '../../core/list-filters';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { DokyuServiceState } from '../../core/dokyu-scope';
import { tabByKey } from '../../core/nav';
import { RemoteList } from '../../core/remote-list';
import { CatalogItem, RequestDetail, RequestRow, Requirement, SAMPLE_SUFFIX, ServicesApi, sourceText } from '../../core/services-api';
import { canImportTulong } from '../../core/imports-api';
import { pageFor } from '../../core/pages';
import { Icon } from '../../core/ui';
import { CursorPager, ListState } from '../live/live-bits';
import { BannerFigure, PageFrame } from '../page-frame';
import { FilterPanel } from '../filter-panel';
import { BOARD_STYLES, BoardTab, BoardTabs, waited } from './board-kit';
import { fmtDate } from '../../core/dates';
import { statusText, toneOf } from '../../core/status';
import { StepProgress, statusStepStates } from '../step-progress';
import { RowOpen } from '../row-open';
import { DialogKeys } from '../dialog';
import { LiveWalkIn } from '../live/walk-in';
import { requirementKind } from '../request-requirements';

/** The request's path through the office, as the resident sees it in the app (mobile request_milestones.dart). */
const STAGES = ['Submitted', 'Under Verification', 'Approved', 'Mark to Release', 'Released'];
/** The status chips under the banner: the server's open statuses, in the order a request moves. */
const STATUSES = ['Submitted', 'Under Verification', 'Under Review', 'Resubmitted', 'Approved', 'Mark to Release'];
/** Statuses that end a request (the backend's DONE_STATUSES). */
const CLOSED = new Set(['Released', 'Rejected', 'Cancelled', 'Completed', 'Archived']);
/** Dokyu requests read late after this many days; Tulong uses this when its programme publishes no time. */
const LATE_DAYS = 3;
/**
 * A service's published processing time in days, from the catalogue's words ("3 working days", "1 to 5 days",
 * "Same day"): the largest number, or 1 for the same day or hours. Null when no time is published.
 */
/** Monday to Friday days that have passed since `iso`, counted on Manila calendar dates (holidays are not known). */
export function workingDaysSince(iso: string, now = Date.now()): number {
  const MNL = 8 * 3_600_000;
  const day = (t: number) => Math.floor((t + MNL) / 86_400_000);
  const from = day(Date.parse(iso));
  const to = day(now);
  let n = 0;
  for (let d = from + 1; d <= to; d++) {
    const wd = new Date(d * 86_400_000).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/**
 * Whether a request's Waiting reads red (owner, 3 Dec 2026). Dokyu keeps its rule: red after 3 days. Tulong: red after
 * the programme's published processing time ("3-5 working days" counts Monday to Friday; other times count every
 * day), or after 3 days when no time is published.
 */
export function isLate(kind: 'dokyu' | 'tulong', submittedIso: string, publishedWords: unknown, now = Date.now()): boolean {
  const calendar = (now - Date.parse(submittedIso)) / 86_400_000;
  if (kind !== 'tulong') return calendar >= LATE_DAYS;
  const limit = publishedDays(publishedWords);
  if (limit === null) return calendar >= LATE_DAYS;
  const working = typeof publishedWords === 'string' && /working|business/i.test(publishedWords);
  return (working ? workingDaysSince(submittedIso, now) : calendar) >= limit;
}

export function publishedDays(words: unknown): number | null {
  if (typeof words !== 'string') return null;
  const t = words.replace(SAMPLE_SUFFIX, '').trim().toLowerCase();
  const n = (t.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((x) => x > 0);
  if (/\bweeks?\b/.test(t) && n.length) return Math.max(...n) * 7;
  if (/\bdays?\b/.test(t) && n.length) return Math.max(...n);
  if (/same day|\bhours?\b|\bminutes?\b/.test(t)) return 1;
  return null;
}

/**
 * FE-01 Dokyu › Request queue board (API builds). Banner figures and chip counts are the server's totals
 * (`GET /staff/requests?status=…`, scoped to the person's barangays and items). The panel shows the selected request;
 * every step (claim, requirements, approve, flag, reject) stays on the request's own page, which the panel opens.
 *
 * UI review FE-18 (owner-approved, 3 Dec 2026): Tulong › Applications uses this same board (route data `tab: 'tulong'`),
 * so the two queues work alike. Tulong keeps Import past records in the banner and the Imported filter.
 */
@Component({
  selector: 'app-dokyu-queue-board',
  imports: [RowOpen, DialogKeys, LiveWalkIn, PageFrame, BoardTabs, RouterLink, Icon, ListState, CursorPager, FilterPanel, StepProgress],
  template: `
    <app-page-frame [tab]="tab" [active]="sub" [title]="title" [board]="true" [live]="true" [figures]="figures()" [desc]="desc">
      @if (canImport()) { <a inBanner class="btn light" routerLink="/tulong/imports">Import past records</a> }
    </app-page-frame>
    <div class="qrow">
      <app-board-tabs label="Filter by status" [tabs]="chips()" [(selected)]="status" />
      @if (fileable().length) { <button type="button" class="btn primary start" (click)="starting.set(true)"><app-icon name="plus" [size]="16" />{{ kind === 'tulong' ? 'Start an application' : 'Start a request' }}</button> }
    </div>
    @if (starting()) {
      <div class="veil">
        <div class="wbox" role="dialog" aria-modal="true" aria-labelledby="wb-h" appDialog (dismiss)="closeStart()">
          <app-live-walk-in [box]="true" [tulong]="kind === 'tulong'" [choices]="fileable()" (shut)="closeStart()" (made)="filedHere()" />
        </div>
      </div>
    }
    @if (undated) { <p class="bnote">{{ undated }}</p> }
    <div class="bsplit">
      <section class="bcard rise d2" aria-labelledby="rq-h" [attr.aria-busy]="list.loading()">
        <h2 id="rq-h" class="sr-only">{{ title }}</h2>
        <div class="bhead">
          <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search {{ noun }}s</span>
            <input type="search" [value]="typed()" (input)="type($any($event.target).value)" [placeholder]="'Search reference, resident or ' + (kind === 'tulong' ? 'program' : 'service')" /></label>
          <app-filter-panel [active]="extrasOn()" [results]="list.total()" [noun]="[noun, noun + 's']" align="right" (clear)="clearExtras()">
            <button type="button" class="filter" [class.on]="mine()" [attr.aria-pressed]="mine()" (click)="mine.set(!mine())">Claimed by me</button>
            @if (kind === 'tulong') { <button type="button" class="filter" [class.on]="imported()" [attr.aria-pressed]="imported()" (click)="toggleImported()">Imported</button> }
            @if (item()) { <button type="button" class="filter on" aria-pressed="true" (click)="item.set('')">Service: {{ item() }}<span class="sr-only">, remove this filter</span></button> }
          </app-filter-panel>
          <span class="bnote">{{ shown() }}</span>
          <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of requests" (prev)="list.prev()" (next)="list.next()" />
        </div>
        <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" [what]="noun + 's'" [empty]="emptyText()" (retry)="list.retry()" />
        @if (list.items().length) {
          <div class="scroll-x"><table class="blist" style="min-width: 540px"><caption class="sr-only">{{ title }}</caption>
            <thead><tr><th>{{ kind === 'tulong' ? 'Application' : 'Request' }}</th><th>Resident · barangay</th><th>Waiting</th><th>Status</th></tr></thead>
            <tbody>@for (r of list.items(); track r.id) {
              <tr [class.on]="r.id === picked()?.id" (click)="choose(r)" [appRowOpen]="['/requests', kind, r.id]">
                <td><button type="button" class="rowpick" [attr.aria-pressed]="r.id === picked()?.id" (click)="choose(r); $event.stopPropagation()"><span class="t">{{ r.type_name }}</span>
                  <span class="s">{{ r.reference_no }} · {{ kind === 'tulong' ? (r.source && r.source !== 'Imported' ? sourceText(r.source) : 'Past record') : payLine(r) }}@if (svc.isOff(r)) { · Service switched off }</span></button></td>
                <td><span class="t sm">{{ r.applicant_name }}</span><span class="s">{{ r.barangay }}</span></td>
                @if (closed(r)) { <td>@if (closedOn(r); as c) { {{ c }} } @else { <span aria-hidden="true">—</span><span class="sr-only">Not waiting</span> }</td> }
                @else { <td [class.late]="late(r)" [attr.title]="lateTitle(r)">{{ waited(r.submitted_at) }}</td> }
                <td><span [class]="'tag dot tone-' + tone(r.status)">{{ statusText(r.status) }}</span>@if (r.open_flags) { <span class="tag tone-gold">{{ r.open_flags }} flagged</span> }@if (r.appeal_state === 'open') { <span class="tag tone-blue">Appeal</span> }@if (r.source === 'Imported') { <span class="tag tone-slate" title="Brought in from a file">Imported</span> }</td>
              </tr>
            }</tbody>
          </table></div>
        }
      </section>
      <aside class="bcard bpanel rise d3" [attr.aria-label]="'Selected ' + noun" [attr.aria-busy]="detailLoading()">
        @if (picked(); as r) {
          <div class="wrap" style="gap: var(--s-2); align-items: center"><span class="ref">{{ r.reference_no }}</span><span [class]="'tag dot tone-' + tone(r.status)">{{ statusText(r.status) }}</span></div>
          <h2>{{ r.type_name }}</h2>
          <p class="bnote">{{ r.applicant_name }} · Brgy. {{ r.barangay }} · {{ sent(r) }}</p>
          @if (!ended(r) && r.status !== 'Under Review') {
            <!-- The same step line as every other panel (owner, 16 Dec 2026, option B). -->
            <app-step-progress label="Progress of this request" [steps]="stageLabels" [states]="stageStates(r.status)" doneLabel="Released" />
          }
          @if (detailError()) { <p class="bempty" role="alert">{{ detailError() }}</p> }
          @if (detail(); as d) {
            <dl class="kvs">
              <div><dt>Fee</dt><dd>{{ d.payment.required ? (d.payment.fee || 'Assessed by the office') : 'No fee' }}</dd></div>
              <div><dt>Payment</dt><dd>{{ !d.payment.required ? 'None needed' : d.payment.paid ? 'Paid' + (d.payment.method ? ' · ' + d.payment.method : '') : 'To pay' + (d.payment.method ? ' · ' + d.payment.method : '') }}</dd></div>
              <div><dt>Processing time</dt><dd>{{ d.request?.expectedDays || 'Not recorded' }}</dd></div>
              <div><dt>Claim at</dt><dd>{{ d.request?.office || d.handled_by || 'Not recorded' }}</dd></div>
            </dl>
            @if (d.requirements.length) {
              <h3 class="bsub">Requirements</h3>
              <ul class="reqs">@for (q of d.requirements; track q.label) {
                <li><span class="ck" [class.ok]="q.received && !q.flag" [class.flag]="!!q.flag" aria-hidden="true"><app-icon [name]="q.flag ? 'alert' : 'tick'" [size]="14" /></span>
                  <span><span class="t">{{ q.label }}</span><span class="s">{{ q.flag ? 'Flagged: ' + q.flag.reason : received(q) }}{{ q.mandatory ? '' : ' · Optional' }}</span></span></li>
              }</ul>
            }
          }
          <div class="bfoot">
            <a class="btn primary" [routerLink]="['/requests', kind, r.id]">{{ r.can_work ? 'Open request' : 'View request' }}</a>
            @if (next()) { <span class="bnote">{{ next() }}</span> }
          </div>
        } @else {
          <p class="bempty">Select {{ kind === 'tulong' ? 'an application' : 'a request' }} to see its fee, payment and requirements.</p>
        }
      </aside>
    </div>
  `,
  styles:
    BOARD_STYLES +
    `
    .qrow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); } .qrow > .start { display: inline-flex; align-items: center; gap: var(--s-1); white-space: nowrap; }
    .veil { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); background: rgb(15 23 42 / 0.45); }
    .wbox { width: min(760px, 100%); max-height: 100%; overflow-y: auto; border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); } .wbox:focus { outline: none; }
    .t.sm { font-size: var(--fs-sm); font-weight: 400; }
    .blist td.late { color: var(--rose); font-weight: 500; }
    td .tag + .tag { margin-left: var(--s-1); }
    .reqs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .reqs li { display: flex; gap: var(--s-2); align-items: flex-start; padding: var(--s-2) 0; border-top: 1px solid var(--line); }
    .reqs .t { display: block; color: var(--ink); font-size: var(--fs-sm); } .reqs .s { display: block; color: var(--muted); font-size: var(--fs-xs); }
    .ck { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: var(--slate-50); color: var(--muted); }
    .ck.ok { background: var(--green-50); color: var(--green); } .ck.flag { background: var(--gold-50); color: var(--gold-800); }
  `,
})
export class DokyuQueueBoard {
  protected readonly statusText = statusText;
  /** The step line's names as people read them; the states are worked out from the stored ones. */
  protected readonly stageLabels = STAGES.map(statusText);
  protected readonly svc = inject(DokyuServiceState);
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly route = inject(ActivatedRoute);
  /** Dokyu's Request queue, or Tulong's Applications (route data `tab: 'tulong'`, UI review FE-18). */
  protected readonly kind: 'dokyu' | 'tulong' = this.route.snapshot?.data?.['tab'] === 'tulong' ? 'tulong' : 'dokyu';
  protected readonly tab = tabByKey(this.kind)!;
  protected readonly sub = this.kind === 'tulong' ? 'applications' : 'request-queue';
  protected readonly title = this.kind === 'tulong' ? 'Applications' : 'Request queue';
  protected readonly noun = this.kind === 'tulong' ? 'application' : 'request';
  protected readonly desc =
    this.kind === 'tulong'
      ? (pageFor('tulong', 'applications')?.desc ?? 'Every assistance application from the app and the counter.')
      : 'Document requests from the app and counter.';
  /** §9: arriving from an overview tile, the list takes its status, service and barangay from the address. */
  private readonly fromOverview = readOverviewQuery(this.route, this.access, this.kind);
  protected readonly undated = undatedNote(this.fromOverview);
  protected readonly status = signal(this.fromOverview.status || 'open');
  /** Historical imports (Tulong): only past records imported from a file (`?source=Imported` from an import's summary). They are closed, so all statuses show. */
  protected readonly imported = signal(this.kind === 'tulong' && this.route.snapshot?.queryParamMap?.get('source') === 'Imported');
  protected readonly canImport = computed(() => this.kind === 'tulong' && canImportTulong(this.access.current()));
  protected toggleImported() {
    const on = !this.imported();
    this.imported.set(on);
    if (on && this.status() === 'open') this.status.set('all');
  }
  protected readonly mine = signal(false);
  /** Picker B: the toggles behind Filters (Claimed by me, Imported, a service from an overview link). */
  protected readonly extrasOn = computed(() => Number(this.mine()) + Number(this.imported()) + Number(!!this.item()));
  protected clearExtras() {
    this.mine.set(false);
    this.imported.set(false);
    this.item.set('');
  }
  /** One service, by its catalogue item (the overview links by service key). */
  protected readonly item = signal('');
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;

  /** Server totals per status (null until read, or when the server sends no total). */
  private readonly counts = signal<Record<string, number | null>>({});
  protected readonly chips = computed<BoardTab[]>(() => [
    { label: 'All open', value: 'open', count: this.counts()['open'] ?? null },
    ...STATUSES.map((s) => ({ label: statusText(s), value: s, count: this.counts()[s] ?? null })),
    // Closed requests and any status a link brought (e.g. Waiting Requirements) stay one click away, counted like the rest.
    ...this.extra.map((s) => ({
      label: s === FOR_RELEASE ? 'Waiting for release' : statusText(s),
      value: s,
      count: this.counts()[s] ?? null,
    })),
    { label: 'All', value: 'all', count: this.counts()['all'] ?? null },
  ]);
  /** The chips after the open statuses: the closed ones, and a status an overview link brought. */
  private readonly extra = [...new Set([this.fromOverview.status, 'Released', 'Rejected', 'Cancelled'])].filter(
    (s) => s && s !== 'open' && s !== 'all' && !STATUSES.includes(s),
  );
  protected readonly figures = computed<BannerFigure[]>(() => {
    const c = this.counts(),
      n = (...keys: string[]) => (keys.every((k) => typeof c[k] === 'number') ? String(keys.reduce((s, k) => s + (c[k] ?? 0), 0)) : '–');
    return [
      { value: n('open'), label: 'open ' + this.noun + 's' },
      // One sent back by the resident waits for staff again (D17).
      { value: n('Submitted', 'Resubmitted'), label: 'waiting to be opened' },
      { value: n('need-resident'), label: 'need the resident' },
      { value: n('Mark to Release'), label: 'ready for pickup' },
    ];
  });

  protected readonly list = new RemoteList<RequestRow>(async (cursor) => {
    const actor = this.access.signedIn(),
      person = this.access.current();
    if (!actor || !canOpenSub(person, this.kind, this.sub)) throw new ApiError(403, 'NO_ACCESS', 'Request queue access is required');
    const q = {
      kind: this.kind,
      status: this.status(),
      q: this.query() || undefined,
      mine: this.mine() ? true : undefined,
      source: this.imported() ? 'Imported' : undefined,
      item: this.item() || undefined,
      barangay: this.barangay(),
      cursor,
      limit: 10,
    };
    const page = await (this.status() === FOR_RELEASE ? this.forRelease(q) : this.api.requests(q));
    if (this.destroyed || actor !== this.access.signedIn() || person !== this.access.current())
      throw new DOMException('Request queue context changed', 'AbortError');
    return page;
  }, 10);

  protected readonly picked = signal<RequestRow | null>(null);
  protected readonly detail = signal<RequestDetail | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal('');
  private detailSeq = 0;

  /** Walk-in requests: services this person can file at the counter (Process on the item). */
  private readonly catalogue = signal<CatalogItem[]>([]);
  /** The form for someone at the counter is open over the queue (Kim, 27 Dec 2026: one button instead of a list and Start). */
  protected readonly starting = signal(false);
  private readonly form = viewChild(LiveWalkIn);
  protected readonly fileable = computed(() => {
    const me = this.access.current();
    return me
      ? this.catalogue().filter((c) => c.status === 'Published' && c.accepting_requests !== false && can(me, this.kind, c.item, 'Process'))
      : [];
  });

  constructor() {
    void this.svc.load();
    if (this.imported() && this.status() === 'open') this.status.set('all');
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearTimeout(this.timer);
    });
    this.api.catalogue().then(
      (c) => {
        const list = (this.kind === 'tulong' ? c.tulong : c.dokyu) ?? [];
        this.catalogue.set(list);
        const svc = this.fromOverview.service && list.find((x) => x.key === this.fromOverview.service);
        if (svc) this.item.set(svc.item);
      },
      () => this.catalogue.set([]),
    );
    effect(() => {
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.loadCounts());
    });
    // A new person signed in, or a new view-as: the old rows and search go first, so nothing of theirs shows meanwhile.
    let lastActor = this.access.signedIn(),
      lastPerson = this.access.current();
    effect(() => {
      const actor = this.access.signedIn(),
        person = this.access.current();
      this.query();
      this.status();
      this.mine();
      this.imported();
      this.item();
      this.access.scopeFilter();
      untracked(() => {
        if (actor !== lastActor || person !== lastPerson) {
          clearTimeout(this.timer);
          this.typed.set('');
          this.query.set('');
          this.list.items.set([]);
          this.list.total.set(null);
          this.list.hasNext.set(false);
          this.list.loaded.set(false);
          lastActor = actor;
          lastPerson = person;
        }
        void this.list.reload();
      });
    });
    // The first row is shown in the panel, as on the board; a row that left the list is dropped.
    effect(() => {
      const rows = this.list.items();
      untracked(() => {
        const p = this.picked();
        if (!p || !rows.some((r) => r.id === p.id)) {
          if (rows[0]) this.choose(rows[0]);
          else {
            this.picked.set(null);
            this.detail.set(null);
          }
        }
      });
    });
  }

  /**
   * One page of the list. The server filters by one status, so "Waiting for release" (T29) reads both of its statuses, up
   * to 200 each, puts them oldest first and pages through them here.
   */
  private async forRelease(q: Parameters<ServicesApi['requests']>[0] & { cursor?: string | null; limit: number }) {
    const both = await Promise.all(
      ['Approved', 'Mark to Release'].map((status) => this.api.requests({ ...q, status, cursor: undefined, limit: 200 })),
    );
    const rows = both.flatMap((p) => p.items).sort((a, b) => a.submitted_at.localeCompare(b.submitted_at)),
      from = Number(q.cursor ?? 0),
      to = from + q.limit;
    return { ...both[0], items: rows.slice(from, to), total: rows.length, next_cursor: to < rows.length ? String(to) : null };
  }

  private barangay() {
    const f = this.access.scopeFilter();
    return f === 'ALL' ? undefined : f;
  }

  private async loadCounts() {
    // No queue read at all without the queue grant (the counts are queue reads too).
    if (!this.access.signedIn() || !canOpenSub(this.access.current(), this.kind, this.sub)) {
      this.counts.set({});
      return;
    }
    const keys = ['open', ...STATUSES, ...this.extra.filter((s) => s !== FOR_RELEASE), 'all'];
    const out: Record<string, number | null> = {};
    const count = async (key: string, q: Parameters<ServicesApi['requests']>[0]) => {
      try {
        const p = await this.api.requests({ kind: this.kind, ...q, barangay: this.barangay(), limit: 1 });
        out[key] = typeof p.total === 'number' ? p.total : null;
      } catch {
        out[key] = null;
      }
    };
    await Promise.all([
      ...keys.map((s) => count(s, { status: s })),
      // An open appeal waits for a staff decision, so it does not need the resident (X06).
      count('appeals', { status: 'Under Review', appeal: 'open' }),
    ]);
    const review = out['Under Review'];
    out['need-resident'] = typeof review === 'number' ? Math.max(0, review - (out['appeals'] ?? 0)) : null;
    if (this.extra.includes(FOR_RELEASE)) {
      const [a, b] = [out['Approved'], out['Mark to Release']];
      out[FOR_RELEASE] = a === null || b === null ? null : a + b;
    }
    if (!this.destroyed) this.counts.set(out);
  }

  protected async choose(r: RequestRow) {
    if (this.picked()?.id === r.id && this.detail()) return;
    this.picked.set(r);
    this.detail.set(null);
    this.detailError.set('');
    const mine = ++this.detailSeq;
    this.detailLoading.set(true);
    try {
      const d = await this.api.request(r.id);
      if (mine === this.detailSeq) this.detail.set(d);
    } catch (e) {
      if (mine === this.detailSeq) this.detailError.set(describeError(e));
    } finally {
      if (mine === this.detailSeq) this.detailLoading.set(false);
    }
  }

  /** The server's next step for this person, in words (the request page takes it). */
  protected readonly next = computed(() => {
    const s = this.detail()?.steps.find((x) => x.allowed);
    return s ? 'Next: ' + s.label.toLowerCase() + '.' : '';
  });

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }

  protected closeStart() {
    const f = this.form();
    if (f?.holding()) return;
    if (!f?.typed() || confirm('Close and discard what you filled in?')) this.starting.set(false);
  }
  /** The new request is opened next; should its page not open, the list behind the form has it already. */
  protected filedHere() {
    void this.loadCounts();
    void this.list.retry();
  }

  protected readonly shown = computed(() => {
    const t = this.list.total(),
      n = this.list.items().length;
    // With more than one page the pager says "1–20 of 45", so the line only gives the order.
    if (this.list.hasNext() || this.list.pageNo() > 0) return 'Oldest first';
    return t === null ? '' : 'Showing ' + n + ' of ' + t + ' · oldest first';
  });
  protected readonly emptyText = computed(
    () =>
      (this.kind === 'dokyu' && this.svc.noneText(this.access.current())) ||
      (this.query() || this.mine() || this.imported() || this.item() || this.status() !== 'open' || this.access.scopeFilter() !== 'ALL'
        ? 'No ' + this.noun + ' matches these filters.'
        : 'No open ' + this.noun + 's. New ones from the app and the counter show up here.'),
  );
  /** Each service's published processing time in words, from the catalogue (by catalogue item). */
  private readonly limits = computed(() => new Map(this.catalogue().map((c) => [c.item, c['days']] as const)));
  /** Waiting reads red: Dokyu after 3 days (unchanged); Tulong after the programme's published time (see isLate). */
  protected late(r: RequestRow) {
    return isLate(this.kind === 'tulong' ? 'tulong' : 'dokyu', r.submitted_at, this.limits().get(r.item));
  }
  protected lateTitle(r: RequestRow) {
    return !this.late(r)
      ? null
      : this.kind === 'tulong' && publishedDays(this.limits().get(r.item)) !== null
        ? 'Past the published processing time'
        : 'Waiting 3 days or more';
  }
  protected readonly sourceText = sourceText;
  protected sent(r: RequestRow) {
    if (r.source === 'Barangay Encoder') return 'filed ' + this.date(r.submitted_at) + ' as a walk-in';
    return 'sent ' + this.date(r.submitted_at) + (r.source ? ' through ' + r.source : '');
  }
  /** "Not received yet" is only for a file nobody sent; one that is there and not ticked is still to check (D15). */
  protected received(q: Requirement) {
    if (q.received) return 'Received';
    return q.file_ids?.length || requirementKind(q.label, q.answer) !== 'file' ? 'To check' : 'Not received yet';
  }
  protected payLine(r: RequestRow) {
    return !r.requires_payment ? 'No fee' : r.paid ? 'Paid' : CLOSED.has(r.status) ? 'Not paid' : 'To pay';
  }
  /** The request's statuses as steps; Released ticks them all. */
  protected stageStates(status: string) {
    return statusStepStates(STAGES, status, status === 'Released');
  }
  /** A closed request is not waiting: the Waiting column shows when it closed, or a dash when the server does not say. */
  protected closed(r: RequestRow) {
    return CLOSED.has(r.status);
  }
  /** Ended without a release (cancelled, rejected, …): it has no step and nothing comes next; its status says it all. */
  protected ended(r: RequestRow) {
    return r.status !== 'Released' && (CLOSED.has(r.status) || r.status === 'Declined' || r.status === 'Expired');
  }
  protected closedOn(r: RequestRow) {
    const at = (r as RequestRow & { closed_at?: string | null }).closed_at;
    return at ? r.status + ' ' + this.date(at) : '';
  }
  protected days(iso: string) {
    return (Date.now() - Date.parse(iso)) / 86_400_000;
  }
  protected readonly waited = waited;
  protected readonly date = fmtDate;
  protected readonly tone = toneOf;
}
