import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { AutoRefresh, LiveUpdates, newSince } from './live-refresh';

export interface StaffWorkItem {
  kind: string;
  id: string;
  ref: string;
  title: string;
  who: string | null;
  barangay: string | null;
  status: string;
  since: string;
  action: string;
  link: string;
}
export interface StaffWorkQueue {
  total: number;
  counts: Record<string, number>;
  items: StaffWorkItem[];
}

const COMMAND_INCIDENT = '/sakuna/command-and-response/incident';

/** The phases of My work queue, in the order work moves through them (Kim, 25 Nov 2026). */
const PHASES = [
  { key: 'check', label: 'To check', hint: 'New: verify the details and documents first.', edge: 'var(--gold)' },
  { key: 'decide', label: 'To approve', hint: 'Checked: waiting for a decision.', edge: 'var(--processing)' },
  { key: 'work', label: 'In progress', hint: 'Approved or accepted: being processed or responded to.', edge: 'var(--brand)' },
  { key: 'release', label: 'Ready to release', hint: 'Done: hand over to the resident.', edge: 'var(--brand-800)' },
  { key: 'other', label: 'Other', hint: 'Waiting on another kind of action.', edge: 'var(--slate)' },
];
/** The next action decides the phase. */
export function phaseOf(action: string): string {
  const a = action.toLowerCase();
  if (a === 'verify') return 'check';
  if (a === 'approve') return 'decide';
  if (['process', 'dispatch', 'respond', 'reply', 'resolve'].includes(a)) return 'work';
  if (a === 'release') return 'release';
  return 'other';
}
const KIND_LABEL: Record<string, string> = {
  verification: 'Verification',
  duplicate: 'Possible duplicate',
  dokyu: 'Dokyu',
  tulong: 'Tulong',
  incident: 'Sakuna',
  command_incident: 'Sakuna',
  problem_report: 'Support',
  privacy_request: 'Privacy request',
};
function waitedFor(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(min)) return '';
  if (min < 60) return min < 1 ? 'just now' : min + ' min waiting';
  const h = Math.round(min / 60);
  return h < 24 ? h + ' h waiting' : Math.round(h / 24) + ' d waiting';
}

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
    incident: '/sakuna/incident-reports',
    problem_report: '/support/problem-reports',
    privacy_request: '/support/privacy-requests',
  };
  return sections[item.kind] ? { commands: [sections[item.kind]], exact: false } : null;
}

@Component({
  selector: 'app-live-work-queue',
  imports: [PageFrame, RouterLink, LiveUpdates],
  template: `
    <app-page-frame [tab]="tab" active="my-work-queue" title="My work queue" [live]="true"
      desc="Records waiting for an action from you, by phase, oldest first." />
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
        <p class="muted" role="status">{{ queue.total }} waiting</p>
        @if (!queue.items.length) {
          <p>Nothing is waiting on an action available to you.</p>
        } @else {
          <div class="lanes">
            @for (lane of lanes(); track lane.key) {
              <section class="lane" [style.--edge]="lane.edge" [attr.aria-labelledby]="'wq-' + lane.key">
                <header><h3 [id]="'wq-' + lane.key">{{ lane.label }}</h3><span class="n">{{ lane.items.length }}</span></header>
                @if (!lane.items.length) { <p class="empty">Nothing here.</p> }
                <ul>
                  @for (item of shown(lane); track item.kind + ':' + item.id) {
                    <li class="card-item" [class.fresh]="isNew(item)">
                      <div class="top"><span class="kind">{{ kindLabel(item.kind) }}</span><span class="age">{{ waited(item.since) }}</span>@if (isNew(item)) { <span class="pill tone-gold">New</span> }</div>
                      <strong>{{ item.title }}</strong>
                      <span class="ref">{{ item.ref }}@if (item.who) { · {{ item.who }} }</span>
                      <span class="muted">{{ item.barangay || 'No barangay supplied' }} · {{ item.status }}</span>
                      <div class="foot"><span class="next">Next: {{ item.action }}</span>
                        @if (destination(item); as target) {
                          <a class="btn small" [routerLink]="target.commands" [queryParams]="target.query ?? null">{{ target.exact ? 'Open record' : 'Open section' }}<span class="sr-only">: {{ item.ref }}</span></a>
                        } @else { <span class="muted">Can't be opened here yet.</span> }
                      </div>
                    </li>
                  }
                </ul>
                @if (lane.items.length > few) { <button type="button" class="more" (click)="toggleLane(lane.key)">{{ opened()[lane.key] ? 'Show fewer' : 'Show all ' + lane.items.length }}</button> }
              </section>
            }
          </div>
          @if (queue.total > queue.items.length) { <p>Showing the oldest {{ queue.items.length }} records. Complete or review these first, then refresh for the remaining work.</p> }
        }
      }
    </section>
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.heading{justify-content:space-between;gap:var(--s-2)}.lanes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:var(--s-3);align-items:start}.lane{--edge:var(--line);display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--white);box-shadow:inset 0 3px 0 var(--edge),var(--shadow-sm)}.lane header{display:flex;align-items:center;gap:var(--s-2);padding:var(--s-3)}.lane h3{margin:0;font-size:var(--fs-md);font-weight:600}.lane .n{margin-left:auto;padding:0 var(--s-2);border-radius:var(--r-pill);background:var(--slate-50);color:var(--slate);font-size:var(--fs-xs)}.empty{margin:0;padding:var(--s-2) var(--s-3) var(--s-3);color:var(--muted)}.lane ul{list-style:none;margin:0;padding:0 var(--s-2) var(--s-2);display:flex;flex-direction:column;gap:var(--s-2)}.card-item{display:flex;flex-direction:column;gap:var(--s-1);padding:var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--white)}.card-item.fresh{background:var(--brand-wash)}.top{display:flex;align-items:center;gap:var(--s-2);font-size:var(--fs-xs)}.kind{font-weight:600;color:var(--brand-700)}.age{color:var(--muted)}.top .pill{margin-left:auto}.ref{font-size:var(--fs-sm)}.foot{display:flex;align-items:center;justify-content:space-between;gap:var(--s-2);margin-top:var(--s-1);flex-wrap:wrap}.next{font-size:var(--fs-xs);color:var(--muted)}.more{border:0;background:none;color:var(--brand-700);font:inherit;font-weight:600;padding:var(--s-2) var(--s-3) var(--s-3);text-align:left;cursor:pointer}p,span,strong{overflow-wrap:anywhere}`,
  ],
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
  /** Cards a lane shows before "Show all". */
  readonly few = 5;
  readonly opened = signal<Record<string, boolean>>({});
  /** The queue divided by phase: the next action decides the lane; "Other" shows only when something is in it. */
  readonly lanes = computed(() => {
    const items = this.result()?.items ?? [];
    return PHASES.map((p) => ({ ...p, items: items.filter((i) => phaseOf(i.action) === p.key) })).filter(
      (l) => l.key !== 'other' || l.items.length,
    );
  });
  shown(lane: { key: string; items: StaffWorkItem[] }) {
    return this.opened()[lane.key] ? lane.items : lane.items.slice(0, this.few);
  }
  toggleLane(key: string) {
    this.opened.update((o) => ({ ...o, [key]: !o[key] }));
  }
  readonly kindLabel = (k: string) => KIND_LABEL[k] ?? 'Work';
  readonly waited = waitedFor;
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
      this.access.current();
      this.access.signedIn();
      const allowed = this.allowed();
      untracked(() => {
        this.clear();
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
  async refresh() {
    this.clear();
    if (!this.allowed()) return;
    const epoch = this.epoch;
    const owner = this.access.current();
    const actor = this.access.signedIn();
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const queue = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: 100 }, signal: abort.signal });
      if (current()) {
        this.result.set(queue);
        this.markSeen();
        this.checkedAt.set(new Date().toISOString());
      }
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.denied.set(true);
      else this.error.set(describeError(e));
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
      const queue = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: 100 }, signal: abort.signal });
      if (!current()) return true;
      this.result.set(queue);
      this.stale.set(false);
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

const workKey = (item: StaffWorkItem) => item.kind + ':' + item.id;
