import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { StockLot, StockReceipt, exactDecimalValid } from './relief-stock-api';

export interface CorrectStock {
  client_uuid: string;
  expected_version: number;
  expected_item_version: number;
  fields: { counted_on_hand: string; occurred_at: string; source: string; reason: string };
}
export interface CorrectionOriginal extends Omit<StockReceipt, 'kind' | 'movement_id' | 'before'> {
  kind: 'stock_adjustment';
  movement_id: string | null;
  changed: boolean;
  counted_on_hand: string;
  source: string;
  reason: string;
  before: { on_hand: string; reserved: string; quarantined: string };
}
export interface CorrectionOutcome {
  original: CorrectionOriginal;
  current: StockLot;
  server_time: string;
}
export interface CountPreview {
  before: string;
  counted: string;
  delta: string;
  floor: string;
  available: string;
  changed: boolean;
  protected: boolean;
}

export function countAtoms(value: unknown, precision: number): bigint | null {
  if (!exactDecimalValid(value, precision, true)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(precision, '0'));
}
export function countText(atoms: bigint, precision: number): string {
  const negative = atoms < 0n,
    digits = (negative ? -atoms : atoms).toString().padStart(precision + 1, '0');
  return (negative ? '-' : '') + (precision ? digits.slice(0, -precision) + '.' + digits.slice(-precision) : digits);
}
/** Preview only; the server independently derives its delta and enforces current versions. */
export function previewCount(lot: StockLot | null, count: string): CountPreview | null {
  if (!lot || lot.opening.state !== 'declared') return null;
  const precision = lot.unit.precision;
  const before = countAtoms(lot.balance.on_hand, precision),
    held = countAtoms(lot.balance.reserved, precision);
  const quarantine = countAtoms(lot.balance.quarantined, precision),
    available = countAtoms(lot.balance.available, precision);
  const counted = countAtoms(count, precision);
  if (
    before === null ||
    held === null ||
    quarantine === null ||
    available === null ||
    counted === null ||
    before < held + quarantine ||
    available !== before - held - quarantine
  )
    return null;
  const floor = held + quarantine;
  return {
    before: countText(before, precision),
    counted: countText(counted, precision),
    delta: countText(counted - before, precision),
    floor: countText(floor, precision),
    available: countText(counted - floor, precision),
    changed: counted !== before,
    protected: counted >= floor,
  };
}
@Injectable({ providedIn: 'root' })
export class StockCorrectionApi {
  private client = inject(ApiClient);
  correct(lot: string, body: CorrectStock, dispatchGuard?: () => boolean): Promise<CorrectionOutcome> {
    return this.client.post('/staff/relief-lots/' + encodeURIComponent(lot) + '/adjust', body, { retryUnauthorized: false, dispatchGuard });
  }
  recover(uuid: string, signal?: AbortSignal): Promise<CorrectionOutcome> {
    return this.client.get('/staff/relief-stock-commands/' + encodeURIComponent(uuid), { signal });
  }
}
