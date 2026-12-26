import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { shownFrom } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { load, save } from '../../core/persist';
import { StaffNoticesApi } from '../../core/staff-notices-api';
import { StaffWorkItem, StaffWorkQueue, WORK_LIMIT, WorkCard, cardFromServer, staffTotal, workKey } from '../../core/work-items';
import { NoticeTabs, tabFromAddress } from '../notice-tabs';
import { PageFrame } from '../page-frame';
import { SystemNotices } from '../system-notices';
import { WorkBoard } from '../work-board';
import { Icon } from '../../core/ui';
import { AutoRefresh, LiveUpdates, newSince } from './live-refresh';

// The work model moved to core/work-items.ts so the bell and both builds share it; these stay importable from here.
export { phaseOf, workDestination } from '../../core/work-items';
export type { StaffWorkItem, StaffWorkQueue } from '../../core/work-items';

@Component({
  selector: 'app-live-work-queue',
  imports: [PageFrame, LiveUpdates, NoticeTabs, WorkBoard, SystemNotices, Icon, NgTemplateOutlet],
  template: `
    <app-page-frame [tab]="tab" active="my-work-queue" title="My work queue" [live]="true"
      desc="Records waiting for an action from you." />
    <app-notice-tabs [(tab)]="view" [waiting]="waiting()" [unread]="notices.summary()?.unread ?? 0">
      @if (view() === 'work') {
        @if (allowed() && !denied() && result()) { <app-live-updates [fresh]="freshText()" [checkedAt]="checkedAt()" [failing]="stale() && !error()" (seen)="markSeen()" /> }
        <!-- One row (owner, 17 Dec 2026): the tabs, then the board's search and filters, then Refresh. -->
        @if (board(); as b) { <ng-container [ngTemplateOutlet]="b.bar()" /> }
        <button type="button" class="rf" (click)="refresh()" [disabled]="loading() || !allowed()" title="Refresh queue"><app-icon name="rotate" [size]="14" /><span class="lbl">Refresh</span></button>
      }
    </app-notice-tabs>
    @if (view() === 'work') {
      <section id="np-work" role="tabpanel" aria-labelledby="nt-work" class="stack panel" [attr.aria-busy]="loading()">
        <h2 id="work-heading" class="sr-only">Waiting for action</h2>
        <!-- The count is on the tab; said once more for screen readers. -->
        @if (allowed() && !denied() && result(); as queue) { <p class="sr-only" role="status">{{ waiting() }} waiting</p> }
        @if (!allowed() || denied()) {
          <p class="note warn" role="status">Your current access does not include this queue. No records are displayed.</p>
        } @else if (loading() && !result()) {
          <p role="status">Loading current work…</p>
        } @else if (error()) {
          <p class="note bad" role="alert">{{ error() }}</p>
          @if (!result()) { <p>No saved queue is shown. Use Refresh queue to try again.</p> }
        }
        @if (result(); as queue) {
          @if (access.scopeFilter() !== 'ALL') {
            <p class="note warn">Header barangay selection: {{ access.scopeFilter() }}. This selection does not filter the records shown here.</p>
          }
          <!-- Owner (18 Dec 2026): the lanes, search and filters stay when nothing is waiting; each empty lane says so. -->
          @if (!queue.items.length) { <p class="sr-only">Nothing is waiting on an action available to you.</p> }
          @if (queue.total > queue.items.length) { <p class="note warn" role="status">Showing the oldest {{ queue.items.length }} of {{ queue.total }} records. The newest are not listed here: look for them on their own pages.</p> }
          <app-work-board [cards]="cards()" [isNew]="isNewCard" [lastVisit]="lastVisit()" [barOutside]="true" />
        }
      </section>
    } @else {
      <section id="np-system" role="tabpanel" aria-labelledby="nt-system" class="stack panel">
        <h2 class="sr-only">System notices</h2>
        <app-system-notices />
      </section>
    }
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.panel{gap:var(--s-3)}.rf{display:inline-flex;align-items:center;gap:var(--s-1);min-height:var(--ctl-sm);padding:0 var(--s-1);border:0;background:none;color:var(--brand-700);font:inherit;font-size:var(--fs-sm);font-weight:500;cursor:pointer}.rf:hover{text-decoration:underline}.rf:disabled{color:var(--muted);cursor:default;text-decoration:none}@media (max-width:600px){.rf{min-width:var(--ctl-sm);justify-content:center}.rf .lbl{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}}p,span,strong{overflow-wrap:anywhere}`,
  ],
})
export class LiveWorkQueue {
  /** The board below, whose filter bar sits on the tabs row. */
  protected readonly board = viewChild(WorkBoard);
  private readonly api = inject(ApiClient);
  protected readonly access = inject(AccessService);
  readonly tab = tabByKey('dashboard')!;
  readonly allowed = computed(() => !!this.access.signedIn() && canOpenSub(this.access.current(), 'dashboard', 'my-work-queue'));
  readonly loading = signal(false);
  readonly error = signal('');
  readonly denied = signal(false);
  readonly result = signal<StaffWorkQueue | null>(null);
  /** The records waiting for staff; one that waits for the resident is listed but not counted (dash-16). */
  readonly waiting = computed(() => {
    const q = this.result();
    return q ? staffTotal(q) : null;
  });
  readonly notices = inject(StaffNoticesApi);
  /** Which tab shows (`?tab=system` opens System notices). */
  readonly view = tabFromAddress();
  readonly cards = computed<WorkCard[]>(() => (this.result()?.items ?? []).map(cardFromServer));
  /** The records there at the last visit (per person, in this browser); null on a first visit. */
  readonly lastVisit = signal<ReadonlySet<string> | null>(null);
  private visited = false;
  /** What the person last looked at (a full refresh, or Mark as seen): the item keys, and the total then. */
  readonly seen = signal<{ keys: ReadonlySet<string>; total: number }>({ keys: new Set(), total: 0 });
  /** When the last read finished, and whether the last quiet re-read failed (the list shown is then older). */
  readonly checkedAt = signal<string | null>(null);
  readonly stale = signal(false);
  readonly isNew = (item: StaffWorkItem) => !this.seen().keys.has(workKey(item));
  readonly isNewCard = (c: WorkCard) => !this.seen().keys.has(c.key);
  /**
   * New since the person looked: the shown items that were not there then. The list holds the oldest 500 (WORK_LIMIT),
   * so new work can be past the end; then the rise in the total counts too.
   */
  readonly freshCount = computed(() => {
    const q = this.result();
    if (!q) return 0;
    const shown = newSince(this.seen().keys, q.items.map(workKey)).length;
    return q.total > q.items.length ? Math.max(shown, q.total - this.seen().total) : shown;
  });
  readonly freshText = computed(() => {
    const n = this.freshCount();
    return n ? n + ' new since you looked' : '';
  });
  private epoch = 0;
  private abort: AbortController | null = null;
  /** Quiet re-reads (interval and backoff in AUTO_REFRESH): the list stays on screen and rows keep their place. */
  private readonly refresher = new AutoRefresh(() => this.poll());
  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      const allowed = this.allowed();
      untracked(() => {
        this.clear();
        // Another person (or viewing as someone): their own last visit counts.
        this.visited = false;
        this.lastVisit.set(null);
        if (allowed) void this.refresh();
      });
    });
    // Coming back to the window re-reads quietly; it no longer blanks the list first.
    const focus = () => this.refresher.nudge();
    window.addEventListener('focus', focus);
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => {
      this.refresher.stop();
      this.clear();
      window.removeEventListener('focus', focus);
    });
  }
  markSeen() {
    const q = this.result();
    this.seen.set({ keys: new Set(q?.items.map(workKey) ?? []), total: q?.total ?? 0 });
  }
  /** Once per visit: keep what the last visit saw, and remember what this one sees. */
  private recordVisit(queue: StaffWorkQueue) {
    if (this.visited) return;
    this.visited = true;
    const name = 'work-visit.' + this.access.current().id;
    const before = load<string[] | null>(name, null);
    this.lastVisit.set(before ? new Set(before) : null);
    save(name, queue.items.map(workKey));
  }
  private clear() {
    this.epoch++;
    this.abort?.abort();
    this.abort = null;
    this.result.set(null);
    this.error.set('');
    this.denied.set(false);
    this.loading.set(false);
    this.stale.set(false);
    this.checkedAt.set(null);
  }
  /** P3-7 (26 Dec 2026): what was read before stays while it is read again and when that fails, with its time in the reason. */
  async refresh() {
    if (!this.allowed()) return this.clear();
    const epoch = ++this.epoch;
    this.abort?.abort();
    this.error.set('');
    this.denied.set(false);
    const owner = this.access.current();
    const actor = this.access.signedIn();
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const queue = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: WORK_LIMIT }, signal: abort.signal });
      if (current()) {
        this.result.set(queue);
        this.markSeen();
        this.stale.set(false);
        this.checkedAt.set(new Date().toISOString());
        this.recordVisit(queue);
      }
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        this.clear();
        this.denied.set(true);
      } else this.error.set(describeError(e) + shownFrom(this.checkedAt()));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
  /**
   * One quiet re-read: nothing is cleared first, and a good reply replaces the list in one go (rows are tracked by
   * kind and id, so the ones still waiting keep their place). Lost access clears everything, as `refresh` does. Any
   * other failure keeps the list with a note and returns false, so the next try backs off.
   */
  async poll(): Promise<boolean> {
    if (!this.allowed() || this.loading() || this.denied() || !this.result()) return true;
    const epoch = this.epoch,
      owner = this.access.current(),
      actor = this.access.signedIn();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const queue = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: WORK_LIMIT }, signal: abort.signal });
      if (!current()) return true;
      this.result.set(queue);
      this.stale.set(false);
      this.error.set('');
      this.checkedAt.set(new Date().toISOString());
      return true;
    } catch (e) {
      if (!current() || abort.signal.aborted) return true;
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        this.clear();
        this.denied.set(true);
        return true;
      }
      this.stale.set(true);
      return false;
    }
  }
}
