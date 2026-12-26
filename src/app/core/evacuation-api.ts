import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';

// Frozen S06-I-1 / API1.7.1; physical operations are deliberately absent from this adapter.
export interface EvacDisplay {
  family_name: string;
  members: { member_id: string; name: string; is_head: boolean }[];
}
export interface EvacRow {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface EvacContext {
  office_ids: string[] | null;
  receiving_centre_ids: string[] | null;
  admission: 'unavailable' | 'test_only';
  relief: 'unavailable';
  server_time: string;
}
export interface EvacIdentity {
  family_id: string;
  household_id: string;
  member_ids: string[];
  fingerprint: string;
  display: EvacDisplay;
  identity: 'verified_account' | 'manual_confirmation_required' | 'verified_resident_qr';
  /** False for a family with no resident app sign-in (backend, owner decision 10 Dec 2026); older servers omit it. */
  app_sign_in?: boolean;
  /**
   * The family's evacuation registration and who is checked in (backend, 16 Dec 2026); null when not registered. `id` is
   * null when another office registered them. Older servers omit it.
   */
  registration?: { id: string | null; present_member_ids: string[] } | null;
  arrival_confirmed: false;
  admission_authorized: false;
}
export interface EvacAggregate extends EvacRow {
  family_id: string;
  household_id: string;
  owner_account_id: string;
  /** The resident app user who owns the family; null for a walk-in family with no app sign-in (backend, 11 Dec 2026). */
  owner_user_id: string | null;
  barangay_id: string;
  office_id: string;
  state: { stays: unknown[]; transfers: unknown[] };
}
export interface EvacBundle {
  aggregate: EvacAggregate;
  display: EvacDisplay;
  office: { id: string; name: string };
  server_time: string;
  freshness: 'server_rechecked';
  dependencies: { admission: 'unavailable' | 'test_only'; relief: 'unavailable' };
  private_needs: unknown | null;
  identity_current: boolean;
  /**
   * D8 (25 Dec 2026): in the list only, why the family's household record could not be read. Its members are then left out
   * (`display.members` is empty), which says nothing about how many there are. An older server never sends it.
   */
  family_check?: { code: string; message: string };
}
export interface EvacMutation {
  snapshot: EvacAggregate;
  current: EvacBundle;
}
export interface EvacPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface EvacKey {
  client_uuid: string;
  expected_version: number;
}
export interface EvacAssistanceFields {
  kind: string;
  provider: string;
  occurred_at: string;
  follow_up: string;
  citizen_summary: string;
  private_note: string;
}
export interface EvacAssistance extends EvacRow, EvacAssistanceFields {
  aggregate_id: string;
  actor_user_id: string;
  state: 'follow_up_pending' | 'completed';
  completion_source: string | null;
  relief_dependency: 'unavailable';
}
export interface EvacRequest extends EvacRow {
  aggregate_id: string;
  owner_user_id: string;
  request: string;
  state: 'requested';
}
/**
 * C10 (25 Dec 2026): help a family asked for in the app and nobody answered yet: no assistance was recorded for the family since.
 * `aggregate_id` is the family's registration; `centre_names` is where its members are checked in now, empty when nobody is.
 */
export interface EvacOpenRequest {
  id: string;
  aggregate_id: string;
  family_name: string;
  centre_names: string[];
  request: string;
  created_at: string;
}
export interface EvacHistory extends EvacRow {
  aggregate_id: string;
  action: string;
  actor_user_id: string;
  acting_person_id: string;
  snapshot: EvacAggregate;
  detail: { member_ids: string[]; destination: string; follow_up: string; transfer_id: string | null } | null;
}
export interface EvacAssistanceHistory {
  id: string;
  version: number;
  created_at: string;
  snapshot: EvacAssistance;
}
export interface EvacCommandReceipt {
  client_uuid: string;
  kind: 'assistance' | 'assistance_request';
  result_id: string;
  result_version: number;
  aggregate_id: string;
  server_time: string;
}
export interface EvacPreparationFields {
  purpose: 'arrival' | 'departure';
  member_ids: string[];
  placement: null;
  transfer_id: null;
  destination: string;
  follow_up: string;
}
export interface EvacPreparation extends EvacRow {
  aggregate_id: string;
  actor_user_id: string;
  purpose: 'arrival' | 'departure' | 'receipt';
  member_ids: string[];
  placement: unknown | null;
  transfer_id: string | null;
  destination: string;
  follow_up: string;
  aggregate_version: number;
  selection_revision: number;
  identity_fingerprint: string;
  needs_revision: number;
  confirmation: unknown | null;
  confirmation_evidence: unknown | null;
  consumed_at: string | null;
}

/**
 * The family-name search the server takes as `q` on GET /staff/evacuation-family-identities: the typed name trimmed, 2 to
 * 100 characters; '' when it is shorter or longer, so nothing is sent and the list comes unfiltered.
 */
export function nameSearchQ(name: string | null | undefined): string {
  const q = (name ?? '').trim();
  return q.length >= 2 && q.length <= 100 ? q : '';
}

@Injectable({ providedIn: 'root' })
export class EvacuationApi {
  private api = inject(ApiClient);
  private root = '/staff/evacuation-families';
  context(signal?: AbortSignal) {
    return this.api.get<EvacContext>('/staff/evacuation-context', { signal });
  }
  offices(cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<{ id: string; name: string }>>('/staff/evacuation-offices', { query: { limit: 25, cursor }, signal });
  }
  /**
   * `unavailable` (backend, 10 Dec 2026): families on this page left out because they can't be registered as they stand.
   * `limit`: 25 a page for the list; a name search reads 50 (the server's largest) at a time.
   * `q` (round 9, 11 Dec 2026): a name search also sends the typed name, when it is one the server takes (`nameSearchQ`).
   * A server that filters by it reads at most 200 families a request, so a page can hold fewer than `limit` families, or
   * none, with `next_cursor` still set; a server without it ignores `q` and sends every family.
   */
  identities(office_id: string, cursor?: string, signal?: AbortSignal, limit = 25, q?: string) {
    return this.api.get<EvacPage<EvacIdentity> & { unavailable?: number }>('/staff/evacuation-family-identities', {
      query: { office_id, limit, cursor, q: nameSearchQ(q) || undefined },
      signal,
    });
  }
  identity(family: string, office: string, signal?: AbortSignal) {
    return this.api.get<EvacIdentity>('/staff/evacuation-family-identities/' + encodeURIComponent(family), {
      query: { office_id: office },
      signal,
    });
  }
  register(family_id: string, office_id: string, client_uuid: string) {
    return this.api.post<EvacMutation>(this.root, { family_id, office_id, client_uuid }, { retryUnauthorized: false });
  }
  list(cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<EvacBundle>>(this.root, { query: { limit: 25, cursor }, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<EvacBundle>(this.root + '/' + encodeURIComponent(id), { signal });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<EvacHistory>>(this.root + '/' + encodeURIComponent(id) + '/history', {
      query: { limit: 25, cursor },
      signal,
    });
  }
  assistance(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<EvacAssistance>>(this.root + '/' + encodeURIComponent(id) + '/assistance', {
      query: { limit: 25, cursor },
      signal,
    });
  }
  recordAssistance(id: string, fields: EvacAssistanceFields, key: EvacKey) {
    const { kind, provider, occurred_at, follow_up, citizen_summary, private_note } = fields;
    return this.api.post<EvacAssistance>(
      this.root + '/' + encodeURIComponent(id) + '/assistance',
      { ...key, fields: { kind, provider, occurred_at, follow_up, citizen_summary, private_note } },
      { retryUnauthorized: false },
    );
  }
  completeAssistance(id: string, source: string, key: EvacKey) {
    return this.api.post<EvacAssistance>(
      '/staff/evacuation-assistance/' + encodeURIComponent(id) + '/complete',
      { ...key, source },
      { retryUnauthorized: false },
    );
  }
  assistanceHistory(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<EvacAssistanceHistory>>('/staff/evacuation-assistance/' + encodeURIComponent(id) + '/history', {
      query: { limit: 25, cursor },
      signal,
    });
  }
  requests(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<EvacRequest>>(this.root + '/' + encodeURIComponent(id) + '/assistance-requests', {
      query: { limit: 25, cursor },
      signal,
    });
  }
  /**
   * The open requests of every family this person can open, oldest first. Answered ones are passed over, so a page can be short
   * or empty with `next_cursor` still set. A server from before 25 Dec 2026 answers 404.
   */
  openRequests(cursor?: string, signal?: AbortSignal) {
    return this.api.get<EvacPage<EvacOpenRequest>>('/staff/evacuation-assistance-requests', { query: { limit: 50, cursor }, signal });
  }
  command(uuid: string, signal?: AbortSignal) {
    return this.api.get<EvacCommandReceipt>('/staff/evacuation-assistance-commands/' + encodeURIComponent(uuid), { signal });
  }
  createPreparation(id: string, fields: EvacPreparationFields, key: EvacKey) {
    return this.api.post<EvacPreparation>(this.root + '/' + encodeURIComponent(id) + '/drafts', { ...key, fields });
  }
  preparation(id: string, signal?: AbortSignal) {
    return this.api.get<EvacPreparation>('/staff/evacuation-drafts/' + encodeURIComponent(id), { signal });
  }
  editPreparation(id: string, fields: EvacPreparationFields, key: EvacKey) {
    return this.api.put<EvacPreparation>('/staff/evacuation-drafts/' + encodeURIComponent(id), { ...key, fields });
  }
}
