export type CurrentScope = {
  checked_at: string;
  canonical_history_checked_at: string;
  recover_observed: true;
  close_observed: true;
  canonical_history_view_observed: true;
  atomic_future_command_authority: false;
};
export type UnknownReference = {
  client_uuid: string;
  kind: 'checkout' | 'checkout_fence';
  read_state: 'UNKNOWN';
  checked_at: string;
  definitive_no_execution: false;
};
export type VerifiedRootReference = {
  client_uuid: string;
  kind: 'checkout';
  read_state: 'VERIFIED';
  original: {
    state: 'closed_without_execution';
    recorded_at: string;
    definitive_no_execution: true;
    result: null;
  };
  current: { aggregate_version: 4; server_time: string };
};
export type VerifiedFenceReference = {
  client_uuid: string;
  kind: 'checkout_fence';
  read_state: 'VERIFIED';
  original: {
    state: 'recorded'; recorded_at: string; definitive_no_execution: false;
    result: { kind: 'checkout_fence'; target_uuid: string; target_kind: 'checkout'; settlement: 'closed_without_execution' };
  };
  current: { aggregate_version: 4; server_time: string };
};
export type FenceObservationCommon = {
  api_origin: string; actor_user_id: string; acting_person_id: 'viewer'; cohort_id: string;
  verified_at: string; view_expires_at: string; current_scope: CurrentScope;
  preserved_fence: { client_uuid: string; kind: 'checkout_fence'; target_uuid: string; target_kind: 'checkout' };
  provenance: { capture_sha256: string; raw_sha256: string; closure_sha256: string; actor_origin_descriptor_sha256: string; historical_capture_only: true; current_authority: false };
  old_storage: 'UNAVAILABLE_NOT_CERTIFIED_CLEAN'; cleanup_authorized: false; positive_checkout_ready: false; material_authorized: false;
};
export type FencePreflightObservation = FenceObservationCommon & {
  kind: 'PRESERVED_FENCE_PREFLIGHT_OBSERVATION';
  references: { root: UnknownReference & { kind: 'checkout' }; fence: UnknownReference & { kind: 'checkout_fence' } };
};
export type FenceReconciliationObservation = FenceObservationCommon & {
  kind: 'PRESERVED_FENCE_RECONCILIATION_OBSERVATION';
  references: { root: (UnknownReference & { kind: 'checkout' }) | VerifiedRootReference; fence: (UnknownReference & { kind: 'checkout_fence' }) | VerifiedFenceReference };
  named_server_graph: 'UNRESOLVED' | 'RECONCILED_NAMED_TARGET_ONLY';
};
export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
export function validateFencePreflightObservation(value: unknown, now?: number): DeepReadonly<FencePreflightObservation>;
export function validateFenceReconciliationObservation(value: unknown, now?: number): DeepReadonly<FenceReconciliationObservation>;
export function fenceObservationRemainingMs(value: FenceObservationCommon, now?: number): number;
