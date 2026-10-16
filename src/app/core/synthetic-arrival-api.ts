import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import { ARRIVAL_TARGET } from './arrival-target';
export type ArrivalCommandKind = 'draft_create' | 'draft_edit' | 'confirm' | 'arrive' | 'fence';
export type ArrivalRootKind = Exclude<ArrivalCommandKind, 'fence'>;
export interface ArrivalPlacement {
  centre_id: string;
  room_id: string;
}
export interface ArrivalProof {
  purpose: string;
  qualification: 'synthetic_only';
  source: string;
  revision: string;
  effective: string;
  expires: string;
  revoked: boolean;
}
export interface ArrivalSource {
  id: string;
  version: number;
  centre_id: string;
  configuration_id: string;
  profile_revision: number;
  configuration_version: number;
  dependency_revision: number;
  profile_sha256: string;
  configuration_sha256: string;
  limit: number | null;
  unit: 'people';
  rooms: {
    room_id: string;
    limit: number | null;
    mobility: boolean | null;
    medical: boolean | null;
    assisted: boolean | null;
  }[];
  capacity: ArrivalProof;
  eligibility: ArrivalProof;
  baseline: ArrivalProof;
}
export interface ArrivalCounter {
  id: string;
  version: number;
  source_id: string;
  centre_id: string;
  present: number;
  present_families: number;
  reserved: 0;
  rooms: { room_id: string; present: number; present_families: number; reserved: 0 }[];
  baseline: 'new_synthetic_zero_reconciled';
}
export interface ArrivalFields {
  aggregate_version: number;
  source_id: string;
  source_version: number;
  source_sha256: string;
  counter_version: number;
  identity_fingerprint: string;
  needs_revision: number;
  member_ids: string[];
  placement: ArrivalPlacement;
}
export interface ArrivalServerDraft extends ArrivalFields {
  id: string;
  version: number;
  aggregate_id: string;
  actor_user_id: string;
  selection_revision: number;
  needs_sha256: string;
  confirmation: {
    id: string;
    expires_at: string;
    selection_revision: number;
    aggregate_version: number;
    manual_source: string;
  } | null;
  consumed_at: string | null;
}
export interface ArrivalBoundary {
  mode: 'synthetic_execution';
  real_authority: 'unavailable';
  physical_operations: 'unavailable';
  contract: 'S06-A-1';
  cohort_id: string;
  server_time?: string;
}
export interface ArrivalContext extends ArrivalBoundary {
  actor_user_id: string;
  acting_person_id: string;
  actions: string[];
  server_time: string;
}
export interface ArrivalFamily extends ArrivalBoundary {
  aggregate: {
    id: string;
    version: number;
    family_id: string;
    office_id: string;
    state: {
      stays: { member_id: string; state: string; placement: ArrivalPlacement | null }[];
      transfers: unknown[];
    };
  };
  identity_fingerprint: string;
  needs_revision: number;
  members: {
    member_id: string;
    label: string;
    mobility: string;
    medical: string;
    assisted: string;
  }[];
  sources: {
    source: ArrivalSource;
    source_sha256: string;
    counter: ArrivalCounter;
    qualified: boolean;
  }[];
  events: {
    id: string;
    kind: string;
    at: string;
    present_delta: number;
    result_version: number | null;
  }[];
  server_time: string;
}
export interface ArrivalOriginal {
  cohort_id: string;
  actor_user_id: string;
  acting_person_id: string;
  client_uuid: string;
  aggregate_id: string;
  kind: ArrivalCommandKind;
  state: 'recorded' | 'closed_without_execution';
  result:
    | { kind: 'draft'; draft: ArrivalServerDraft }
    | {
        kind: 'arrival';
        aggregate_version: number;
        counter: ArrivalCounter;
        member_ids: string[];
        placement: ArrivalPlacement;
        confirmation_id: string;
      }
    | {
        kind: 'fence';
        target_uuid: string;
        target_kind: ArrivalCommandKind;
        settlement: 'recorded' | 'closed_without_execution';
      }
    | null;
  recorded_at: string;
  definitive_no_execution: boolean;
}
export interface ArrivalOutcome extends ArrivalBoundary {
  original: ArrivalOriginal;
  current: {
    aggregate_version: number;
    draft: ArrivalServerDraft | null;
    counter: ArrivalCounter | null;
    source_current: boolean;
    confirmation_current: boolean;
  };
  server_time: string;
}
interface CommandCommon {
  cohort_id: string;
  client_uuid: string;
  aggregate_id: string;
}
export type ArrivalServerCommand =
  | (CommandCommon & { kind: 'draft_create'; fields: ArrivalFields })
  | (CommandCommon & {
      kind: 'draft_edit';
      draft_id: string;
      expected_draft_version: number;
      fields: ArrivalFields;
    })
  | (CommandCommon & {
      kind: 'confirm';
      draft_id: string;
      expected_draft_version: number;
      physical_confirmed: true;
      manual_source: string;
    })
  | (CommandCommon & {
      kind: 'arrive';
      draft_id: string;
      expected_draft_version: number;
      expected_aggregate_version: number;
    })
  | (CommandCommon & { kind: 'fence'; target_uuid: string; target_kind: ArrivalCommandKind });
@Injectable({ providedIn: 'root' })
export class SyntheticArrivalApi {
  private readonly api = inject(ApiClient);
  private readonly root = '/staff/synthetic-arrivals';
  context(signal?: AbortSignal) {
    return this.api.get<ArrivalContext>(this.root + '/context', { signal });
  }
  families(cohort_id: string, signal?: AbortSignal) {
    return this.api.get<
      ArrivalBoundary & {
        items: { aggregate_id: string; family_id: string; label: string; version: number }[];
      }
    >(this.root + '/families', { query: { cohort_id }, signal });
  }
  family(id: string, cohort_id: string, signal?: AbortSignal) {
    return this.api.get<ArrivalFamily>(this.root + '/families/' + encodeURIComponent(id), {
      query: { cohort_id },
      signal,
    });
  }
  outcome(uuid: string, cohort_id: string, signal?: AbortSignal) {
    return this.api.get<ArrivalOutcome>(this.root + '/commands/' + encodeURIComponent(uuid), {
      query: { cohort_id },
      signal,
    });
  }
  command(body: ArrivalServerCommand, signal?: AbortSignal) {
    if (!ARRIVAL_TARGET.commandsReleased)
      return Promise.reject(
        new ApiError(
          0,
          'ARRIVAL_COMMANDS_PAUSED',
          'Command forwarding is paused for GET-only integration review',
        ),
      );
    return this.api.post<ArrivalOutcome>(this.root + '/commands', body, { signal, retried: true });
  }
}
