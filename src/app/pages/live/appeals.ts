import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { QueueRow, ResidentsApi } from '../../core/residents-api';
import { RequestRow, ServicesApi } from '../../core/services-api';
import { PageFrame } from '../page-frame';
import { LIST_STYLES, ListState } from './live-bits';
import { fmtDate } from '../../core/dates';
import { statusText, toneOf } from '../../core/status';

/** Rows read per list for the request part (the server filters by appeal since v1.1.2). */
const SCAN = 200;
/** Rejected verifications read for the two verification lanes. */
const VSCAN = 50;
/** Rows a lane shows before "Show all". */
const FEW = 5;

type Lane = 'requests' | 'rejected' | 'info';

/**
 * Residents › Verification › Rejected & appeals from the server (API mode), as three lanes side by side (residents redesign,
 * 24 Nov 2026): rejected Dokyu requests and Tulong applications with their appeals, rejected verifications, and
 * verifications where staff asked for more information. Each lane shows only when the person may open its source list.
 * Owner ruling (3 Oct 2026): a rejection can be appealed once, within 30 days, and reads Under Review while it waits.
 */
@Component({
  selector: 'app-live-appeals',
  imports: [PageFrame, RouterLink, ListState],
  template: `
    <app-page-frame [tab]="tab" active="rejected-and-appeals" title="Rejected & appeals" [desc]="desc" [live]="true">
      <!-- One bar (owner, 17 Dec 2026): Show is a dropdown on the tabs row, with the count. -->
      @if (kinds().length) {
        <div besideTabs class="vfields">
          <span class="muted"><span class="n">{{ itemCount() }}</span> {{ itemCount() === 1 ? 'item' : 'items' }}</span>
          <label class="vfield"><span>Show</span>
            <select aria-label="Show" (change)="show.set($any($event.target).value)">
              @for (s of shows; track s[0]) { <option [value]="s[0]" [selected]="show() === s[0]">{{ s[1] }}</option> }
            </select>
          </label>
        </div>
      }
    </app-page-frame>
    <div class="lanes rise d2">
      @if (kinds().length) {
        <section class="lane appeals" aria-labelledby="ap-h" [attr.aria-busy]="loading()">
          <header><h2 id="ap-h">{{ requestsTitle() }}</h2><span class="n">{{ rows().length }}</span></header>
          <p class="hint">{{ kindsWord() }} · one appeal per rejection, within 30 days</p>
          <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" what="rejected requests and applications" [empty]="show() === 'open' ? 'No appeal is waiting for a decision.' : 'No rejected requests, applications or appeals.'" (retry)="load()" />
          @if (rows().length) {
            <ul [attr.aria-label]="requestsTitle()">
              @for (r of shown('requests', rows()); track r.id) {
                <li class="row">
                  <div class="r1"><span class="who">{{ r.applicant_name }}</span><span [class]="'pill tone-' + tone(r.status)">{{ statusText(r.status) }}</span></div>
                  <span class="what">{{ r.reference_no }} · {{ r.type_name }} · Brgy. {{ r.barangay }}@if (r.appeal_state && r.appeal_state !== 'open') { · {{ appealLabel(r.appeal_state) }} }</span>
                  <div class="r3">
                    <span class="muted">Submitted {{ date(r.submitted_at) }}</span>
                    <a class="btn small" [class.primary]="decide(r)" [routerLink]="['/requests', r.kind, r.id]" [attr.aria-label]="(decide(r) ? 'Decide ' : 'Open ') + r.reference_no">{{ decide(r) ? 'Decide' : 'Open' }}</a>
                  </div>
                </li>
              }
            </ul>
          }
          @if (rows().length > few) {
            <button type="button" class="more" [attr.aria-expanded]="!!open()['requests']" (click)="toggle('requests')">{{ open()['requests'] ? 'Show fewer' : 'Show all ' + rows().length }}</button>
          }
          @if (capped()) { <p class="foot muted">Showing what was found in the latest {{ scan }} requests and the latest {{ scan }} applications.</p> }
        </section>
      }
      @if (canVerify()) {
        <section class="lane rejected" aria-labelledby="vr-h" [attr.aria-busy]="vLoading()">
          <header><h2 id="vr-h">Rejected verifications</h2><span class="n">{{ rejected().length }}</span></header>
          <p class="hint">They can send a new verification from the app</p>
          <app-list-state [loading]="vLoading()" [error]="vError()" [count]="rejected().length" what="rejected verifications" empty="No rejected verifications." (retry)="loadVerifications()" />
          @if (rejected().length) {
            <ul aria-label="Rejected verifications">
              @for (v of shown('rejected', rejected()); track v.id) {
                <li class="row">
                  <div class="r1"><span class="who">{{ v.name }}</span><span class="pill tone-rose">Rejected</span></div>
                  <span class="what">{{ v.rejection?.reason || 'No reason recorded' }} · Brgy. {{ v.barangay }}</span>
                  <div class="r3">
                    <span class="muted">Rejected {{ date(v.decided_at) }}</span>
                    <a class="btn small" [routerLink]="['/residents/verification', v.id]" [attr.aria-label]="'Open the verification of ' + v.name">Open</a>
                  </div>
                </li>
              }
            </ul>
          }
          @if (rejected().length > few) {
            <button type="button" class="more" [attr.aria-expanded]="!!open()['rejected']" (click)="toggle('rejected')">{{ open()['rejected'] ? 'Show fewer' : 'Show all ' + rejected().length }}</button>
          }
          @if (vCapped()) {
            <p class="foot muted">Showing the first {{ vscan }}. <a class="link" routerLink="/residents/verification-queue" [queryParams]="{ status: 'Rejected' }">See every rejected verification</a></p>
          }
        </section>
        <section class="lane info" aria-labelledby="vi-h" [attr.aria-busy]="vLoading()">
          <header><h2 id="vi-h">Information requested</h2><span class="n">{{ infoRequested().length }}</span></header>
          <p class="hint">Waiting for the resident to answer in the app</p>
          <app-list-state [loading]="vLoading()" [error]="vError()" [count]="infoRequested().length" what="information requests" empty="No resident has been asked for more information." (retry)="loadVerifications()" />
          @if (infoRequested().length) {
            <ul aria-label="Information requested">
              @for (v of shown('info', infoRequested()); track v.id) {
                <li class="row">
                  <div class="r1"><span class="who">{{ v.name }}</span><span [class]="'pill tone-' + vtone('Info requested')">Info requested</span></div>
                  <span class="what">{{ v.info_request?.reason }} · Brgy. {{ v.barangay }}</span>
                  <div class="r3">
                    <span class="muted">Asked {{ date(v.info_request?.requested_at || v.decided_at) }}</span>
                    <a class="btn small" [routerLink]="['/residents/verification', v.id]" [attr.aria-label]="'Open the verification of ' + v.name">Open</a>
                  </div>
                </li>
              }
            </ul>
          }
          @if (infoRequested().length > few) {
            <button type="button" class="more" [attr.aria-expanded]="!!open()['info']" (click)="toggle('info')">{{ open()['info'] ? 'Show fewer' : 'Show all ' + infoRequested().length }}</button>
          }
        </section>
      }
    </div>
  `,
  styles: [
    LIST_STYLES,
    `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .bar .n { color: var(--ink); font-weight: 500; }
    .seg { margin-left: auto; display: inline-flex; align-items: center; gap: var(--s-0); min-height: var(--ctl-sm); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--white); }
    .seg button { min-height: calc(var(--ctl-sm) - 2 * var(--s-0) - 2px); padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--slate); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
    .seg button:hover { color: var(--brand-700); }
    .seg button.on { background: var(--brand); color: var(--white); }
    /* Look check (25 Dec 2026): the cards of a row share one height, and one left alone in the last row takes all of it. */
    .lanes { display: flex; flex-wrap: wrap; gap: var(--s-3); }
    .lane { --edge: var(--line); flex: 1 1 280px; min-width: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: inset 0 3px 0 var(--edge), var(--shadow-sm); }
    .lane.appeals { --edge: var(--gold); } .lane.rejected { --edge: var(--rose); } .lane.info { --edge: var(--processing); }
    .lane header { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-3) var(--s-1); }
    .lane h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .lane header .n { margin-left: auto; padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-2xs); }
    .hint { margin: 0; padding: 0 var(--s-3) var(--s-2); border-bottom: 1px solid var(--line); color: var(--muted); font-size: var(--fs-2xs); }
    .lane app-list-state { display: block; padding: var(--s-3); } .lane app-list-state:empty { display: none; }
    .lane ul { list-style: none; margin: 0; padding: 0; }
    .row { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-bottom: 1px solid var(--slate-50); }
    .r1, .r3 { display: flex; align-items: center; gap: var(--s-2); }
    .who { flex: 1; min-width: 0; color: var(--ink); font-size: var(--fs-sm); font-weight: 500; }
    .what { color: var(--muted); font-size: var(--fs-2xs); }
    .r3 .btn { margin-left: auto; }
    .more { align-self: flex-start; min-height: var(--ctl-sm); margin: auto var(--s-2) var(--s-1); padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--brand-700); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
    .more:hover { background: var(--brand-50); }
    .foot { margin: 0; padding: var(--s-2) var(--s-3); }
    `,
  ],
})
export class LiveAppeals {
  protected readonly statusText = statusText;
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly residents = inject(ResidentsApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc =
    pageFor('residents', 'rejected-and-appeals')?.desc ?? 'Rejected requests and applications, appeals and rejected verifications.';
  protected readonly shows: [string, string][] = [
    ['open', 'Appeals waiting'],
    ['appeals', 'All appeals'],
    ['all', 'All rejected'],
  ];
  protected readonly show = signal('open');
  protected readonly scan = SCAN;
  protected readonly vscan = VSCAN;
  protected readonly few = FEW;
  protected readonly items = signal<RequestRow[]>([]);
  protected readonly capped = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly verifications = signal<QueueRow[]>([]);
  protected readonly vCapped = signal(false);
  protected readonly vLoading = signal(false);
  protected readonly vError = signal('');
  /** Lanes opened with "Show all". */
  protected readonly open = signal<Partial<Record<Lane, boolean>>>({});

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
      const page = await this.residents.queue({ status: 'Rejected', barangay: this.barangay(), limit: VSCAN });
      this.verifications.set(page.items);
      this.vCapped.set(!!page.next_cursor);
    } catch (e) {
      this.verifications.set([]);
      this.vCapped.set(false);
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
  /**
   * Each resident's current rejection only (E2E 10 Dec 2026): the server lists every Rejected attempt, so an old info
   * request stayed under "Waiting for the resident to answer" after a later attempt was approved. The account's status
   * follows its latest attempt (Approved, or Pending Review / Resubmitted while a newer one waits), so a row stays only
   * while the account reads Rejected, and only the resident's newest rejected attempt.
   */
  protected readonly latestRejections = computed(() => {
    const newest = new Map<string, QueueRow>();
    for (const v of this.verifications()) {
      // A server that marks attempts says outright when a later one exists (also after a later revocation).
      if (v.latest_attempt === false) continue;
      if (v.account_status && v.account_status !== 'Rejected') continue;
      const had = newest.get(v.resident_id);
      if (!had || v.attempt > had.attempt) newest.set(v.resident_id, v);
    }
    return this.verifications().filter((v) => newest.get(v.resident_id) === v);
  });
  /** The server keeps an info request as a Rejected verification with `info_request` set; it gets its own lane. */
  protected readonly rejected = computed(() => this.latestRejections().filter((v) => !v.info_request));
  protected readonly infoRequested = computed(() => this.latestRejections().filter((v) => !!v.info_request));
  protected readonly itemCount = computed(() => this.rows().length + (this.canVerify() ? this.latestRejections().length : 0));
  protected readonly requestsTitle = computed(() =>
    this.show() === 'open' ? 'Appeals waiting' : this.show() === 'appeals' ? 'All appeals' : 'Rejected requests and applications',
  );
  protected readonly kindsWord = computed(() =>
    this.kinds()
      .map((k) => (k === 'dokyu' ? 'Dokyu' : 'Tulong'))
      .join(' and '),
  );

  protected shown<T>(lane: Lane, list: T[]): T[] {
    return this.open()[lane] ? list : list.slice(0, FEW);
  }
  protected toggle(lane: Lane) {
    this.open.update((o) => ({ ...o, [lane]: !o[lane] }));
  }
  /** Decide is the main action on an appeal this person may decide (Approve on its item); everything else opens the request. */
  protected decide(r: RequestRow) {
    return r.appeal_state === 'open' && r.can_work && can(this.access.current(), r.kind, r.item, 'Approve');
  }
  protected date = fmtDate;
  protected tone = toneOf;
  protected vtone = toneOf;
  protected appealLabel(s: string) {
    return s === 'granted' ? 'appeal granted' : s === 'denied' ? 'appeal denied' : 'appeal ' + s;
  }
}
