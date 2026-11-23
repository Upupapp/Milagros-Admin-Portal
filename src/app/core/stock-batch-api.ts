import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { ReliefLot } from './relief-api';

export interface CreateBatch {
  client_uuid: string;
  data: {
    warehouse_id: string;
    item_id: string;
    lot_code: string;
    expiry_kind: 'known' | 'unknown' | 'not_applicable';
    expires_on: string | null;
  };
}
@Injectable({ providedIn: 'root' })
export class StockBatchApi {
  private client = inject(ApiClient);
  create(body: CreateBatch): Promise<ReliefLot> {
    return this.client.post('/staff/relief-lots', body);
  }
  current(id: string, signal?: AbortSignal): Promise<ReliefLot> {
    return this.client.get('/staff/relief-lots/' + encodeURIComponent(id), { signal });
  }
}
