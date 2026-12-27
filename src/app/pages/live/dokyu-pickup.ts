import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState, noAccessText } from './live-bits';
import { fmtDate } from '../../core/dates';
import { statusText } from '../../core/status';
import { searchAsYouType } from '../../core/search-as-you-type';

/** One row of `GET /staff/pickup` (Release & pickup). */
export interface PickupRow {
  id: string;
  reference_no: string;
  kind: 'dokyu' | 'tulong';
  item: string;
  type_name: string;
  applicant_name: string;
  barangay: string;
  barangay_id: string;
  status: string;
  pickup: string | null;
  since: string;
  released_to: string | null;
  released_by: string | null;
  can_release: boolean;
}

const PAGE = 10;

/**
 * Dokyu › Release & pickup in API builds (E2E2-04): the server's own list of documents waiting at the counter
 * (`GET /staff/pickup?kind=dokyu`), in the person's barangays and items. Releasing is done on the request's own page,
 * where the claim code or the ID check is recorded; this list only leads there.
 */
@Component({
  selector: 'app-live-dokyu-pickup',
  imports: [PageFrame, ListState, CursorPager, Icon, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="release-and-pickup" title="Release & pickup" [live]="true"
      desc="Documents waiting at the counter, newest first." />
    <div class="toolbar rise">
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by status">
        @for (s of statuses; track s[0]) {
          <button type="button" class="filter" [class.on]="status() === s[0]" [attr.aria-pressed]="status() === s[0]" (click)="status.set(s[0])">{{ s[1] }}</button>
        }
      </div>
      <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search reference, name or document</span>
        <input type="search" placeholder="Search reference, name or document" [value]="q()" (input)="search.typed($any($event.target).value)" (change)="search.now($any($event.target).value)" (keyup.enter)="search.now($any($event.target).value)" /></label>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="pk-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="pk-h">{{ status() === 'released' ? 'Released' : status() === 'all' ? 'Waiting and released' : 'Waiting for pickup' }}</h2>
        @if (total() !== null && !next() && page() === 0) { <span class="muted">{{ total() }} {{ total() === 1 ? 'document' : 'documents' }}</span> }
        <app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="total()" [size]="pageSize" [busy]="loading()" label="Pages of documents" (prev)="prev()" (next)="more()" />
      </div>
      @if (denied()) {
        <p class="note warn" role="status">{{ denied() }}</p>
      } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" what="documents"
          [empty]="q() ? 'Nothing matches this search.' : status() === 'released' ? 'Nothing has been released yet.' : 'No document is waiting for pickup.'" (retry)="load()" />
      }
      @if (rows().length) {
        <div class="scroll-x"><table style="min-width: 680px"><caption class="sr-only">{{ status() === 'released' ? 'Released' : status() === 'all' ? 'Waiting and released' : 'Waiting for pickup' }}</caption>
          <thead><tr><th>Reference</th><th>Document</th><th>Resident</th><th>Barangay</th><th>Where to claim</th><th>Since</th><th>Status</th><th></th></tr></thead>
          <tbody>@for (x of rows(); track x.id) {
            <tr>
              <td class="nowrap"><a class="link" [routerLink]="['/requests/dokyu', x.id]">{{ x.reference_no }}</a></td>
              <td>{{ x.type_name }}</td>
              <td>{{ x.applicant_name }}</td>
              <td>{{ x.barangay }}</td>
              <td>{{ x.pickup || 'Not recorded' }}</td>
              <td class="nowrap">{{ date(x.since) }}</td>
              <td>@if (x.status === 'Released') { Released @if (x.released_to) { <span class="muted"> to {{ x.released_to }}</span> } } @else { {{ statusText(x.status) }} }</td>
              <td>@if (x.can_release) { <a class="btn small" [routerLink]="['/requests/dokyu', x.id]">Release<span class="sr-only">: {{ x.reference_no }}</span></a> }</td>
            </tr>
          }</tbody>
        </table></div>
      }
    </section>
  `,
  styles:
    LIST_STYLES +
    `.note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .nowrap { white-space: nowrap; }`,
})
export class LiveDokyuPickup {
  protected readonly statusText = statusText;
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('dokyu')!;
  readonly pageSize = PAGE;
  readonly date = fmtDate;
  readonly statuses: ['waiting' | 'released' | 'all', string][] = [
    ['waiting', 'Waiting'],
    ['released', 'Released'],
    ['all', 'All'],
  ];
  readonly status = signal<'waiting' | 'released' | 'all'>('waiting');
  readonly q = signal('');
  /** Filters as you type; asks the server once typing pauses. */
  protected readonly search = searchAsYouType((v) => this.q.set(v));
  readonly rows = signal<PickupRow[]>([]);
  readonly total = signal<number | null>(null);
  readonly next = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly denied = signal('');
  private readonly trail = signal<(string | null)[]>([]);
  readonly page = computed(() => this.trail().length);
  private cursor: string | null = null;
  private epoch = 0;
  private abort: AbortController | null = null;

  constructor() {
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
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.abort?.abort();
    });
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
      const r = await this.api.get<{ items: PickupRow[]; next_cursor: string | null; total?: number }>('/staff/pickup', {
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
}
