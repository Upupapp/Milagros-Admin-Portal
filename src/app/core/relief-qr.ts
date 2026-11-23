import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
export { CONTRACT as RELIEF_QR_CONTRACT } from './relief-qr-contract';
import type { ResolveBody, StaffResolution } from './relief-qr-contract';
export type {
  DistributionGuard as DistributionReference,
  StaffResolution as ReliefQrResolution,
  ResolveBody as ReliefQrLookup,
} from './relief-qr-contract';
export const reliefReferenceValid = (text: string) =>
  /^MLG-RD1\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(text);
/** Prospective agreed normal transport. No mock-success fallback. */
@Injectable({ providedIn: 'root' })
export class ReliefQrApi {
  private readonly client = inject(ApiClient);
  resolve(body: ResolveBody, signal?: AbortSignal) {
    return this.client.post<StaffResolution>('/staff/relief-distribution-references/resolve', body, { signal, retryUnauthorized: false });
  }
}
