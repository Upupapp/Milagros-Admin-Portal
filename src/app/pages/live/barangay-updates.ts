import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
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
import { PageFrame } from '../page-frame';
import { LiveBarangayUpdatePage } from './barangay-update-page';
import { BarangayUpdateForm } from './barangay-update-form';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';
import { SPLIT_CSS, showPanel } from './split-css';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { barangayName } from '../../core/barangays';
import { toneOf } from '../../core/status';

const LIMIT = 20;
/** How many waiting updates the decision strip reads; the rest are behind "Show all pending". */
const WAITING_LIMIT = 50;
const DESC = 'Births, deaths and moves the barangays send.';

/** Each kind's mark (stroke paths on a 24 grid), in the list, the tiles and the strip. */
const KIND_ICON: Record<UpdateKind, string> = {
  born: 'M12 21s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 5.65-7 10-7 10z',
  died: 'M12 3v18M6 9h12',
  moved_in: 'M4 12h12M12 6l6 6-6 6',
  moved_out: 'M20 12H8M12 6l-6 6 6 6',
};

/**
 * Residents › Barangay updates (Sakuna step 7, API builds): the updates the server lists for the person's barangays,
 * newest first, by kind and status; the top bar's barangay narrows it. Whoever decides them sees what waits for them at
 * the top; the chosen update opens in the side panel with Approve and Reject. People with Submit barangay updates send
 * one from the banner.
 */
@Component({
  selector: 'app-live-barangay-updates',
  imports: [PageFrame, ListState, CursorPager, BarangayUpdateForm, LiveBarangayUpdatePage],
  template: `
    <app-page-frame [tab]="tab" active="barangay-updates" title="Barangay updates" [desc]="desc" [live]="true"
      [action]="canSubmit() && !sending() ? 'Send an update' : ''" (act)="sending.set(true); notice.set('')" />
    @if (notice()) { <p class="notice ok" role="status">{{ notice() }}</p> }
    @if (sending()) { <app-barangay-update-form (sent)="sent($event)" (cancel)="sending.set(false)" /> }

    @if (waiting().length) {
      <section class="waiting rise" aria-labelledby="bu-wait">
        <span class="wcount" aria-hidden="true">{{ waiting().length }}{{ waitingMore() ? '+' : '' }}</span>
        <h2 id="bu-wait">Waiting for your decision<span class="sr-only">: {{ waiting().length }}{{ waitingMore() ? ' or more' : '' }}</span></h2>
        <ul>
          @for (w of waiting().slice(0, 3); track w.id) {
            <li>
              <span class="wtext">{{ label(w.kind) }} · {{ subject(w) }} · Brgy. {{ w.barangay }} · {{ date(w.submitted_at) }}</span>
              <button type="button" class="btn small primary" [attr.aria-label]="'Decide ' + label(w.kind) + ' · ' + subject(w)" (click)="pick(w.id)">Decide</button>
            </li>
          }
        </ul>
        @if (waiting().length > 3 || waitingMore()) {
          <button type="button" class="filter" (click)="showPending()">Show all pending</button>
        }
      </section>
    }

    <div class="kinds rise" role="group" aria-label="Kind of update">
      @for (k of kinds; track k.key) {
        <button type="button" class="kind" [class]="'kind k-' + k.key" [class.on]="kind() === k.key" [attr.aria-pressed]="kind() === k.key" (click)="toggleKind(k.key)">
          <span class="kico" aria-hidden="true"><svg class="icon" width="16" height="16" viewBox="0 0 24 24"><path [attr.d]="icon(k.key)" /></svg></span>
          <b>{{ counts()?.[k.key] ?? '' }}</b>
          <span class="klabel">{{ k.chip }}</span>
        </button>
      }
    </div>

    <div class="split rise d2">
      <section class="split-list" aria-labelledby="bu-h" [attr.aria-busy]="list.loading()">
        <h2 id="bu-h" class="sr-only">Barangay updates</h2>
        <div class="seg" role="group" aria-label="Status">
          <button type="button" [class.on]="!status()" [attr.aria-pressed]="!status()" (click)="status.set(null)">All</button>
          @for (s of statuses; track s) {
            <button type="button" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button>
          }
        </div>
        <div class="lhead">
          @if (counts(); as c) { <span class="count">{{ shownCount(c) }} {{ shownCount(c) === 1 ? 'update' : 'updates' }}</span> }
          @if (kind()) { <button type="button" class="filter" (click)="kind.set(null)">All kinds</button> }
          <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="null" [size]="list.size" [busy]="list.loading()" label="Pages of updates" (prev)="list.prev()" (next)="list.next()" />
        </div>
        <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="updates" [empty]="emptyText()" (retry)="list.retry()" />
        @if (list.items().length) {
          <div class="timeline">
            @for (g of days(); track g.day) {
              <h3 class="day">{{ g.day }}</h3>
              <ul>
                @for (u of g.items; track u.id) {
                  <li>
                    <button type="button" class="row" [class.on]="selected() === u.id" [attr.aria-pressed]="selected() === u.id" (click)="pick(u.id)">
                      <span class="kico" [class]="'kico k-' + u.kind" aria-hidden="true"><svg class="icon" width="16" height="16" viewBox="0 0 24 24"><path [attr.d]="icon(u.kind)" /></svg></span>
                      <span class="rtext">
                        <span class="rtitle">{{ label(u.kind) }} · {{ subject(u) }}</span>
                        <span class="rsub">Brgy. {{ u.barangay }} · sent by {{ u.submitted_by_name }}</span>
                      </span>
                      <span class="pill" [class]="'pill tone-' + tone(u.status)">{{ u.status }}</span>
                    </button>
                  </li>
                }
              </ul>
            }
          </div>
        }
      </section>
      @if (selected(); as id) {
        <aside class="split-panel" #panel aria-label="The chosen update">
          <app-live-barangay-update [updateId]="id" [panel]="true" (decided)="decided()" />
        </aside>
      }
    </div>
  `,
  styles:
    LIST_STYLES +
    SPLIT_CSS +
    `
    :host { --tone: var(--brand); --soft: var(--brand-50); }
    h2, h3, ul, p { margin: 0; }
    /* Owner (11 Dec 2026): the status picker spreads its options evenly across the list's width. */
    .split-list > .seg { display: flex; } .split-list > .seg button { flex: 1; }
    .waiting { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid var(--gold-300); border-radius: var(--r-lg); background: var(--gold-50); color: var(--gold-800); }
    .waiting h2 { font-size: var(--fs-sm); font-weight: 600; }
    .wcount { display: flex; align-items: center; justify-content: center; min-width: var(--ctl-sm); height: var(--ctl-sm); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--gold); color: var(--white); font-size: var(--fs-sm); font-weight: 600; }
    .waiting ul { flex: 1 1 320px; display: flex; flex-direction: column; gap: var(--s-1); padding: 0; list-style: none; }
    .waiting li { display: flex; align-items: center; gap: var(--s-2); }
    .wtext { flex: 1; min-width: 0; font-size: var(--fs-xs); }
    .waiting .btn.small { min-height: var(--ctl-sm); }
    .kinds { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-3); }
    .kind { --tone: var(--brand); --soft: var(--brand-50); display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: inset 0 3px 0 var(--tone); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
    .kind:hover { border-color: var(--brand-200); }
    .kind.on { border-color: var(--brand); background: var(--brand-wash); }
    .kind .kico { background: var(--tone); color: var(--white); }
    .kind b { font-size: var(--fs-xl); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .klabel { font-size: var(--fs-xs); color: var(--muted); }
    .kico { flex: none; display: flex; align-items: center; justify-content: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); background: var(--soft); color: var(--tone); }
    .k-born { --tone: var(--green); --soft: var(--green-50); }
    .k-died { --tone: var(--slate); --soft: var(--slate-50); }
    .k-moved_in { --tone: var(--brand); --soft: var(--brand-50); }
    .k-moved_out { --tone: var(--gold-600); --soft: var(--gold-50); }
    .lhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .lhead app-cursor-pager { margin-left: auto; }
    .count { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .timeline { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); overflow: hidden; }
    .timeline ul { gap: 0; }
    .day { padding: var(--s-1) var(--s-3); background: var(--brand-wash); font-size: var(--fs-xs); font-weight: 500; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .row { display: flex; align-items: center; gap: var(--s-2); width: 100%; padding: var(--s-2) var(--s-3); border: 0; border-bottom: 1px solid var(--line); background: var(--white); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
    .row:hover { background: var(--brand-wash); }
    .row.on { background: var(--brand-wash); box-shadow: inset 3px 0 0 var(--brand); }
    .rtext { flex: 1; display: flex; flex-direction: column; min-width: 0; }
    .rtitle { font-size: var(--fs-sm); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rsub { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @media (max-width: 720px) { .kinds { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
})
export class LiveBarangayUpdates {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(BarangayUpdatesApi);
  private readonly ids = inject(BarangayIds);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = DESC;
  protected readonly kinds = UPDATE_KINDS;
  protected readonly statuses = UPDATE_STATUSES;
  readonly kind = signal<UpdateKind | null>(null);
  readonly status = signal<UpdateStatus | null>(null);
  readonly counts = signal<UpdateCounts | null>(null);
  readonly sending = signal(false);
  readonly notice = signal('');
  /** The update open in the side panel. */
  readonly selected = signal<string | null>(null);
  /** Pending updates the server says this person may decide (never their own). */
  readonly waiting = signal<BarangayUpdate[]>([]);
  readonly waitingMore = signal(false);
  protected readonly canSubmit = computed(() => can(this.access.current(), 'residents', 'Barangay updates', 'Submit barangay updates'));
  /** Births and deaths go to the Civil Registrar, moves to the MPDC head; the server names each update's decider. */
  protected readonly canDecide = computed(
    () =>
      can(this.access.current(), 'residents', 'Barangay updates', 'Approve births and deaths') ||
      can(this.access.current(), 'residents', 'Barangay updates', 'Approve moves'),
  );
  private waitSeq = 0;

  readonly list = new RemoteList<BarangayUpdate>(async (cursor) => {
    const barangay_id = await this.barangayId();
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
      untracked(() => {
        this.selected.set(null);
        void this.list.reload();
      });
    });
    effect(() => {
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.loadWaiting());
    });
    // The first update opens in the panel when the list loads.
    effect(() => {
      const items = this.list.items();
      untracked(() => {
        if (!this.selected() && items.length) this.selected.set(items[0].id);
      });
    });
  }

  /** The top bar's barangay as the server's id, or none for all of the person's barangays. */
  private async barangayId(): Promise<string | undefined> {
    const scope = this.access.scopeFilter();
    if (scope === 'ALL') return undefined;
    const id = (await this.ids.byName()).get(scope);
    if (!id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'That barangay is not on the server’s list.');
    return id;
  }

  /** The strip at the top: pending updates this person can approve or reject now, whatever the list below shows. */
  async loadWaiting() {
    const mine = ++this.waitSeq;
    if (!this.canDecide()) {
      this.waiting.set([]);
      this.waitingMore.set(false);
      return;
    }
    try {
      const r = await this.api.list({ status: 'Pending Review', barangay_id: await this.barangayId(), limit: WAITING_LIMIT });
      if (mine !== this.waitSeq) return;
      this.waiting.set(r.items.filter((u) => u.can_decide));
      this.waitingMore.set(!!r.next_cursor);
    } catch {
      // The list below shows its own error; the strip just stays away.
      if (mine === this.waitSeq) this.waiting.set([]);
    }
  }

  pick(id: string) {
    this.selected.set(id);
    showPanel(this.panel()?.nativeElement);
  }
  toggleKind(k: UpdateKind) {
    this.kind.set(this.kind() === k ? null : k);
  }
  showPending() {
    this.kind.set(null);
    this.status.set('Pending Review');
  }
  /** After Approve or Reject in the panel: the list and the strip read again; the panel keeps the update. */
  decided() {
    void this.list.retry();
    void this.loadWaiting();
  }

  /** The rows by the day they were sent (the list is newest first). */
  protected readonly days = computed(() => {
    const out: { day: string; items: BarangayUpdate[] }[] = [];
    for (const u of this.list.items()) {
      const day = fmtDate(u.submitted_at);
      const last = out[out.length - 1];
      if (last?.day === day) last.items.push(u);
      else out.push({ day, items: [u] });
    }
    return out;
  });
  protected shownCount(c: UpdateCounts): number {
    const k = this.kind();
    return k ? c[k] : c.all;
  }
  protected readonly emptyText = computed(() =>
    this.kind() || this.status() || this.access.scopeFilter() !== 'ALL' ? 'No update matches these filters.' : 'No barangay updates yet.',
  );
  sent(u: BarangayUpdate) {
    this.sending.set(false);
    this.notice.set(kindLabel(u.kind) + ' sent for ' + barangayName(u.barangay) + '. It is waiting for review.');
    this.toasts.success(kindLabel(u.kind) + ' sent for ' + barangayName(u.barangay) + '.');
    void this.list.reload();
    void this.loadWaiting();
  }
  protected icon = (k: UpdateKind) => KIND_ICON[k];
  protected label = kindLabel;
  protected subject = subjectOf;
  protected tone = toneOf;
  protected date = fmtDate;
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
