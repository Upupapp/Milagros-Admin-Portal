import { RECOVERY_REFERENCE } from './session-recovery-model';
/** Data only. This shape has no command/phase/capability field that can authorize recovery. */
export interface ScopeObservation {
  kind: 'OWNER_LOCAL_REDACTED_SCOPE_OBSERVATION';
  api_origin: string;
  actor_user_id: string;
  acting_person_id: 'viewer';
  cohort_id: string;
  verified_at: string;
  observed_server_time: string;
  aggregate_version: 4;
  recover_observed: true;
  close_observed: true;
  canonical_history_view_observed: true;
  root_state: 'UNKNOWN';
  fence_state: 'UNKNOWN';
  old_storage: 'UNAVAILABLE_NOT_CERTIFIED_CLEAN';
  atomic_future_command_authority: false;
  material_authorized: false;
  provenance: {
    capture_sha256: string;
    raw_sha256: string;
    closure_sha256: string;
    actor_origin_descriptor_sha256: string;
    historical_capture_only: true;
    current_authority: false;
  };
}
export const SCOPE_PROVENANCE = Object.freeze({
  capture_sha256: '6d337edbc429737178579a8b0315b139d347ea468704b25f3c6887f2fd757e40',
  raw_sha256: RECOVERY_REFERENCE.rawSha,
  closure_sha256: '59b79c366a1416b65834426c289fd5850a921754aeff8cb0c85d6e7258cc068f',
  actor_origin_descriptor_sha256:
    'ece0128ae21e390b75edd4e5be5bce06de22124665f692ef8d70ff3a520209e5',
});
const keys = [
  'kind',
  'api_origin',
  'actor_user_id',
  'acting_person_id',
  'cohort_id',
  'verified_at',
  'observed_server_time',
  'aggregate_version',
  'recover_observed',
  'close_observed',
  'canonical_history_view_observed',
  'root_state',
  'fence_state',
  'old_storage',
  'atomic_future_command_authority',
  'material_authorized',
  'provenance',
];
function requireSafe(condition: unknown): asserts condition {
  if (!condition) throw new Error('SCOPE_OBSERVATION_UNAVAILABLE'); // Never echo untrusted/private values.
}
function exactKeys(value: unknown, expected: string[]) {
  requireSafe(!!value && typeof value === 'object' && !Array.isArray(value));
  requireSafe(Object.keys(value).sort().join('|') === [...expected].sort().join('|'));
}
/** Called only on the reviewed read-only provider result, never arbitrary file/text input. */
export function validateScopeObservation(
  value: unknown,
  now = Date.now(),
): Readonly<ScopeObservation> {
  exactKeys(value, keys);
  const v = value as ScopeObservation;
  requireSafe(
    v.kind === 'OWNER_LOCAL_REDACTED_SCOPE_OBSERVATION' &&
      v.api_origin === RECOVERY_REFERENCE.origin &&
      v.actor_user_id === RECOVERY_REFERENCE.actor &&
      v.acting_person_id === 'viewer' &&
      v.cohort_id === RECOVERY_REFERENCE.cohort,
  );
  requireSafe(
    v.aggregate_version === 4 &&
      v.recover_observed === true &&
      v.close_observed === true &&
      v.canonical_history_view_observed === true,
  );
  requireSafe(
    v.root_state === 'UNKNOWN' &&
      v.fence_state === 'UNKNOWN' &&
      v.old_storage === 'UNAVAILABLE_NOT_CERTIFIED_CLEAN' &&
      v.atomic_future_command_authority === false &&
      v.material_authorized === false,
  );
  for (const time of [v.verified_at, v.observed_server_time]) {
    requireSafe(typeof time === 'string');
    const parsed = Date.parse(time);
    requireSafe(Number.isFinite(parsed) && parsed <= now + 5000 && now - parsed < 30000);
  }
  exactKeys(v.provenance, [
    ...Object.keys(SCOPE_PROVENANCE),
    'historical_capture_only',
    'current_authority',
  ]);
  for (const [key, hash] of Object.entries(SCOPE_PROVENANCE))
    requireSafe(v.provenance[key as keyof typeof SCOPE_PROVENANCE] === hash);
  requireSafe(
    v.provenance.historical_capture_only === true && v.provenance.current_authority === false,
  );
  const copy = structuredClone(v);
  Object.freeze(copy.provenance);
  return Object.freeze(copy);
}
export function observationRemainingMs(value: ScopeObservation, now = Date.now()) {
  return Math.max(
    0,
    Math.min(Date.parse(value.verified_at), Date.parse(value.observed_server_time)) + 30000 - now,
  );
}
