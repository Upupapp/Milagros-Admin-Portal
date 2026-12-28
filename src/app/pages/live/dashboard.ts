import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { AutoRefresh, LiveUpdates } from './live-refresh';
import { DashboardExtras, UrgentBanner, urgentView } from '../overview/urgent-banner';
import { NeedsAction, RequestCharts } from '../overview/dashboard-blocks';
import { DonutChart } from '../overview/charts';
import { waitDays } from '../../core/service-analytics-api';
import { Icon } from '../../core/ui';
import { KpiCard, KpiPart } from '../kpi-card';
import { DashboardHome } from './dashboard-home';
import { peso, num } from '../../core/money';
import { dateTime } from '../../core/dates';

export interface DashboardCard {
  tab: string;
  key: string;
  label: string;
  value: number;
  oldest_waiting_days?: number | null;
  oldest_waiting_hours?: number | null;
}
export interface DashboardSnapshot extends DashboardExtras {
  generated_at: string;
  figures: 'live';
  note: string;
  scope: string[] | null;
  cards: DashboardCard[];
  test_data?: boolean;
  test_data_reasons?: string[];
}
export function validDashboard(value: unknown): value is DashboardSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as DashboardSnapshot;
  return (
    v.figures === 'live' &&
    typeof v.generated_at === 'string' &&
    Number.isFinite(Date.parse(v.generated_at)) &&
    typeof v.note === 'string' &&
    (v.scope === null || (Array.isArray(v.scope) && v.scope.every((s) => typeof s === 'string'))) &&
    Array.isArray(v.cards) &&
    v.cards.every(
      (c) =>
        c &&
        typeof c.tab === 'string' &&
        typeof c.key === 'string' &&
        typeof c.label === 'string' &&
        typeof c.value === 'number' &&
        Number.isFinite(c.value),
    )
  );
}

@Component({
  selector: 'app-live-dashboard',
  imports: [
    PageFrame,
    RouterLink,
    NgTemplateOutlet,
    LiveUpdates,
    UrgentBanner,
    NeedsAction,
    RequestCharts,
    DonutChart,
    Icon,
    KpiCard,
    DashboardHome,
  ],
  template: `
    <!-- UX-10: a plain head; the urgent task is the page's first banner (Kim's Merged board). -->
    <app-page-frame [tab]="tab" active="overview" title="Dashboard" [live]="true" [plain]="true" [pill]="snapshot()?.test_data ? 'Test data' : ''" desc="" />
    <!-- Dashboard redesign DB-41, DB-42 (the Merged board): banner, quick actions, key figures, Needs action, then the charts. -->
    @if (!allowed() || denied()) {
      <p class="note warn" role="status">Your current access does not include this dashboard. No totals are displayed.</p>
    } @else {
      <!-- Quick actions C (owner, 11 Dec 2026): the quick actions are the banner's foot, a strip on the same green. -->
      <div class="bancard" [class.with-quick]="quick().length > 0">
        <app-urgent-banner [data]="snapshot()" [loading]="loading()" [error]="!!error()" [docked]="quick().length > 0 && bannerShown()" />
        @if (quick().length) {
          <nav class="quick" [class.solo]="!bannerShown()" aria-label="Quick actions"><span class="qlab" aria-hidden="true">Quick actions</span>@for (q of quick(); track q.path) { <a class="btn" [routerLink]="q.path"><app-icon [name]="q.icon" [size]="16" />{{ q.label }}</a> }</nav>
        }
      </div>
      @if (loading()) {
        <p role="status">Loading current totals…</p>
      } @else if (error()) {
        <p class="note bad" role="alert">{{ error() }}</p>
        <p class="wrap retry">No saved or sample totals are shown. <button type="button" class="btn small" (click)="refresh()">Try again</button></p>
      } @else if (snapshot(); as data) {
        <app-live-updates [fresh]="freshText()" [checkedAt]="null" [failing]="stale()" (seen)="markSeen()" />
        @if (kpis().length) {
          <!-- Option B (owner, 24 Nov 2026): the shared key-figure card at the height these cards had (no daily series here, so the chart is the empty line). -->
          <section class="kpis" [class.four]="kpis().length === 4" aria-label="Key figures">
            @for (k of kpis(); track k.label) {
              <app-kpi-card class="kpi" [label]="k.label" [icon]="k.icon" [tone]="k.tone" [value]="number(k.value)" [note]="k.sub"
                [delta]="k.rise > 0 ? { text: '+' + number(k.rise) + ' since you looked', tone: 'gold' } : null" [link]="k.link" [query]="k.query" [parts]="k.parts" [linkWords]="k.link ? k.open : ''" />
            }
          </section>
        }
        @if (access.scopeFilter() !== 'ALL') {
          <p class="note warn">Header barangay selection: {{ access.scopeFilter() }}. This selection does not filter the section totals shown here.</p>
        }
        <!-- Kim's Merged board order: Requests this week and Open work by section, then Needs action and Request pipeline. -->
        <div class="blocks">
          @if (hasRequests()) {
            <app-request-charts [alone]="!canQueue()"><ng-container ngProjectAs="[between]"><ng-container *ngTemplateOutlet="ow" /><ng-container *ngTemplateOutlet="na" /></ng-container></app-request-charts>
          } @else { <ng-container *ngTemplateOutlet="na" /><ng-container *ngTemplateOutlet="ow" /> }
        </div>
        <ng-template #na>@if (canQueue()) { <app-needs-action [class]="hasRequests() || openWork().length ? 'span-two' : 'span-full'" /> }</ng-template>
        <ng-template #ow>
          @if (openWork().length) {
            <!-- GF-04 (M-2): the board's donut. Dokyu requests, verifications and Tulong applications are three separate queues (no record is in two), so their total is honest. -->
            <section [class]="'card stack ow ' + (hasRequests() || canQueue() ? 'span-one' : 'span-full')" aria-labelledby="ow-h"><h2 id="ow-h">Open work by section</h2>
              <app-donut-chart name="Open work by section" unit="open items" [parts]="openWork()" [size]="180" /></section>
          }
        </ng-template>
        @if (!kpis().length && !canQueue() && !hasRequests() && !openWork().length) { <app-dashboard-home /> }
        <!-- Q-63 interim: the old per-section totals, folded at the bottom (UX-11). -->
        <details class="card all" aria-labelledby="totals-heading">
          <summary id="totals-heading">All current totals</summary>
          <p class="scope">{{ scopeLabel() }}</p>
          @if (!data.cards.length) {
            <p role="status">No totals are available for your assigned sections.</p>
          } @else {
            <div class="groups">
            @for (group of groups(); track group.key) {
              <section class="stack" [attr.aria-labelledby]="'totals-' + group.key">
                <h3 [id]="'totals-' + group.key">{{ group.label }}</h3>
                <div class="totals-grid">
                  @for (card of group.cards; track card.key) {
                    <div class="total"><dl><dt>{{ cardLabel(card) }}</dt><dd>{{ cardValue(card) }}</dd></dl>
                      @if (rise(card) > 0) { <span class="pill tone-gold rise">+{{ number(rise(card)) }} since you looked</span> }
                      @if (cardLink(card); as link) { <a class="link card-link" [routerLink]="link.commands">{{ link.label }}</a> }
                    </div>
                  }
                </div>
                @if (sectionLink(group.key); as link) { <a class="link section-link" [routerLink]="link.commands">{{ link.label }}</a> }
              </section>
            }
            </div>
          }
        </details>
      }
    }
    @if (canQueue() && (!allowed() || denied())) { <a class="btn queue-link" routerLink="/dashboard/my-work-queue">Open my work queue</a> }
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.bancard.with-quick{border-radius:var(--r-xl);box-shadow:var(--shadow-feature)}.quick{display:flex;flex-wrap:wrap;gap:var(--s-2);padding:var(--s-3) var(--s-7);border-top:1px solid var(--on-brand-line);border-radius:0 0 var(--r-xl) var(--r-xl);background:var(--brand-800)}.quick.solo{border-top:0;border-radius:var(--r-xl);background:var(--banner)}.quick .btn{border-color:var(--on-brand-line);background:var(--on-brand-soft);color:var(--white)}.quick .btn:hover{border-color:var(--white);background:var(--on-brand-chip);color:var(--white)}.quick .btn:focus-visible{outline:2px solid var(--white);outline-offset:2px}.kpis{--kpi-h:185.2px;--per:2;display:flex;flex-wrap:wrap;gap:var(--s-3)}.kpis>*{flex:1 1 calc((100% - var(--s-3)*(var(--per) - 1))/var(--per) - .5px);min-width:0}@media (min-width:768px){.kpis{--per:3}.kpis.four{--per:2}}@media (min-width:1280px){.kpis,.kpis.four{--per:6}}.quick{align-items:center}.qlab{font-size:var(--fs-xs);font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:var(--brand-100);margin-right:var(--s-2)}.blocks{display:grid;gap:var(--s-3);grid-template-columns:minmax(0,1fr)}@media (min-width:1000px){.blocks{grid-template-columns:repeat(6,minmax(0,1fr))}.blocks .span-two{grid-column:span 4}.blocks .span-one{grid-column:span 2}.blocks .span-full{grid-column:1/-1}}.all summary{display:list-item;line-height:var(--ctl);font-size:var(--fs-lg);font-weight:600;cursor:pointer}.all[open]{display:flex;flex-direction:column;gap:var(--s-2)}.retry{gap:var(--s-2);align-items:center}.ow{gap:var(--s-2)}@media (max-width:600px){.quick{display:grid;grid-template-columns:1fr 1fr;padding:var(--s-3) var(--s-4)}.quick .qlab{grid-column:1/-1}.quick .btn{justify-content:center;white-space:nowrap;font-size:var(--fs-sm);min-width:0}}.heading{justify-content:space-between;gap:var(--s-2)}.totals-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:var(--s-2);margin:0}.groups{display:flex;flex-wrap:wrap;gap:var(--s-3)}.groups>section{flex:1 1 max(20rem,calc(50% - var(--s-3)));min-width:0}@media (max-width:700px){.groups>section{flex-basis:100%}}.groups .totals-grid{flex:1 1 auto}.total{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--s-1) var(--s-3);padding:var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);min-width:0}.total dl{margin:0}dt{color:var(--slate);font-size:var(--fs-sm)}dd{margin:var(--s-2) 0 0;font-size:var(--fs-2xl);font-weight:600}.section-link,.queue-link{align-self:flex-start}.rise{margin-top:var(--s-1)}.card-link{display:inline-block;margin-top:var(--s-2);font-size:var(--fs-sm)}.section-link{margin-top:var(--s-2)}section.stack>h3{margin:var(--s-5) 0 var(--s-2);font-size:var(--fs-lg);font-weight:600;color:var(--brand-700)}section.stack>h3::after{content:'';display:block;width:28px;height:3px;margin-top:var(--s-1);border-radius:var(--r-pill);background:var(--gold)}@media (max-width:480px){.totals-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}p,dt,dd,a{overflow-wrap:anywhere}`,
  ],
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
    return scope === null
      ? 'Dashboard access scope: whole LGU'
      : scope?.length
        ? 'Dashboard access scope: ' + scope.join(', ')
        : 'Dashboard access scope: no barangays assigned';
  });
  readonly snapshotTime = computed(() => {
    const value = this.snapshot()?.generated_at;
    return value ? dateTime(value) : '';
  });
  readonly groups = computed(() => {
    const groups = new Map<string, { key: string; label: string; cards: DashboardCard[] }>();
    for (const card of this.snapshot()?.cards ?? []) {
      if (!groups.has(card.tab)) groups.set(card.tab, { key: card.tab, label: tabByKey(card.tab)?.label ?? card.tab, cards: [] });
      groups.get(card.tab)!.cards.push(card);
    }
    return [...groups.values()];
  });
  readonly number = (value: number) => num(value);
  /** Card values when the person last looked (a full refresh, or Mark as seen), by `tab:key`. */
  readonly seenValues = signal<Record<string, number>>({});
  /** When the last read finished, and whether the last quiet re-read failed (the totals shown are then older). */
  readonly checkedAt = signal<string | null>(null);
  readonly stale = signal(false);
  /** How much a card went up since the person last looked; 0 for a card that was not there then. */
  readonly rise = (card: DashboardCard) => {
    const before = this.seenValues()[card.tab + ':' + card.key];
    return before === undefined ? 0 : Math.max(0, card.value - before);
  };
  readonly freshText = computed(() => {
    const n = (this.snapshot()?.cards ?? []).filter((c) => this.rise(c) > 0).length;
    return n ? (n === 1 ? '1 total went up since you looked' : n + ' totals went up since you looked') : '';
  });
  private epoch = 0;
  private abort: AbortController | null = null;
  /** Quiet re-reads (interval and backoff in AUTO_REFRESH): the totals stay on screen and are swapped in whole. */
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
    // Coming back to the window re-reads quietly; it no longer blanks the page first.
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
    this.seenValues.set(valuesOf(this.snapshot()));
  }
  /** UX-03: the older-app cards say so, so "Active incidents" above never meets a different "Open incident reports". */
  cardLabel(card: DashboardCard): string {
    const own: Record<string, string> = {
      'sakuna:new_incidents': 'New reports (older app)',
      'sakuna:open_incidents': 'Open reports (older app)',
      'payments:paid_today_centavos': 'Collected today',
    };
    return own[card.tab + ':' + card.key] ?? card.label;
  }
  /** UX-11: money in pesos, never centavos. */
  cardValue(card: DashboardCard): string {
    return card.key.endsWith('_centavos') ? peso(card.value) : this.number(card.value);
  }
  /** Whether the urgent banner shows at all: without it the quick actions are a green strip of their own. */
  protected readonly bannerShown = computed(
    () => urgentView(this.snapshot(), this.access.current(), { loading: this.loading(), error: !!this.error() }).state !== 'hidden',
  );
  /** DB-42 quick actions, each only with its grant. */
  readonly quick = computed(() => {
    const me = this.access.current();
    return [
      canOpenSub(me, 'balita', 'balita-posts') && can(me, 'balita', 'Balita posts', 'Write')
        ? { label: 'Post Balita', path: '/balita/balita-posts', icon: 'news' }
        : null,
      canOpenSub(me, 'notifications', 'broadcasts') && can(me, 'notifications', 'Broadcasts', 'Send')
        ? { label: 'Send a broadcast', path: '/notifications/broadcasts', icon: 'send' }
        : null,
      canOpenSub(me, 'sakuna', 'advisories-and-alerts') && can(me, 'sakuna', 'Advisories & alerts', 'Edit advisory')
        ? { label: 'Send advisory', path: '/sakuna/advisories-and-alerts', icon: 'alert' }
        : null,
      // By the rule of that page and of the server (B7, 26 Dec 2026): Grant on Permissions, in one's own view. It went by
      // Grant on Admin users, so some pressed it to read "You can't create accounts", and others never saw it.
      canOpenSub(me, 'access', 'admin-users') && can(me, 'access', 'Permissions', 'Grant') && !this.access.viewingAs()
        ? { label: 'Create staff account', path: '/access/admin-users/create', icon: 'users' }
        : null,
    ].filter((q): q is { label: string; path: string; icon: string } => !!q);
  });
  private card(tab: string, key: string) {
    return this.snapshot()?.cards.find((c) => c.tab === tab && c.key === key) ?? null;
  }
  private link(tab: string, sub: string) {
    return canOpenSub(this.access.current(), tab, sub) ? '/' + tab + '/' + sub : null;
  }
  /** The Merged board's key figures, built only from cards the server sent (a missing card is no tile, never 0). */
  readonly kpis = computed(() => {
    const c = (t: string, k: string) => this.card(t, k);
    const oldest = (x: DashboardCard | null) =>
      x?.oldest_waiting_days === null || x?.oldest_waiting_days === undefined
        ? ''
        : 'Oldest waiting ' + waitDays(x.oldest_waiting_days, x.oldest_waiting_hours);
    // Open requests count from the day they were sent; the lists below count from the start of the present step.
    const filed = (x: DashboardCard | null) => (oldest(x) ? oldest(x).replace('Oldest waiting', 'Oldest sent') + ' ago' : '');
    // Kim's Merged board: each figure's tinted icon tile (decorative; the label carries the meaning).
    const LOOK: Record<string, [string, string]> = {
      'Registered residents': ['users', 'tone-brand-soft'],
      'Waiting for verification': ['check', 'tone-gold'],
      'Open requests': ['doc', 'tone-brand-soft'],
      'Open applications': ['heart', 'tone-brand-soft'],
      'Ready for pickup': ['box', 'tone-green'],
      'Active incidents': ['alert', 'tone-rose'],
    };
    const tile = (
      label: string,
      cards: (DashboardCard | null)[],
      sub: (cs: DashboardCard[]) => string,
      link: string | null,
      open: string,
    ) => {
      const cs = cards.filter((x): x is DashboardCard => !!x);
      return cs.length
        ? {
            label,
            icon: LOOK[label]?.[0] ?? 'dash',
            tone: LOOK[label]?.[1] ?? 'tone-brand-soft',
            value: cs.reduce((n, x) => n + x.value, 0),
            rise: cs.reduce((n, x) => n + this.rise(x), 0),
            sub: sub(cs),
            link,
            open,
            query: null as Record<string, string> | null,
            parts: [] as KpiPart[],
          }
        : null;
    };
    const dm = c('dokyu', 'mark_to_release'),
      tm = c('tulong', 'mark_to_release'),
      cmd = c('sakuna', 'command_active'),
      older = c('sakuna', 'open_incidents');
    // The figure counts Dokyu and Tulong together, and no list shows both: the card opens the list of the only one that has
    // some, and when both do, each part is its own link.
    const ready = { status: 'Mark to Release' };
    const dokyuList = this.link('dokyu', 'release-and-pickup')
      ? { link: this.link('dokyu', 'release-and-pickup'), query: null, words: 'Open Release & pickup' }
      : { link: this.link('dokyu', 'request-queue'), query: ready, words: 'Open request queue' };
    const tulongList = this.link('tulong', 'applications')
      ? { link: this.link('tulong', 'applications'), query: ready, words: 'Open applications' }
      : { link: this.link('tulong', 'payouts'), query: null, words: 'Open Payouts' };
    const dText = dm ? 'Dokyu ' + this.number(dm.value) : '',
      tText = tm ? 'Tulong ' + this.number(tm.value) : '';
    const both = !!dm?.value && !!tm?.value;
    const only = !dm || (!dm.value && !!tm?.value) ? tulongList : dokyuList;
    let pickup = tile(
      'Ready for pickup',
      [dm, tm],
      () => (both ? '' : [dText, tText].filter(Boolean).join(' · ')),
      both ? null : only.link,
      only.words,
    );
    if (pickup)
      pickup = {
        ...pickup,
        query: both ? null : only.query,
        parts: both
          ? [
              { text: dText, ...dokyuList },
              { text: tText, ...tulongList },
            ]
          : [],
      };
    // The server sends the command figure only to people who may see those incidents. Without it, a 0 from the older app
    // alone would say that nothing is open when the person just can't see it (dash-15), so the tile is left out.
    const leg = cmd || (older && older.value > 0) ? older : null;
    return [
      tile(
        'Registered residents',
        [c('residents', 'registered')],
        () => '',
        this.link('residents', 'resident-registry'),
        'Open resident registry',
      ),
      tile(
        'Waiting for verification',
        [c('residents', 'pending_verification')],
        (cs) => oldest(cs[0]),
        this.link('residents', 'verification-queue'),
        'Open verification queue',
      ),
      tile(
        'Open requests',
        [c('dokyu', 'open')],
        (cs) => ['Dokyu', filed(cs[0])].filter(Boolean).join(' · '),
        this.link('dokyu', 'request-queue'),
        'Open request queue',
      ),
      tile(
        'Open applications',
        [c('tulong', 'open')],
        (cs) => ['Tulong', filed(cs[0])].filter(Boolean).join(' · '),
        this.link('tulong', 'applications'),
        'Open applications',
      ),
      pickup,
      tile(
        'Active incidents',
        [cmd, leg],
        // UI review FE-07 (3 Dec 2026): "2 open now"; the older app is named only when it has open reports.
        (cs) =>
          this.number(cs.reduce((n, x) => n + x.value, 0)) +
          ' open now' +
          (leg && leg.value > 0 ? ' · ' + this.number(leg.value) + ' from the older app' : ''),
        this.link('sakuna', 'incident-reports') ?? this.link('sakuna', 'command-and-response'),
        'Open incident reports',
      ),
    ].filter((k): k is NonNullable<typeof k> => !!k);
  });
  readonly hasRequests = computed(
    () => canOpenSub(this.access.current(), 'dokyu', 'request-queue') || canOpenSub(this.access.current(), 'tulong', 'applications'),
  );
  /** Open work by section (GF-04, M-2): the board's three queues in its colours; a queue the person can't read is left out, never a 0. */
  readonly openWork = computed(() =>
    (
      [
        ['dokyu', 'open', 'Dokyu', 'var(--brand)'],
        ['residents', 'pending_verification', 'Verification', 'var(--slate)'],
        ['tulong', 'open', 'Tulong', 'var(--gold-600)'],
      ] as const
    ).flatMap(([t, k, label, tone]) => {
      const x = this.card(t, k);
      return x ? [{ key: t + k, label, value: x.value, tone }] : [];
    }),
  );
  /** A card with its own page: the Command & response cards open the command queue, for those who can open it. */
  cardLink(card: DashboardCard): { commands: string[]; label: string } | null {
    return card.tab === 'sakuna' && card.key.startsWith('command_') && canOpenSub(this.access.current(), 'sakuna', 'command-and-response')
      ? { commands: ['/sakuna/command-and-response/queue'], label: 'Open the incident queue' }
      : null;
  }
  sectionLink(tab: string): { commands: string[]; label: string } | null {
    const sections: Record<string, [string, string]> = {
      residents: ['resident-registry', 'Open resident registry'],
      dokyu: ['request-queue', 'Open Dokyu request queue'],
      tulong: ['applications', 'Open Tulong applications'],
      sakuna: ['incident-reports', 'Open incident reports'],
      payments: ['transactions', 'Open payment transactions'],
      support: ['problem-reports', 'Open problem reports'],
    };
    const section = sections[tab];
    return section && canOpenSub(this.access.current(), tab, section[0]) ? { commands: ['/', tab, section[0]], label: section[1] } : null;
  }
  private clear() {
    this.epoch++;
    this.abort?.abort();
    this.abort = null;
    this.snapshot.set(null);
    this.denied.set(false);
    this.error.set('');
    this.loading.set(false);
    this.stale.set(false);
    this.checkedAt.set(null);
  }
  async refresh() {
    this.clear();
    if (!this.allowed()) return;
    const epoch = this.epoch,
      owner = this.access.current(),
      actor = this.access.signedIn();
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const data = await this.api.get<unknown>('/staff/dashboard', { signal: abort.signal });
      if (!current()) return;
      if (!validDashboard(data)) throw new Error('Invalid dashboard response');
      this.snapshot.set(data);
      this.seenValues.set(valuesOf(data));
      this.checkedAt.set(new Date().toISOString());
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.denied.set(true);
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
  /**
   * One quiet re-read: nothing is cleared first, and a good reply replaces the totals in one go, keeping what the
   * person last looked at. Lost access clears everything, as `refresh` does. Any other failure keeps the totals with
   * a note and returns false, so the next try backs off. Skipped while a full refresh is loading or nothing is shown.
   */
  async poll(): Promise<boolean> {
    if (!this.allowed() || this.loading() || this.denied() || !this.snapshot()) return true;
    const epoch = this.epoch,
      owner = this.access.current(),
      actor = this.access.signedIn();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    try {
      const data = await this.api.get<unknown>('/staff/dashboard', { signal: abort.signal });
      if (!current()) return true;
      if (!validDashboard(data)) throw new Error('Invalid dashboard response');
      this.snapshot.set(data);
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

/** Card values by `tab:key`: the baseline for "since you looked". */
function valuesOf(data: DashboardSnapshot | null): Record<string, number> {
  return Object.fromEntries((data?.cards ?? []).map((c) => [c.tab + ':' + c.key, c.value]));
}
