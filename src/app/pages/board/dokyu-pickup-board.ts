import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { RequestDetail, ServicesApi, sampleOnce } from '../../core/services-api';
import { DokyuServiceState } from '../../core/dokyu-scope';
import { Icon } from '../../core/ui';
import type { PickupRow } from '../live/dokyu-pickup';
import { CursorPager, ListState, noAccessText } from '../live/live-bits';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs, waited } from './board-kit';
import { fmtDate } from '../../core/dates';
import { RowOpen } from '../row-open';
import { statusText } from '../../core/status';
import { searchAsYouType } from '../../core/search-as-you-type';

type Status = 'waiting' | 'released' | 'all';
type Reply = { items: PickupRow[]; next_cursor: string | null; total?: number };
const PAGE = 10;

/**
 * FE-01 Dokyu › Release & pickup board (API builds): the server's list of documents at the counter
 * (`GET /staff/pickup?kind=dokyu`, `status` waiting, released or all), in the person's barangays and items. The banner
 * reads the same route: the whole waiting list once (its total, longest wait and places to claim) and the released
 * total. Releasing stays on the request's own page, where the claim code or the ID check is recorded; the panel's
 * "Record release" opens it. Owner's drop list: no pickup reminders.
 */
@Component({
  selector: 'app-dokyu-pickup-board',
  imports: [RowOpen, PageFrame, BoardTabs, RouterLink, Icon, ListState, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="release-and-pickup" title="Release & pickup" [board]="true" [live]="true" icon="box" [figures]="figures()"
      desc="Documents ready for residents to claim." />
    <app-board-tabs label="Filter by status" [tabs]="chips()" [selected]="status()" (selectedChange)="status.set($any($event))" />
    <div class="bsplit">
      <section class="bcard rise d2" aria-labelledby="pk-h" [attr.aria-busy]="loading()">
        <h2 id="pk-h" class="sr-only">{{ status() === 'released' ? 'Released' : status() === 'all' ? 'Waiting and released' : 'Waiting for pickup' }}</h2>
        <div class="bhead">
          <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search reference, name or document</span>
            <input type="search" placeholder="Search reference, name or document" [value]="q()" (input)="search.typed($any($event.target).value)" (change)="search.now($any($event.target).value)" (keyup.enter)="search.now($any($event.target).value)" /></label>
          @if (total() !== null && !next() && page() === 0) { <span class="bnote">{{ total() }} {{ total() === 1 ? 'document' : 'documents' }}</span> }
          <app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="total()" [size]="pageSize" [busy]="loading()" label="Pages of documents" (prev)="prev()" (next)="more()" />
        </div>
        @if (denied()) {
          <p class="bnote warn" role="status">{{ denied() }}</p>
        } @else {
          <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" what="documents"
            [empty]="svc.noneText(access.current()) || (q() ? 'Nothing matches this search.' : status() === 'released' ? 'Nothing has been released yet.' : 'No document is waiting for pickup.')" (retry)="load()" />
        }
        @if (rows().length) {
          <div class="scroll-x"><table class="blist" style="min-width: 540px"><caption class="sr-only">{{ status() === 'released' ? 'Released' : status() === 'all' ? 'Waiting and released' : 'Waiting for pickup' }}</caption>
            <thead><tr><th>Document</th><th>Resident</th><th>Claim at</th><th>{{ status() === 'released' ? 'Released' : 'Waiting' }}</th></tr></thead>
            <tbody>@for (x of rows(); track x.id) {
              <tr [class.on]="x.id === picked()?.id" (click)="choose(x)" [appRowOpen]="['/requests/dokyu', x.id]">
                <td><button type="button" class="rowpick" [attr.aria-pressed]="x.id === picked()?.id" (click)="choose(x); $event.stopPropagation()"><span class="t">{{ x.type_name }}</span><span class="s">{{ x.reference_no }}</span></button></td>
                <td><span class="t sm">{{ x.applicant_name }}</span><span class="s">{{ x.barangay }}</span></td>
                <td>{{ x.pickup || 'Not recorded' }}</td>
                <td>@if (x.status === 'Released') { <span class="tag tone-green">Released {{ date(x.since) }}</span> } @else { <span [class]="'tag dot tone-' + tone(x.since)">{{ waited(x.since) }}</span> }</td>
              </tr>
            }</tbody>
          </table></div>
        }
      </section>
      <aside class="bcard bpanel rise d3" aria-label="Selected document" [attr.aria-busy]="detailLoading()">
        @if (picked(); as x) {
          <div class="wrap" style="gap: var(--s-2); align-items: center"><span class="ref">{{ x.reference_no }}</span>
            @if (x.status === 'Released') { <span class="tag tone-green">Released</span> } @else { <span [class]="'tag dot tone-' + tone(x.since)">{{ waited(x.since) }}</span> }</div>
          <h2>{{ x.type_name }}</h2>
          <p class="bnote">For {{ x.applicant_name }} · Brgy. {{ x.barangay }}@if (x.pickup) { · claim at {{ x.pickup }} }</p>
          <dl class="kvs">
            <div><dt>Payment</dt><dd>{{ payment() }}</dd></div>
            <div><dt>{{ x.status === 'Released' ? 'Released on' : 'Ready since' }}</dt><dd>{{ date(x.since) || 'Not recorded' }}</dd></div>
            <div><dt>Claim at</dt><dd>{{ x.pickup || 'Not recorded' }}</dd></div>
            <div><dt>Status</dt><dd>{{ statusText(x.status) }}</dd></div>
            @if (x.released_to) { <div><dt>Claimed by</dt><dd>{{ x.released_to }}</dd></div> }
            @if (x.released_by) { <div><dt>Recorded by</dt><dd>{{ x.released_by }}</dd></div> }
          </dl>
          @if (x.status === 'Released') { <p class="bnote">The resident's request is closed as Released and shows in their app history.</p> }
          <div class="bfoot">
            @if (x.can_release && x.status !== 'Released') {
              <a class="btn primary" [routerLink]="['/requests/dokyu', x.id]">Record release<span class="sr-only">: {{ x.reference_no }}</span></a>
              <span class="bnote">On the request, check the claim code from the resident's app, or a valid ID, then release it.</span>
            } @else {
              <a class="btn" [routerLink]="['/requests/dokyu', x.id]">View request<span class="sr-only">: {{ x.reference_no }}</span></a>
            }
          </div>
        } @else {
          <p class="bempty">Select a document to see who claims it and where.</p>
        }
      </aside>
    </div>
  `,
  styles:
    BOARD_STYLES +
    `
    .t.sm { font-size: var(--fs-sm); font-weight: 400; }
    .bnote.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
  `,
})
export class DokyuPickupBoard {
  protected readonly statusText = statusText;
  private readonly api = inject(ApiClient);
  private readonly services = inject(ServicesApi);
  protected readonly access = inject(AccessService);
  protected readonly svc = inject(DokyuServiceState);
  protected readonly tab = tabByKey('dokyu')!;
  protected readonly pageSize = PAGE;
  protected readonly date = fmtDate;
  protected readonly waited = waited;
  protected readonly status = signal<Status>('waiting');
  protected readonly q = signal('');
  /** Filters as you type; asks the server once typing pauses. */
  protected readonly search = searchAsYouType((v) => this.q.set(v));
  protected readonly rows = signal<PickupRow[]>([]);
  protected readonly total = signal<number | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly denied = signal('');
  private readonly trail = signal<(string | null)[]>([]);
  protected readonly page = computed(() => this.trail().length);
  private cursor: string | null = null;
  private epoch = 0;
  private abort: AbortController | null = null;

  /** Banner and chip figures: the whole waiting list (read once per scope) and the released total. */
  private readonly waitingAll = signal<PickupRow[] | null>(null);
  private readonly waitingTotal = signal<number | null>(null);
  private readonly releasedTotal = signal<number | null>(null);

  protected readonly picked = signal<PickupRow | null>(null);
  private readonly detail = signal<RequestDetail | null>(null);
  protected readonly detailLoading = signal(false);
  private detailSeq = 0;

  constructor() {
    void this.svc.load();
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      this.status();
      this.q();
      untracked(() => {
        this.trail.set([]);
        this.cursor = null;
        void this.load();
      });
    });
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.loadFigures());
    });
    // The first row is shown in the panel, as on the board; a row that left the list is dropped.
    effect(() => {
      const rows = this.rows();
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
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.detailSeq++;
      this.abort?.abort();
    });
  }

  protected readonly chips = computed<BoardTab[]>(() => [
    { label: 'Waiting for pickup', value: 'waiting', count: this.waitingTotal() },
    { label: 'Released', value: 'released', count: this.releasedTotal() },
    { label: 'All', value: 'all' },
  ]);
  protected readonly figures = computed<BannerFigure[]>(() => {
    const all = this.waitingAll(),
      n = (v: number | null) => (v === null ? '–' : String(v));
    const oldest = all?.length ? all.reduce((a, b) => (Date.parse(a.since) <= Date.parse(b.since) ? a : b)) : null;
    return [
      { value: n(this.waitingTotal()), label: 'waiting for pickup' },
      {
        value: all === null ? '–' : oldest ? waited(oldest.since) : '–',
        label: 'longest wait',
        tone: oldest && this.days(oldest.since) >= 3 ? 'danger' : undefined,
      },
      { value: n(this.releasedTotal()), label: 'released' },
      { value: all === null ? '–' : String(new Set(all.map((r) => r.pickup).filter(Boolean)).size), label: 'places to claim' },
    ];
  });

  private scope() {
    const s = this.access.scopeFilter();
    return s !== 'ALL' ? s : undefined;
  }

  private async loadFigures() {
    const owner = this.access.current(),
      scope = this.access.scopeFilter();
    const current = () => owner === this.access.current() && scope === this.access.scopeFilter();
    const [waiting, released] = await Promise.all([
      this.api.get<Reply>('/staff/pickup', { query: { kind: 'dokyu', status: 'waiting', barangay: this.scope() } }).catch(() => null),
      this.api
        .get<Reply>('/staff/pickup', { query: { kind: 'dokyu', status: 'released', barangay: this.scope(), limit: 1 } })
        .catch(() => null),
    ]);
    if (!current()) return;
    this.waitingAll.set(Array.isArray(waiting?.items) ? waiting.items : null);
    this.waitingTotal.set(typeof waiting?.total === 'number' ? waiting.total : Array.isArray(waiting?.items) ? waiting.items.length : null);
    this.releasedTotal.set(typeof released?.total === 'number' ? released.total : null);
  }

  more() {
    const n = this.next();
    if (!n) return;
    this.trail.update((t) => [...t, this.cursor]);
    this.cursor = n;
    void this.load();
  }
  prev() {
    const t = this.trail();
    if (!t.length) return;
    this.cursor = t[t.length - 1];
    this.trail.set(t.slice(0, -1));
    void this.load();
  }

  async load() {
    this.epoch++;
    this.abort?.abort();
    const epoch = this.epoch,
      scope = this.access.scopeFilter(),
      owner = this.access.current();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && scope === this.access.scopeFilter() && owner === this.access.current();
    this.loading.set(true);
    this.error.set('');
    this.denied.set('');
    try {
      const r = await this.api.get<Reply>('/staff/pickup', {
        query: {
          kind: 'dokyu',
          status: this.status(),
          q: this.q().trim() || undefined,
          barangay: scope !== 'ALL' ? scope : undefined,
          limit: PAGE,
          cursor: this.cursor ?? undefined,
        },
        signal: abort.signal,
      });
      if (!current()) return;
      this.rows.set(r.items);
      this.next.set(r.next_cursor);
      this.total.set(typeof r.total === 'number' ? r.total : null);
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      this.rows.set([]);
      this.total.set(null);
      this.next.set(null);
      if (e instanceof ApiError && e.code === 'OUT_OF_SCOPE') this.denied.set(noAccessText(scope, 'documents'));
      else if (e instanceof ApiError && e.status === 403)
        this.denied.set('Your access does not include Release & pickup. No records are shown.');
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  /** The panel's payment line comes from the request itself (`GET /staff/requests/:id`). */
  protected async choose(x: PickupRow) {
    if (this.picked()?.id === x.id) return;
    this.picked.set(x);
    this.detail.set(null);
    const mine = ++this.detailSeq;
    this.detailLoading.set(true);
    try {
      const d = await this.services.request(x.id);
      if (mine === this.detailSeq) this.detail.set(d);
    } catch {
      // The payment line then says it is not available; the request page shows the rest.
    } finally {
      if (mine === this.detailSeq) this.detailLoading.set(false);
    }
  }
  protected readonly payment = computed(() => {
    const p = this.detail()?.payment;
    if (!p) return this.detailLoading() ? 'Loading…' : 'Not available';
    if (!p.required) return 'No fee';
    return (p.paid ? 'Paid' : 'To pay') + (p.method ? ' · ' + p.method : '') + (p.fee && !p.paid ? ' · ' + sampleOnce(p.fee) : '');
  });

  protected days(iso: string) {
    return (Date.now() - Date.parse(iso)) / 86_400_000;
  }
  /** Long waits stand out: three days or more rose, two gold. */
  protected tone(iso: string) {
    const d = this.days(iso);
    return d >= 3 ? 'rose' : d >= 2 ? 'gold' : 'slate';
  }
}
