import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';

export interface DashboardCard { tab: string; key: string; label: string; value: number }
export interface DashboardSnapshot { generated_at: string; figures: 'live'; note: string; scope: string[] | null; cards: DashboardCard[] }
export function validDashboard(value: unknown): value is DashboardSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as DashboardSnapshot;
  return v.figures === 'live' && typeof v.generated_at === 'string' && Number.isFinite(Date.parse(v.generated_at))
    && typeof v.note === 'string' && (v.scope === null || Array.isArray(v.scope) && v.scope.every(s => typeof s === 'string'))
    && Array.isArray(v.cards) && v.cards.every(c => c && typeof c.tab === 'string' && typeof c.key === 'string'
      && typeof c.label === 'string' && typeof c.value === 'number' && Number.isFinite(c.value));
}

@Component({
  selector: 'app-live-dashboard', imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="overview" title="Dashboard" [live]="true"
      desc="Current totals from the connected backend, limited to your assigned access." />
    <section class="card stack" aria-labelledby="totals-heading" [attr.aria-busy]="loading()">
      <div class="wrap heading"><h2 id="totals-heading">Current totals</h2>
        <button type="button" class="btn" (click)="refresh()" [disabled]="loading() || !allowed()">Refresh totals</button>
      </div>
      @if (!allowed() || denied()) {
        <p class="note warn" role="status">Your current access does not include this dashboard. No totals are displayed.</p>
      } @else if (loading()) {
        <p role="status">Loading current totals…</p>
      } @else if (error()) {
        <p class="note bad" role="alert">{{ error() }}</p>
        <p>No saved or sample totals are shown. Use Refresh totals to try again.</p>
      } @else if (snapshot(); as data) {
        <p class="scope">{{ scopeLabel() }}</p>
        <p class="muted">Each section follows its own assigned access and may cover different barangays.</p>
        <p class="muted">Snapshot: <time [attr.datetime]="data.generated_at">{{ snapshotTime() }}</time> · Philippine time. Refresh after records change.</p>
        @if (access.scopeFilter() !== 'ALL') {
          <p class="note warn">Header barangay selection: {{ access.scopeFilter() }}. This selection does not filter the section totals shown here.</p>
        }
        @if (!data.cards.length) {
          <p role="status">No totals are available for your assigned sections.</p>
        } @else {
          @for (group of groups(); track group.key) {
            <section class="stack" [attr.aria-labelledby]="'totals-' + group.key">
              <h3 [id]="'totals-' + group.key">{{ group.label }}</h3>
              <dl class="totals-grid">
                @for (card of group.cards; track card.key) {
                  <div class="total"><dt>{{ card.label }}</dt><dd>{{ number(card.value) }}</dd>
                    @if (cardLink(card); as link) { <a class="link card-link" [routerLink]="link.commands">{{ link.label }}</a> }
                  </div>
                }
              </dl>
              @if (sectionLink(group.key); as link) { <a class="link section-link" [routerLink]="link.commands">{{ link.label }}</a> }
            </section>
          }
        }
        <p class="muted">Each card counts its own category; categories may overlap.</p>
      }
    </section>
    @if (canQueue()) { <a class="btn queue-link" routerLink="/dashboard/my-work-queue">Open my work queue</a> }
  `,
  styles: [`:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.heading{justify-content:space-between;gap:var(--s-2)}.totals-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:var(--s-2);margin:0}.total{padding:var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);min-width:0}dt{color:var(--slate);font-size:var(--fs-sm)}dd{margin:var(--s-2) 0 0;font-size:var(--fs-2xl);font-weight:600}.section-link,.queue-link{align-self:flex-start}.card-link{display:inline-block;margin-top:var(--s-2);font-size:var(--fs-sm)}.section-link{margin-top:var(--s-2)}section.stack>h3{margin:var(--s-5) 0 var(--s-2);font-size:var(--fs-lg);font-weight:600;color:var(--brand-700)}section.stack>h3::after{content:'';display:block;width:28px;height:3px;margin-top:var(--s-1);border-radius:var(--r-pill);background:var(--gold)}@media (max-width:480px){.totals-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}p,dt,dd,a{overflow-wrap:anywhere}`],
})
export class LiveDashboard {
  private readonly api = inject(ApiClient);
  readonly access = inject(AccessService);
  readonly tab = tabByKey('dashboard')!;
  readonly allowed = computed(() => !!this.access.signedIn() && canOpenSub(this.access.current(), 'dashboard', 'overview'));
  readonly canQueue = computed(() => !!this.access.signedIn() && canOpenSub(this.access.current(), 'dashboard', 'my-work-queue'));
  readonly loading = signal(false);
  readonly denied = signal(false);
  readonly error = signal('');
  readonly snapshot = signal<DashboardSnapshot | null>(null);
  readonly scopeLabel = computed(() => {
    const scope = this.snapshot()?.scope;
    return scope === null ? 'Dashboard access scope: whole LGU' : scope?.length ? 'Dashboard access scope: ' + scope.join(', ') : 'Dashboard access scope: no barangays assigned';
  });
  readonly snapshotTime = computed(() => {
    const value = this.snapshot()?.generated_at;
    return value ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Manila' }).format(new Date(value)) : '';
  });
  readonly groups = computed(() => {
    const groups = new Map<string, { key: string; label: string; cards: DashboardCard[] }>();
    for (const card of this.snapshot()?.cards ?? []) {
      if (!groups.has(card.tab)) groups.set(card.tab, { key: card.tab, label: tabByKey(card.tab)?.label ?? card.tab, cards: [] });
      groups.get(card.tab)!.cards.push(card);
    }
    return [...groups.values()];
  });
  readonly number = (value: number) => value.toLocaleString('en-PH');
  private epoch = 0;
  private abort: AbortController | null = null;
  constructor() {
    effect(() => {
      this.access.current(); this.access.signedIn(); const allowed = this.allowed();
      untracked(() => { this.clear(); if (allowed) void this.refresh(); });
    });
    const focus = () => { if (this.allowed()) void this.refresh(); };
    window.addEventListener('focus', focus);
    inject(DestroyRef).onDestroy(() => { this.clear(); window.removeEventListener('focus', focus); });
  }
  /** A card with its own page: the Command & response cards open the command queue, for those who can open it. */
  cardLink(card: DashboardCard): { commands: string[]; label: string } | null {
    return card.tab === 'sakuna' && card.key.startsWith('command_') && canOpenSub(this.access.current(), 'sakuna', 'command-and-response')
      ? { commands: ['/sakuna/command-and-response/queue'], label: 'Open command queue' } : null;
  }
  sectionLink(tab: string): { commands: string[]; label: string } | null {
    const sections: Record<string, [string, string]> = {
      residents: ['resident-registry', 'Open resident registry'], dokyu: ['request-queue', 'Open Dokyu request queue'],
      tulong: ['applications', 'Open Tulong applications'], sakuna: ['incident-reports', 'Open incident reports'],
      payments: ['transactions', 'Open payment transactions'], support: ['problem-reports', 'Open problem reports'],
    };
    const section = sections[tab];
    return section && canOpenSub(this.access.current(), tab, section[0]) ? { commands: ['/', tab, section[0]], label: section[1] } : null;
  }
  private clear() {
    this.epoch++; this.abort?.abort(); this.abort = null;
    this.snapshot.set(null); this.denied.set(false); this.error.set(''); this.loading.set(false);
  }
  async refresh() {
    this.clear(); if (!this.allowed()) return;
    const epoch = this.epoch, owner = this.access.current(), actor = this.access.signedIn();
    const abort = this.abort = new AbortController(); this.loading.set(true);
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const data = await this.api.get<unknown>('/staff/dashboard', { signal: abort.signal });
      if (!current()) return;
      if (!validDashboard(data)) throw new Error('Invalid dashboard response');
      this.snapshot.set(data);
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.denied.set(true);
      else this.error.set(describeError(e));
    } finally { if (epoch === this.epoch) this.loading.set(false); }
  }
}
