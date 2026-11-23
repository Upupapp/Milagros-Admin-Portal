/** Coded wire alignment to frozen V5 proposal. Backend implementation/readiness is a separate gate. */
import type { Assignment, ProgramLabel, Capability } from './relief-intake-types';
type UUID = string;
type Actor = { user_id: UUID; person_id: string };
export type AssignmentScopeInput = { kind: 'tulong_overall' } | { kind: 'program'; program_key: string };
export type AssignmentRecord = Assignment & { person_id: string; active: boolean; recorded_at: string };
export type AssignmentControl = {
  contract: 'S07-INTAKE-ASSIGNMENTS-1';
  actor: Actor;
  target: { user_id: UUID; person_id: string; label: string; active: boolean };
  capabilities: { grant: Capability; revoke: Capability };
  assignments: AssignmentRecord[];
  programs: ProgramLabel[];
  server_time: string;
};
export type AssignmentBody = {
  contract: 'S07-INTAKE-ASSIGNMENTS-1';
  client_uuid: UUID;
  attempt_id: UUID;
  expected_version: number;
  scope: AssignmentScopeInput;
  active: boolean;
};
export type AssignmentOriginal = {
  namespace: 'S07-INTAKE-ASSIGNMENTS-1';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'assign' | 'revoke';
  actor_user_id: UUID;
  acting_person_id: string;
  target_person_id: string;
  before_version: number;
  assignment: AssignmentRecord;
  recorded_at: string;
};
export type AssignmentOutcome = { original: AssignmentOriginal; current: AssignmentControl };
export type AssignmentProof = {
  namespace: 'S07-INTAKE-ASSIGNMENTS-1';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'assign' | 'revoke';
  actor_user_id: UUID;
  acting_person_id: string;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
export type AssignmentError = {
  error: {
    code: string;
    message: string;
    details?: {
      rejection?: AssignmentProof;
      reason?: unknown;
    };
  };
};
/** All GETs require matching contract. PUT version0 creates active only; exact existing versions update.
 * One person+scope binding; no bulk replacement of other programme assignments; no implicit fine grants.
 * Actual authorized existing Grant/Revoke controller and target visibility/delegation checks only.
 * Staff context uses active records; explicit actual binding required even for super admin's operations.
 * Original immutable, current independently scoped. Unknown own404 ASSIGNMENT_COMMAND_UNRESOLVED remains
 * uncertainty, not absence or permission to retry. First-dispatch proof only resolves exact invocation.
 * Same UUID/path/body/actual actor ->original+current without repeat audit/version; changed409.
 * Request, binding/version/history/command/audit transaction atomic. No stock/eligibility effect.
 */
