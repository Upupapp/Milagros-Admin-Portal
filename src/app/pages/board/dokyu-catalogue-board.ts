import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { switchedOff } from '../../core/dokyu-scope';
import { tabByKey } from '../../core/nav';
import { CatalogItem, ServiceRow, ServicesApi, isConflict, sampleOnce } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { ConfirmDialog, ListState } from '../live/live-bits';
import { publishProblem } from '../live/service-page';
import { SERVICE_STATUS } from '../live/services-catalogue';
import { BannerFigure, PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';

/** A row of `GET /staff/services`; the server also sends the row's `version` (sent back with a pause or resume). */
type Row = ServiceRow & { version?: number };
/** The public catalogue's copy of a published or paused service (what residents see). */
type Public = CatalogItem & {
  description?: string;
  office?: string;
  handledBy?: 'barangay' | 'lgu';
  payment?: { required: boolean; amount: number | null; methods: string[] };
  output?: { pickup?: string };
};
type Move = 'pause' | 'resume';
/** The service page's words for the same two moves (live/service-page.ts), so both places ask the same question. */
const MOVES: Record<Move, { label: string; title: string; body: string; done: string }> = {
  pause: {
    label: 'Pause new requests',
    title: 'Pause new requests?',
    body: 'The app shows it as closed and takes no new requests. Requests already filed carry on as usual.',
    done: 'Paused. The app no longer takes new requests for it.',
  },
  resume: {
    label: 'Resume',
    title: 'Resume new requests?',
    body: 'Residents can request it in the app again.',
    done: 'Resumed. Residents can request it again.',
  },
};
const STATUSES = ['Any status', 'Open', 'Paused', 'Draft'];

/**
 * FE-01 Dokyu › Services catalogue board (API builds). The services are the server's (`GET /staff/services?kind=dokyu`),
 * with what residents see from the public catalogue (`GET /catalog`) and, for someone with the Request queue, each
 * service's open requests (`GET /staff/requests?status=open&item=…`, the server's total). Pausing and resuming ask
 * first and send the version read; every other change (edit, publish, switch off or back on, copy) stays on the
 * service's own page, which the panel opens. There is no Add a service here: the service builder has no server version
 * yet, so an API build does not show it (owner, 23 Nov 2026; PENDING.md items 1 and 10).
 */
@Component({
  selector: 'app-dokyu-catalogue-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, ConfirmDialog, Pager],
  template: `
    <app-page-frame [tab]="tab" active="services-catalogue" title="Services catalogue" [board]="true" [live]="true" icon="layout" [figures]="figures()"
      desc="The documents residents can request in the app. Pausing a service stops new requests right away; requests already sent keep moving.">
    </app-page-frame>
    @if (groups().length > 1) { <app-board-tabs label="Filter by office group" [tabs]="groups()" [(selected)]="group" /> }
    @if (notice()) { <p class="bnote ok" role="status">{{ notice() }}</p> }
    @if (problem()) { <p class="bnote bad" role="alert">{{ problem() }}</p> }
    <div class="bsplit">
      <section class="bcard rise d2" aria-labelledby="sc-h" [attr.aria-busy]="loading()">
        <h2 id="sc-h" class="sr-only">Services in the app</h2>
        <div class="bhead">
          <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search services</span>
            <input type="search" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Name, group or office" /></label>
          <label class="pick"><span class="sr-only">Filter by status</span>
            <select (change)="status.set($any($event.target).value)">@for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ s }}</option> }</select></label>
        </div>
        <app-list-state [loading]="loading()" [error]="error()" [count]="inApp().length" what="services" [empty]="items().length ? 'Nothing matches these filters.' : 'Nothing in the catalogue yet.'" (retry)="load()" />
        @if (inApp().length) {
          <div class="scroll-x"><table class="blist" style="min-width: 640px"><caption class="sr-only">Services in the app</caption>
            <thead><tr><th>Service</th><th>Processing</th><th>Fee</th>@if (counting()) { <th>Open now</th> }<th>Status</th></tr></thead>
            <tbody>@for (s of inApp(); track s.key) {
              <tr [class.on]="s.key === picked()?.key" (click)="selected.set(s.key)">
                <td><button type="button" class="rowpick" [attr.aria-pressed]="s.key === picked()?.key" (click)="selected.set(s.key); $event.stopPropagation()"><span class="t">{{ s.name }}</span><span class="s">{{ s.office }}</span></button></td>
                <td>{{ once(s.days) || 'Not recorded' }}</td>
                <td>{{ once(s.fee) || 'Not recorded' }}</td>
                @if (counting()) { <td><span class="meter"><span class="bar" aria-hidden="true"><span [style.width.%]="share(s)"></span></span>{{ open(s) }}</span></td> }
                <td><span [class]="'tag dot tone-' + label(s)[1]">{{ label(s)[0] }}</span>@if (s.has_draft && s.status !== 'Draft') { <span class="tag tone-slate">Draft changes</span> }</td>
              </tr>
            }</tbody>
          </table></div>
          <p class="bnote">{{ inApp().length }} of {{ inAppTotal() }} in the app@if (counting()) { · most open first }</p>
        }
      </section>
      <aside class="bcard bpanel rise d3" aria-label="Selected service">
        @if (picked(); as s) {
          <div class="wrap" style="gap: var(--s-2)"><span [class]="'tag dot tone-' + label(s)[1]">{{ label(s)[0] }}</span></div>
          <h2>{{ s.name }}</h2>
          <p class="bnote">{{ s.group }} · {{ s.office }}</p>
          @if (pub()?.description) { <p class="desc">{{ pub()!.description }}</p> }
          <dl class="kvs">
            <div><dt>Processing time</dt><dd>{{ once(s.days) || 'Not recorded' }}</dd></div>
            <div><dt>Fee</dt><dd>{{ once(s.fee) || 'Not recorded' }}</dd></div>
            <div><dt>Claim at</dt><dd>{{ claimAt() }}</dd></div>
            @if (counting()) { <div><dt>Open requests</dt><dd>{{ open(s) }}</dd></div> }
          </dl>
          @if (shortcuts().length) {
            <h3 class="bsub">Shortcuts</h3>
            <ul class="cuts">@for (c of shortcuts(); track c.label) {
              <li><a [routerLink]="c.link" [queryParams]="c.query"><span>{{ c.label }}</span><span class="v">{{ c.value }}</span></a></li>
            }</ul>
          }
          @if (s.status === 'Paused') { <p class="bnote">Paused: the app shows it as closed and takes no new requests. Requests already sent keep moving.</p> }
          @if (off(s)) { <p class="bnote">Switched off: not in the app and closed to new requests. Its history is kept, and requests already filed stay in the queue.</p> }
          <div class="bfoot">
            <a class="btn primary" [routerLink]="['/services', s.key]">{{ s.can_manage ? 'Edit service' : 'View service' }}</a>
            @if (move(s); as m) { <button type="button" class="btn" [disabled]="busy()" (click)="ask.set(m)">{{ moves[m].label }}</button> }
          </div>
        } @else {
          <p class="bempty">Select a service to see its fee, processing time and shortcuts.</p>
        }
      </aside>
    </div>
    @if (switchedOffRows().length) {
      <section class="bcard rise d3" aria-labelledby="sc-off-h">
        <div class="bhead"><h2 id="sc-off-h">Switched off</h2><span class="bnote">{{ switchedOffRows().length }}</span></div>
        <p class="bnote">Not in the app and closed to new requests. Each keeps its history, and requests already filed stay in the queue.</p>
        <div class="scroll-x"><table class="blist plain" style="min-width: 480px"><caption class="sr-only">Switched off</caption>
          <thead><tr><th>Service</th><th>Group</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>@for (s of offPage().rows; track s.key) {
            <tr>
              <td><span class="t">{{ s.name }}</span><span class="s">{{ s.office }}</span></td>
              <td>{{ s.group }}</td>
              <td><span class="tag tone-slate">Switched off</span></td>
              <td style="text-align: right"><a class="btn small" [routerLink]="['/services', s.key]">View</a></td>
            </tr>
          }</tbody>
        </table></div>
        <app-pager [total]="switchedOffRows().length" [size]="5" [(page)]="offAt" label="Pages of switched-off services" />
      </section>
    }
    @if (ask(); as m) {
      <app-confirm-dialog [title]="moves[m].title" [confirmLabel]="moves[m].label" [busy]="busy()" (confirm)="run(m)" (cancel)="ask.set(null)"><p>{{ moves[m].body }}</p></app-confirm-dialog>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .pick select { min-height: var(--ctl-lg); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .bhead h2 { font-size: var(--fs-lg); }
    .blist.plain tbody tr { cursor: default; }
    td .tag + .tag { margin-left: var(--s-1); }
    .meter { display: inline-flex; align-items: center; gap: var(--s-2); font-variant-numeric: tabular-nums; }
    .bar { width: 48px; height: 6px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; display: inline-block; }
    .bar > span { display: block; height: 100%; min-width: 2px; border-radius: var(--r-pill); background: var(--brand-300); }
    .desc { font-size: var(--fs-sm); color: var(--text); }
    .cuts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .cuts a { display: flex; justify-content: space-between; gap: var(--s-2); align-items: center; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); color: var(--ink); font-size: var(--fs-sm); text-decoration: none; }
    .cuts a:hover { border-color: var(--brand-200); background: var(--brand-wash); }
    .cuts a > span:first-child { flex: none; }
    .cuts .v { min-width: 0; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .bnote.ok, .bnote.bad { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .bnote.ok { background: var(--green-50); color: var(--green); } .bnote.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class DokyuCatalogueBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  protected readonly tab = tabByKey('dokyu')!;
  protected readonly statuses = STATUSES;
  protected readonly once = sampleOnce;
  protected readonly moves = MOVES;
  protected readonly items = signal<Row[]>([]);
  private readonly catalogue = signal<Public[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly q = signal('');
  protected readonly status = signal('Any status');
  protected readonly group = signal('All');
  protected readonly selected = signal(inject(ActivatedRoute).snapshot?.queryParamMap?.get('service') ?? '');
  protected readonly offAt = signal(0);
  protected readonly ask = signal<Move | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  /** Open requests per service key (the server's total), read only for someone with the Request queue. */
  private readonly counts = signal<Record<string, number | null>>({});
  private epoch = 0;

  constructor() {
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => this.epoch++);
  }

  async load() {
    const epoch = ++this.epoch;
    this.loading.set(true);
    this.error.set('');
    this.api.catalogue().then(
      (c) => {
        if (epoch === this.epoch) this.catalogue.set((c?.dokyu ?? []) as Public[]);
      },
      () => undefined,
    );
    try {
      const r = await this.api.services('dokyu');
      if (epoch !== this.epoch) return;
      this.items.set(r.items);
      void this.loadCounts(epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  /** One small read per service in the app (`limit=1`, the total only), in the top bar's barangay. */
  private async loadCounts(epoch: number) {
    if (!this.counting()) return this.counts.set({});
    const f = this.access.scopeFilter(),
      out: Record<string, number | null> = {};
    await Promise.all(
      this.items()
        .filter((s) => !switchedOff(s))
        .map(async (s) => {
          try {
            const p = await this.api.requests({
              kind: 'dokyu',
              status: 'open',
              item: s.item,
              barangay: f === 'ALL' ? undefined : f,
              limit: 1,
            });
            out[s.key] = typeof p.total === 'number' ? p.total : null;
          } catch {
            out[s.key] = null;
          }
        }),
    );
    if (epoch === this.epoch) this.counts.set(out);
  }

  protected readonly counting = computed(() => canOpenSub(this.access.current(), 'dokyu', 'request-queue'));
  protected label(s: Row): [string, string] {
    return switchedOff(s) ? ['Switched off', 'slate'] : (SERVICE_STATUS[s.status] ?? [s.status, 'slate']);
  }
  protected readonly off = switchedOff;
  protected open(s: Row) {
    const n = this.counts()[s.key];
    return typeof n === 'number' ? String(n) : '–';
  }
  protected share(s: Row) {
    const max = Math.max(0, ...Object.values(this.counts()).map((n) => n ?? 0));
    return max ? Math.round(((this.counts()[s.key] ?? 0) / max) * 100) : 0;
  }

  private readonly live = computed(() => this.items().filter((s) => !switchedOff(s)));
  protected readonly inAppTotal = computed(() => this.live().length);
  /** The office groups of the services in the app, as chips with their counts. */
  protected readonly groups = computed<BoardTab[]>(() => {
    const by = new Map<string, number>();
    for (const s of this.live()) by.set(s.group, (by.get(s.group) ?? 0) + 1);
    return [
      { label: 'All', value: 'All', count: this.live().length },
      ...[...by].sort((a, b) => a[0].localeCompare(b[0])).map(([g, n]) => ({ label: g, value: g, count: n })),
    ];
  });
  private matches(s: Row) {
    const t = this.q().trim().toLowerCase();
    return !t || (s.name + ' ' + s.group + ' ' + s.office).toLowerCase().includes(t);
  }
  /** The services in the app after the chips, search and status; most open requests first when they are counted. */
  protected readonly inApp = computed(() => {
    const c = this.counts();
    return this.live()
      .filter(
        (s) =>
          (this.group() === 'All' || s.group === this.group()) &&
          (this.status() === 'Any status' || this.label(s)[0] === this.status()) &&
          this.matches(s),
      )
      .sort((a, b) => (c[b.key] ?? -1) - (c[a.key] ?? -1) || a.name.localeCompare(b.name));
  });
  /** DOKYU-TWO-SERVICES: switched-off services stay readable in their own group. */
  protected readonly switchedOffRows = computed(() => this.items().filter((s) => switchedOff(s) && this.matches(s)));
  protected readonly offPage = computed(() => pageOf(this.switchedOffRows(), this.offAt(), 5));

  protected readonly picked = computed(() => {
    // A service opened by address (?service=) shows even when switched off; otherwise the pick follows the filters.
    const rows = this.inApp(),
      hit = this.items().find((s) => s.key === this.selected());
    return hit && (rows.includes(hit) || switchedOff(hit)) ? hit : (rows[0] ?? null);
  });
  protected readonly pub = computed(() => this.catalogue().find((c) => c.key === this.picked()?.key) ?? null);
  protected readonly claimAt = computed(() => {
    const p = this.pub(),
      s = this.picked();
    return p?.output?.pickup || (p?.handledBy === 'barangay' ? 'Barangay hall' : s?.office) || 'Not recorded';
  });
  /** Shortcuts to the boards that show this service, each only when the person can open it. */
  protected readonly shortcuts = computed(() => {
    const me = this.access.current(),
      s = this.picked(),
      p = this.pub();
    if (!s || !p) return [];
    const out: { label: string; value: string; link: string; query: Record<string, string> }[] = [];
    const n = p.requirements_detail?.length ?? p.requirements?.length ?? 0;
    if (canOpenSub(me, 'dokyu', 'requirements-and-forms'))
      out.push({
        label: 'Requirements & forms',
        value: n + (n === 1 ? ' item' : ' items'),
        link: '/dokyu/requirements-and-forms',
        query: { service: s.key },
      });
    if (canOpenSub(me, 'dokyu', 'fees'))
      out.push({
        label: 'Fee and payment methods',
        value: sampleOnce(s.fee) || 'Not recorded',
        link: '/dokyu/fees',
        query: { service: s.key },
      });
    if (canOpenSub(me, 'dokyu', 'request-queue'))
      out.push({
        label: 'Open requests for this service',
        value: this.open(s) + ' open',
        link: '/dokyu/request-queue',
        query: { service: s.key },
      });
    return out;
  });

  protected readonly figures = computed<BannerFigure[]>(() => {
    const loaded = this.items().length > 0 || (!this.loading() && !this.error());
    const n = (v: number) => (loaded ? String(v) : '–');
    const live = this.live();
    return [
      { value: n(live.length), label: 'services in the app' },
      { value: n(live.filter((s) => s.status === 'Published').length), label: 'taking requests' },
      {
        value: n(live.filter((s) => s.status === 'Paused').length),
        label: 'paused',
        tone: live.some((s) => s.status === 'Paused') ? 'warning' : undefined,
      },
      { value: n(this.items().length - live.length), label: 'switched off' },
    ];
  });

  /** Pause or resume, for someone who manages the service (the same moves as the service page). */
  protected move(s: Row): Move | null {
    if (!s.can_manage || switchedOff(s)) return null;
    return s.status === 'Published' ? 'pause' : s.status === 'Paused' ? 'resume' : null;
  }
  protected async run(m: Move) {
    const s = this.picked();
    if (!s || this.move(s) !== m) return;
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    try {
      await this.api.move(s.key, m, s.version);
      this.ask.set(null);
      this.notice.set(s.name + ': ' + MOVES[m].done);
    } catch (e) {
      this.ask.set(null);
      this.problem.set(
        isConflict(e)
          ? 'Someone else changed this service while you had it open. It has been reloaded with their changes; check it and try again.'
          : publishProblem(e),
      );
    } finally {
      this.busy.set(false);
      void this.load();
    }
  }
}
