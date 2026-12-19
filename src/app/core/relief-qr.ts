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
/**
 * A relief QR's code as staff type it (19 Dec 2026). The residents' app writes it under the QR in blocks of four
 * ("MLG-RD1 0A1B 2C3D …"), and the server takes only its whole form ("MLG-RD1.0a1b2c3d-…"), so spaces, dashes, dots
 * and letter case are set aside and the whole form is rebuilt. Anything else comes back only trimmed, so it is still
 * refused as not a relief code. A scanned QR already holds the whole form and comes back unchanged.
 */
export function reliefReferenceFromTyped(text: string): string {
  const hex = /^MLGRD1([0-9A-F]{32})$/.exec(text.replace(/[\s.\-·]/g, '').toUpperCase())?.[1]?.toLowerCase();
  if (!hex) return text.trim();
  return `MLG-RD1.${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
/** Prospective agreed normal transport. No mock-success fallback. */
@Injectable({ providedIn: 'root' })
export class ReliefQrApi {
  private readonly client = inject(ApiClient);
  resolve(body: ResolveBody, signal?: AbortSignal) {
    return this.client.post<StaffResolution>('/staff/relief-distribution-references/resolve', body, { signal, retryUnauthorized: false });
  }
}
