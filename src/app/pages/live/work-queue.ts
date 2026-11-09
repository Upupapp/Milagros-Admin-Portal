import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { AutoRefresh, LiveUpdates, newSince } from './live-refresh';

export interface StaffWorkItem {
  kind: string; id: string; ref: string; title: string; who: string | null;
  barangay: string | null; status: string; since: string; action: string; link: string;
}
export interface StaffWorkQueue { total: number; counts: Record<string, number>; items: StaffWorkItem[] }

const COMMAND_INCIDENT = '/sakuna/command-and-response/incident';

/** Only destinations implemented in API mode. A server link is never an external URL. */
export function workDestination(item: StaffWorkItem): { commands: string[]; exact: boolean; query?: Record<string, string> } | null {
  if (!item.id) return null;
  if (item.kind === 'verification') return { commands: ['/residents/verification', item.id], exact: true };
  if (item.kind === 'dokyu' || item.kind === 'tulong') return { commands: ['/requests', item.kind, item.id], exact: true };
  if (item.kind === 'duplicate') return { commands: ['/residents/duplicate-accounts'], exact: true, query: { open: item.id } };
  // An app or staff incident under Command & response opens its own case. The server's link is used only when it is
  // exactly that in-app address; anything else is rebuilt from the case id.
  if (item.kind === 'command_incident') {
    const own = /^\/sakuna\/command-and-response\/incident\/([A-Za-z0-9-]+)$/.exec(item.link ?? '');
    return { commands: [COMMAND_INCIDENT, own ? own[1] : item.id], exact: true };
  }
  // An older-app incident report opens its own record page (Sakuna v2 §2), by id; the server's link is not followed.
  if (item.kind === 'incident' && /^[A-Za-z0-9-]+$/.test(item.id)) return { commands: ['/sakuna/incident-reports', item.id], exact: true };
  const sections: Record<string, string> = {
    incident: '/sakuna/incident-reports', problem_report: '/support/problem-reports', privacy_request: '/support/privacy-requests',
  };
  return sections[item.kind] ? { commands: [sections[item.kind]], exact: false } : null;
}

@Component({
  selector: 'app-live-work-queue', imports: [PageFrame, RouterLink, LiveUpdates],
  template: `
    <app-page-frame [tab]="tab" active="my-work-queue" title="My work queue" [live]="true"
      desc="Current work returned by the server for your assigned access. Open a record to review its latest state before acting." />
    <section class="card stack" aria-labelledby="work-heading" [attr.aria-busy]="loading()">
      <div class="wrap heading"><h2 id="work-heading">Waiting for action</h2>
        <button type="button" class="btn" (click)="refresh()" [disabled]="loading() || !allowed()">Refresh queue</button>
      </div>
      @if (allowed() && !denied() && result()) { <app-live-updates [fresh]="freshText()" [checkedAt]="checkedAt()" [failing]="stale()" (seen)="markSeen()" /> }
      @if (!allowed() || denied()) {
        <p class="note warn" role="status">Your current access does not include this queue. No records are displayed.</p>
      } @else if (loading()) {
        <p role="status">Loading current work…</p>
      } @else if (error()) {
        <p class="note bad" role="alert">{{ error() }}</p>
        <p>No saved queue is shown. Use Refresh queue to try again.</p>
      } @else if (result(); as queue) {
        <p class="muted" role="status">{{ queue.total }} waiting · {{ queue.items.length }} shown · oldest first. New work appears by itself while this page is open.</p>
        @if (!queue.items.length) {
          <p>Nothing is waiting on an action available to you.</p>
        } @else {
          <ul class="work-list">
            @for (item of queue.items; track item.kind + ':' + item.id) {
              <li class="work-item" [class.fresh]="isNew(item)">
                <div class="stack details"><strong>{{ item.title }}</strong>@if (isNew(item)) { <span class="pill tone-gold">New on your list</span> }<span>{{ item.ref }}</span>
                  @if (item.who) { <span>{{ item.who }}</span> }
                  <span class="muted">{{ item.barangay || 'No barangay supplied' }} · {{ item.status }}</span>
                  <span class="muted">Next action: {{ item.action }}. Availability is checked again when you open the record.</span>
                </div>
                @if (destination(item); as target) {
                  <a class="btn small" [routerLink]="target.commands" [queryParams]="target.query ?? null">{{ target.exact ? 'Open record' : 'Open section' }}<span class="sr-only">: {{ item.ref }}</span></a>
                } @else {
                  <span class="muted">Connected review is not available for this record type.</span>
                }
              </li>
            }
          </ul>
          @if (queue.total > queue.items.length) { <p>Showing the oldest {{ queue.items.length }} records. Complete or review these first, then refresh for the remaining work.</p> }
        }
      }
      <p class="muted">This queue does not approve, assign or change a record. Each destination checks your current permissions.</p>
    </section>
  `,
  styles: [`:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.heading{justify-content:space-between;gap:var(--s-2)}.work-list{list-style:none;padding:0;margin:0}.work-item{display:flex;align-items:center;justify-content:space-between;gap:var(--s-3);padding:var(--s-3) 0;border-bottom:1px solid var(--line);flex-wrap:wrap}.details{gap:var(--s-1);flex:1 1 240px;min-width:0}.details .pill{align-self:flex-start}p,span,strong{overflow-wrap:anywhere}`],
})
export class LiveWorkQueue {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('dashboard')!;
  readonly allowed = computed(() => !!this.access.signedIn() && canOpenSub(this.access.current(), 'dashboard', 'my-work-queue'));
  readonly loading = signal(false);
  readonly error = signal('');
  readonly denied = signal(false);
  readonly result = signal<StaffWorkQueue | null>(null);
  readonly destination = workDestination;
  /** What the person last looked at (a full refresh, or Mark as seen): the item keys, and the total then. */
  readonly seen = signal<{ keys: ReadonlySet<string>; total: number }>({ keys: new Set(), total: 0 });
  /** When the last read finished, and whether the last quiet re-read failed (the list shown is then older). */
  readonly checkedAt = signal<string | null>(null);
  readonly stale = signal(false);
  readonly isNew = (item: StaffWorkItem) => !this.seen().keys.has(workKey(item));
  /**
   * New since the person looked: the shown items that were not there then. The list holds the oldest 100, so new work
   * can be past the end; then the rise in the total counts too.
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
      this.access.current(); this.access.signedIn();
      const allowed = this.allowed();
      untracked(() => { this.clear(); if (allowed) void this.refresh(); });
    });
    // Coming back to the window re-reads quietly; it no longer blanks the list first.
    const focus = () => this.refresher.nudge();
    window.addEventListener('focus', focus);
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => { this.refresher.stop(); this.clear(); window.removeEventListener('focus', focus); });
  }
  markSeen() {
    const q = this.result();
    this.seen.set({ keys: new Set(q?.items.map(workKey) ?? []), total: q?.total ?? 0 });
  }
  private clear() {
    this.epoch++; this.abort?.abort(); this.abort = null;
    this.result.set(null); this.error.set(''); this.denied.set(false); this.loading.set(false);
    this.stale.set(false); this.checkedAt.set(null);
  }
  async refresh() {
    this.clear();
    if (!this.allowed()) return;
    const epoch = this.epoch;
    const owner = this.access.current();
    const actor = this.access.signedIn();
    const abort = this.abort = new AbortController();
    this.loading.set(true);
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const queue = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: 100 }, signal: abort.signal });
      if (current()) { this.result.set(queue); this.markSeen(); this.checkedAt.set(new Date().toISOString()); }
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.denied.set(true);
      else this.error.set(describeError(e));
    } finally { if (epoch === this.epoch) this.loading.set(false); }
  }
  /**
   * One quiet re-read: nothing is cleared first, and a good reply replaces the list in one go (rows are tracked by
   * kind and id, so the ones still waiting keep their place). Lost access clears everything, as `refresh` does. Any
   * other failure keeps the list with a note and returns false, so the next try backs off.
   */
  async poll(): Promise<boolean> {
    if (!this.allowed() || this.loading() || this.denied() || !this.result()) return true;
    const epoch = this.epoch, owner = this.access.current(), actor = this.access.signedIn();
    const abort = this.abort = new AbortController();
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const queue = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: 100 }, signal: abort.signal });
      if (!current()) return true;
      this.result.set(queue); this.stale.set(false); this.checkedAt.set(new Date().toISOString());
      return true;
    } catch (e) {
      if (!current() || abort.signal.aborted) return true;
      if (e instanceof ApiError && [401, 403].includes(e.status)) { this.clear(); this.denied.set(true); return true; }
      this.stale.set(true);
      return false;
    }
  }
}

const workKey = (item: StaffWorkItem) => item.kind + ':' + item.id;
