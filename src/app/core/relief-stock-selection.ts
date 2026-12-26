import type { StockOptions } from './relief-operations-types';
import type { Capability } from './relief-intake-types';
import type { Unit } from './relief-program-proposal';
import { exactDecimalValid } from './relief-stock-api';
import { manilaDay, realDate } from './dates';
/** Presentation projection only; normal B2 wire contract is still being aligned. */
export type PhysicalStockChoice = StockOptions['items'][number] & {
  warehouse: { id: string; label: string; version?: number };
  selection_binding?: string;
  expected_claim_version?: number;
};
export interface PhysicalStockSelectionView {
  actor: { user_id: string; person_id: string };
  intake_id: string;
  intake_version: number;
  operation_version: number;
  claim: { id: string; version: number; item_id: string; quantity: string; unit: Unit };
  options: PhysicalStockChoice[];
  /** Relief stage C: the warehouse the operation's plan names for the family's barangay; chosen first when listed. */
  site_warehouse_id?: string | null;
  has_next_page: boolean;
  checked_at: string;
  source_label: string | null;
  reserve: Capability;
  reference_required: boolean;
  binding?: string;
}
/**
 * The batch was past its date on the day it was read, in Manila. The server says so too, but an older one goes by the day in
 * UTC: there, a batch that expired yesterday could still be given out until 8 AM (25 Dec 2026).
 */
export const batchExpired = (row: Pick<PhysicalStockChoice, 'expiry_kind' | 'expires_on'>, readAt: string): boolean =>
  row.expiry_kind === 'known' && realDate(row.expires_on) && row.expires_on < manilaDay(readAt);
/** The batch can cover the approved amount. `readAt` is the server's own time on the list the batch comes from. */
export function stockChoiceReservable(
  row: PhysicalStockChoice | undefined,
  claim: PhysicalStockSelectionView['claim'],
  readAt: string,
): boolean {
  if (
    !row ||
    !row.item.active ||
    batchExpired(row, readAt) ||
    (row.expiry_kind === 'known' && !realDate(row.expires_on)) ||
    (row.expiry_kind === 'not_applicable' && row.expires_on !== null) ||
    row.item.unit.unit_code !== claim.unit.unit_code ||
    row.item.unit.precision !== claim.unit.precision ||
    row.item.unit.item_version !== claim.unit.item_version ||
    !row.physical_operation.allowed ||
    row.opening !== 'declared' ||
    row.expiry_kind === 'unknown' ||
    row.item.id !== claim.item_id ||
    row.unit.unit_code !== claim.unit.unit_code ||
    row.unit.precision !== claim.unit.precision ||
    row.unit.item_version !== claim.unit.item_version ||
    row.recorded_available === null ||
    !exactDecimalValid(row.recorded_available, claim.unit.precision, true) ||
    !exactDecimalValid(claim.quantity, claim.unit.precision)
  )
    return false;
  const atoms = (v: string) => {
    const [whole, fraction = ''] = v.split('.');
    return BigInt(whole + fraction.padEnd(claim.unit.precision, '0'));
  };
  return atoms(row.recorded_available) >= atoms(claim.quantity);
}
/**
 * Batches in first-expiry, first-out order: dated batches by their expiry, earliest first, then the batches that do not
 * expire. Batches with the same date keep their order.
 */
export function firstExpiryFirst<R extends Pick<PhysicalStockChoice, 'expiry_kind' | 'expires_on'>>(rows: readonly R[]): R[] {
  const day = (r: R) => (r.expiry_kind === 'known' && r.expires_on ? r.expires_on : null);
  return rows
    .map((r, i) => ({ r, i, d: day(r) }))
    .sort((a, b) => (a.d && b.d ? a.d.localeCompare(b.d) : a.d ? -1 : b.d ? 1 : 0) || a.i - b.i)
    .map((x) => x.r);
}
