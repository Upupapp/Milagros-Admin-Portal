import { describe, it, expect } from 'vitest';
import {
  ScopeObservation,
  SCOPE_PROVENANCE,
  validateScopeObservation,
  observationRemainingMs,
} from './scope-observation';
import { RECOVERY_REFERENCE } from './session-recovery-model';
const now = Date.now();
const observation = (): ScopeObservation => ({
  kind: 'OWNER_LOCAL_REDACTED_SCOPE_OBSERVATION',
  api_origin: RECOVERY_REFERENCE.origin,
  actor_user_id: RECOVERY_REFERENCE.actor,
  acting_person_id: 'viewer',
  cohort_id: RECOVERY_REFERENCE.cohort,
  verified_at: new Date(now).toISOString(),
  observed_server_time: new Date(now - 1000).toISOString(),
  aggregate_version: 4,
  recover_observed: true,
  close_observed: true,
  canonical_history_view_observed: true,
  root_state: 'UNKNOWN',
  fence_state: 'UNKNOWN',
  old_storage: 'UNAVAILABLE_NOT_CERTIFIED_CLEAN',
  atomic_future_command_authority: false,
  material_authorized: false,
  provenance: { ...SCOPE_PROVENANCE, historical_capture_only: true, current_authority: false },
});
describe('read-only scope observation boundary', () => {
  it('accepts only bound data, freezes it, and keeps material authority false', () => {
    const value = validateScopeObservation(observation(), now);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.provenance)).toBe(true);
    expect(value.material_authorized).toBe(false);
    expect(observationRemainingMs(value, now)).toBe(29000);
  });
  it('rejects private payload fields instead of returning or echoing them', () => {
    const input = { ...observation(), private_family_body: 'private-fixture-marker' };
    expect(() => validateScopeObservation(input, now)).toThrow('SCOPE_OBSERVATION_UNAVAILABLE');
  });
  for (const field of ['api_origin', 'actor_user_id', 'acting_person_id', 'cohort_id'] as const)
    it('rejects foreign ' + field, () => {
      const input = { ...observation(), [field]: 'foreign-fixture' };
      expect(() => validateScopeObservation(input, now)).toThrow('SCOPE_OBSERVATION_UNAVAILABLE');
    });
  it('rejects stale server observations even when the report timestamp is fresh', () => {
    const input = { ...observation(), observed_server_time: new Date(now - 30001).toISOString() };
    expect(() => validateScopeObservation(input, now)).toThrow();
  });
  it('rejects future or invalid timestamps', () => {
    for (const time of [new Date(now + 5001).toISOString(), 'invalid'])
      expect(() =>
        validateScopeObservation({ ...observation(), verified_at: time }, now),
      ).toThrow();
  });
  it('rejects absent Close or Recover instead of promoting observed View to a command grant', () => {
    for (const field of ['recover_observed', 'close_observed', 'canonical_history_view_observed'])
      expect(() => validateScopeObservation({ ...observation(), [field]: false }, now)).toThrow();
  });
  it('rejects material authority, cleanup and purported settled outcomes in this read-only scope', () => {
    for (const patch of [
      { material_authorized: true },
      { atomic_future_command_authority: true },
      { old_storage: 'CLEAN' },
      { root_state: 'TERMINAL' },
      { fence_state: 'RECORDED' },
    ])
      expect(() => validateScopeObservation({ ...observation(), ...patch }, now)).toThrow();
  });
  it('rejects changed or extra provenance without accepting raw JSON payload imports', () => {
    for (const provenance of [
      { ...observation().provenance, raw_sha256: 'foreign' },
      { ...observation().provenance, raw_body: 'private-fixture' },
      { ...observation().provenance, current_authority: true },
    ])
      expect(() => validateScopeObservation({ ...observation(), provenance }, now)).toThrow();
  });
});
