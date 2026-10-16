import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import { CHECKOUT_TARGET } from './checkout-target';
import type { ArrivalSource, ArrivalCounter } from './synthetic-arrival-api';
/** Shared source/counter shapes are unchanged. Checkout transport and kinds are separate. */
export type CheckoutSource = ArrivalSource;
export type CheckoutCounter = ArrivalCounter;
export type CheckoutCommandKind =
  | 'checkout_draft_create'
  | 'checkout_draft_edit'
  | 'checkout_observe'
  | 'checkout'
  | 'checkout_fence';
export type CheckoutRootKind = Exclude<CheckoutCommandKind, 'checkout_fence'>;
export interface CheckoutPlacement {
  centre_id: string;
  room_id: string;
}
export interface CheckoutDetail {
  status: 'stated' | 'unknown' | 'refused';
  detail: string;
}
export interface CheckoutPolicy {
  id: string;
  version: number;
  source_id: string;
  office_id: string;
  centre_id: string;
  purpose: 'synthetic_selected_member_checkout';
  qualification: 'synthetic_only';
  provenance: string;
  effective: string;
  expires: string;
  revoked: boolean;
  grants: { actor_user_id: string; acting_person_id: string }[];
  trust_revision: number;
}
export interface CheckoutFields {
  aggregate_version: number;
  source_id: string;
  source_version: number;
  source_sha256: string;
  counter_version: number;
  identity_fingerprint: string;
  needs_revision: number;
  needs_sha256: string;
  mapping_sha256: string;
  policy_id: string;
  policy_version: number;
  policy_trust_revision: number;
  member_ids: string[];
  source_placement: CheckoutPlacement;
  destination: CheckoutDetail;
  follow_up: CheckoutDetail;
}
export interface CheckoutServerDraft extends CheckoutFields {
  id: string;
  version: number;
  aggregate_id: string;
  actor_user_id: string;
  acting_person_id: string;
  selection_revision: number;
  observation: {
    id: string;
    expires_at: string;
    actor_user_id: string;
    acting_person_id: string;
    purpose: 'synthetic_checkout_departure';
    selection_revision: number;
    aggregate_version: number;
    policy_trust_revision: number;
    manual_source: string;
  } | null;
  consumed_at: string | null;
}
export interface CheckoutBoundary {
  mode: 'synthetic_execution';
  real_authority: 'unavailable';
  physical_operations: 'unavailable';
  contract: 'S06-C-1';
  cohort_id: string;
  server_time?: string;
}
export interface CheckoutContext extends CheckoutBoundary {
  actor_user_id: string;
  acting_person_id: string;
  actions: string[];
  server_time: string;
}
export interface CheckoutFamily extends CheckoutBoundary {
  aggregate: {
    id: string;
    version: number;
    family_id: string;
    office_id: string;
    state: {
      stays: {
        member_id: string;
        family_id: string;
        state: 'present' | 'departed' | 'in_transit';
        placement: CheckoutPlacement | null;
      }[];
      transfers: { member_ids: string[]; state: string }[];
    };
  };
  identity_fingerprint: string;
  needs_revision: number;
  needs_sha256: string;
  members: {
    member_id: string;
    label: string;
    mobility: string;
    medical: string;
    assisted: string;
  }[];
  sources: {
    source: CheckoutSource;
    source_sha256: string;
    counter: CheckoutCounter;
    mapping_sha256: string;
    policy: CheckoutPolicy | null;
    exit_applicable: boolean;
    warnings: string[];
  }[];
  server_time: string;
}
export interface CheckoutOriginal {
  cohort_id: string;
  actor_user_id: string;
  acting_person_id: string;
  client_uuid: string;
  aggregate_id: string;
  kind: CheckoutCommandKind;
  state: 'recorded' | 'closed_without_execution';
  result:
    | { kind: 'checkout_draft'; draft: CheckoutServerDraft }
    | {
        kind: 'checkout';
        aggregate_version: number;
        counter: CheckoutCounter;
        member_ids: string[];
        source_placement: CheckoutPlacement;
        observation_id: string;
      }
    | {
        kind: 'checkout_fence';
        target_uuid: string;
        target_kind: CheckoutCommandKind;
        settlement: 'recorded' | 'closed_without_execution';
      }
    | null;
  recorded_at: string;
  definitive_no_execution: boolean;
}
export interface CheckoutOutcome extends CheckoutBoundary {
  original: CheckoutOriginal;
  current: {
    aggregate_version: number;
    draft: CheckoutServerDraft | null;
    counter: CheckoutCounter | null;
    exit_applicable: boolean;
    observation_current: boolean;
    warnings: string[];
  };
  server_time: string;
}
interface Common {
  cohort_id: string;
  client_uuid: string;
  aggregate_id: string;
}
export type CheckoutServerCommand =
  | (Common & { kind: 'checkout_draft_create'; fields: CheckoutFields })
  | (Common & {
      kind: 'checkout_draft_edit';
      draft_id: string;
      expected_draft_version: number;
      fields: CheckoutFields;
    })
  | (Common & {
      kind: 'checkout_observe';
      draft_id: string;
      expected_draft_version: number;
      departure_observed: true;
      manual_source: string;
    })
  | (Common & {
      kind: 'checkout';
      draft_id: string;
      expected_draft_version: number;
      expected_aggregate_version: number;
    })
  | (Common & { kind: 'checkout_fence'; target_uuid: string; target_kind: CheckoutCommandKind });
@Injectable({ providedIn: 'root' })
export class SyntheticCheckoutApi {
  private readonly api = inject(ApiClient);
  private readonly root = '/staff/synthetic-checkouts';
  context(signal?: AbortSignal) {
    return this.api.get<CheckoutContext>(this.root + '/context', { signal });
  }
  families(cohort_id: string, signal?: AbortSignal) {
    return this.api.get<
      CheckoutBoundary & {
        items: { aggregate_id: string; family_id: string; label: string; version: number }[];
      }
    >(this.root + '/families', { query: { cohort_id }, signal });
  }
  family(id: string, cohort_id: string, signal?: AbortSignal) {
    return this.api.get<CheckoutFamily>(this.root + '/families/' + encodeURIComponent(id), {
      query: { cohort_id },
      signal,
    });
  }
  outcome(uuid: string, cohort_id: string, signal?: AbortSignal) {
    return this.api.get<CheckoutOutcome>(this.root + '/commands/' + encodeURIComponent(uuid), {
      query: { cohort_id },
      signal,
    });
  }
  command(body: CheckoutServerCommand, signal?: AbortSignal) {
    if (!CHECKOUT_TARGET.commandsReleased)
      return Promise.reject(
        new ApiError(
          0,
          'CHECKOUT_COMMANDS_PAUSED',
          'All checkout forwarding is paused for GET-only coded review',
        ),
      );
    return this.api.post<CheckoutOutcome>(this.root + '/commands', body, { signal, retried: true });
  }
}
