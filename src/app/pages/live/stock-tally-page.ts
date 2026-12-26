import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { barangayShort } from '../../core/barangays';
import { dateTime } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { ReliefApi } from '../../core/relief-api';
import { batchName } from '../../core/relief-batch-name';
import { unitFor } from '../../core/relief-qty';
import { ReliefStockApi, readAllLots, type InventoryContext, type LedgerEntry, type StockLot } from '../../core/relief-stock-api';
import { STOCK_STATUS } from '../../core/relief-stock-status';
import { stockRows } from '../../core/relief-stock-table';
import {
  LEDGER_PAGES,
  LedgerTooLong,
  countText,
  heldLine,
  readLedger,
  stockEvents,
  tallyAddsUp,
  tallyLines,
  tallyOf,
  tallyRows,
  type ItemRow,
} from '../../core/relief-stock-tally';
import { warehouseInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
import { Pager, pageOf } from '../pager';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { STOCK_BASE, StockList } from './stock-list';

/**
 * One item in one warehouse (plain tally, Ella, 22 Dec 2026), opened from a row of Inventory: the row's figures at the
 * top (Received, Handed out, In stock, Expires, Status) and a dated list of what came in and went out (deliveries,
 * starting counts, hand-outs, moves and count corrections), ten to a page, each naming its batch, which opens the batch's
 * own page. Back returns to Inventory as it was left.
 */
@Component({
  selector: 'app-stock-tally-page',
  imports: [RouterLink, Icon, BackLink, NotHere, Pager, ReliefTabs, StockList],
  template: `
    @if (canView()) {
      <app-relief-tabs scope="none" active="stock" />
    }
    <header class="rhead">
      <a class="rlink" [appBackLink]="[base, 'inventory']" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Inventory') }}</a>
      @if (row(); as r) {
        <h2>{{ r.item.name }}</h2>
        <span class="pill plain {{ status()!.tone }}" [attr.title]="status()!.title">{{ status()!.label }}</span>
        <span class="lead">{{ r.warehouse.name }}{{ barangay() ? ' · ' + barangay() : '' }}</span>
        <span class="sp"></span>
        <button type="button" class="ibtn" aria-label="Refresh" title="Refresh" [disabled]="busy()" (click)="load()">
          <app-icon name="rotate" [size]="16" />
        </button>
      } @else {
        <h2>Stock</h2>
      }
    </header>
    @if (!canView()) {
      <section class="rcard">
        <h2>Stock access unavailable</h2>
        <p>You need Relief &amp; logistics access (View) and this warehouse’s barangay. Ask the Super Admin.</p>
      </section>
    } @else if (notHere()) {
      <app-not-here what="stock" [to]="[base, 'inventory']" label="Back to Inventory" />
    } @else if (error()) {
      <div class="rnote bad racts" role="alert">
        <span>{{ error() }}</span><span class="sp"></span
        ><button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button>
      </div>
    } @else if (!loaded()) {
      <p class="rhint" role="status" aria-live="polite">Reading the stock…</p>
    } @else if (!row()) {
      <section class="rcard">
        <h2>Nothing here yet</h2>
        <p>No {{ itemName() || 'stock of this item' }} has come into {{ warehouseName() || 'this warehouse' }}.</p>
        @if (canReceive()) {
          <div class="racts">
            <a class="btn primary" [routerLink]="[base, 'stock-receive']" [queryParams]="{ warehouse: warehouseId, item: itemId }"
              ><app-icon name="download" [size]="16" />Receive stock</a
            >
          </div>
        }
      </section>
    }
    @if (row(); as r) {
      <section class="rcard" aria-labelledby="now-h">
        <h2 id="now-h" class="sr-only">The tally</h2>
        <dl class="tally" [class.three]="!ledgerShown()">
          @if (ledgerShown()) {
            <div>
              <dt>Received</dt>
              <dd>{{ counted() ? n(counted()!.received) : countWord() }}</dd>
              <dd class="sub">Deliveries and starting counts</dd>
            </div>
            <div>
              <dt>Handed out</dt>
              <dd>{{ counted() ? n(counted()!.handedOut) : countWord() }}</dd>
              <dd class="sub">To families</dd>
            </div>
          }
          <div class="now">
            <dt>In stock</dt>
            <dd>{{ r.inStock === null ? 'Not counted' : n(r.inStock) + ' ' + units() }}</dd>
            @if (notes(); as t) {
              <dd class="sub">{{ t }}</dd>
            }
          </div>
          <div>
            <dt>Expires</dt>
            <dd>{{ r.expires }}</dd>
            @if (batchCount(); as b) {
              <dd class="sub">{{ b }}</dd>
            }
          </div>
        </dl>
        @if (countFailed()) {
          <div class="rnote bad racts" role="alert">
            <span>Could not count what came in and went out. {{ countFailed() }}</span><span class="sp"></span
            ><button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button>
          </div>
        }
        <div class="racts rfoot">
          @if (canReceive()) {
            <a class="btn primary" [routerLink]="[base, 'stock-receive']" [queryParams]="{ warehouse: warehouseId, item: itemId }"
              ><app-icon name="download" [size]="16" />Receive stock</a
            >
          }
          <a class="btn" [routerLink]="[base, 'items', itemId]"><app-icon name="box" [size]="16" />Open item</a>
          <a class="btn" [routerLink]="[base, 'warehouses', warehouseId]"><app-icon name="building" [size]="16" />Open warehouse</a>
        </div>
      </section>
      <section class="rcard" aria-labelledby="hist-h">
        <div class="rtitle">
          <h2 id="hist-h">What came in and went out</h2>
          <app-pager [total]="events().length" [(page)]="histPage" label="Pages of what came in and went out" />
        </div>
        @if (!ledgerShown()) {
          <p class="rhint">Your access does not include the stock record.</p>
        } @else if (ledgerError()) {
          <p class="rnote bad" role="alert">{{ ledgerError() }}</p>
        } @else if (tooLong()) {
          <!-- Trying again can't help (25 Dec 2026): the record only grows. Each batch's own page shows its history. -->
          <p class="rnote">
            This item has more than {{ most }} entries in this warehouse, so what came in and went out isn’t added up here. In stock is
            right. Open a batch to see its own history.
          </p>
          <app-stock-list [rows]="batches()" [(page)]="histPage" hide="item" caption="Batches of this item in this warehouse" />
        } @else if (events().length) {
          <div class="hist">
            <table>
              <caption class="sr-only">
                What came in and went out, newest first
              </caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">What happened</th>
                  <th scope="col" class="fit">Amount</th>
                  <th scope="col" class="fit">Batch</th>
                </tr>
              </thead>
              <tbody>
                @for (e of pageEvents(); track e.id) {
                  <tr>
                    <td class="fit">{{ when(e.at) }}</td>
                    <th scope="row">
                      {{ e.what }}
                      @if (e.detail) {
                        <small class="clip" [attr.title]="e.detail">{{ e.detail }}</small>
                      }
                    </th>
                    <td class="fit num" [class.out]="e.change.startsWith('−')">{{ e.change }}</td>
                    <td class="fit">
                      <a class="batch" [routerLink]="[base, 'inventory', e.lot]">{{ lotName(e.lot) }}</a>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="rhint">{{ readingLedger() ? 'Reading…' : 'Nothing has come in or gone out yet.' }}</p>
        }
      </section>
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      .rhead .pill { flex: none; }
      /* Four figures in one row (two without the stock record), one height, the buttons on the card's bottom line. In stock
         is twice as wide, so its notes stay on one line and no tile is left with an empty band. */
      .tally { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr); gap: var(--s-2); margin: 0; }
      .tally.three { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
      @media (max-width: 760px) { .tally { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .tally > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
      .tally .now { background: var(--brand-50); }
      .tally dt { font-size: var(--fs-xs); color: var(--muted); }
      .tally dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
      .tally .now dd:not(.sub) { color: var(--brand-700); }
      .tally dd.sub { font-size: var(--fs-xs); font-weight: 400; color: var(--muted); }
      .hist { max-width: 100%; overflow-x: auto; margin: 0 calc(-1 * var(--s-4)); }
      .hist table { width: 100%; border-collapse: collapse; }
      .hist th, .hist td { text-align: left; vertical-align: top; padding: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--text); }
      .hist th:first-child, .hist td:first-child { padding-left: var(--s-4); }
      .hist th:last-child, .hist td:last-child { padding-right: var(--s-4); }
      .hist thead th { border-top: 0; padding-top: 0; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); white-space: nowrap; }
      .hist tbody th { font-weight: 500; color: var(--ink); }
      .hist small { display: block; color: var(--muted); font-size: var(--fs-xs); font-weight: 400; }
      /* Two lines of proof a row at most, the rest on hover (and in full on the batch's page), so ten rows stay within two scrolls. */
      .hist small.clip { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
      .hist .fit { width: 1%; white-space: nowrap; }
      @media (max-width: 560px) { .hist th, .hist td { padding-inline: var(--s-1); } .hist .fit:not(.num) { white-space: normal; } }
      .hist .num { font-variant-numeric: tabular-nums; color: var(--ink); font-weight: 500; }
      .hist .num.out { color: var(--text); }
      .batch { color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; text-decoration: none; }
      .batch:hover { text-decoration: underline; }
      .rtitle app-pager { margin-left: auto; }
    `,
  ],
})
export class StockTallyPage {
  private readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly stock = inject(ReliefStockApi);
  private readonly relief = inject(ReliefApi);
  private readonly route = inject(ActivatedRoute);
  protected readonly base = STOCK_BASE;
  protected readonly when = dateTime;
  readonly itemId = this.route.snapshot.paramMap?.get('id') ?? '';
  readonly warehouseId = this.route.snapshot.paramMap?.get('warehouse') ?? '';
  readonly context = signal<InventoryContext | null>(null);
  readonly lots = signal<StockLot[]>([]);
  readonly entries = signal<LedgerEntry[]>([]);
  readonly barangayRaw = signal('');
  readonly histPage = signal(0);
  readonly busy = signal(false);
  readonly loaded = signal(false);
  readonly readingLedger = signal(false);
  readonly notHere = signal(false);
  readonly error = signal('');
  readonly ledgerError = signal('');
  /** The stock record is longer than one reading takes, so nothing is added up from it. */
  readonly tooLong = signal(false);
  protected readonly most = countText(BigInt(LEDGER_PAGES * 50), 0);
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly itemName = computed(() => this.context()?.items.find((i) => i.id === this.itemId)?.name ?? '');
  readonly warehouseName = computed(() => this.context()?.warehouses.find((w) => w.id === this.warehouseId)?.name ?? '');
  /** The item in this warehouse, its batches summed as Inventory's row sums them (the item's current unit first). */
  readonly row = computed((): ItemRow | null => {
    const w = this.context()?.warehouses.find((x) => x.id === this.warehouseId);
    const rows = tallyRows(w ? [w] : [], this.lots(), this.serverClock.near()).filter((r): r is ItemRow => r.kind === 'item');
    const unit = this.context()?.items.find((i) => i.id === this.itemId)?.unit_code;
    return rows.find((r) => r.unit === unit) ?? rows[0] ?? null;
  });
  /** The item's batches here, as the item's and the warehouse's pages list them. */
  readonly batches = computed(() => {
    const r = this.row();
    return r ? stockRows([r.warehouse], r.lots, this.serverClock.near()) : [];
  });
  readonly status = computed(() => (this.row() ? STOCK_STATUS[this.row()!.status] : null));
  readonly barangay = computed(() => (this.barangayRaw() ? barangayShort(this.barangayRaw()) : ''));
  readonly ledgerShown = computed(() => !!this.context()?.capabilities.view_ledger);
  readonly canReceive = computed(
    () =>
      !!this.context()?.capabilities.receive_stock &&
      warehouseInUse(this.context()?.warehouses.find((w) => w.id === this.warehouseId) ?? {}),
  );
  /** What the stock record says, only when it adds up to In stock: never a figure that does not. */
  readonly counted = computed(() => {
    const r = this.row();
    if (!r || this.readingLedger() || this.ledgerError() || this.tooLong()) return null;
    if (r.inStock === null) return null;
    const t = tallyOf(this.entries(), new Set(r.lots.map((l) => l.lot_id)), r.precision);
    return t && tallyAddsUp(t, r.inStock) ? t : null;
  });
  readonly countFailed = computed(() => {
    const r = this.row();
    if (!r || r.inStock === null || !this.ledgerShown() || this.readingLedger()) return '';
    if (this.ledgerError() || this.tooLong()) return '';
    return this.counted() ? '' : 'Stock may have moved while it was read. Try again.';
  });
  /** "…" while counting, "—" when there is nothing to count or it could not be counted. */
  readonly countWord = computed(() => (this.readingLedger() ? '…' : '—'));
  readonly lines = computed(() => (this.counted() ? tallyLines(this.counted()!, this.row()!.precision) : []));
  readonly held = computed(() => (this.row() ? heldLine(this.row()!) : ''));
  readonly units = computed(() => (this.row() ? unitFor(this.row()!.inStock === 1n ? 1 : 2, this.row()!.unit) : ''));
  /** The lines under In stock on one row ("3 moved in · 3 moved out · 20 held for hand-out"), so the tiles stay short. */
  readonly notes = computed(() => [...this.lines(), this.held()].filter(Boolean).join(' · '));
  /** How many batches hold what is in stock ('' when none does). */
  readonly batchCount = computed(() => {
    const n = (this.row()?.lots ?? []).filter((l) => Number(l.balance.on_hand ?? 0) > 0).length;
    return !n ? '' : n === 1 ? 'In 1 batch' : 'In ' + n + ' batches';
  });
  readonly events = computed(() => {
    const r = this.row();
    if (!r) return [];
    const names = new Map((this.context()?.warehouses ?? []).map((w) => [w.id, w.name]));
    return stockEvents(this.entries(), new Set(r.lots.map((l) => l.lot_id)), r.precision, (id) => names.get(id) ?? '');
  });
  readonly pageEvents = computed(() => pageOf(this.events(), this.histPage()).rows);
  private epoch = 0;
  private controller: AbortController | null = null;

  constructor() {
    effect(() => {
      JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]);
      const view = this.canView();
      untracked(() => {
        this.reset();
        if (view) void this.load();
      });
    });
    inject(DestroyRef).onDestroy(() => this.reset());
  }
  private reset() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.lots.set([]);
    this.entries.set([]);
    this.barangayRaw.set('');
    this.histPage.set(0);
    this.busy.set(false);
    this.loaded.set(false);
    this.readingLedger.set(false);
    this.notHere.set(false);
    this.error.set('');
    this.ledgerError.set('');
    this.tooLong.set(false);
  }
  n(v: bigint) {
    return countText(v, this.row()?.precision ?? 0);
  }
  lotName(id: string) {
    const l = this.row()?.lots.find((x) => x.lot_id === id);
    return l ? batchName(l.lot_code) : 'Batch';
  }
  /** Reads the stock context, this item's batches in this warehouse, then its whole stock record and the barangay's name. */
  async load() {
    if (this.busy()) return;
    if (!this.itemId || !this.warehouseId) return this.notHere.set(true);
    const epoch = ++this.epoch;
    this.controller?.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.busy.set(true);
    this.error.set('');
    this.ledgerError.set('');
    this.tooLong.set(false);
    try {
      const ctx = await this.stock.context(signal);
      if (epoch !== this.epoch) return;
      const w = ctx?.warehouses.find((x) => x.id === this.warehouseId),
        i = ctx?.items.find((x) => x.id === this.itemId);
      // Only an item and a warehouse the person works with open; the page says so for any other.
      if (!ctx?.capabilities.view_inventory || !w || !i) {
        this.context.set(ctx);
        this.notHere.set(true);
        return;
      }
      const lots = await readAllLots(this.stock, w.id, i.id, signal);
      if (epoch !== this.epoch) return;
      this.context.set(ctx);
      this.lots.set(lots.filter((l) => l.item.id === i.id && l.warehouse.id === w.id));
      this.loaded.set(true);
      this.readingLedger.set(ctx.capabilities.view_ledger);
      const [entries, names] = await Promise.allSettled([
        ctx.capabilities.view_ledger ? readLedger(this.stock, i.id, w.id, signal) : Promise.resolve([]),
        this.relief.barangays(signal),
      ]);
      if (epoch !== this.epoch) return;
      if (entries.status === 'fulfilled') {
        this.entries.set(entries.value);
        this.histPage.set(0);
      } else if (entries.reason instanceof LedgerTooLong) {
        this.entries.set([]);
        this.histPage.set(0);
        this.tooLong.set(true);
      } else this.ledgerError.set('What came in and went out could not be read. ' + describeError(entries.reason));
      if (names.status === 'fulfilled') this.barangayRaw.set(names.value.find((b) => b.id === w.barangay_id)?.name ?? '');
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (e instanceof ApiError && [403, 404].includes(e.status)) this.notHere.set(true);
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) {
        this.busy.set(false);
        this.readingLedger.set(false);
      }
    }
  }
}
