import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { readOverviewQuery, undatedNote } from '../../core/list-filters';
import { AccessService, can } from '../../core/access';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { QueueRow, ResidentsApi, manilaDate, statusTone, verificationLabel } from '../../core/residents-api';
import { Icon, initials } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';

const STATUS: Record<string, string> = { Open: 'open', Approved: 'Approved', Rejected: 'Rejected', Revoked: 'Revoked', All: 'all' };

/** Residents › Verification queue from the server, oldest first, limited to the person's barangays. */
@Component({
  selector: 'app-live-verification-queue',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="verification-queue" title="Verification queue" [desc]="desc" [live]="true" />
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search the queue</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Name or resident number" />
      </label>
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) {
          <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button>
        }
      </div>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="vq-h" [attr.aria-busy]="list.loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="vq-h">{{ status() === 'Open' ? 'Waiting for review' : status() + ' verifications' }}</h2>
        <span class="muted">{{ list.total() ?? '' }}{{ list.total() === null ? '' : ' in all' }} · oldest first</span>
      </div>
      @if (undated) { <p class="muted">{{ undated }}</p> }
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="the queue" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <div class="scroll-x">
          <table style="min-width: 640px"><caption class="sr-only">{{ status() === 'Open' ? 'Waiting for review' : status() + ' verifications' }}</caption>
            <thead><tr><th>Resident</th><th>Barangay</th><th>ID shown</th><th>Submitted</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (r of list.items(); track r.id) {
                <tr>
                  <td><span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="avatar tone-blue">{{ initialsOf(r.name) }}</span><span class="stack" style="gap: var(--s-0)"><a class="link" [routerLink]="['/residents/verification', r.id]">{{ r.name }}</a><span class="muted">{{ r.resident_no }}@if (r.attempt > 1) { · attempt {{ r.attempt }} }</span></span></span></td>
                  <td>{{ r.barangay }}</td>
                  <td>{{ r.id_type }}</td>
                  <td>{{ date(r.submitted_at) }}@if (r.waiting_days > 0 && !r.decided_at) { <span class="muted"> · {{ r.waiting_days }} {{ r.waiting_days === 1 ? 'day' : 'days' }}</span> }</td>
                  <td><span class="pill" [class]="'pill tone-' + tone(label(r))">{{ label(r) }}</span></td>
                  <td style="text-align: right"><a class="btn small" [class.primary]="r.can_review && canVerify()" [routerLink]="['/residents/verification', r.id]">{{ r.can_review && canVerify() ? 'Review' : 'View' }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of the queue" (prev)="list.prev()" (next)="list.next()" />
      @if (!canVerify()) { <p class="muted">You can view the queue, but your access does not include: Verify.</p> }
    </section>
  `,
  styles: LIST_STYLES,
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
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  protected readonly canVerify = computed(() => can(this.access.current(), 'residents', 'Verification queue', 'Verify'));

  protected readonly list = new RemoteList<QueueRow>((cursor) =>
    this.api.queue({
      status: STATUS[this.status()],
      q: this.query() || undefined,
      barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
      cursor,
      limit: 20,
    }),
  );

  constructor() {
    effect(() => {
      this.query();
      this.status();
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
  protected readonly emptyText = computed(() =>
    this.status() === 'Open' && !this.query()
      ? 'Nobody is waiting for verification in your barangays.'
      : 'No verification matches these filters.',
  );
  protected initialsOf = initials;
  protected date = manilaDate;
  protected tone = statusTone;
  protected label = verificationLabel;
}
