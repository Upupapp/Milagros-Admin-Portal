import { batchName } from '../../core/relief-batch-name';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { ReliefStockApi, InventoryContext, StockLot } from '../../core/relief-stock-api';
import { ReliefIntakeApi, ASSESSMENT_CONTRACT } from '../../core/relief-intake-api';
import { plainQty } from '../../core/relief-qty';
import { ReliefByBarangay, ReliefByItem, SakunaOverviewApi, SakunaSummary, newField, usable } from '../../core/sakuna-analytics-api';
import { BARANGAYS } from '../../core/barangays';
import { PinnedDisasters } from '../../core/disasters-api';
import { Icon } from '../../core/ui';
import { BannerFigure } from '../page-frame';
import { BOARD_STYLES } from './board-kit';
import { KpiCard } from '../kpi-card';
import { ReliefTabs } from '../live/relief-kit';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import { startReviewing } from '../../core/relief-review-start';
import { manilaDay } from '../../core/dates';

const BASE = '/sakuna/relief-and-logistics';
/** Warehouses read for the stock block (each is one inventory read). */
const MAX_WAREHOUSES = 3;
const day = (d: Date) => manilaDay(d);

/**
 * FE-01 Sakuna › Relief & logistics board (API builds). Figures come from the Sakuna summary for the last seven days
 * (`GET /staff/sakuna-analytics/summary`: requests waiting for review, releases, batches below their low-stock line),
 * and the stock block from the inventory (`GET /staff/relief-context`, `GET /staff/relief-inventory`). Reviews,
 * receipts, handoffs and corrections stay on their own views, which the chips and cards open.
 */
@Component({
  selector: 'app-relief-board',
  imports: [ReliefTabs, RouterLink, Icon, KpiCard],
  template: `
    <!-- Owner's pick A (17 Dec 2026): the same banner and four tabs as every relief page; the period sits at the tabs' right. -->
    <app-relief-tabs active="overview" [stock]="inv() ? !!inv()!.capabilities?.view_inventory : undefined" [counts]="tabCounts()">
      @if (canView()) { <a inBanner class="btn light" [routerLink]="[base, 'needs']"><app-icon name="mail" [size]="16" />Review requests</a> }
      @if (inv()?.capabilities?.receive_stock) { <a inBanner class="btn ghost" [routerLink]="[base, 'stock-receive']"><app-icon name="download" [size]="16" />Receive stock</a> }
      @if (canView()) {
        <div reliefAside class="vfields filters" role="group" aria-label="Releases">
          <label class="vfield"><span>Releases</span><select [value]="period()" (change)="setPeriod($any($event.target).value)">
          @for (p of periods; track p.key) { <option [value]="p.key" [selected]="p.key === period()">{{ p.label }}</option> }
          @for (d of disasters(); track d.id) { <option [value]="'event:' + d.id" [selected]="period() === 'event:' + d.id">{{ d.name }}</option> }
        </select></label>
        </div>
      }
    </app-relief-tabs>
    @if (canView()) {
      @if (error()) { <p class="bempty" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p> }
      <!-- Owner's pick A (17 Dec 2026): three number cards, then two rows of cards that end level. Every card opens its
           page on a click and lifts on hover; the banner figures, "Open the requests" and the test-data line are gone. -->
      <div class="kpis">
        <app-kpi-card class="rise d1" label="Requests waiting" icon="mail" tone="tone-blue" [value]="waitingValue()" [note]="waitingNote()"
          [tags]="draftTags()" [chart]="false" [link]="[base, 'needs']" linkWords="Go to Requests" />
        <app-kpi-card class="rise d1" [label]="'Released ' + periodWords()" icon="box" tone="tone-green" [value]="releasedValue()"
          [note]="releasedNote()" [chart]="false" [link]="[base, 'distribution-lookup']" linkWords="Go to Hand out" />
        <app-kpi-card class="rise d1" label="Low stock" icon="alert" [tone]="stock() && stock()!.low_stock_lots ? 'tone-gold' : 'tone-brand-soft'"
          [value]="num(stock()?.low_stock_lots)" [unit]="stock() ? 'of ' + stock()!.lots + (stock()!.lots === 1 ? ' batch' : ' batches') : ''"
          [note]="lowNote()" [chart]="false" [link]="inv()?.capabilities?.view_inventory ? [base, 'inventory'] : null" linkWords="Go to Stock" />
      </div>
      <div class="brow">
        <a class="bcard go lift rise d2" [routerLink]="[base, 'stock-ledger']" aria-labelledby="rb-h" [attr.aria-busy]="pBusy()">
          <div class="bhead"><h2 id="rb-h">Releases by barangay</h2>@if (byBrgy(); as rows) { <span class="bnote">{{ brgyLine() }}</span> }</div>
          @if (pError()) { <p class="bempty" role="alert">{{ pError() }}</p> }
          @else if (byBrgySrc()?.reasons?.includes('NEEDS_LATEST_SERVER')) { <p class="bempty" role="status">Releases by barangay need the latest server.</p> }
          @else if (byBrgy(); as rows) {
            @if (rows.length) {
              <table class="blist rb"><caption class="sr-only">Releases by barangay, {{ periodWords() }}</caption>
                <thead><tr><th scope="col">Barangay</th><th scope="col"><span class="sr-only">Share</span></th><th scope="col" class="r">Releases</th><th scope="col" class="r">Families</th></tr></thead>
                <tbody>@for (r of rows; track r.barangay) {
                  <tr><td>{{ r.barangay }}</td><td class="w"><span class="bar"><span [style.width.%]="r.pct"></span></span></td><td class="r"><b>{{ r.releases }}</b></td><td class="r">{{ r.families }}</td></tr>
                }</tbody>
              </table>
              @if (noRelease()) { <p class="bnote">{{ noRelease() }}</p> }
            } @else { <p class="bempty">No relief was released {{ periodWords() }}.</p> }
          } @else if (!pBusy() && !busy()) { <p class="bempty">Relief figures are not available to you.</p> }
        </a>
        <a class="bcard go lift rise d2" [routerLink]="[base, 'stock-ledger']" aria-labelledby="ri-h">
          <h2 id="ri-h">By item</h2>
          @if (byItemSrc()?.reasons?.includes('NEEDS_LATEST_SERVER')) { <p class="bempty" role="status">Releases by item need the latest server.</p> }
          @else if (byItem(); as items) {
            @if (items.length) {
              <ul class="items">@for (i of items; track i.item + i.unit) { <li><span>{{ i.item }}</span><b>{{ qty(i.quantity) }} <small>{{ i.unit }}</small></b></li> }</ul>
            } @else { <p class="bempty">Nothing was released {{ periodWords() }}.</p> }
          } @else if (!pBusy() && !busy()) { <p class="bempty">Relief figures are not available to you.</p> }
        </a>
      </div>
      <a class="bcard go lift rise d3" [routerLink]="inv()?.capabilities?.view_inventory ? [base, 'inventory'] : null" aria-labelledby="rs-h" [attr.aria-busy]="busy()">
        <div class="bhead"><div class="named"><h2 id="rs-h">Stock on hand</h2></div>@if (stock(); as s) { <span class="bnote">{{ s.low_stock_lots ? s.low_stock_lots + ' below the low-stock line, listed first' : 'Every batch is above its low-stock line' }}</span> }</div>
        @if (lots().length) {
          <ul class="bars">@for (l of lowFirst(); track l.lot_id) {
            <li><span class="bn"><span class="t">{{ l.item.name }}</span><span class="s">{{ l.warehouse.name }} · {{ batchName(l.lot_code) }}</span></span>
              <span class="bar"><span [class.low]="l.balance.low_stock" [style.width.%]="freeShare(l)"></span></span>
              <span class="bv">{{ l.balance.available === null ? 'Not recorded' : q(l.balance.available) }} <small>free of {{ l.balance.on_hand === null ? 'Not recorded' : q(l.balance.on_hand) }} {{ l.unit.unit_code }}</small></span>
              <span [class]="'tag ' + (l.balance.low_stock ? 'tone-gold' : l.balance.low_stock === false ? 'tone-green' : 'tone-slate')">{{ l.balance.low_stock ? 'Low' : l.balance.low_stock === false ? 'OK' : 'Unknown' }}</span></li>
          }</ul>
          @if (moreWarehouses()) { <p class="bnote">Showing {{ maxWarehouses }} of {{ inv()!.warehouses.length }} warehouses. Stock has the rest.</p> }
        } @else if (!busy()) {
          <p class="bempty">{{ !inv() ? 'Stock recording is not available yet.' : !inv()!.capabilities.view_inventory ? 'Stock levels are not in your access.' : 'No stock batches are recorded yet.' }}</p>
        }
      </a>
    } @else {
      <p class="bempty">This page needs Relief &amp; logistics access. Ask an administrator for it.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-4); }
    @media (max-width: 900px) { .kpis { grid-template-columns: minmax(0, 1fr); } }
    .brow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 410px); gap: var(--s-4); align-items: stretch; }
    @media (max-width: 1100px) { .brow { grid-template-columns: minmax(0, 1fr); } }
    a.bcard.go { color: inherit; text-decoration: none; cursor: pointer; }
    a.bcard.go:hover h2 { color: var(--brand-700); }
    a.bcard.go:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .fl { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); max-width: 100%; min-width: 0; }
    /* the period list never runs past a phone screen (designer, 9 Dec 2026) */
    .filters .vfield { max-width: 100%; min-width: 0; } .filters .vfield select { flex: 1 1 auto; min-width: 0; text-overflow: ellipsis; }
    .rb td.w { width: 45%; } .rb .r { font-variant-numeric: tabular-nums; } .rb tbody tr { cursor: default; } .rb b { font-weight: 500; color: var(--ink); }
    .rb .bar { display: block; height: 10px; }
    .items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .items li { display: flex; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--text); } .items li:first-child { border-top: 0; }
    .items b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; } .items small { color: var(--muted); font-weight: 400; }
    .flow { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; align-items: stretch; gap: var(--s-2); }
    .flow li:not(.arrow) { flex: 1 1 200px; padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); border: 1px solid var(--line); display: grid; grid-template-columns: auto 1fr; align-items: center; gap: var(--s-0) var(--s-2); }
    .flow li b { grid-column: 1 / -1; font-size: var(--fs-3xl); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; color: var(--ink); }
    .flow li .bnote, .flow li > .btn { grid-column: 1 / -1; }
    .flow li > .btn { justify-self: start; }
    .flow .st1 { background: var(--processing-50); border-color: var(--processing-50); } .flow .st1 .fl { color: var(--processing-700); }
    .flow .st4 { background: var(--slate-50); } .flow .st4 .fl { color: var(--slate); }
    .flow .fl { font-size: var(--fs-sm); font-weight: 500; }
    .flow .n { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: var(--fs-xs); font-weight: 600; color: var(--white); background: var(--processing); }
    .flow .st4 .n { background: var(--slate); }
    .flow .arrow { display: flex; align-items: center; color: var(--muted); }
    @media (max-width: 480px) { .flow .arrow { display: none; } }
    .bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    .bars li { display: grid; grid-template-columns: minmax(0, 11rem) minmax(80px, 1fr) auto auto; align-items: center; gap: var(--s-3); }
    .bn .t { display: block; color: var(--ink); font-size: var(--fs-sm); } .bn .s { display: block; color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; }
    .bar { height: 14px; border-radius: var(--r-sm); background: var(--slate-50); overflow: hidden; }
    .bar > span { display: block; height: 100%; background: var(--brand); } .bar > span.low { background: var(--gold); }
    .bv { font-size: var(--fs-sm); color: var(--ink); white-space: nowrap; } .bv small { color: var(--muted); font-size: var(--fs-xs); }
    @media (max-width: 640px) { .bars li { grid-template-columns: minmax(0, 1fr) auto; } .bars .bar { grid-column: 1 / -1; grid-row: 2; } }
    .lows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .lows li > a, .lows li { display: block; }
    .lows li { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--rose-50); background: var(--rose-50); }
    .lows a { text-decoration: none; color: inherit; }
    .lows .t { display: block; font-weight: 500; color: var(--ink); } .lows .s { display: block; font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class ReliefBoard {
  /** A batch's name as staff say it: `core/relief-batch-name.ts`. */
  protected readonly batchName = batchName;
  protected readonly access = inject(AccessService);
  private readonly intakeApi = inject(ReliefIntakeApi);
  protected readonly q = plainQty;
  /**
   * New-user walk (16 Dec 2026): the family requests the Requests tab opens (Submitted relief needs), counted from that
   * queue, not the staff-draft count. Without a review assignment none show there, so the board says so and how to fix it.
   */
  protected readonly family = signal<{ state: 'counted'; count: string } | { state: 'no_assignment' | 'unknown' } | null>(null);
  protected readonly canAssign = computed(
    () =>
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      (can(this.access.current(), 'access', 'Permissions', 'Grant') || can(this.access.current(), 'access', 'Permissions', 'Revoke')),
  );
  private readonly summaryApi = inject(SakunaOverviewApi);
  private readonly pinned = inject(PinnedDisasters);
  private readonly stockApi = inject(ReliefStockApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly maxWarehouses = MAX_WAREHOUSES;
  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );

  private readonly summary = signal<SakunaSummary | null>(null);
  protected readonly inv = signal<InventoryContext | null>(null);
  protected readonly lots = signal<StockLot[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private epoch = 0;

  protected readonly relief = computed(() => usable(this.summary()?.relief));
  protected readonly stock = computed(() => usable(this.summary()?.stock));
  protected readonly moreWarehouses = computed(() => (this.inv()?.warehouses.length ?? 0) > MAX_WAREHOUSES);
  protected readonly figures = computed<BannerFigure[]>(() => {
    const r = this.relief(),
      s = this.stock(),
      n = (v: number | null | undefined) => (typeof v === 'number' ? String(v) : '–');
    return [
      { value: this.waitingFigure(), label: 'requests waiting' },
      { value: n(s?.low_stock_lots), label: 'batches below line', tone: s && s.low_stock_lots > 0 ? 'warning' : undefined },
      { value: n(r?.releases_in_range), label: 'releases this week' },
    ];
  });
  /** The counts beside the tabs: requests waiting, and batches below their low-stock line. */
  protected readonly tabCounts = computed(() => {
    const s = this.stock();
    return { requests: this.waitingCount(), stock: s && s.low_stock_lots ? s.low_stock_lots + ' low' : null };
  });
  private readonly assignments = inject(ReliefIntakeAssignmentApi);
  protected readonly starting = signal(false);
  protected readonly startError = signal('');
  /** Owner (17 Dec 2026): one press makes the Super Admin a reviewer for all of Tulong; the figures are read again. */
  protected async startReviewing() {
    if (this.starting()) return;
    this.starting.set(true);
    this.startError.set('');
    try {
      await startReviewing(this.assignments, this.access.current().id);
      await this.load();
    } catch (e) {
      this.startError.set(describeError(e));
    } finally {
      this.starting.set(false);
    }
  }

  /** Family requests plus staff drafts waiting, as one figure; a dash when neither can be counted. */
  protected waitingCount(): string | null {
    const f = this.family(),
      d = this.relief()?.pending_review;
    if (f?.state !== 'counted') return typeof d === 'number' && d > 0 ? String(d) : null;
    const plus = f.count.endsWith('+');
    const total = parseInt(f.count, 10) + (typeof d === 'number' ? d : 0);
    return String(total) + (plus ? '+' : '');
  }
  protected waitingFigure(): string {
    return this.waitingCount() ?? '–';
  }
  /** A count for a card, or a dash when it is not known. */
  protected num(v: number | null | undefined) {
    return typeof v === 'number' ? String(v) : '–';
  }
  /** The family requests in the first card; staff drafts show as a tag beside them. */
  protected waitingValue() {
    const f = this.family();
    return f?.state === 'counted' ? f.count : f ? '–' : '…';
  }
  protected waitingNote() {
    const f = this.family();
    if (f?.state === 'no_assignment')
      return this.canAssign() ? 'Open Requests to start reviewing' : 'Only reviewers see them. Ask the Super Admin.';
    if (f?.state === 'unknown') return 'Not counted';
    return 'Families waiting for a review';
  }
  protected readonly draftTags = computed(() => {
    const d = this.relief()?.pending_review;
    return typeof d === 'number' && d > 0 ? [{ text: 'Staff drafts: ' + d, tone: 'tone-gold' }] : [];
  });
  /** Releases in the chosen period: the barangay rows' total when they are read, else the summary's count. */
  protected releasedValue() {
    const rows = this.byBrgy();
    return rows ? String(rows.reduce((a, r) => a + r.releases, 0)) : this.num(this.relief()?.releases_in_range);
  }
  protected releasedNote() {
    return this.byBrgy() ? this.brgyLine() : 'Relief handed out';
  }
  protected lowNote() {
    const s = this.stock();
    if (!s) return 'Not counted';
    if (!s.low_stock_lots) return 'Every batch is above its line';
    const first = s.items_low[0];
    return first ? first.item + ' · ' + first.warehouse : 'Below the low-stock line';
  }
  /** Stock on hand, the batches below their low-stock line first. */
  protected readonly lowFirst = computed(() =>
    [...this.lots()].sort((a, b) => Number(!!b.balance.low_stock) - Number(!!a.balance.low_stock)),
  );
  /** Reads the family-request queue, 20 at a time, up to 100. */
  private async countFamily(epoch: number) {
    try {
      const ctx = await this.intakeApi.context();
      if (epoch !== this.epoch) return;
      if (!ctx.capabilities.view_queue.allowed) {
        this.family.set({ state: 'no_assignment' });
        return;
      }
      let count = 0,
        cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.intakeApi.queue({ contract: ASSESSMENT_CONTRACT, limit: 20, cursor });
        if (epoch !== this.epoch) return;
        count += r.items.length;
        if (!r.next_cursor) {
          this.family.set({ state: 'counted', count: String(count) });
          return;
        }
        cursor = r.next_cursor;
      }
      this.family.set({ state: 'counted', count: count + '+' });
    } catch {
      if (epoch === this.epoch) this.family.set({ state: 'unknown' });
    }
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.summary.set(null);
    this.family.set(null);
    this.inv.set(null);
    this.lots.set([]);
    this.error.set('');
    if (!this.canView()) return;
    void this.loadPeriod();
    void this.countFamily(epoch);
    this.busy.set(true);
    const now = new Date();
    const q: Record<string, string> = { from: day(new Date(now.getTime() - 6 * 86400_000)), to: day(now) };
    const errors: string[] = [];
    await Promise.all([
      this.summaryApi.summary(q).then(
        (s) => {
          if (epoch === this.epoch) this.summary.set(s);
        },
        (e) => errors.push(describeError(e)),
      ),
      this.loadStock(epoch).catch((e) => errors.push(describeError(e))),
    ]);
    if (epoch !== this.epoch) return;
    if (errors.length) this.error.set(errors[0]);
    this.busy.set(false);
  }

  private async loadStock(epoch: number) {
    const c = await this.stockApi.context();
    if (epoch !== this.epoch) return;
    this.inv.set(c);
    if (!c?.capabilities.view_inventory) return;
    const pages = await Promise.all(c.warehouses.slice(0, MAX_WAREHOUSES).map((w) => this.stockApi.inventory(w.id)));
    if (epoch === this.epoch) this.lots.set(pages.flatMap((p) => p.items));
  }

  // ------------------------------------------------------------ board 5: releases by barangay and by item
  protected readonly periods = [
    { key: 'today', label: 'Today', words: 'today', days: 0 },
    { key: 'week', label: 'This week', words: 'this week', days: 6 },
    { key: 'month', label: 'Last 30 days', words: 'in the last 30 days', days: 29 },
  ] as const;
  /** Relief releases carry their disaster: an open disaster (as the sidebar pins them) is a period of its own. */
  protected readonly disasters = computed(() => this.pinned.items());
  protected readonly period = signal<string>('week');
  private readonly eventOf = computed(() => {
    const p = this.period();
    return p.startsWith('event:') ? (this.disasters().find((d) => d.id === p.slice(6)) ?? null) : null;
  });
  protected readonly periodWords = computed(() => {
    const e = this.eventOf();
    return e ? 'in ' + e.name : (this.periods.find((p) => p.key === this.period())?.words ?? 'this week');
  });
  /** The week is the page's own read; another period reads the summary for its own dates. */
  private readonly other = signal<SakunaSummary | null>(null);
  protected readonly pBusy = signal(false);
  protected readonly pError = signal('');
  private pEpoch = 0;
  private readonly periodSummary = computed(() => (this.period() === 'week' ? this.summary() : this.other()));
  protected readonly byBrgySrc = computed(() => newField<ReliefByBarangay[]>(this.periodSummary(), 'relief_by_barangay', ['relief']));
  protected readonly byItemSrc = computed(() => newField<ReliefByItem[]>(this.periodSummary(), 'relief_by_item', ['relief']));
  protected readonly byBrgy = computed(() => {
    const d = usable(this.byBrgySrc());
    if (!d) return null;
    const rows = d.filter((r) => r.releases > 0).sort((a, b) => b.releases - a.releases || a.barangay.localeCompare(b.barangay));
    const max = Math.max(1, ...rows.map((r) => r.releases));
    return rows.map((r) => ({ ...r, pct: Math.max(3, (r.releases / max) * 100) }));
  });
  protected readonly byItem = computed(() => usable(this.byItemSrc()));
  protected readonly brgyLine = computed(() => {
    const rows = this.byBrgy() ?? [];
    const n = rows.reduce((a, r) => a + r.releases, 0),
      f = rows.reduce((a, r) => a + r.families, 0);
    return n + (n === 1 ? ' release' : ' releases') + ' · ' + f + (f === 1 ? ' family ' : ' families ') + this.periodWords();
  });
  /** The barangays in the person's scope with no release, as one line (never drawn as rows of zeros). */
  protected readonly noRelease = computed(() => {
    const me = this.access.current();
    const all = me.superAdmin || me.scope === 'lgu' ? BARANGAYS.length : me.scope.length;
    const n = Math.max(0, all - (this.byBrgy()?.length ?? 0));
    return n ? n + (n === 1 ? ' barangay: no releases ' : ' barangays: no releases ') + this.periodWords() : '';
  });
  /** An exact decimal from the server ("1200.000") as staff read it ("1,200"), never rounded. */
  protected qty(q: string | number) {
    const [whole, frac = ''] = String(q).split('.');
    const f = frac.replace(/0+$/, '');
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  }
  protected setPeriod(p: string) {
    if (!['today', 'week', 'month'].includes(p) && !this.disasters().some((d) => 'event:' + d.id === p)) return;
    this.period.set(p);
    void this.loadPeriod();
  }
  private async loadPeriod() {
    const epoch = ++this.pEpoch;
    this.pError.set('');
    this.other.set(null);
    const e = this.eventOf(),
      p = this.periods.find((x) => x.key === this.period());
    if ((!e && (!p || p.key === 'week')) || !this.canView()) return;
    this.pBusy.set(true);
    const now = new Date();
    try {
      const s = await this.summaryApi.summary(
        e
          ? { from: e.started_on, to: e.ended_on ?? day(now), event_id: e.id }
          : { from: day(new Date(now.getTime() - p!.days * 86400_000)), to: day(now) },
      );
      if (epoch === this.pEpoch) this.other.set(s);
    } catch (e) {
      if (epoch === this.pEpoch) this.pError.set(describeError(e));
    } finally {
      if (epoch === this.pEpoch) this.pBusy.set(false);
    }
  }

  protected freeShare(l: StockLot) {
    const on = Number(l.balance.on_hand),
      free = Number(l.balance.available);
    return on > 0 && Number.isFinite(free) ? Math.max(0, Math.min(100, (free / on) * 100)) : 0;
  }
}
