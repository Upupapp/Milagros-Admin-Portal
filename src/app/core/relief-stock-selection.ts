import type { StockOptions } from './relief-operations-types';
import type { Capability } from './relief-intake-types';
import type { Unit } from './relief-program-proposal';
import { exactDecimalValid } from './relief-stock-api';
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
  has_next_page: boolean;
  checked_at: string;
  source_label: string | null;
  reserve: Capability;
  reference_required: boolean;
  binding?: string;
}
export function stockChoiceReservable(row: PhysicalStockChoice | undefined, claim: PhysicalStockSelectionView['claim']): boolean {
  const dateValid = (value: string | null) =>
    !!value &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (
    !row ||
    !row.item.active ||
    (row.expiry_kind === 'known' && !dateValid(row.expires_on)) ||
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
