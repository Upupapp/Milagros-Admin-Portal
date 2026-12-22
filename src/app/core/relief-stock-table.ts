import { signal } from '@angular/core';
import { describeError } from './api-client';
import { barangayShort } from './barangays';
import { fmtDate } from './dates';
import type { ReliefApi } from './relief-api';
import { batchName } from './relief-batch-name';
import { fromUnits, toUnits } from './relief-plan';
import { plainQty } from './relief-qty';
import { readAllLots, type InventoryContext, type ReliefStockApi, type StockLot, type WarehouseSummary } from './relief-stock-api';
import { stockStatus, type StockStatus } from './relief-stock-status';
import { lotHoldsStock, warehouseInUse } from './relief-warehouse-remove';

/**
 * Inventory as one master table (Ella, 22 Dec 2026): every batch in every warehouse the person works with, one row each,
 * and one "No stock yet" row for a warehouse that holds none, so a new warehouse shows the moment it is made.
 */
export type StockRow =
  | { kind: 'lot'; key: string; lot: StockLot; warehouse: WarehouseSummary; status: StockStatus }
  | { kind: 'empty'; key: string; warehouse: WarehouseSummary };

/** The Status filter: All, then each status as Inventory's rows show it. */
export type StockFilter = 'all' | StockStatus;
export const STOCK_FILTERS: readonly { key: StockFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'available', label: 'Available' },
  { key: 'low', label: 'Low' },
  { key: 'out', label: 'Out' },
  { key: 'uncounted', label: 'Not counted' },
  { key: 'expired', label: 'Expired' },
  { key: 'quarantined', label: 'Set aside' },
];
/** A Status filter from an address (`?status=low`, or the older `?level=low`); All for anything else. */
export function stockFilterOf(value: string | null | undefined): StockFilter {
  return STOCK_FILTERS.some((f) => f.key === value) ? (value as StockFilter) : 'all';
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/**
 * Rows by warehouse, then item, then batch; a warehouse with no batch keeps its place as one "No stock yet" row. A removed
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
/**
 * Whether a row stays under the filters. Search looks in the item, the batch, the warehouse and its barangay. Low keeps
 * every batch at or below its low-stock level (an empty one too), as the Overview's Low stock counts them; a status
 * hides the "No stock yet" rows.
 */
export function matchesStock(row: StockRow, f: StockQuery, barangay: (id: string) => string = () => ''): boolean {
  if (f.warehouse && row.warehouse.id !== f.warehouse) return false;
  if (f.status !== 'all') {
    if (row.kind !== 'lot') return false;
    if (f.status === 'low' ? row.lot.balance.low_stock !== true : row.status !== f.status) return false;
  }
  const q = f.q.trim().toLowerCase();
  if (!q) return true;
  const words = [row.warehouse.name, barangay(row.warehouse.barangay_id)];
  if (row.kind === 'lot') words.push(row.lot.item.name, row.lot.lot_code, batchName(row.lot.lot_code));
  return words.some((w) => w.toLowerCase().includes(q));
}

/** Held for families and set aside together, in the batch's unit ("20 held"); '' when nothing is held. */
export function heldNote(l: StockLot): string {
  const p = l.unit.precision,
    held = (toUnits(l.balance.reserved ?? '0', p) ?? 0n) + (toUnits(l.balance.quarantined ?? '0', p) ?? 0n);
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
  }
  async load(scope: { warehouse?: string; item?: string } = {}, signal?: AbortSignal) {
    const run = ++this.run;
    this.loading.set(true);
    this.error.set('');
    try {
      const [ctx] = await Promise.all([this.stock.context(signal), this.readBarangays(signal)]);
      if (run !== this.run) return;
      this.context.set(ctx);
      if (!ctx?.capabilities.view_inventory) {
        this.lots.set([]);
        return;
      }
      // An item is kept only in its own office's warehouses: the server refuses to read it in another office's (one
      // refusal would fail the whole read), so an item's page reads only those.
      const office = scope.item ? ctx.items.find((i) => i.id === scope.item)?.office_id : undefined;
      const warehouses = ctx.warehouses.filter(
        (w) => (!scope.warehouse || w.id === scope.warehouse) && (!office || w.office_id === office),
      );
      const pages = await Promise.all(warehouses.map((w) => readAllLots(this.stock, w.id, scope.item, signal)));
      if (run === this.run) this.lots.set(pages.flat());
    } catch (e) {
      if (run === this.run) this.error.set(describeError(e));
    } finally {
      if (run === this.run) {
        this.loading.set(false);
        this.loaded.set(true);
      }
    }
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
