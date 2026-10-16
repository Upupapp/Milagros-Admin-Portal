import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
export interface ReviewBoundary {
  synthetic: true;
  real_policy: 'unavailable';
  operational_authority: 'unavailable';
  usable_capacity: null;
  occupancy: null;
  reservations: null;
}
export interface ReviewDesignation {
  user_id: string;
  person_id: string;
  role: 'preparer' | 'reviewer' | 'editor';
  purpose: string;
  qualification_source: string;
  qualification_revision: string;
  effective: string;
  expires: string;
  revoked: boolean;
}
export interface ReviewTrust {
  id: string;
  version: number;
  configuration_id: string;
  fixture_key: string;
  purpose: string;
  source: string;
  source_revision: string;
  effective: string;
  expires: string;
  revoked: boolean;
  required_evidence_ids: string[];
  require_originals: boolean;
  designations: ReviewDesignation[];
}
export interface ReviewProvenance {
  id: string;
  version: number;
  configuration_id?: string;
  source: string;
  source_revision: string;
  notes: string;
  edited_by: string;
}
export interface ReviewManifest {
  centre_id: string;
  profile_revision: number;
  profile_sha256: string;
  configuration_snapshot: Record<string, unknown>;
  configuration_id: string;
  configuration_version: number;
  dependency_revision: number;
  inventory_revision: number;
  proposal_policy_revision: number;
  proposal_status: string;
  authority_policy: ReviewTrust;
  provenance: ReviewProvenance | null;
  input_authors: string[];
  evidence: {
    id: string;
    version: number;
    kind: string;
    recorded_by: string;
    bindings: { profile_revision: number; inventory_revision: number; policy_revision: number };
    original: {
      file_id: string;
      mime: string;
      size: number;
      sha256: string;
      link_id: string;
      link_version: number;
      attach_event_id: string;
      uploaded_by: string;
    } | null;
  }[];
}
export interface ReviewContext extends ReviewBoundary {
  person_id: string;
  user_id: string;
  actions: string[];
  synthetic_enabled: boolean;
  server_time: string;
  limits: Record<string, number>;
}
export interface ReviewPolicy extends ReviewBoundary {
  configuration_id: string;
  private_fields: 'included' | 'withheld';
  configured: boolean;
  policy: ReviewTrust | null;
  provenance: ReviewProvenance | null;
  server_time: string;
}
export interface ReviewSummary {
  id: string;
  version: number;
  state: string;
  predecessor_id: string | null;
  created_at: string;
}
export interface ReviewCase extends ReviewSummary {
  configuration_id: string;
  centre_id: string;
  prepared_by: string;
  prepared_person_id: string;
  manifest: ReviewManifest;
  captured_lineage_version: number;
  reason: string;
  decision_id: string | null;
  invalidated_at: string | null;
  invalidation_reasons: string[];
  updated_at: string;
}
export interface ReviewDecision {
  id: string;
  version: number;
  case_id: string;
  configuration_id: string;
  case_version: number;
  actor_user_id: string;
  acting_person_id: string;
  outcome: 'administratively_approved' | 'administratively_rejected';
  reason: string;
  recorded_at: string;
  manifest: ReviewManifest;
  reviewer_profile_version: number;
  reviewer_grants: { id: string; version: number }[];
  reviewer_token_version: number;
  reviewer_designation: ReviewDesignation;
}
export interface ReviewCurrent extends ReviewBoundary {
  case: ReviewCase;
  decision: ReviewDecision | null;
  lineage: { id: string; version: number; current_case_id: string | null } | null;
  applicability: {
    administratively_current: boolean;
    reasons: string[];
    invalidated_at: string | null;
  };
  current_manifest: ReviewManifest | null;
  comparison_available: boolean;
  server_time: string;
}
export type ReviewKind = 'provenance' | 'prepare' | 'recapture' | 'submit' | 'decide' | 'revoke';
export interface ReviewReceipt {
  client_uuid: string;
  configuration_id: string;
  kind: ReviewKind;
  state: 'recorded' | 'closed_without_execution';
  resource_id: string | null;
  resource_version: number | null;
  case_id: string | null;
  recorded_at: string;
  definitive_no_execution: boolean;
}
export interface ReviewEvent {
  id: string;
  version: number;
  configuration_id: string;
  case_id: string | null;
  actor_user_id: string;
  acting_person_id: string;
  action: string;
  reason: string;
  snapshot: ReviewCase | null;
  recorded_at: string;
}
export interface ReviewPage<T> {
  items: T[];
  next_cursor: string | null;
}
@Injectable({ providedIn: 'root' })
export class CentreReviewApi {
  private api = inject(ApiClient);
  private root(id: string) {
    return '/staff/centre-configurations/' + encodeURIComponent(id) + '/administrative-review';
  }
  context(signal?: AbortSignal) {
    return this.api.get<ReviewContext>('/staff/centre-review-context', { signal });
  }
  policy(id: string, signal?: AbortSignal) {
    return this.api.get<ReviewPolicy>(this.root(id) + '/policy', { signal });
  }
  manifest(id: string, signal?: AbortSignal) {
    return this.api.get<ReviewManifest>(this.root(id) + '/manifest', { signal });
  }
  cases(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<ReviewPage<ReviewSummary>>(this.root(id) + '/cases', {
      query: { cursor },
      signal,
    });
  }
  current(id: string, caseId: string, signal?: AbortSignal) {
    return this.api.get<ReviewCurrent>(this.root(id) + '/cases/' + encodeURIComponent(caseId), {
      signal,
    });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<ReviewPage<ReviewEvent>>(this.root(id) + '/history', {
      query: { cursor },
      signal,
    });
  }
  receipt(id: string, uuid: string, signal?: AbortSignal) {
    return this.api.get<ReviewReceipt>(this.root(id) + '/commands/' + encodeURIComponent(uuid), {
      signal,
    });
  }
  fence(id: string, uuid: string, kind: ReviewKind) {
    return this.api.post<ReviewReceipt>(
      this.root(id) + '/commands/' + encodeURIComponent(uuid) + '/fence',
      { kind },
      { retried: true },
    );
  }
  command(id: string, kind: ReviewKind, body: Record<string, unknown>, caseId?: string) {
    const suffix =
      kind === 'provenance'
        ? '/provenance'
        : kind === 'prepare'
          ? '/cases'
          : '/cases/' + encodeURIComponent(caseId ?? '') + '/' + kind;
    return this.api.post<ReviewReceipt>(this.root(id) + suffix, body, { retried: true });
  }
}
