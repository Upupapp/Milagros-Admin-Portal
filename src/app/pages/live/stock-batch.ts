import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError, noSuchRecord } from '../../core/api-client';
import { fmtDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { barangayName, barangayShort } from '../../core/barangays';
import { ReliefApi, type ReliefItem, type ReliefWarehouse } from '../../core/relief-api';
import { batchName } from '../../core/relief-batch-name';
import { qtyUnit } from '../../core/relief-qty';
import { ReliefStockApi, type InventoryContext, type LedgerEntry, type StockLot } from '../../core/relief-stock-api';
import { STOCK_STATUS, stockStatus, useFirst } from '../../core/relief-stock-status';
import { categoryText, expiryText, unitText } from '../../core/relief-stock-table';
import { readLedgerFrom } from '../../core/relief-stock-tally';
import { warehouseInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
import { Pager, pageOf } from '../pager';
import { BatchExpiry } from './batch-expiry';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { StockHistory } from './stock-history';
import { STOCK_BASE } from './stock-list';

/**
 * A batch's own page (master table, Ella, 22 Dec 2026), opened from a row of Inventory: what it holds now (on hand, held
 * for families, free to give), its item and warehouse, its expiry and deliveries, and its whole history ten
 * to a page (what Stock movements showed). Its tasks are buttons here, each shown only to someone who can do it. Back
 * returns to the table as it was left (its filters are in its address).
 */
@Component({
  selector: 'app-stock-batch',
  imports: [RouterLink, Icon, BackLink, BatchExpiry, NotHere, Pager, ReliefTabs, StockHistory],
  template: `
    @if (canView()) {
      <app-relief-tabs scope="none" active="stock" />
    }
    <header class="rhead">
      <a class="rlink" [appBackLink]="[base, 'inventory']" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Inventory') }}</a>
      @if (lot(); as l) {
        <h2>{{ l.item.name }} · {{ batchName(l.lot_code) }}</h2>
        <span class="pill plain {{ status()!.tone }}" [attr.title]="status()!.title">{{ status()!.label }}</span>
        @if (soon()) {
          <!-- DR-54: expires within 3 months, so it goes out before newer stock. -->
          <span class="pill plain tone-gold" title="Expires within 3 months: give it before newer stock.">Use first</span>
        }
        <span class="lead">{{ l.warehouse.name }}{{ barangay() ? ' · ' + barangay() : '' }}</span>
        <span class="sp"></span>
        <button type="button" class="ibtn" aria-label="Refresh this batch" title="Refresh this batch" [disabled]="busy()" (click)="load()">
          <app-icon name="rotate" [size]="16" />
        </button>
      } @else {
        <h2>Stock batch</h2>
      }
    </header>
    @if (!canView()) {
      <section class="rcard">
        <h2>Stock access unavailable</h2>
        <p>You need Relief &amp; logistics access (View) and this warehouse’s barangay. Ask the Super Admin.</p>
      </section>
    } @else if (notHere()) {
      <app-not-here what="batch" [to]="[base, 'inventory']" label="Back to Inventory" />
    } @else if (error()) {
      <div class="rnote bad racts" role="alert">
        <span>{{ error() }}</span><span class="sp"></span
        ><button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button>
      </div>
    } @else if (!lot()) {
      <p class="rhint" role="status" aria-live="polite">Reading the batch…</p>
    }
    @if (lot(); as l) {
      @if (l.expiry_kind === 'unknown' && l.record_expiry) {
        <app-batch-expiry [lot]="l" (changed)="load()" />
      }
      <div class="bgrid">
        <section class="rcard" aria-labelledby="now-h">
          <h2 id="now-h">Stock now</h2>
          <dl class="rkv">
            <div>
              <dt>On hand</dt>
              <dd>{{ amount(l.balance.on_hand, l) }}</dd>
            </div>
            <div>
              <dt>Held for families</dt>
              <dd>{{ amount(l.balance.reserved, l) }}</dd>
            </div>
            <div class="free">
              <dt>Free to give</dt>
              <dd>{{ amount(l.balance.available, l) }}</dd>
            </div>
          </dl>
          <dl class="rrows">
            <div>
              <dt>Expires</dt>
              <dd>{{ expires(l) }}</dd>
            </div>
            <div>
              <dt>Starting count</dt>
              @if (l.opening.state === 'declared') {
                <dd>{{ qty(l.opening.declaration.quantity, l) }} · counted {{ day(l.opening.declaration.occurred_at) }}</dd>
              } @else {
                <dd class="later">Not counted yet: enter it on Receive stock first</dd>
              }
            </div>
            @if (item(); as i) {
              <div>
                <dt>Low-stock level</dt>
                <dd>{{ qty(i.low_buffer, l) }}</dd>
              </div>
            }
          </dl>
          @if (canReceive() || canCorrect() || canMove()) {
            <div class="racts rfoot">
              @if (canReceive()) {
                <a class="btn primary" [routerLink]="[base, 'stock-receive']" [queryParams]="{ lot: l.lot_id }"
                  ><app-icon name="download" [size]="16" />Receive into this batch</a
                >
              }
              @if (canCorrect()) {
                <a class="btn" [routerLink]="[base, 'stock-adjust']" [queryParams]="{ warehouse: l.warehouse.id, lot: l.lot_id }"
                  ><app-icon name="edit" [size]="16" />Correct this count</a
                >
              }
              @if (canMove()) {
                <a class="btn" [routerLink]="[base, 'stock-move']" [queryParams]="{ warehouse: l.warehouse.id, lot: l.lot_id }"
                  ><app-icon name="arrow" [size]="16" />Move stock</a
                >
              }
            </div>
          }
        </section>
        <section class="rcard" aria-labelledby="about-h">
          <h2 id="about-h">Item and warehouse</h2>
          <dl class="rrows">
            <div>
              <dt>Item</dt>
              <dd>{{ l.item.name }}{{ category() ? ' · ' + category() : '' }}{{ l.item.active ? '' : ' · not in use' }}</dd>
            </div>
            <div>
              <dt>Counted in</dt>
              <dd>{{ unit(l) }}</dd>
            </div>
            <div>
              <dt>Warehouse</dt>
              <dd>{{ l.warehouse.name }}</dd>
            </div>
            @if (barangayLong(); as b) {
              <div>
                <dt>Barangay</dt>
                <dd>{{ b }}</dd>
              </div>
            }
            @if (warehouse()?.address; as a) {
              <div>
                <dt>Address</dt>
                <dd>{{ a }}</dd>
              </div>
            }
          </dl>
          @if (ledgerShown()) {
            <h3>Deliveries received</h3>
            <ul class="rcpts">
              @for (r of receipts().slice(0, 3); track r.movement_id) {
                <li>
                  <span><b>{{ qty(r.quantity, l) }}</b>{{ r.provider ? ' from ' + r.provider : '' }}{{ r.reference ? ' · Ref. ' + r.reference : '' }}</span>
                  <small>{{ day(r.occurred_at) }}</small>
                </li>
              } @empty {
                <li class="rhint">{{ readingLedger() ? 'Reading…' : ledgerError() ? 'They could not be read.' : 'None yet.' }}</li>
              }
            </ul>
            @if (receipts().length > 3) {
              <p class="rhint">{{ receipts().length - 3 }} more in the history below.</p>
            }
            @if (newer()) {
              <p class="rhint">Newer deliveries may not be here yet: see the history below.</p>
            }
          }
          <div class="racts rfoot">
            <a class="btn" [routerLink]="[base, 'items', l.item.id]"><app-icon name="box" [size]="16" />Open item</a>
            <a class="btn" [routerLink]="[base, 'warehouses', l.warehouse.id]"><app-icon name="building" [size]="16" />Open warehouse</a>
          </div>
        </section>
      </div>
      <section class="rcard" aria-labelledby="hist-h">
        <div class="rtitle">
          <h2 id="hist-h">History</h2>
          <app-pager [total]="entries().length" [(page)]="histPage" label="Pages of this batch’s history" />
        </div>
        @if (!ledgerShown()) {
          <p class="rhint">Your access does not include the stock record.</p>
        } @else {
          @if (ledgerError()) {
            <p class="rnote bad" role="alert">{{ ledgerError() }}</p>
          }
          @if (newer()) {
            <div class="rnote warn racts">
              <span>This batch has more than {{ entries().length.toLocaleString('en-PH') }} changes. The newest aren’t here yet.</span
              ><span class="sp"></span
              ><button type="button" class="btn small" [disabled]="readingLedger()" (click)="readOn()">
                {{ readingLedger() ? 'Reading…' : 'Show newer changes' }}
              </button>
            </div>
          }
          @if (entries().length) {
            <app-stock-history [entries]="pageEntries()" />
          } @else if (!ledgerError()) {
            <p class="rhint">{{ readingLedger() ? 'Reading the history…' : 'No movements for this batch yet.' }}</p>
          }
        }
      </section>
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      .rhead .pill { flex: none; }
      /* Two cards side by side on a wide screen, one height, their buttons on the bottom line. */
      .bgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); align-items: stretch; }
      @media (max-width: 900px) { .bgrid { grid-template-columns: minmax(0, 1fr); } }
      /* Ella (22 Dec 2026): three figures; Free to give takes the full row, so no tile is left empty. */
      .rkv .free { background: var(--brand-50); grid-column: 1 / -1; }
      .rkv .free dd { color: var(--brand-700); }
      .rrows > div:first-child { border-top: 0; padding-top: 0; }
      .rrows > div { grid-template-columns: 8rem minmax(0, 1fr); }
      /* 30 Dec 2026: on a tablet the card is as wide as the page, so its facts stand two in a row. */
      @media (min-width: 620px) and (max-width: 900px) {
        .rrows { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--s-5); }
        .rrows > div { grid-template-columns: 6rem minmax(0, 1fr); }
        .rrows > div:nth-child(2) { border-top: 0; padding-top: 0; }
        .rrows > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
      }
      .rcpts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
      .rcpts li { display: flex; justify-content: space-between; gap: var(--s-2); padding: var(--s-1) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--text); }
      .rcpts li:first-child { border-top: 0; }
      .rcpts b { font-weight: 500; color: var(--ink); }
      .rcpts small { flex: none; color: var(--muted); font-size: var(--fs-xs); }
      .rtitle app-pager { margin-left: auto; }
    `,
  ],
})
export class StockBatchPage {
  private readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly stock = inject(ReliefStockApi);
  private readonly relief = inject(ReliefApi);
  private readonly route = inject(ActivatedRoute);
  private readonly expiry = viewChild(BatchExpiry);
  /** Leaving asks first when the expiry was filled in and not saved (`leaveTyped`). */
  readonly typed = {
    dirty: () => this.expiry()?.typed.dirty() ?? false,
    leave: () => this.expiry()?.typed.leave() ?? true,
    keep: () => this.expiry()?.typed.keep(),
  };
  protected readonly base = STOCK_BASE;
  protected readonly batchName = batchName;
  protected readonly expires = expiryText;
  readonly lotId = this.route.snapshot.paramMap?.get('lot') ?? '';
  readonly context = signal<InventoryContext | null>(null);
  readonly lot = signal<StockLot | null>(null);
  readonly warehouse = signal<ReliefWarehouse | null>(null);
  readonly item = signal<ReliefItem | null>(null);
  readonly barangayRaw = signal('');
  /** The batch's history, newest first. */
  readonly entries = signal<LedgerEntry[]>([]);
  /** Where reading stopped, when the history is longer than one reading takes; null once its newest entry is here. */
  readonly newer = signal<string | null>(null);
  readonly histPage = signal(0);
  readonly busy = signal(false);
  readonly readingLedger = signal(false);
  readonly notHere = signal(false);
  readonly error = signal('');
  readonly ledgerError = signal('');
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly status = computed(() => (this.lot() ? STOCK_STATUS[stockStatus(this.lot()!, this.serverClock.near())] : null));
  /** DR-54: "Use first" when it expires within 3 months and can still be given. */
  readonly soon = computed(() => !!this.lot() && useFirst(this.lot()!, this.serverClock.near()));
  readonly barangay = computed(() => (this.barangayRaw() ? barangayShort(this.barangayRaw()) : ''));
  readonly barangayLong = computed(() => (this.barangayRaw() ? barangayName(this.barangayRaw()) : ''));
  readonly category = computed(() => categoryText(this.item()?.category));
  /** Receive needs the Receive stock capability; Correct, Adjust stock on this warehouse; Move, either stage B task. */
  readonly canReceive = computed(() => !!this.context()?.capabilities.receive_stock && this.inUse());
  readonly canCorrect = computed(
    () =>
      !!this.context()?.capabilities.adjust_stock &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'Adjust stock') &&
      this.inUse(),
  );
  /** Remove warehouse (22 Dec 2026): a removed warehouse takes no stock and its counts stay; its stock can still move out. */
  readonly inUse = computed(() => {
    const id = this.lot()?.warehouse.id;
    return warehouseInUse(this.context()?.warehouses.find((w) => w.id === id) ?? {});
  });
  readonly canMove = computed(() => {
    const c = this.context()?.capabilities;
    return !this.access.viewingAs() && !!c?.transfer_stock;
  });
  readonly ledgerShown = computed(() => !!this.context()?.capabilities.view_ledger);
  /** Deliveries into this batch, newest first, as the history lists them. */
  readonly receipts = computed(() => this.entries().filter((e) => e.kind === 'stock_receive'));
  readonly pageEntries = computed(() => pageOf(this.entries(), this.histPage()).rows);
  private epoch = 0;
  private controller: AbortController | null = null;
  /** The reading of the history under way or last done: a newer one stops it. */
  private history: AbortController | null = null;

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
    this.history?.abort();
    this.history = null;
    this.context.set(null);
    this.lot.set(null);
    this.warehouse.set(null);
    this.item.set(null);
    this.barangayRaw.set('');
    this.entries.set([]);
    this.newer.set(null);
    this.histPage.set(0);
    this.busy.set(false);
    this.readingLedger.set(false);
    this.notHere.set(false);
    this.error.set('');
    this.ledgerError.set('');
  }
  amount(v: string | null, l: StockLot) {
    return v === null ? 'Not counted' : qtyUnit(v, l.unit.unit_code);
  }
  qty(v: string, l: StockLot) {
    return qtyUnit(v, l.unit.unit_code);
  }
  unit(l: StockLot) {
    return unitText(l.unit.unit_code, l.unit.precision);
  }
  day(iso: string) {
    return fmtDate(iso);
  }
  async load() {
    if (this.busy() || !this.lotId) {
      if (!this.lotId) this.notHere.set(true);
      return;
    }
    const epoch = this.epoch,
      signal = this.controller?.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      const [ctx, lot] = await Promise.all([this.stock.context(signal), this.stock.balance(this.lotId, signal)]);
      if (epoch !== this.epoch) return;
      if (lot.lot_id !== this.lotId) throw new ApiError(409, 'TARGET_MISMATCH', 'The batch read does not match the one asked for');
      this.context.set(ctx);
      this.lot.set(lot);
      // A long history takes many reads; nothing else on the page waits for it.
      if (ctx?.capabilities.view_ledger) void this.readHistory(false);
      // The item's and warehouse's own records, and the barangay's name, add facts; the page stands without them.
      const [w, i, names] = await Promise.allSettled([
        this.relief.warehouse(lot.warehouse.id, signal),
        this.relief.item(lot.item.id, signal),
        this.relief.barangays(signal),
      ]);
      if (epoch !== this.epoch) return;
      this.warehouse.set(w.status === 'fulfilled' && w.value.id === lot.warehouse.id ? w.value : null);
      this.item.set(i.status === 'fulfilled' && i.value.id === lot.item.id ? i.value : null);
      if (names.status === 'fulfilled') this.barangayRaw.set(names.value.find((b) => b.id === lot.warehouse.barangay_id)?.name ?? '');
    } catch (e) {
      if (epoch !== this.epoch) return;
      // Matrix G N22.b: a link whose batch id the server can't read (/inventory/bogus, /stock-ledger?lot=X) is a batch
      // that is not here, with the way back, not "Id: enter a valid ID" and a Try again that can't help.
      if ((e instanceof ApiError && e.status === 403) || noSuchRecord(e, 'lot_id')) this.notHere.set(true);
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /**
   * Reads the history to its end and turns it round, newest first, ten entries to a page. The server lists it oldest first, and
   * shown that way History began with the first count and Deliveries received named the three oldest (25 Dec 2026). `more`
   * reads on from where the last reading stopped.
   */
  private async readHistory(more: boolean) {
    const lot = this.lot(),
      from = more ? (this.newer() ?? undefined) : undefined;
    if (!lot) return;
    this.history?.abort();
    const mine = (this.history = new AbortController());
    this.readingLedger.set(true);
    try {
      const r = await readLedgerFrom(this.stock, lot.item.id, lot.warehouse.id, lot.lot_id, from, mine.signal);
      if (mine !== this.history) return;
      this.entries.set([...r.entries.reverse(), ...(more ? this.entries() : [])]);
      this.newer.set(r.next);
      this.histPage.set(0);
      this.ledgerError.set('');
    } catch (e) {
      if (mine !== this.history) return;
      // What was read before stays when only reading on failed.
      if (!more) {
        this.entries.set([]);
        this.newer.set(null);
      }
      this.ledgerError.set((more ? 'Newer changes could not be read. ' : 'The history could not be read. ') + describeError(e));
    } finally {
      if (mine === this.history) this.readingLedger.set(false);
    }
  }
  /** Show newer changes, on a batch with more entries than one reading takes. */
  async readOn() {
    if (this.readingLedger() || !this.newer()) return;
    await this.readHistory(true);
  }
}
