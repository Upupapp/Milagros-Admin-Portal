import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { ApiError } from '../../core/api-client';
import {
  BarangayUpdate,
  BarangayUpdatesApi,
  UPDATE_KINDS,
  UPDATE_STATUSES,
  UpdateCounts,
  UpdateKind,
  UpdateStatus,
  kindLabel,
  subjectOf,
} from '../../core/barangay-updates-api';
import { BarangayIds } from '../../core/incident-register-api';
import { tabByKey } from '../../core/nav';
import { RemoteList } from '../../core/remote-list';
import { manilaDate, statusTone } from '../../core/residents-api';
import { PageFrame } from '../page-frame';
import { BarangayUpdateForm } from './barangay-update-form';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';

const LIMIT = 20;
const DESC = 'Births, deaths and moves the barangays send. The registry changes only after the municipality approves them.';

/**
 * Residents › Barangay updates (Sakuna step 7, API builds): the updates the server lists for the person's barangays,
 * newest first, by kind and status; the top bar's barangay narrows it. People with Submit barangay updates send one here.
 */
@Component({
  selector: 'app-live-barangay-updates',
  imports: [PageFrame, RouterLink, ListState, CursorPager, BarangayUpdateForm],
  template: `
    <app-page-frame [tab]="tab" active="barangay-updates" title="Barangay updates" [desc]="desc" [live]="true"
      [action]="canSubmit() && !sending() ? 'Send an update' : ''" (act)="sending.set(true); notice.set('')" />
    @if (notice()) { <p class="notice ok" role="status">{{ notice() }}</p> }
    @if (sending()) { <app-barangay-update-form (sent)="sent($event)" (cancel)="sending.set(false)" /> }
    <div class="toolbar rise">
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Kind of update">
        <button type="button" class="filter" [class.on]="!kind()" [attr.aria-pressed]="!kind()" (click)="kind.set(null)">All{{ count('all') }}</button>
        @for (k of kinds; track k.key) {
          <button type="button" class="filter" [class.on]="kind() === k.key" [attr.aria-pressed]="kind() === k.key" (click)="kind.set(k.key)">{{ k.chip }}{{ count(k.key) }}</button>
        }
      </div>
      <label class="status">Status
        <select (change)="status.set($any($event.target).value || null)">
          <option value="" [selected]="!status()">All</option>
          @for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ s }}</option> }
        </select>
      </label>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="bu-h" [attr.aria-busy]="list.loading()">
      <h2 id="bu-h" class="sr-only">Barangay updates</h2>
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="updates" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <div class="scroll-x">
          <table style="min-width: 720px"><caption class="sr-only">Barangay updates</caption>
            <thead><tr><th>Update</th><th>Person</th><th>Barangay</th><th>Sent by</th><th>Date</th><th>Status</th></tr></thead>
            <tbody>
              @for (u of list.items(); track u.id) {
                <tr>
                  <td><a class="link" [routerLink]="['/residents/barangay-updates', u.id]">{{ label(u.kind) }}</a></td>
                  <td>{{ subject(u) }}</td>
                  <td>{{ u.barangay }}</td>
                  <td>{{ u.submitted_by_name }}</td>
                  <td>{{ date(u.event_on) }}</td>
                  <td><span class="pill" [class]="'pill tone-' + tone(u.status)">{{ u.status }}</span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="null" [size]="list.size" [busy]="list.loading()" label="Pages of updates" (prev)="list.prev()" (next)="list.next()" />
    </section>
  `,
  styles:
    LIST_STYLES +
    `
    .status { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .status select { min-height: var(--ctl-sm); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; padding: 0 var(--s-1); }
  `,
})
export class LiveBarangayUpdates {
  private readonly access = inject(AccessService);
  private readonly api = inject(BarangayUpdatesApi);
  private readonly ids = inject(BarangayIds);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = DESC;
  protected readonly kinds = UPDATE_KINDS;
  protected readonly statuses = UPDATE_STATUSES;
  readonly kind = signal<UpdateKind | null>(null);
  readonly status = signal<UpdateStatus | null>(null);
  readonly counts = signal<UpdateCounts | null>(null);
  readonly sending = signal(false);
  readonly notice = signal('');
  protected readonly canSubmit = computed(() => can(this.access.current(), 'residents', 'Barangay updates', 'Submit barangay updates'));

  readonly list = new RemoteList<BarangayUpdate>(async (cursor) => {
    const scope = this.access.scopeFilter();
    const barangay_id = scope === 'ALL' ? undefined : (await this.ids.byName()).get(scope);
    if (scope !== 'ALL' && !barangay_id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'That barangay is not on the server’s list.');
    const r = await this.api.list({
      status: this.status() ?? undefined,
      kind: this.kind() ?? undefined,
      barangay_id,
      cursor,
      limit: LIMIT,
    });
    this.counts.set(r.counts);
    return r;
  }, LIMIT);

  constructor() {
    effect(() => {
      this.kind();
      this.status();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.list.reload());
    });
  }

  protected count(k: keyof UpdateCounts): string {
    const c = this.counts();
    return c ? ' (' + c[k] + ')' : '';
  }
  protected readonly emptyText = computed(() =>
    this.kind() || this.status() || this.access.scopeFilter() !== 'ALL' ? 'No update matches these filters.' : 'No barangay updates yet.',
  );
  sent(u: BarangayUpdate) {
    this.sending.set(false);
    this.notice.set(kindLabel(u.kind) + ' sent for Brgy. ' + u.barangay + '. It is waiting for review.');
    void this.list.reload();
  }
  protected label = kindLabel;
  protected subject = subjectOf;
  protected tone = statusTone;
  protected date = manilaDate;
}

/** The sample build has no server, so there are no barangay updates to list; the page says so. */
@Component({
  selector: 'app-barangay-updates-sample',
  imports: [PageFrame],
  template: `
    <app-page-frame [tab]="tab" active="barangay-updates" title="Barangay updates" [desc]="desc" />
    <section class="card stack" style="gap: var(--s-2); max-width: 640px" aria-labelledby="bus-h">
      <h2 id="bus-h">Only in the live portal</h2>
      <p>Barangay updates are sent to and approved on the server. This sample version has none to show.</p>
    </section>
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); } p { margin: 0; font-size: var(--fs-md); }`,
})
export class BarangayUpdatesSample {
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = DESC;
}
