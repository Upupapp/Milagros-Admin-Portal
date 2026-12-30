import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { readOverviewQuery, undatedNote } from '../../core/list-filters';
import { AccessService, can } from '../../core/access';
import { keepSearch } from '../../core/list-search';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { QueueRow, ResidentsApi, verificationLabel } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { BarangayPick, noBarangayYet } from '../barangay-pick';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';
import { fmtDate } from '../../core/dates';
import { sectorFromLink } from '../../core/sectors';
import { SectorClear } from '../sector-chips';
import { toneOf } from '../../core/status';
import { WaitingResidents } from '../../core/waiting-residents';
import { WhoCanNote } from './who-can';

/** Waiting for a decision: the server's open statuses (Pending Review, Resubmitted) and nothing decided yet. */
const waits = (r: QueueRow) => !r.decided_at && /^(Pending Review|Resubmitted)$/.test(r.status);

const STATUS: Record<string, string> = { Open: 'open', Approved: 'Approved', Rejected: 'Rejected', Revoked: 'Revoked', All: 'all' };

/** How long an open verification has waited: today, one day, two days or more. */
const BANDS = [
  { key: 'today', word: 'today', tone: 'gold', test: (d: number) => d < 1 },
  { key: 'one', word: 'for 1 day', tone: 'rose', test: (d: number) => d === 1 },
  { key: 'more', word: 'for 2+ days', tone: 'rose', test: (d: number) => d >= 2 },
];

/**
 * Residents › Verification › To review, from the server, oldest first, limited to the person's barangays (residents
 * redesign, 24 Nov 2026): a slim toolbar with the waiting bands, the count and the pager at its end, and compact cards.
 */
@Component({
  selector: 'app-live-verification-queue',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager, SectorClear, BarangayPick, WhoCanNote],
  template: `
    <app-page-frame [tab]="tab" active="verification-queue" title="Verification queue" [desc]="desc" [live]="true" />
    <div class="bar rise">
      <label class="search">
        <span class="sr-only">Search the queue</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Name or resident number" />
      </label>
      <div class="seg" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) {
          <button type="button" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button>
        }
      </div>
      <app-barangay-pick />
      @if (sector()) {
        <!-- Sectors filter (owner, 7 Dec 2026): from the Residents overview; the chip clears it. -->
        <app-sector-clear [sector]="sector()" (cleared)="clearSector()" />
      }
      @if (showBands()) {
        <div class="bands" role="group" [attr.aria-label]="bandsLabel()">
          <span class="muted">{{ bandsLabel() }}</span>
          @for (b of bands(); track b.key) {
            <span [class]="'pill tone-' + (b.n ? b.tone : 'slate')">{{ b.n }} {{ b.word }}</span>
          }
        </div>
      }
      <!-- Owner (11 Dec 2026): the count and the pager end the toolbar row; the count says how many only when the pager is hidden,
           and never "0 shown" for a queue that could not be read. -->
      <div class="end">
        <span class="count muted"
          >@if (!list.hasNext() && list.pageNo() === 0 && (list.items().length || (list.loaded() && !list.error()))) {<span class="n">{{ list.items().length }}</span> shown@if (list.total() !== null) { of {{ list.total() }} } · oldest first} @else {Oldest first}</span
        >
        <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of the queue" (prev)="list.prev()" (next)="list.next()" />
      </div>
    </div>
    <section class="list stack rise d2" aria-labelledby="vq-h" [attr.aria-busy]="list.loading()">
      <h2 id="vq-h" class="sr-only">{{ heading() }}</h2>
      @if (undated) { <p class="muted">{{ undated }}</p> }
      @if (!canVerify()) {
        <app-who-can tab="residents" item="Verification queue" action="Verify" lead="You can read this list, but not decide." verb="approve or reject a resident" orElse="the Punong Barangay, the Barangay Secretary or a Super Admin" />
      }
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="the queue" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <ul class="cards" [attr.aria-label]="heading()">
          @for (r of list.items(); track r.id) {
            <li class="vcard" [class.done]="!waits(r)">
              <div class="slots">
                <span class="slot" [class.missing]="!r.id_scan_file_id" role="img" [attr.aria-label]="r.id_scan_file_id ? 'ID photo sent' : 'No ID photo yet'"
                  ><app-icon name="id" [size]="16" />{{ r.id_scan_file_id ? 'ID' : 'No ID' }}</span
                >
                <span class="slot" [class.missing]="!r.selfie_file_id" role="img" [attr.aria-label]="r.selfie_file_id ? 'Selfie sent' : 'No selfie yet'"
                  ><app-icon name="users" [size]="16" />{{ r.selfie_file_id ? 'Selfie' : 'No selfie' }}</span
                >
              </div>
              <div class="body">
                <div class="top">
                  <h3>{{ r.name }}</h3>
                  <span [class]="'pill plain tone-' + badge(r).tone">{{ badge(r).word }}</span>
                </div>
                <span class="muted">{{ r.resident_no }} · attempt {{ r.attempt }}</span>
                <div class="chips">
                  <span class="tag">{{ r.barangay }}</span>
                  <span class="tag">{{ r.id_type }}</span>
                </div>
                <div class="foot">
                  <a class="btn small" [class.primary]="r.can_review && canVerify()" [routerLink]="['/residents/verification', r.id]" [attr.aria-label]="(r.can_review && canVerify() ? 'Review ' : 'View ') + r.name"
                    >{{ r.can_review && canVerify() ? 'Review' : 'View' }}</a
                  >
                  <span class="muted">{{ r.info_request && r.status === 'Rejected' ? 'Asked ' + date(r.info_request.requested_at) : r.decided_at ? 'Decided ' + date(r.revoked_at || r.decided_at) : 'Submitted ' + date(r.submitted_at) }}</span>
                </div>
              </div>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: [
    LIST_STYLES,
    `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    /* 29 Dec 2026: one tidy row, as wide as the cards under it. */
    .bar .search { flex: 1 1 14rem; } .bar app-barangay-pick { flex: 0 1 11rem; }
    @media (max-width: 720px) { .bar app-barangay-pick, .bar .seg, .bar .seg button { flex: 1 1 auto; } }
    .bar .search input { min-height: var(--ctl-sm); border-radius: var(--r-sm); }
    .seg { display: inline-flex; align-items: center; gap: var(--s-0); min-height: var(--ctl-sm); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
    .seg button { min-height: calc(var(--ctl-sm) - 2 * var(--s-0) - 2px); padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--slate); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
    .seg button:hover { color: var(--brand-700); }
    .seg button.on { background: var(--brand); color: var(--white); }
    .bands { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); margin-left: auto; }
    .list { container-type: inline-size; gap: var(--s-2); }
    .end { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-left: auto; }
    .bands + .end { margin-left: 0; }
    .count { font-size: var(--fs-xs); white-space: nowrap; }
    .count .n { color: var(--ink); font-weight: 500; }
    .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-3); }
    @container (max-width: 900px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @container (max-width: 560px) { .cards { grid-template-columns: minmax(0, 1fr); } }
    .vcard { display: flex; gap: var(--s-3); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); }
    /* Decided ones recede without fading their text below AA contrast. */
    .vcard.done { background: var(--paper); box-shadow: none; }
    .slots { flex: none; display: flex; flex-direction: column; gap: var(--s-1); }
    .slot { width: var(--ctl-xl); height: var(--ctl-lg); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-0); border: 1px solid var(--brand-100); border-radius: var(--r-sm); background: var(--brand-wash); color: var(--brand-700); font-size: var(--fs-3xs); }
    .slot.missing { border-style: dashed; border-color: var(--line); background: var(--slate-50); color: var(--muted); }
    .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .top { display: flex; align-items: center; gap: var(--s-2); }
    .top h3 { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .tag { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-2xs); }
    .foot { margin-top: auto; padding-top: var(--s-1); display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    `,
  ],
})
export class LiveVerificationQueue {
  private readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = pageFor('residents', 'verification-queue')?.desc ?? 'Residents waiting for their account to be verified.';
  protected readonly statuses = Object.keys(STATUS);
  /** §9: a status and barangay from an overview tile's link (the stored word or open/all). */
  private readonly fromOverview = readOverviewQuery(inject(ActivatedRoute), this.access, 'residents');
  protected readonly undated = undatedNote(this.fromOverview);
  protected readonly status = signal(
    Object.keys(STATUS).find((k) => STATUS[k].toLowerCase() === this.fromOverview.status.toLowerCase()) ?? 'Open',
  );
  /** A sector from the Residents overview's link (owner, 7 Dec 2026), filtered on the server. */
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly sector = signal(sectorFromLink(this.route));
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  protected readonly canVerify = computed(() => can(this.access.current(), 'residents', 'Verification queue', 'Verify'));

  protected readonly list = new RemoteList<QueueRow>((cursor, signal) =>
    this.api.queue(
      {
        status: STATUS[this.status()],
        q: this.query() || undefined,
        barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
        cursor,
        sector: this.sector() || undefined,
        limit: 20,
      },
      signal,
    ),
  );

  private readonly waitingResidents = inject(WaitingResidents);

  constructor() {
    keepSearch('verification-queue', this.query, (words) => this.find(words));
    // The number on the "Waiting for the resident" tab.
    effect(() => {
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.waitingResidents.load());
    });
    effect(() => {
      this.query();
      this.status();
      this.sector();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.list.reload());
    });
  }

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }
  private find(words: string) {
    clearTimeout(this.timer);
    this.typed.set(words);
    this.query.set(words);
  }
  protected readonly heading = computed(() => (this.status() === 'Open' ? 'Waiting for review' : this.status() + ' verifications'));
  protected readonly emptyText = computed(
    () =>
      noBarangayYet(this.access.current()) ||
      (this.status() === 'Open' && !this.query() && !this.sector()
        ? 'Nobody is waiting for verification in your barangays. Residents show here once they send their ID and selfie in the app.'
        : 'No verification matches these filters.'),
  );

  /** The waiting bands count the open rows the server sent for this page; there is no queue-wide figure for them. */
  private readonly waiting = computed(() => this.list.items().filter(waits));
  protected readonly showBands = computed(
    () => (this.status() === 'Open' || this.status() === 'All') && this.list.loaded() && !this.list.error() && this.waiting().length > 0,
  );
  protected readonly bandsLabel = computed(() => (this.list.pageNo() > 0 || this.list.hasNext() ? 'Waiting, on this page' : 'Waiting'));
  protected readonly bands = computed(() =>
    BANDS.map((b) => ({ ...b, n: this.waiting().filter((r) => b.test(r.waiting_days ?? 0)).length })),
  );
  /** An open row's badge is how long it has waited; a decided one's is its status (an info request reads "Info requested"). */
  protected badge(r: QueueRow): { word: string; tone: string } {
    if (!waits(r)) {
      const word = verificationLabel(r);
      return { word, tone: toneOf(word) };
    }
    const d = r.waiting_days ?? 0;
    return d < 1 ? { word: 'Today', tone: 'gold' } : { word: d === 1 ? '1 day' : d + ' days', tone: 'rose' };
  }
  /** Every sector again; the address drops it too, so a reload or Back keeps the list as shown. */
  protected clearSector() {
    this.sector.set('');
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { sector: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  protected waits = waits;
  protected date = fmtDate;
}
