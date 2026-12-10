import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { NAAggregate, NAFullCounts } from './normal-arrival-api';
/** Proposed coordinated V2+normativeV3 coded contract. No live backend is asserted. */
export const NORMAL_CHECKOUT_CONTRACT = 'S06-CHECKOUT-1' as const;
export type NCCommandKind = 'draft' | 'confirm' | 'checkout';
export interface NCActor {
  user_id: string;
  person_id: string;
}
export type NCNote = { status: 'recorded'; detail: string } | { status: 'not_known_or_not_provided'; detail: null };
export interface NCDeparture {
  reported_destination: NCNote;
  follow_up_note: NCNote;
}
export type NCNoteField = keyof NCDeparture;
export interface NCNoteInput {
  status: NCNote['status'] | null;
  detail: string;
}
export type NCDepartureInput = Record<NCNoteField, NCNoteInput>;
export type NCReasonCode =
  | 'ACTUAL_ACTOR_REQUIRED'
  | 'PERMISSION_REQUIRED'
  | 'EXIT_SCOPE_REQUIRED'
  | 'IDENTITY_CHANGED'
  | 'SOURCE_STAY_CHANGED'
  | 'MEMBER_NOT_PRESENT'
  | 'MEMBER_TRANSFER_LOCKED'
  | 'ONE_SOURCE_ROOM_REQUIRED'
  | 'COUNTER_CHANGED'
  | 'POPULATION_RECONCILIATION_REQUIRED'
  | 'RECORDED_SOURCE_UNRESOLVED'
  | 'DRAFT_CHANGED'
  | 'CONFIRMATION_REQUIRED'
  | 'CONFIRMATION_EXPIRED'
  | 'DEPENDENCY_UNAVAILABLE';
export interface NCReason {
  code: NCReasonCode;
  source: 'actor' | 'identity' | 'stay' | 'population' | 'counter' | 'scope' | 'dependency';
  detail: string;
}
export interface NCRecordedSource {
  centre_id: string;
  room_id: string;
  centre_label: string;
  room_label: string;
  label_source: 'recorded_snapshot' | 'current_lookup';
  inventory_status: 'current' | 'archived' | 'unresolved';
  readonly: true;
}
export interface NCCounterBinding {
  centre_id: string;
  counter_id: string;
  opening_generation: number;
  counter_version: number;
  population_hash: string;
}
export interface NCSelection {
  aggregate_id: string;
  aggregate_version: number;
  family_id: string;
  identity_fingerprint: string;
  stay_fingerprint: string;
  member_ids: string[];
  source: NCRecordedSource;
  sources: NCCounterBinding[];
}
export interface NCAuthority {
  status: 'available' | 'needs_reconciliation' | 'unavailable';
  reasons: NCReason[];
}
export interface NCCounterResult {
  centre_id: string;
  opening_generation: number;
  counter_version: number;
  counts: NAFullCounts;
}
/** `centre_label` (backend, E2E 10 Dec 2026): the centre's current name, null if unreadable; older servers omit it. */
export type NCCounterRead =
  | {
      centre_id: string;
      centre_label?: string | null;
      status: 'current';
      binding: NCCounterBinding;
      result: NCCounterResult;
      reasons: [];
      checked_at: string;
    }
  | {
      centre_id: string;
      centre_label?: string | null;
      status: 'unavailable';
      binding: null;
      result: null;
      reasons: NCReason[];
      checked_at: string;
    };
export interface NCCounters {
  counters: NCCounterResult[];
  counter_reads: NCCounterRead[];
  counters_complete: boolean;
}
export interface NCContext {
  contract: typeof NORMAL_CHECKOUT_CONTRACT;
  actor: NCActor;
  office_ids: string[] | null;
  operations: { draft: boolean; confirm: boolean; checkout: boolean; transfer: false };
  source_checked: false;
  own_read_contract: 'S06-OWN-STAY-2';
  server_time: string;
}
export interface NCDraft {
  id: string;
  version: number;
  aggregate_id: string;
  actor_user_id: string;
  purpose: 'checkout';
  aggregate_version: number;
  selection_revision: number;
  selection: NCSelection;
  departure: NCDeparture;
  selection_hash: string;
  confirmation: { token_id: string; expires_at: string } | null;
  consumed_at: string | null;
}
export interface NCCurrent extends NCCounters {
  contract: typeof NORMAL_CHECKOUT_CONTRACT;
  actor: NCActor;
  aggregate: NAAggregate;
  display: { family_name: string; members: { member_id: string; name: string; is_head: boolean }[] };
  drafts: NCDraft[];
  draft_conflicts: { draft_id: string; draft_version: number; reason: 'EXTERNAL_CHANGE' }[];
  authority: NCAuthority;
  capabilities: { checkout: boolean; transfer: false };
  server_time: string;
}
export interface NCOptions extends NCCounters {
  contract: typeof NORMAL_CHECKOUT_CONTRACT;
  aggregate_id: string;
  aggregate_version: number;
  member_ids: string[];
  source: NCRecordedSource | null;
  authority: NCAuthority;
  selection: NCSelection | null;
  complete: true;
  server_time: string;
}
export interface NCOriginal {
  namespace: typeof NORMAL_CHECKOUT_CONTRACT;
  client_uuid: string;
  attempt_id: string;
  kind: NCCommandKind;
  actor_user_id: string;
  acting_person_id: string;
  aggregate_id: string;
  aggregate_version: number;
  family_id: string;
  office_id: string;
  draft_id: string;
  draft_version: number;
  confirmation_id: string | null;
  selection: NCSelection;
  departure: NCDeparture;
  selection_hash: string;
  counter_results: NCCounterResult[];
  recorded_at: string;
}
export interface NCOutcome {
  original: NCOriginal;
  current: NCCurrent;
}
export interface NCKey {
  contract: typeof NORMAL_CHECKOUT_CONTRACT;
  client_uuid: string;
  attempt_id: string;
}
export interface NCSaveBody extends NCKey {
  aggregate_id: string;
  expected_version: number;
  draft_id: string | null;
  expected_draft_version: number;
  selection: NCSelection;
  departure: NCDeparture;
}
export interface NCConfirmBody extends NCKey {
  aggregate_id: string;
  draft_id: string;
  expected_draft_version: number;
  selection_hash: string;
  physical_confirmed: true;
  manual_source: string;
}
export interface NCExecuteBody extends NCKey {
  aggregate_id: string;
  expected_version: number;
  draft_id: string;
  expected_draft_version: number;
  confirmation_id: string;
  selection_hash: string;
}
export interface NCRejection {
  namespace: typeof NORMAL_CHECKOUT_CONTRACT;
  client_uuid: string;
  attempt_id: string;
  kind: NCCommandKind;
  actor_user_id: string;
  acting_person_id: string;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
}
@Injectable({ providedIn: 'root' })
export class NormalCheckoutApi {
  private client = inject(ApiClient);
  private root = '/staff/normal-checkout';
  context(signal?: AbortSignal) {
    return this.client.get<NCContext>(this.root + '/context', { query: { contract: NORMAL_CHECKOUT_CONTRACT }, signal });
  }
  current(id: string, signal?: AbortSignal) {
    return this.client.get<NCCurrent>(this.root + '/families/' + encodeURIComponent(id), {
      query: { contract: NORMAL_CHECKOUT_CONTRACT },
      signal,
    });
  }
  options(id: string, memberIds: string[], signal?: AbortSignal) {
    return this.client.get<NCOptions>(this.root + '/families/' + encodeURIComponent(id) + '/source-options', {
      query: { contract: NORMAL_CHECKOUT_CONTRACT, member_ids: [...memberIds].sort().join(',') },
      signal,
    });
  }
  save(body: NCSaveBody) {
    return this.client.post<NCOutcome>(this.root + '/drafts', body, { retryUnauthorized: false });
  }
  confirm(body: NCConfirmBody) {
    return this.client.post<NCOutcome>(this.root + '/confirmations', body, { retryUnauthorized: false });
  }
  checkout(body: NCExecuteBody) {
    return this.client.post<NCOutcome>(this.root + '/checkouts', body, { retryUnauthorized: false });
  }
  receipt(uuid: string, signal?: AbortSignal) {
    return this.client.get<NCOutcome>(this.root + '/commands/' + encodeURIComponent(uuid), {
      query: { contract: NORMAL_CHECKOUT_CONTRACT },
      signal,
    });
  }
}
