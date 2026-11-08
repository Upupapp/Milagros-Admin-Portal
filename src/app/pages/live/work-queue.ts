import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';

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
  // Older incident reports have no connected record page yet, so they open their list.
  const sections: Record<string, string> = {
    incident: '/sakuna/incident-reports', problem_report: '/support/problem-reports', privacy_request: '/support/privacy-requests',
  };
  return sections[item.kind] ? { commands: [sections[item.kind]], exact: false } : null;
}

@Component({
  selector: 'app-live-work-queue', imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="my-work-queue" title="My work queue" [live]="true"
      desc="Current work returned by the server for your assigned access. Open a record to review its latest state before acting." />
    <section class="card stack" aria-labelledby="work-heading" [attr.aria-busy]="loading()">
      <div class="wrap heading"><h2 id="work-heading">Waiting for action</h2>
        <button type="button" class="btn" (click)="refresh()" [disabled]="loading() || !allowed()">Refresh queue</button>
      </div>
      @if (!allowed() || denied()) {
        <p class="note warn" role="status">Your current access does not include this queue. No records are displayed.</p>
      } @else if (loading()) {
        <p role="status">Loading current work…</p>
      } @else if (error()) {
        <p class="note bad" role="alert">{{ error() }}</p>
        <p>No saved queue is shown. Use Refresh queue to try again.</p>
      } @else if (result(); as queue) {
        <p class="muted" role="status">{{ queue.total }} waiting · {{ queue.items.length }} shown · oldest first. Refresh after completing work.</p>
        @if (!queue.items.length) {
          <p>Nothing is waiting on an action available to you.</p>
        } @else {
          <ul class="work-list">
            @for (item of queue.items; track item.kind + ':' + item.id) {
              <li class="work-item">
                <div class="stack details"><strong>{{ item.title }}</strong><span>{{ item.ref }}</span>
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
  styles: [`:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.heading{justify-content:space-between;gap:var(--s-2)}.work-list{list-style:none;padding:0;margin:0}.work-item{display:flex;align-items:center;justify-content:space-between;gap:var(--s-3);padding:var(--s-3) 0;border-bottom:1px solid var(--line);flex-wrap:wrap}.details{gap:var(--s-1);flex:1 1 240px;min-width:0}p,span,strong{overflow-wrap:anywhere}`],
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
  private epoch = 0;
  private abort: AbortController | null = null;
  constructor() {
    effect(() => {
      this.access.current(); this.access.signedIn();
      const allowed = this.allowed();
      untracked(() => { this.clear(); if (allowed) void this.refresh(); });
    });
    const focus = () => { if (this.allowed()) void this.refresh(); };
    window.addEventListener('focus', focus);
    inject(DestroyRef).onDestroy(() => { this.clear(); window.removeEventListener('focus', focus); });
  }
  private clear() {
    this.epoch++; this.abort?.abort(); this.abort = null;
    this.result.set(null); this.error.set(''); this.denied.set(false); this.loading.set(false);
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
      if (current()) this.result.set(queue);
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.denied.set(true);
      else this.error.set(describeError(e));
    } finally { if (epoch === this.epoch) this.loading.set(false); }
  }
}
