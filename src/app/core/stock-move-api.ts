import { Injectable, inject } from '@angular/core';
import { ApiClient, type FieldLabels } from './api-client';
import type { StockLot } from './relief-stock-api';

/**
 * Relief stage B (backend 9c06d2b, 21 Dec 2026): set stock aside (quarantine) or release it, and move stock to another
 * warehouse. Both need Adjust stock and the source warehouse; both are safe to resend with the same `client_uuid`
 * (the server answers the first outcome again), and GET /staff/relief-stock-commands/:id recovers them.
 */
export interface QuarantineStock {
  client_uuid: string;
  expected_version: number;
  quantity: string;
  reason: string;
  direction: 'set_aside' | 'release';
}
export interface TransferStock {
  client_uuid: string;
  expected_version: number;
  to_warehouse_id: string;
  quantity: string;
  reference?: string;
  reason?: string;
}
export interface StockMoveOutcome {
  original: { transfer_id?: string; to?: { lot_id: string; lot_created?: boolean } } & Record<string, unknown>;
  current: StockLot;
  destination?: StockLot;
  server_time: string;
}

/** The form's labels by the server's field path, so a refused save names the field. */
export const MOVE_LABELS: FieldLabels = {
  '/quantity': 'Quantity',
  '/reason': 'Reason',
  '/to_warehouse_id': 'Move to',
  '/reference': 'Reference number',
};

/** What each refusal means, in staff words. */
export const MOVE_ERRORS: Record<string, string> = {
  RELIEF_QUANTITY: 'That is more than this batch has free. Check the numbers and try a smaller amount.',
  RELIEF_TRANSFER_SAME_WAREHOUSE: 'Choose a different warehouse to move it to.',
  RELIEF_TRANSFER_OTHER_OFFICE: 'Stock can only move between warehouses of the same office.',
  RELIEF_WAREHOUSE_INACTIVE: 'That warehouse is archived. Choose a warehouse in use.',
  RELIEF_TRANSFER_EXPIRY_UNKNOWN: 'This batch has no known expiry date, so it cannot be moved. Record its expiry first.',
  RELIEF_TRANSFER_EXPIRED: 'This batch is past its expiry date, so it cannot be moved.',
  RELIEF_TRANSFER_LOT_MISMATCH: 'The other warehouse has a batch with this name but different details. Ask the Super Admin.',
  RELIEF_OPENING_UNKNOWN: 'This batch is not counted yet. Count it first with Receive stock.',
  RELIEF_STOCK_TRANSFER_UNSUPPORTED: 'This batch cannot be moved right now.',
  RELIEF_STOCK_QUARANTINE_UNSUPPORTED: 'This batch cannot be set aside right now.',
  VERSION_CONFLICT: 'Someone changed this batch a moment ago. Refresh and try again.',
};

@Injectable({ providedIn: 'root' })
export class StockMoveApi {
  private readonly client = inject(ApiClient);
  quarantine(lot: string, body: QuarantineStock, dispatchGuard?: () => boolean): Promise<StockMoveOutcome> {
    return this.client.post('/staff/relief-lots/' + encodeURIComponent(lot) + '/quarantine', body, {
      retryUnauthorized: false,
      dispatchGuard,
    });
  }
  transfer(lot: string, body: TransferStock, dispatchGuard?: () => boolean): Promise<StockMoveOutcome> {
    return this.client.post('/staff/relief-lots/' + encodeURIComponent(lot) + '/transfer', body, {
      retryUnauthorized: false,
      dispatchGuard,
    });
  }
}
