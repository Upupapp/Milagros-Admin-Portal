import { computed, signal } from '@angular/core';
import { describeError } from './api-client';
import { barangayShort } from './barangays';
import { fmtDate, shownFrom } from './dates';
import type { ReliefApi } from './relief-api';
import { batchName } from './relief-batch-name';
import { fromUnits, toUnits } from './relief-plan';
import { plainQty } from './relief-qty';
import { readAllLots, type InventoryContext, type ReliefStockApi, type StockLot, type WarehouseSummary } from './relief-stock-api';
import { stockStatus, type StockStatus } from './relief-stock-status';
import { lotHoldsStock, warehouseInUse } from './relief-warehouse-remove';

/**
 * A warehouse's and an item's own pages list their batches, one row each, and one "No stock yet" row for a warehouse that
 * holds none. Inventory itself sums the batches into one row per item per warehouse (`relief-stock-tally.ts`).
 */
export type StockRow =
  | { kind: 'lot'; key: string; lot: StockLot; warehouse: WarehouseSummary; status: StockStatus }
  | { kind: 'empty'; key: string; warehouse: WarehouseSummary };

/**
 * The Status filter: All, then the statuses that need someone (plain tally, Ella, 22 Dec 2026: All / Low / Out / Expired /
 * Not counted). An older `?status=available` address opens All.
 */
/** `use_first` (matrix G, DR-54): an item with a batch to give before newer stock, expiring within 3 months. */
export type StockFilter = 'all' | Exclude<StockStatus, 'available'> | 'use_first';
export const STOCK_FILTERS: readonly { key: StockFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'use_first', label: 'Use first' },
  { key: 'low', label: 'Low' },
  { key: 'out', label: 'Out' },
  { key: 'expired', label: 'Expired' },
  { key: 'uncounted', label: 'Not counted' },
];
/** A Status filter from an address (`?status=low`, or the older `?level=low`); All for anything else. */
export function stockFilterOf(value: string | null | undefined): StockFilter {
  return STOCK_FILTERS.some((f) => f.key === value) ? (value as StockFilter) : 'all';
}
/** True when an address asked for a Status filter that does not exist (`?status=xx`), so the page can say so. */
export const unknownStockFilter = (value: string | null | undefined) => !!value && stockFilterOf(value) === 'all' && value !== 'all';

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/**
 * Batch rows by warehouse, then item, then batch; a warehouse with no batch keeps its place as one "No stock yet" row. A removed
 * warehouse (Remove warehouse, 22 Dec 2026) has no row, except its batches that still hold stock: stock is never hidden.
 */
export function stockRows(warehouses: readonly WarehouseSummary[], lots: readonly StockLot[], now = Date.now()): StockRow[] {
  const removed = new Set(warehouses.filter((w) => !warehouseInUse(w)).map((w) => w.id));
  lots = lots.filter((l) => !removed.has(l.warehouse.id) || lotHoldsStock(l));
  const rows: StockRow[] = lots.map((lot) => ({
    kind: 'lot',
    key: lot.lot_id,
    lot,
    warehouse: warehouses.find((w) => w.id === lot.warehouse.id) ?? lot.warehouse,
    status: stockStatus(lot, now),
  }));
  for (const w of warehouses)
    if (!removed.has(w.id) && !lots.some((l) => l.warehouse.id === w.id)) rows.push({ kind: 'empty', key: 'empty:' + w.id, warehouse: w });
  return rows.sort(
    (a, b) =>
      byName(a.warehouse.name, b.warehouse.name) ||
      a.warehouse.id.localeCompare(b.warehouse.id) ||
      byName(a.kind === 'lot' ? a.lot.item.name : '', b.kind === 'lot' ? b.lot.item.name : '') ||
      byName(a.kind === 'lot' ? batchName(a.lot.lot_code) : '', b.kind === 'lot' ? batchName(b.lot.lot_code) : ''),
  );
}

export interface StockQuery {
  q: string;
  warehouse: string;
  status: StockFilter;
}
/** Held for families, in the batch's unit ("20 held"); '' when nothing is held. */
export function heldNote(l: StockLot): string {
  const p = l.unit.precision,
    held = toUnits(l.balance.reserved ?? '0', p) ?? 0n;
  return held > 0n ? plainQty(fromUnits(held, p)) + ' held' : '';
}

/** A batch's expiry as the portal writes dates (Manila), or what is known about it. */
export function expiryText(l: Pick<StockLot, 'expiry_kind' | 'expires_on'>): string {
  return l.expiry_kind === 'known' && l.expires_on
    ? fmtDate(l.expires_on + 'T00:00:00+08:00')
    : l.expiry_kind === 'not_applicable'
      ? 'No expiry'
      : 'Not known';
}

/** "packs, whole numbers" or "kg, up to 2 decimal places": how an item is counted. */
export function unitText(unit: string, precision: number): string {
  return unit + ', ' + (precision ? 'up to ' + precision + (precision === 1 ? ' decimal place' : ' decimal places') : 'whole numbers');
}
/** An item's category in plain words ("Food"); '' when not set. */
export function categoryText(category: string | null | undefined): string {
  return category ? category[0]!.toUpperCase() + category.slice(1) : '';
}

/**
 * The stock a page shows: the person's stock context, every batch of their warehouses (one warehouse's, or one item's,
 * when the page is about it) and the barangays' names. Read again with `load`; a later read wins over an earlier one.
 */
export class StockBook {
  readonly context = signal<InventoryContext | null>(null);
  readonly lots = signal<StockLot[]>([]);
  readonly barangays = signal<ReadonlyMap<string, string>>(new Map());
  readonly loading = signal(false);
  /** True once a read has finished, so "nothing here" is never said before the answer. */
  readonly loaded = signal(false);
  readonly error = signal('');
  /** When the lots shown were read, '' before the first answer: after a failed read they stay, and the page says so. */
  readonly readAt = signal('');
  /** Why the last read failed and, when an earlier list is still shown, from when that is. */
  readonly failure = computed(() => this.error() && this.error() + shownFrom(this.readAt()));
  private run = 0;
  constructor(
    private readonly stock: Pick<ReliefStockApi, 'context' | 'inventory'>,
    private readonly relief: Pick<ReliefApi, 'barangays'>,
  ) {}
  /** Stops a read in progress from landing (the person changed). */
  clear() {
    this.run++;
    this.context.set(null);
    this.lots.set([]);
    this.loading.set(false);
    this.loaded.set(false);
    this.error.set('');
    this.readAt.set('');
  }
  /** True when everything was read; false when it failed or another read took over (what was shown then stays). */
  async load(scope: { warehouse?: string; item?: string } = {}, signal?: AbortSignal): Promise<boolean> {
    const run = ++this.run;
    this.loading.set(true);
    this.error.set('');
    try {
      const [ctx] = await Promise.all([this.stock.context(signal), this.readBarangays(signal)]);
      if (run !== this.run) return false;
      // The first time, the page's buttons don't wait for the batches.
      if (!this.readAt()) this.context.set(ctx);
      if (!ctx?.capabilities.view_inventory) {
        this.show(ctx, []);
        return true;
      }
      // An item is kept only in its own office's warehouses: the server refuses to read it in another office's (one
      // refusal would fail the whole read), so an item's page reads only those.
      const office = scope.item ? ctx.items.find((i) => i.id === scope.item)?.office_id : undefined;
      const warehouses = ctx.warehouses.filter(
        (w) => (!scope.warehouse || w.id === scope.warehouse) && (!office || w.office_id === office),
      );
      const pages = await Promise.all(warehouses.map((w) => readAllLots(this.stock, w.id, scope.item, signal)));
      if (run !== this.run) return false;
      this.show(ctx, pages.flat());
      return true;
    } catch (e) {
      if (run === this.run) this.error.set(describeError(e));
      return false;
    } finally {
      if (run === this.run) {
        this.loading.set(false);
        this.loaded.set(true);
      }
    }
  }
  private show(ctx: InventoryContext | null, lots: StockLot[]) {
    this.context.set(ctx);
    this.lots.set(lots);
    this.readAt.set(new Date().toISOString());
  }
  private async readBarangays(signal?: AbortSignal) {
    if (this.barangays().size) return;
    try {
      const list = await this.relief.barangays(signal);
      this.barangays.set(new Map(list.map((b) => [b.id, b.name])));
    } catch {
      // Names only: without them a warehouse is shown without its barangay.
    }
  }
  /** "Brgy. Tawad" for a table cell; '' when the name is not known. */
  barangay(id: string): string {
    const name = this.barangays().get(id);
    return name ? barangayShort(name) : '';
  }
}
