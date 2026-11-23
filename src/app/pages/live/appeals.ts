import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { QueueRow, ResidentsApi, manilaDate } from '../../core/residents-api';
import { RequestRow, ServicesApi, requestTone } from '../../core/services-api';
import { PageFrame } from '../page-frame';
import { LIST_STYLES, ListState } from './live-bits';

/** Rows read per list for the request part (the server filters by appeal since v1.1.2). */
const SCAN = 200;

/**
 * Residents › Rejected & appeals from the server (API mode): rejected Dokyu requests and Tulong applications with
 * their appeals, and rejected verifications. Each part shows only when the person may open its source list.
 */
@Component({
  selector: 'app-live-appeals',
  imports: [PageFrame, RouterLink, ListState],
  template: `
    <app-page-frame [tab]="tab" active="rejected-and-appeals" title="Rejected & appeals" [desc]="desc" [live]="true" />
    <div class="toolbar rise">
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Show">
        @for (s of shows; track s[0]) { <button type="button" class="filter" [class.on]="show() === s[0]" [attr.aria-pressed]="show() === s[0]" (click)="show.set(s[0])">{{ s[1] }}</button> }
      </div>
    </div>
    @if (kinds().length) {
      <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="ap-h" [attr.aria-busy]="loading()">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2 id="ap-h">Requests and applications</h2>
          <span class="muted">{{ rows().length }} shown</span>
        </div>
        <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" what="rejected requests" [empty]="show() === 'open' ? 'No appeal is waiting for a decision.' : 'No rejected requests or appeals.'" (retry)="load()" />
        @if (rows().length) {
          <div class="scroll-x"><table style="min-width: 720px"><caption class="sr-only">Requests and applications</caption>
            <thead><tr><th>Reference</th><th>Resident</th><th>Service</th><th>Barangay</th><th>Status</th><th>Appeal</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>@for (r of rows(); track r.id) {
              <tr>
                <td><a class="link" [routerLink]="['/requests', r.kind, r.id]">{{ r.reference_no }}</a></td>
                <td>{{ r.applicant_name }}</td><td>{{ r.type_name }}</td><td>{{ r.barangay }}</td>
                <td><span [class]="'pill tone-' + tone(r.status)">{{ r.status }}</span></td>
                <td>@if (r.appeal_state) { <span [class]="'pill tone-' + appealTone(r.appeal_state)">{{ appealLabel(r.appeal_state) }}</span> } @else { <span class="muted">None</span> }</td>
                <td style="text-align: right"><a class="btn small" [routerLink]="['/requests', r.kind, r.id]">{{ r.appeal_state === 'open' && r.can_work ? 'Decide' : 'Open' }}</a></td>
              </tr>
            }</tbody>
          </table></div>
        }
        @if (capped()) { <p class="muted">Showing what was found in the latest {{ scan }} requests of each kind.</p> }
      </section>
    }
    @if (canVerify()) {
      <section class="card stack rise d3" style="gap: var(--s-2)" aria-labelledby="vr-h" [attr.aria-busy]="vLoading()">
        <h2 id="vr-h">Rejected verifications</h2>
        <app-list-state [loading]="vLoading()" [error]="vError()" [count]="verifications().length" what="rejected verifications" empty="No rejected verifications." (retry)="loadVerifications()" />
        @if (verifications().length) {
          <div class="scroll-x"><table style="min-width: 640px"><caption class="sr-only">Rejected verifications</caption>
            <thead><tr><th>Resident</th><th>Barangay</th><th>Rejected</th><th>Reason</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>@for (v of verifications(); track v.id) {
              <tr><td>{{ v.name }}</td><td>{{ v.barangay }}</td><td>{{ date(v.decided_at) }}</td><td>{{ v.rejection?.reason || '—' }}</td>
                <td style="text-align: right"><a class="btn small" [routerLink]="['/residents/verification', v.id]">Open</a></td></tr>
            }</tbody>
          </table></div>
        }
      </section>
    }
  `,
  styles: LIST_STYLES,
})
export class LiveAppeals {
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly residents = inject(ResidentsApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = pageFor('residents', 'rejected-and-appeals')?.desc ?? 'Rejected requests, appeals and rejected verifications.';
  protected readonly shows: [string, string][] = [
    ['open', 'Appeals waiting'],
    ['appeals', 'All appeals'],
    ['all', 'All rejected'],
  ];
  protected readonly show = signal('open');
  protected readonly scan = SCAN;
  protected readonly items = signal<RequestRow[]>([]);
  protected readonly capped = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly verifications = signal<QueueRow[]>([]);
  protected readonly vLoading = signal(false);
  protected readonly vError = signal('');

  protected readonly kinds = computed(() => {
    const me = this.access.current();
    return [canOpenSub(me, 'dokyu', 'request-queue') ? 'dokyu' : '', canOpenSub(me, 'tulong', 'applications') ? 'tulong' : ''].filter(
      Boolean,
    );
  });
  protected readonly canVerify = computed(() => canOpenSub(this.access.current(), 'residents', 'verification-queue'));

  constructor() {
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.loadVerifications());
    });
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      this.show();
      untracked(() => void this.load());
    });
  }

  private barangay() {
    const f = this.access.scopeFilter();
    return f === 'ALL' ? undefined : f;
  }

  async load() {
    if (!this.kinds().length) return;
    this.loading.set(true);
    this.error.set('');
    try {
      const s = this.show();
      // Appeals waiting → appeal=open; All appeals → appeal=any; All rejected → rejected ones plus every appeal.
      const queries: Record<string, string | number | undefined>[] =
        s === 'open' ? [{ appeal: 'open' }] : s === 'appeals' ? [{ appeal: 'any' }] : [{ status: 'Rejected' }, { appeal: 'any' }];
      const pages = await Promise.all(
        this.kinds().flatMap((kind) => queries.map((q) => this.api.requests({ kind, ...q, barangay: this.barangay(), limit: SCAN }))),
      );
      this.capped.set(pages.some((p) => !!p.next_cursor));
      const seen = new Map<string, RequestRow>();
      for (const r of pages.flatMap((p) => p.items)) seen.set(r.id, r);
      this.items.set([...seen.values()]);
    } catch (e) {
      this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }

  async loadVerifications() {
    if (!this.canVerify()) return;
    this.vLoading.set(true);
    this.vError.set('');
    try {
      this.verifications.set((await this.residents.queue({ status: 'Rejected', barangay: this.barangay(), limit: 50 })).items);
    } catch (e) {
      this.verifications.set([]);
      this.vError.set(describeError(e));
    } finally {
      this.vLoading.set(false);
    }
  }

  protected readonly rows = computed(() => {
    const s = this.show();
    // The server already filtered; this only keeps the list right while a new filter loads.
    return this.items().filter((r) => (s === 'open' ? r.appeal_state === 'open' : s === 'appeals' ? !!r.appeal_state : true));
  });
  protected date = manilaDate;
  protected tone = requestTone;
  protected appealLabel(s: string) {
    return s === 'open' ? 'Waiting for a decision' : s === 'granted' ? 'Granted' : s === 'denied' ? 'Denied' : s;
  }
  protected appealTone(s: string) {
    return s === 'open' ? 'blue' : s === 'granted' ? 'green' : 'rose';
  }
}
