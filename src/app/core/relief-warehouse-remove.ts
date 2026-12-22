import { ApiError, describeError } from './api-client';
import type { ReliefReferenceEdit, ReliefWarehouse, ReliefWarehouseData } from './relief-api';
import { readAllLots, type InventoryContext, type ReliefStockApi, type StockLot } from './relief-stock-api';

/**
 * Remove warehouse (Ella, 22 Dec 2026, "let me delete a warehouse"): a warehouse is never deleted. Removing it archives it
 * (`active: false` on PATCH /staff/relief-warehouses/:id); Bring back sets it active again. Only an empty warehouse is
 * offered for removal, because stock left in an archived one can no longer be received, corrected or planned from.
 */

/** In use unless it was removed (archived); an older server sends no flag, and then every warehouse is in use. */
export const warehouseInUse = (w: { active?: boolean }) => w.active !== false;

/** The stock context with only the warehouses in use: what a page that picks a warehouse offers. */
export function withWarehousesInUse(c: InventoryContext | null): InventoryContext | null {
  return c ? { ...c, warehouses: c.warehouses.filter(warehouseInUse) } : c;
}

const more = (d: string | null | undefined) => d !== null && d !== undefined && Number(d) > 0;
/** True when a batch has goods on hand, held for requests or kept back by the server. A batch never counted has none recorded. */
export const lotHoldsStock = (l: Pick<StockLot, 'balance'>) =>
  more(l.balance.on_hand) || more(l.balance.reserved) || more(l.balance.quarantined);

/** Read again just before removing, so a warehouse that took in stock since the page was read is not removed. */
export async function warehouseHoldsStock(stock: Pick<ReliefStockApi, 'inventory'>, id: string, signal?: AbortSignal) {
  return (await readAllLots(stock, id, undefined, signal)).some(lotHoldsStock);
}

/** The edit that removes or brings back a warehouse: every other field as read, at the version read. */
export function warehouseActiveEdit(w: ReliefWarehouse, active: boolean): ReliefReferenceEdit<ReliefWarehouseData> {
  const p = w.provenance;
  return {
    client_uuid: crypto.randomUUID(),
    expected_version: w.version,
    data: {
      office_id: w.office_id,
      barangay_id: w.barangay_id,
      name: w.name,
      active,
      provenance: { source: p.source, checked_at: p.checked_at, expires_at: p.expires_at },
      // Left out, the address and description stay as they are.
      ...(w.address ? { address: w.address } : {}),
      ...(w.description ? { description: w.description } : {}),
    },
  };
}

export const REMOVE_WAREHOUSE_TEXT =
  'It stops showing in Inventory and in the lists you pick from. Its past records stay, and you can bring it back later.';
export const HOLDS_STOCK_TEXT = 'It still holds stock. Move its stock out first, then you can remove it.';
export const REMOVED_TEXT = 'Removed. It no longer shows in Inventory or the pick-lists.';
export const BROUGHT_BACK_TEXT = 'Brought back. It shows in Inventory and the pick-lists again.';

/** A refused remove or bring back in plain words; the page reads the warehouse again after any of them. */
export function warehouseActiveError(e: unknown): string {
  if (e instanceof ApiError && e.code === 'VERSION_CONFLICT')
    return 'Someone changed this warehouse just now, so nothing was saved. It has been read again: check it, then try again.';
  if (e instanceof ApiError && e.code === 'RELIEF_SOURCE_NOT_CURRENT')
    return 'Its details are past their “Check again by” date, so nothing was saved. Open Edit, check the details and save them, then try again.';
  return describeError(e);
}
