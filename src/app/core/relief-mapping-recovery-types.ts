/** Additive SOURCE PREPARATION ONLY. No registered route, implementation or wire-freeze claim.
 * Frozen A MappingOriginal and /staff/relief-mapping-commands/:uuid remain unchanged.
 */
import type { MappingOriginal, Mapping, OperationContext } from './relief-operations-types';
import type { Assignment, ProgramLabel, Capability } from './relief-intake-types';
import type { IntakeStage } from './relief-program-proposal';
export type MappedRecoveryCurrent = {
  contract: 'S07-RELIEF-MAPPING-RECOVERY-3';
  actor: OperationContext['actor'];
  intake: { id: string; version: number; stage: IntakeStage; need: string; original_program: ProgramLabel | null; family_label: string };
  operation: { id: string; version: number };
  applicable_assignment: Assignment;
  identity: OperationContext['identity'];
  mapping: Mapping | null;
  /** Safe decision summary only. No implicit physical state, stock totals or private note. */
  manual_decision: { id: string; version: number; kind: 'approve' | 'decline'; recorded_at: string; citizen_reason: string | null } | null;
  capabilities: { map: Capability };
  read_effect: 'none';
  server_time: string;
};
export type MappedRecoveryOutcome = { original: MappingOriginal; current: MappedRecoveryCurrent };
export type MappedRecoveryQuery = { contract: 'S07-RELIEF-MAPPING-RECOVERY-3' };
/** GET /api/v1/staff/relief-mapping-command-tracking/:uuid
 *     ?contract=S07-RELIEF-MAPPING-RECOVERY-3 ->MappedRecoveryOutcome
 * No POST/PATCH/PUT route and no new command identity.
 * Original namespace remains S07-RELIEF-ASSESSMENT-2; exact historical bytes/versions/actor preserved.
 * Every record version is a positive safe integer, UUIDs valid, timestamps valid ISO instants.
 * Current intake.version>=original.intake_version; operation.id=original.operation_id and
 * operation.version>=original.operation_version. Current mapping may be a later replacement;
 * never require it/publication/assignment/currentstage equal the historical original.
 * map.allowed=false outside under_review. Actual current map authority still required inside it.
 * No evaluation field: A's manual_approval_recorded:false evaluation is not a post-decision result.
 * read_effect:none means the recovery GET causes no mutation, not that later physical stock is absent.
 */
