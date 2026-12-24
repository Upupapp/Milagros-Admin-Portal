import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';

/** S07-STOCK-1 proposed normal-service contract. Quantities remain exact decimal text. */
export type Decimal = string;
export type ID = string;
export type Page<T> = { items: T[]; next_cursor: string | null };
export type Unit = { unit_code: string; precision: number; item_version: number };
export type StockReason =
  'OPENING_UNKNOWN' | 'ACTION_REQUIRED' | 'REFERENCE_INACTIVE' | 'UNIT_CHANGED' | 'EXPIRY_UNKNOWN' | 'EXPIRED' | 'RECORDING_UNAVAILABLE';
/** `active` is false once the warehouse is removed (archived); the stock context sends it, a batch's own copy does not. */
export type WarehouseSummary = { id: ID; version: number; office_id: ID; name: string; barangay_id: ID; active?: boolean };
export type ItemSummary = { id: ID; version: number; office_id: ID; name: string; unit_code: string; precision: number; active: boolean };
export interface InventoryContext {
  contract: 'S07-STOCK-1';
  capabilities: {
    view_inventory: boolean;
    receive_stock: boolean;
    declare_opening: boolean;
    view_ledger: boolean;
    recover_own_commands: boolean;
    adjust_stock?: boolean;
    /** Relief stage B (backend 9c06d2b): the server's own keep-back command (not on the website, Ella, 22 Dec 2026), and move to another warehouse. Absent on an older server. */
    quarantine_stock?: boolean;
    transfer_stock?: boolean;
  };
  dependencies: { stock_recording: 'available' | 'unavailable'; entitlement: 'unavailable'; distribution: 'unavailable' };
  warehouses: WarehouseSummary[];
  items: ItemSummary[];
  /**
   * Set by `ReliefStockApi.context` (22 Dec 2026): the person has no relief office or no warehouse assigned (the relief
   * context's `office_ids` or `warehouse_ids` is an empty list), so no warehouse shows although some may exist.
   */
  unassigned?: boolean;
}
export type Opening =
  | { state: 'unknown'; declaration: null }
  | {
      state: 'declared';
      declaration: {
        command_uuid: ID;
        movement_id: ID;
        quantity: Decimal;
        unit: Unit;
        source: string;
        occurred_at: string;
        recorded_at: string;
        actor_user_id: ID;
        acting_person_id: string;
      };
    };
export interface StockLot {
  lot_id: ID;
  lot_version: number;
  warehouse: WarehouseSummary;
  item: ItemSummary;
  lot_code: string;
  unit: Unit;
  expiry_kind: 'known' | 'unknown' | 'not_applicable';
  expires_on: string | null;
  opening: Opening;
  balance: {
    on_hand: Decimal | null;
    reserved: Decimal | null;
    quarantined: Decimal | null;
    available: Decimal | null;
    low_stock: boolean | null;
  };
  receive: { allowed: boolean; reasons: StockReason[] };
  adjust?: { allowed: boolean; reasons: string[] };
  /** Relief stage B: whether this batch can be moved to another warehouse now, and why not. */
  transfer?: { allowed: boolean; reasons: string[] };
  /**
   * 25 Dec 2026: a batch whose expiry isn't known yet can be received into, and its expiry recorded later, once. Absent on
   * an older server, which refuses to receive into such a batch.
   */
  record_expiry?: { allowed: boolean; reasons: string[] };
  server_time: string;
}
export interface LotBalance {
  lot_id: ID;
  lot_version: number;
  warehouse_id: ID;
  item_id: ID;
  unit_code: string;
  precision: number;
  expiry_kind: string;
  expires_on: string | null;
  authority: 'unavailable' | 'test_only';
  availability: 'unavailable' | 'expired' | 'expiry_unknown' | 'current';
  on_hand: Decimal | null;
  reserved: Decimal | null;
  quarantined: Decimal | null;
  available: Decimal | null;
  low_stock: boolean | null;
  server_time: string;
  inventory: StockLot;
}
export interface DeclareOpening {
  client_uuid: ID;
  expected_version: number;
  expected_item_version: number;
  fields: { quantity: Decimal; occurred_at: string; source: string; reason: string };
}
export interface ReceiveStock {
  client_uuid: ID;
  expected_version: number;
  expected_item_version: number;
  fields: {
    quantity: Decimal;
    damaged: Decimal;
    occurred_at: string;
    source: string;
    provider: string;
    /** Relief stage B (backend 9c06d2b): a delivery receipt or PO number, up to 120 characters. */
    reference?: string;
    reason: string;
    follow_up: string;
    condition: 'usable';
  };
}
export interface RecordExpiry {
  client_uuid: ID;
  expected_version: number;
  expiry_kind: 'known' | 'not_applicable';
  expires_on: string | null;
  reason: string;
}
export interface StockReceipt {
  command_uuid: ID;
  kind: 'stock_opening' | 'stock_receive';
  movement_id: ID;
  lot_id: ID;
  warehouse_id: ID;
  item_id: ID;
  actor_user_id: ID;
  acting_person_id: string;
  quantity: Decimal;
  unit: Unit;
  lot_before_version: number;
  lot_after_version: number;
  before: { on_hand: Decimal | null; reserved: Decimal | null; quarantined: Decimal | null };
  after: { on_hand: Decimal; reserved: Decimal; quarantined: Decimal };
  occurred_at: string;
  recorded_at: string;
}
export interface StockOutcome {
  original: StockReceipt;
  current: StockLot;
  server_time: string;
}
export type InventoryPage = Page<StockLot> & { server_time: string };
export type LedgerMovementKind =
  | StockReceipt['kind']
  | 'stock_reserve'
  | 'stock_unreserve'
  | 'stock_release'
  | 'stock_adjustment'
  // Relief stage B (backend 9c06d2b, 21 Dec 2026): kept back by the server, and moved between warehouses.
  | 'stock_quarantine'
  | 'stock_unquarantine'
  | 'stock_transfer_out'
  | 'stock_transfer_in';
export type LedgerEntry = Omit<StockReceipt, 'kind'> & {
  kind: LedgerMovementKind;
  source: string;
  reason: string;
  provider: string | null;
  /** Relief stage B: the delivery receipt or PO number, or the transfer's reference (null when none; absent on an older server). */
  reference?: string | null;
  /** On a move between warehouses: the move's id, and the other warehouse and its batch. */
  transfer_id?: string;
  counterpart_warehouse_id?: string;
  counterpart_lot_id?: string;
};
export function stockLedgerLabel(kind: LedgerMovementKind): string {
  return (
    (
      {
        stock_opening: 'Starting count',
        stock_receive: 'Stock received',
        // Beginner-clear glossary (22 Dec 2026): the same words as the hand-out step, Held. Stock kept back is not on the
        // website (Ella, 22 Dec 2026); an older entry of that kind says only what it did to Free to give.
        stock_reserve: 'Held for a family',
        stock_unreserve: 'Hold freed',
        stock_release: 'Released from the warehouse',
        stock_adjustment: 'Physical count correction',
        stock_quarantine: 'Taken off Free to give',
        stock_unquarantine: 'Back on Free to give',
        stock_transfer_out: 'Moved to another warehouse',
        stock_transfer_in: 'Moved in from another warehouse',
      } as Record<string, string>
    )[kind] ?? 'Unrecognized stock movement'
  );
}
/**
 * The proof line under a stock movement, in staff words (19 Dec 2026). The hand-out steps write fixed server wording
 * ("Explicit approved assistance hold", "Actual physical full-quantity release"), so those read by the movement's kind.
 * A freed reservation is either cancelled (its reason is the staff's own, also its source, so it is not repeated) or
 * ran out (the server's fixed reason, with the hand-out source). Every other reason is what staff typed.
 */
export function stockLedgerReason(e: Pick<LedgerEntry, 'kind' | 'reason' | 'source'>): string {
  if (e.kind === 'stock_reserve') return 'Held for an approved request';
  if (e.kind === 'stock_release') return 'Handed out in full';
  if (e.kind === 'stock_unreserve') return e.reason === e.source ? '' : 'The hold ran out';
  return e.reason;
}
export type LedgerPage = Page<LedgerEntry> & { server_time: string };
export interface StockError {
  error: { code: string; message: string; details?: unknown };
}

/** No float conversion, rounding, trimming or normalization; zero is explicit for opening only. */
export function exactDecimalValid(value: unknown, precision: number, allowZero = false): value is string {
  if (typeof value !== 'string' || value !== value.trim() || !Number.isInteger(precision) || precision < 0 || precision > 6) return false;
  const decimal = precision === 0 ? /^(0|[1-9]\d{0,17})$/ : new RegExp('^(0|[1-9]\\d{0,17})(\\.\\d{1,' + precision + '})?$');
  return decimal.test(value) && (allowZero || /[1-9]/.test(value));
}

/**
 * End-to-end run (22 Dec 2026): staging took a delivery of 99,999,999,999,999 packs, a typing slip. One delivery or one
 * count above this many units is refused on the form; a bigger delivery is recorded in parts.
 */
export const STOCK_ENTRY_MAX = 100000;
/** True for a valid quantity above STOCK_ENTRY_MAX (its whole units). */
export function aboveStockEntryMax(value: string): boolean {
  const whole = value.split('.')[0] ?? '';
  return whole.length > String(STOCK_ENTRY_MAX).length || Number(value) > STOCK_ENTRY_MAX;
}

/** Compare accepted unit quantities without changing either original command text. */
export function exactDecimalEquivalent(left: unknown, right: unknown, precision: number): boolean {
  if (!exactDecimalValid(left, precision, true) || !exactDecimalValid(right, precision, true)) return false;
  const atoms = (value: string): bigint => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(precision, '0'));
  };
  return atoms(left) === atoms(right);
}

const STOCK_PAGE_LIMIT = 50;

/**
 * Every batch of one warehouse (only one item's, when given): each server page in turn, ten at most (500 batches).
 * Inventory's table, a warehouse's and an item's page and an operation's plan all read stock this way.
 */
export async function readAllLots(
  api: Pick<ReliefStockApi, 'inventory'>,
  warehouse: string,
  item?: string,
  signal?: AbortSignal,
): Promise<StockLot[]> {
  const out: StockLot[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await api.inventory(warehouse, item, cursor, signal);
    out.push(...r.items);
    if (!r.next_cursor) break;
    cursor = r.next_cursor;
  }
  return out;
}

@Injectable({ providedIn: 'root' })
export class ReliefStockApi {
  private readonly client = inject(ApiClient);
  async context(signal?: AbortSignal): Promise<InventoryContext | null> {
    const result = await this.client.get<{ inventory?: InventoryContext; office_ids?: string[] | null; warehouse_ids?: string[] | null }>(
      '/staff/relief-context',
      { signal },
    );
    if (result.inventory?.contract !== 'S07-STOCK-1') return null;
    // The Super Admin's lists are null (every office and warehouse); someone not assigned has an empty one.
    const none = (v: string[] | null | undefined) => Array.isArray(v) && v.length === 0;
    return none(result.office_ids) || none(result.warehouse_ids) ? { ...result.inventory, unassigned: true } : result.inventory;
  }
  inventory(warehouse: string, item?: string, cursor?: string, signal?: AbortSignal): Promise<InventoryPage> {
    return this.client.get('/staff/relief-inventory', {
      query: { warehouse_id: warehouse, item_id: item || undefined, limit: STOCK_PAGE_LIMIT, cursor },
      signal,
    });
  }
  ledger(item: string, warehouse: string, lot?: string, cursor?: string, signal?: AbortSignal): Promise<LedgerPage> {
    return this.client.get('/staff/relief-items/' + encodeURIComponent(item) + '/ledger', {
      query: { warehouse_id: warehouse, lot_id: lot || undefined, limit: STOCK_PAGE_LIMIT, cursor },
      signal,
    });
  }
  async balance(lot: string, signal?: AbortSignal): Promise<StockLot> {
    const result = await this.client.get<LotBalance>('/staff/relief-lots/' + encodeURIComponent(lot) + '/balance', { signal });
    if (!result.inventory) throw new ApiError(503, 'RELIEF_EXECUTION_NOT_AVAILABLE', 'Stock recording projection unavailable');
    return result.inventory;
  }
  opening(lot: string, body: DeclareOpening, dispatchGuard?: () => boolean): Promise<StockOutcome> {
    return this.client.post('/staff/relief-lots/' + encodeURIComponent(lot) + '/opening', body, {
      retryUnauthorized: false,
      dispatchGuard,
    });
  }
  receive(lot: string, body: ReceiveStock, dispatchGuard?: () => boolean): Promise<StockOutcome> {
    return this.client.post('/staff/relief-lots/' + encodeURIComponent(lot) + '/receive', body, {
      retryUnauthorized: false,
      dispatchGuard,
    });
  }
  /** The expiry of a batch made before it was known; the same `client_uuid` sent again gives the first answer. */
  recordExpiry(lot: string, body: RecordExpiry): Promise<{ current: StockLot }> {
    return this.client.post('/staff/relief-lots/' + encodeURIComponent(lot) + '/expiry', body, { retryUnauthorized: false });
  }
  recover(uuid: string, signal?: AbortSignal): Promise<StockOutcome> {
    return this.client.get('/staff/relief-stock-commands/' + encodeURIComponent(uuid), { signal });
  }
}
