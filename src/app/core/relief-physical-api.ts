import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { StaffContext } from './relief-intake-types';
import type * as T from './relief-physical-extension';
import type { DistributionReference } from './relief-qr';

export const PHYSICAL_CONTRACT = 'S07-RELIEF-PHYSICAL-1' as const;
export type PhysicalCommandMap = {
  reserve: T.B2Reserve;
  cancel: T.B2Cancel;
  expire: T.B2Expire;
  release: T.B2ReleaseBody & { distribution_reference?: DistributionReference };
  deliver: T.B2Deliver;
  receive: T.B2Receive & { distribution_reference?: DistributionReference };
  resolve_variance: T.B2ResolveVariance;
};
export type PhysicalFields<K extends T.B2Kind> = Omit<PhysicalCommandMap[K], 'contract' | 'client_uuid' | 'attempt_id'>;
const suffix: Record<T.B2Kind, string> = {
  reserve: 'reservations',
  cancel: 'pre-release-cancellations',
  expire: 'reservation-expiries',
  release: 'releases',
  deliver: 'deliveries',
  receive: 'receipts',
  resolve_variance: 'variance-resolutions',
};

/** Agreed B2 normal transport. Backend implementation follows the coded UI gate. */
@Injectable({ providedIn: 'root' })
export class ReliefPhysicalApi {
  private readonly client = inject(ApiClient);
  private root(id: string) {
    return '/staff/relief-operations/' + encodeURIComponent(id);
  }
  actor(signal?: AbortSignal) {
    return this.client.get<StaffContext>('/staff/relief-intake-context', { query: { contract: 'S07-ASSESSMENT-1' }, signal });
  }
  context(id: string, signal?: AbortSignal) {
    return this.client.get<T.B2Context>(this.root(id) + '/physical', { query: { contract: PHYSICAL_CONTRACT }, signal });
  }
  stock(id: string, programKey: string, itemId: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<T.B2StockOptions>(this.root(id) + '/stock-options', {
      query: { contract: 'S07-RELIEF-STOCK-OPTIONS-1', program_key: programKey, item_id: itemId, limit: 20, ...(cursor ? { cursor } : {}) },
      signal,
    });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<T.B2History>(this.root(id) + '/physical-history', {
      query: { contract: PHYSICAL_CONTRACT, limit: 20, ...(cursor ? { cursor } : {}) },
      signal,
    });
  }
  command<K extends T.B2Kind>(id: string, kind: K, body: PhysicalCommandMap[K]) {
    return this.client.post<T.B2Outcome>(this.root(id) + '/' + suffix[kind], body, { retryUnauthorized: false });
  }
  original(uuid: string, signal?: AbortSignal) {
    return this.client.get<T.B2Outcome>('/staff/relief-physical-commands/' + encodeURIComponent(uuid), {
      query: { contract: PHYSICAL_CONTRACT },
      signal,
    });
  }
}
