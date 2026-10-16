import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { PlanIntent } from './evacuation-planning';
export interface Placement {
  centre_id: string;
  room_id: string;
}
export interface PlanningMapping {
  member_id: string;
  source: Placement | null;
  destination: Placement | null;
}
export interface PlanningProof {
  purpose: string;
  source: string;
  source_revision: string;
  configured: boolean;
  qualification: 'synthetic_only';
  effective: string | null;
  expires: string | null;
  revoked: boolean;
}
export interface PlanningCounts {
  present: number | null;
  reserved: number | null;
}
export interface PlanningCentre {
  centre_id: string;
  configuration_id: string;
  profile_revision: number;
  configuration_version: number;
  dependency_revision: number;
  limit: number | null;
  baseline: PlanningCounts;
  rooms: {
    room_id: string;
    limit: number | null;
    accessible: boolean | null;
    medical_support: boolean | null;
    assisted_support: boolean | null;
    baseline: PlanningCounts;
  }[];
}
export interface PlanningSource {
  id: string;
  version: number;
  label: string;
  family_id: string;
  office_id: string;
  needs_revision: number;
  capacity: PlanningProof;
  baseline_provenance: PlanningProof;
  eligibility: PlanningProof;
  centres: PlanningCentre[];
  member_states: { member_id: string; state: string; placement: Placement | null }[];
  receiver: { user_id: string; person_id: string; centre_id: string; proof: PlanningProof };
  reservation: {
    id: string;
    member_ids: string[];
    source: Placement;
    destination: Placement;
    state: string;
    expires_at: string;
  } | null;
}
export interface PlanningMember {
  member_id: string;
  label: string;
  mobility: string;
  medical: string;
  assisted: string;
  current_state: string;
}
export interface PlanningIdentity {
  source_id: string;
  source_version: number;
  source_sha256: string;
  family_id: string;
  identity_kind: string;
  identity_fingerprint: string;
  needs_revision: number;
  needs_row_version: number;
  needs_sha256: string | null;
  canonical_centres: {
    centre_id: string;
    configuration_id: string;
    profile_revision: number;
    configuration_version: number;
    dependency_revision: number;
    profile_sha256: string;
    configuration_sha256: string;
  }[];
}
export interface PlanningBoundary {
  synthetic: true;
  physical_operations: 'unavailable';
  real_qualification: 'unavailable';
  operational_authority: 'unavailable';
  persisted: false;
}
export interface PlanningDetail extends PlanningBoundary {
  source: PlanningSource;
  identity: PlanningIdentity;
  members: PlanningMember[];
  server_time: string;
}
export interface PlanningResult extends PlanningBoundary {
  identity: PlanningIdentity;
  source: PlanningSource;
  intent: PlanIntent;
  selected: (PlanningMember & { mapping: PlanningMapping })[];
  pass: boolean;
  reasons: string[];
  warnings: string[];
  proposed: unknown[] | null;
  deltas: unknown[] | null;
  proposed_selected_state: string | null;
  proposed_reservation_state: string | null;
  selected_persons: number;
  selected_families: number;
  comparison_sha256: string;
  server_time: string;
}
export interface PlanningContext extends PlanningBoundary {
  user_id: string;
  person_id: string;
  actions: string[];
  max_selected: number;
  sources: string;
  server_time: string;
}
export interface PlanningPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface PlanningSummary {
  id: string;
  label: string;
  version: number;
  family_id: string;
  office_id: string;
}
export interface PlanningRequest {
  source_id: string;
  family_id: string;
  intent: PlanIntent;
  mappings: PlanningMapping[];
  expected_source_sha256: string;
}
@Injectable({ providedIn: 'root' })
export class EvacuationPlanningApi {
  private readonly api = inject(ApiClient);
  private readonly root = '/staff/evacuation-planning';
  context(signal?: AbortSignal) {
    return this.api.get<PlanningContext>(this.root + '/context', { signal });
  }
  offices(cursor?: string, signal?: AbortSignal) {
    return this.api.get<PlanningPage<{ id: string; name: string }>>('/staff/evacuation-offices', {
      query: { limit: 25, cursor },
      signal,
    });
  }
  sources(office_id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<
      PlanningBoundary & {
        private_fields: 'included' | 'withheld';
        items: PlanningSummary[] | null;
        next_cursor: string | null;
      }
    >(this.root + '/sources', { query: { office_id, limit: 25, cursor }, signal });
  }
  detail(id: string, signal?: AbortSignal) {
    return this.api.get<PlanningDetail>(this.root + '/sources/' + encodeURIComponent(id), {
      signal,
    });
  }
  compare(body: PlanningRequest, signal?: AbortSignal) {
    return this.api.post<PlanningResult>(this.root + '/compare', body, { signal });
  }
}
