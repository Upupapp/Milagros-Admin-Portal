import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
export const NORMAL_ARRIVAL_CONTRACT = 'S06-ARRIVAL-1' as const;
export interface NAActor {
  user_id: string;
  person_id: string;
}
export type NACommandKind = 'registry' | 'draft' | 'confirm' | 'arrive';
export interface NAPlacement {
  centre_id: string;
  room_id: string;
}
export interface NACounts {
  present: number | null;
  present_families: number | null;
  reserved: number | null;
  reserved_families: number | null;
  available: number | null;
}
export interface NATotals {
  present: number;
  present_families: number;
  reserved: number;
  reserved_families: number;
}
export interface NAFullCounts extends NATotals {
  rooms: (NATotals & { room_id: string })[];
}
export interface NASource {
  centre_id: string;
  configuration_id: string;
  profile_revision: number;
  configuration_version: number;
  inventory_revision: number;
  dependency_revision: number;
  policy_revision: number;
  declaration_id: string;
  declaration_version: number;
  material_version: number;
  decision_id: string;
  source_hash: string;
  opening_generation: number;
  counter_id: string;
  counter_version: number;
  population_hash: string;
}
export interface NASelection {
  aggregate_id: string;
  aggregate_version: number;
  family_id: string;
  family_barangay_id: string;
  identity_fingerprint: string;
  needs_revision: number;
  member_ids: string[];
  members: { member_id: string; label: string }[];
  placement: NAPlacement;
  centre_label: string;
  room_label: string;
  sources: NASource[];
}
export interface NADraft {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  aggregate_id: string;
  actor_user_id: string;
  purpose: 'arrival';
  member_ids: string[];
  placement: NAPlacement;
  aggregate_version: number;
  selection_revision: number;
  confirmation: { token_id: string; expires_at: string } | null;
  consumed_at: string | null;
  selection: NASelection;
  selection_hash: string;
}
export interface NACounter {
  centre_id: string;
  opening_generation: number;
  counter_version: number;
  counts: NAFullCounts;
}
export interface NAGlobalContext {
  contract: typeof NORMAL_ARRIVAL_CONTRACT;
  actor: NAActor;
  office_ids: string[] | null;
  operations: { registry: boolean; draft: boolean; confirm: boolean; arrive: boolean; transfer: false; checkout: false };
  own_read_contract: 'S06-OWN-ARRIVAL-1';
  legacy_operational_family: 'update_required';
  source_checked: false;
  server_time: string;
}
export interface NAStay {
  member_id: string;
  family_id: string;
  placement: NAPlacement | null;
  state: 'present' | 'in_transit' | 'departed';
}
export interface NATransfer {
  id: string;
  family_id: string;
  member_ids: string[];
  source: NAPlacement;
  destination: NAPlacement;
  state: 'reserved' | 'in_transit' | 'received' | 'cancelled';
  receiver_user_id: string | null;
}
export interface NAAggregate {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  family_id: string;
  household_id: string;
  owner_account_id: string;
  /** The resident app user who owns the family; null for a walk-in family with no app sign-in (backend, 11 Dec 2026). */
  owner_user_id: string | null;
  barangay_id: string;
  office_id: string;
  state: { stays: NAStay[]; transfers: NATransfer[] };
}
export interface NACurrent {
  contract: typeof NORMAL_ARRIVAL_CONTRACT;
  actor: NAActor;
  aggregate: NAAggregate;
  display: { family_name: string; members: { member_id: string; name: string; is_head: boolean }[] };
  drafts: NADraft[];
  draft_conflicts: { draft_id: string; draft_version: number; reason: 'EXTERNAL_CHANGE' }[];
  counters: NACounter[];
  authority: { available: boolean; reasons: string[] };
  capabilities: { arrival: boolean; transfer: false; checkout: false };
  server_time: string;
}
export interface NAOptionRoom {
  room_id: string;
  label: string;
  ready: 'unknown' | 'yes' | 'no' | null;
  accessible: 'unknown' | 'yes' | 'no' | null;
  medical: 'unknown' | 'yes' | 'no' | null;
  assisted: 'unknown' | 'yes' | 'no' | null;
  available: boolean;
  reasons: string[];
  person_limit: number | null;
  present: number | null;
  reserved: number | null;
  present_families: number | null;
  reserved_families: number | null;
  selection: NASelection | null;
  selection_hash: string | null;
}
export interface NAOptions {
  contract: typeof NORMAL_ARRIVAL_CONTRACT;
  aggregate_id: string;
  aggregate_version: number;
  identity_fingerprint: string;
  needs_revision: number;
  selected_needs: {
    member_id: string;
    mobility: 'unknown' | 'none' | 'required';
    medical: 'unknown' | 'none' | 'required';
    assisted: 'unknown' | 'none' | 'required';
  }[];
  members: { member_id: string; name: string; is_head: boolean }[];
  items: {
    centre_id: string;
    label: string;
    available: boolean;
    reasons: string[];
    person_limit: number | null;
    counts: NAFullCounts | null;
    rooms: NAOptionRoom[];
  }[];
  next_cursor: string | null;
  complete_page: true;
  server_time: string;
}
export interface NAReceipt {
  namespace: typeof NORMAL_ARRIVAL_CONTRACT;
  client_uuid: string;
  attempt_id: string;
  kind: NACommandKind;
  actor_user_id: string;
  acting_person_id: string;
  aggregate_id: string;
  aggregate_version: number;
  family_id: string;
  office_id: string;
  draft_id: string | null;
  draft_version: number;
  confirmation_id: string | null;
  selection: NASelection | null;
  selection_hash: string | null;
  counter_results: NACounter[];
  recorded_at: string;
}
export interface NAOutcome {
  original: NAReceipt;
  current: NACurrent;
}
export interface NARejection {
  namespace: typeof NORMAL_ARRIVAL_CONTRACT;
  client_uuid: string;
  attempt_id: string;
  kind: NACommandKind;
  actor_user_id: string;
  acting_person_id: string;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
}
export interface NAKey {
  contract: typeof NORMAL_ARRIVAL_CONTRACT;
  client_uuid: string;
  attempt_id: string;
}
export interface NADraftBody extends NAKey {
  aggregate_id: string;
  expected_version: number;
  draft_id: string | null;
  expected_draft_version: number;
  selection: NASelection;
}
export interface NAConfirmBody extends NAKey {
  aggregate_id: string;
  draft_id: string;
  expected_draft_version: number;
  selection_hash: string;
  physical_confirmed: true;
  manual_source: string;
}
export interface NAArriveBody extends NAKey {
  aggregate_id: string;
  expected_version: number;
  draft_id: string;
  expected_draft_version: number;
  confirmation_id: string;
  selection_hash: string;
}
@Injectable({ providedIn: 'root' })
export class NormalArrivalApi {
  private client = inject(ApiClient);
  private root = '/staff/normal-arrival';
  context(signal?: AbortSignal) {
    return this.client.get<NAGlobalContext>(this.root + '/context', { signal });
  }
  current(id: string, signal?: AbortSignal) {
    return this.client.get<NACurrent>(this.root + '/aggregates/' + encodeURIComponent(id), { signal });
  }
  options(id: string, member_ids: string[], cursor?: string, signal?: AbortSignal) {
    return this.client.get<NAOptions>(this.root + '/aggregates/' + encodeURIComponent(id) + '/options', {
      query: { member_ids: member_ids.join(','), limit: 10, cursor },
      signal,
    });
  }
  draft(_id: string, body: NADraftBody) {
    return this.client.post<NAOutcome>(this.root + '/drafts', body, { retryUnauthorized: false });
  }
  confirm(_id: string, body: NAConfirmBody) {
    return this.client.post<NAOutcome>(this.root + '/confirmations', body, { retryUnauthorized: false });
  }
  arrive(_id: string, body: NAArriveBody) {
    return this.client.post<NAOutcome>(this.root + '/arrivals', body, { retryUnauthorized: false });
  }
  receipt(uuid: string, signal?: AbortSignal) {
    return this.client.get<NAOutcome>(this.root + '/commands/' + encodeURIComponent(uuid), { signal });
  }
}
export type NANeed = 'unknown' | 'none' | 'required';
/** UI-only derived projection; never submitted as authority. */
export interface NAMember {
  id: string;
  name: string;
  eligible: boolean;
  reasons: string[];
  needs_summary: string;
  /** The member's support needs from the last options read; null until they are selected and checked. */
  needs?: { mobility: NANeed; medical: NANeed; assisted: NANeed } | null;
  state: 'none' | 'present' | 'in_transit' | 'departed';
  centre_id: string | null;
  centre_name: string | null;
  room_id: string | null;
  room_name: string | null;
}
export interface NABinding extends NASource {
  room_id: string;
  selected_member_ids: string[];
  identity_fingerprint: string;
  needs_revision: number;
  affected_centres: { centre_id: string; counter_version: number; population_hash: string }[];
}
export interface NARoom {
  id: string;
  name: string;
  limit: number | null;
  counts: NACounts;
  allowed: boolean;
  reasons: string[];
  support_summary: string;
  binding: NABinding | null;
  selection: NASelection | null;
  selection_hash: string | null;
}
export interface NACentre {
  id: string;
  name: string;
  limit: number | null;
  counts: NACounts;
  rooms: NARoom[];
  allowed: boolean;
  reasons: string[];
}
export interface NAContext {
  contract: typeof NORMAL_ARRIVAL_CONTRACT;
  actor: NAActor;
  aggregate_id: string;
  aggregate_version: number;
  family_name: string;
  members: NAMember[];
  centres: NACentre[];
  options_selected_member_ids: string[];
  options_complete: boolean;
  next_cursor: string | null;
  capabilities: { prepare: boolean; attest: boolean; arrive: boolean };
  reasons: string[];
  server_time: string;
}
export interface NAConfirmation {
  id: string;
  draft_id: string;
  draft_version: number;
  selection_revision: number;
  actor: NAActor;
  expires_at: string;
  binding: NASelection;
}
