import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';

export const reportedServiceFields = [
  { key: 'water', label: 'Water' },
  { key: 'hygiene', label: 'Hygiene' },
  { key: 'medical_support', label: 'Medical support' },
  { key: 'generator', label: 'Generator' },
  { key: 'food', label: 'Food' },
  { key: 'child_friendly_space', label: 'Child-friendly space' },
  { key: 'accessible_zones', label: 'Accessible zones' },
  { key: 'security', label: 'Security' },
  { key: 'relief', label: 'Relief' },
] as const;
export type ReportedServiceKey = (typeof reportedServiceFields)[number]['key'];
export type ReportedServiceStatus = 'unknown' | 'available' | 'unavailable';
export type ReportedServices = Record<ReportedServiceKey, ReportedServiceStatus>;
export const unknownReportedServices = (): ReportedServices =>
  Object.fromEntries(reportedServiceFields.map((f) => [f.key, 'unknown'])) as ReportedServices;
/** Missing old-server fields or malformed/partial facts cannot establish availability. */
export function normalizedReportedServices(value: unknown): ReportedServices {
  const unknown = unknownReportedServices();
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== reportedServiceFields.length)
    return unknown;
  const record = value as Record<string, unknown>;
  if (
    !reportedServiceFields.every(
      (f) =>
        Object.hasOwn(record, f.key) &&
        typeof record[f.key] === 'string' &&
        ['unknown', 'available', 'unavailable'].includes(record[f.key] as string),
    )
  )
    return unknown;
  return Object.fromEntries(reportedServiceFields.map((f) => [f.key, record[f.key]])) as ReportedServices;
}
export interface CentreProfile {
  reported_services?: ReportedServices;
  name: string;
  barangay_id: string;
  address: string;
  manager: string;
  contact: string;
  reported_capacity: number | null;
  reported_status: 'Standby' | 'Open' | 'Full' | 'Closed';
  latitude: number | null;
  longitude: number | null;
  location_source: string;
  source_evidence: string;
}
export interface CentreSharing {
  content_revision: number;
  shared_by: string | null;
  recorded_at: string;
  checked_at: string;
  expires_at: string;
  evidence: string;
}
export interface ManagedCentre {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  state: {
    profile: CentreProfile;
    content_revision: number;
    supplied_by: string | null;
    supplied_at: string;
    sample_origin: boolean;
    sharing: CentreSharing | null;
  };
  sharing_current: boolean;
  location_review: 'unconfirmed';
  operational_authority: 'unavailable';
  server_time: string;
}
/**
 * Decided 26 Dec 2026: whether a change touches what the MDRRMO approved. The name, the manager, the phone number, the source of
 * the details and the map pin can be corrected without a new approval; the barangay, address, number of people and the help
 * offered can't. The server decides the same way (`onlyDetailsChanged`).
 */
export function changesApproved(before: CentreProfile, after: CentreProfile): boolean {
  const of = ({ barangay_id, address, reported_capacity, reported_status, reported_services }: CentreProfile) =>
    JSON.stringify([barangay_id, address.trim(), reported_capacity, reported_status, normalizedReportedServices(reported_services)]);
  return of(before) !== of(after);
}
export interface CentreReceipt {
  entity_id: string;
  version: number;
  content_revision: number;
  command_uuid: string;
  recorded_at: string;
  /** An edit's receipt: true when the edit ended a public share in effect (the app no longer lists the center until it is shared again). */
  public_share_ended?: boolean;
}
export interface CentreKey {
  client_uuid: string;
  expected_version: number;
}
export interface CentreContext {
  person_id: string;
  actions: string[];
  operational_authority: 'unavailable';
  server_time: string;
}
export interface CentrePage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface CentreHistory {
  id: string;
  version: number;
  centre_id: string;
  action: string;
  actor_user_id: string | null;
  snapshot: ManagedCentre;
  created_at: string;
  updated_at: string;
}
export interface PublicCentre {
  reported_services?: ReportedServices;
  services_checked_at?: string;
  id: string;
  version: number;
  content_revision: number;
  name: string;
  barangay: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  location_state: 'supplied_unconfirmed';
  reported_capacity: number | null;
  reported_status: CentreProfile['reported_status'];
  occupancy: null;
  usable_capacity: null;
  admission: 'unavailable';
  navigation_authority: 'unavailable';
  shared_at: string;
  expires_at: string;
  server_time: string;
  valid_until: string;
}
export interface PublicCentrePage extends CentrePage<PublicCentre> {
  availability: 'available' | 'unavailable';
  server_time: string;
  valid_until: string;
}
export const blankCentreProfile = (): CentreProfile => ({
  name: '',
  barangay_id: '',
  address: '',
  manager: '',
  contact: '',
  reported_capacity: null,
  reported_status: 'Standby',
  latitude: null,
  longitude: null,
  location_source: '',
  source_evidence: '',
});
export function centreLeaseRemaining(
  c: Pick<PublicCentre, 'shared_at' | 'expires_at' | 'server_time' | 'valid_until'>,
  started: number,
  now: number,
): number {
  const shared = Date.parse(c.shared_at),
    expires = Date.parse(c.expires_at),
    server = Date.parse(c.server_time),
    until = Date.parse(c.valid_until),
    elapsed = now - started;
  if (
    ![shared, expires, server, until, started, now].every(Number.isFinite) ||
    elapsed < 0 ||
    shared > server ||
    server >= expires ||
    until <= server ||
    until > expires ||
    until - server > 30000
  )
    return 0;
  return Math.max(0, until - server - elapsed);
}
@Injectable({ providedIn: 'root' })
export class CentreProfilesApi {
  private api = inject(ApiClient);
  private root = '/staff/centre-profiles';
  context(signal?: AbortSignal) {
    return this.api.get<CentreContext>('/staff/centre-profile-context', { signal });
  }
  barangays(signal?: AbortSignal) {
    return this.api.get<{ items: { id: string; name: string }[] }>('/barangays', { anonymous: true, signal });
  }
  list(cursor?: string, signal?: AbortSignal) {
    return this.api.get<CentrePage<ManagedCentre>>(this.root, { query: { cursor }, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<ManagedCentre>(this.root + '/' + encodeURIComponent(id), { signal });
  }
  create(profile: CentreProfile, client_uuid: string, dispatchGuard?: () => boolean) {
    return this.api.post<CentreReceipt>(this.root, { profile, client_uuid }, { retryUnauthorized: false, dispatchGuard });
  }
  edit(id: string, profile: CentreProfile, key: CentreKey, dispatchGuard?: () => boolean) {
    return this.api.patch<CentreReceipt>(
      this.root + '/' + encodeURIComponent(id),
      { profile, ...key },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
  /** The reported status alone: sharing, the readiness approval and the setup stay as they are. */
  setStatus(id: string, reported_status: CentreProfile['reported_status'], key: CentreKey, dispatchGuard?: () => boolean) {
    return this.api.post<CentreReceipt>(
      this.root + '/' + encodeURIComponent(id) + '/status',
      { reported_status, ...key },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
  adopt(id: string, profile: CentreProfile, key: CentreKey, dispatchGuard?: () => boolean) {
    return this.api.post<CentreReceipt>(
      this.root + '/' + encodeURIComponent(id) + '/adopt',
      { profile, ...key },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
  share(
    id: string,
    key: CentreKey,
    attestation: { attested: true; checked_at: string; expires_at: string; evidence: string },
    dispatchGuard?: () => boolean,
  ) {
    return this.api.post<CentreReceipt>(
      this.root + '/' + encodeURIComponent(id) + '/share',
      { ...key, ...attestation },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
  withdraw(id: string, key: CentreKey, dispatchGuard?: () => boolean) {
    return this.api.post<CentreReceipt>(this.root + '/' + encodeURIComponent(id) + '/withdraw', key, {
      retryUnauthorized: false,
      dispatchGuard,
    });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<CentrePage<CentreHistory>>(this.root + '/' + encodeURIComponent(id) + '/history', { query: { cursor }, signal });
  }
  publicList(cursor?: string, signal?: AbortSignal) {
    return this.api.get<PublicCentrePage>('/centre-profiles', { query: { cursor }, anonymous: true, signal });
  }
  publicDetail(id: string, signal?: AbortSignal) {
    return this.api.get<PublicCentre>('/centre-profiles/' + encodeURIComponent(id), { anonymous: true, signal });
  }
}
