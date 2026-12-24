/** Additive SOURCE PREPARATION ONLY. No registered routes/freeze/implementation claim.
 * V7 bytes and A OperationContext.manual_decision:null remain unchanged.
 */
import type { OperationContext, OwnTracking, Mapping, Evaluation } from './relief-operations-types';
import type { Unit, Decimal } from './relief-program-proposal';
import type { Capability, Assignment, ProgramLabel } from './relief-intake-types';
type UUID = string;
type Actor = { user_id: UUID; person_id: string };
type Reason = { code: string; detail: string };
type Page<T> = { items: T[]; next_cursor: string | null; complete_page: true; server_time: string };
type Key<C extends string> = { contract: C; client_uuid: UUID; attempt_id: UUID };
export type CoverageTarget = { kind: 'canonical_family' | 'canonical_person'; id: UUID; label: string; identity_fingerprint: string };
export type CoverageScope = {
  id: UUID;
  version: number;
  target: CoverageTarget;
  program: ProgramLabel;
  cycle: { id: UUID; version: number; label: string; starts_at: string; ends_at: string };
  item: { id: UUID; version: number; label: string; unit: Unit };
};
export type SourceRef = { source_id: UUID; source_version: number };
export type CoverageSource = SourceRef & {
  label: string;
  kind: 'authoritative_system' | 'reviewed_family_register' | 'reviewed_centre_register';
  centre: { id: UUID; label: string } | null;
  interval: { starts_at: string; ends_at: string };
  reference: string | null;
  status: 'available' | 'unavailable' | 'unreviewed';
  provenance_label: string | null;
  updated_at: string;
};
export type CoverageGap = {
  id: string;
  code: string;
  detail: string;
  source_id: UUID | null;
  interval: { starts_at: string; ends_at: string } | null;
  resolution: 'review_source' | 'correct_identity' | 'reconcile_membership' | 'resolve_duplicate' | 'restore_source';
};
export type Provenance = { source: SourceRef; reference: string; effective_at: string };
export type CoverageEntry = {
  id: UUID;
  version: number;
  scope_id: UUID;
  target: CoverageTarget;
  assistance_key: string;
  external_record_key: string;
  provenance: Provenance;
  quantity: Decimal;
  unit: Unit;
  stage: 'issued' | 'received';
  occurred_at: string;
  state: 'current' | 'superseded' | 'void';
  supersedes_id: UUID | null;
  correction_reason: string | null;
  actor: Actor;
  recorded_at: string;
};
export type CoverageReview = {
  id: UUID;
  version: number;
  generation: string;
  scope_id: UUID;
  scope_version: number;
  identity_fingerprint: string;
  source_inventory_hash: string;
  sources: SourceRef[];
  result: 'confirmed_no_records' | 'reconciled_records';
  actor: Actor;
  recorded_at: string;
};
export type CoverageContext = {
  contract: 'S07-RELIEF-COVERAGE-1';
  actor: Actor;
  intake_id: UUID;
  intake_version: number;
  operation_version: number;
  applicable_assignment: Assignment | null;
  scope: CoverageScope;
  generation: string;
  source_inventory_hash: string;
  source_count: number;
  entry_count: number;
  status: 'current' | 'needs_verification';
  gaps: CoverageGap[];
  gaps_complete: true;
  sources: Page<CoverageSource>;
  entries: Page<CoverageEntry>;
  review: CoverageReview | null;
  capabilities: { add_entry: Capability; correct_entry: Capability; review: Capability };
  server_time: string;
};
type CoverageExpected = {
  expected_intake_version: number;
  expected_operation_version: number;
  scope_id: UUID;
  expected_scope_version: number;
  expected_identity_fingerprint: string;
  expected_generation: string;
};
type EntryFact = {
  source: SourceRef;
  external_record_key: string;
  assistance_key: string | null;
  reference: string;
  quantity: Decimal;
  unit: Unit;
  stage: 'issued' | 'received';
  occurred_at: string;
};
/** assistance_key references an existing returned entry, or null for a new fact. Server assigns/reconciles
 * the canonical key and rejects unresolved duplicate candidates; caller cannot invent a key to bypass counts. */
export type AddCoverageEntry = Key<'S07-RELIEF-COVERAGE-1'> & CoverageExpected & { fact: EntryFact };
export type CorrectCoverageEntry = Key<'S07-RELIEF-COVERAGE-1'> &
  CoverageExpected & {
    expected_entry_version: number;
    reason: string;
    correction: { kind: 'replace'; fact: EntryFact } | { kind: 'void'; provenance: Provenance };
  };
export type ReviewCoverage = Key<'S07-RELIEF-COVERAGE-1'> &
  CoverageExpected & {
    expected_source_inventory_hash: string;
    reviewed_sources: SourceRef[];
    result: 'confirmed_no_records' | 'reconciled_records';
    reference: string;
  };
export type CoverageOriginal = {
  namespace: 'S07-RELIEF-COVERAGE-1';
  kind: 'add_entry' | 'correct_entry' | 'review';
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  intake_id: UUID;
  scope_id: UUID;
  scope_version: number;
  before_generation: string;
  generation: string;
  entry_id: UUID | null;
  entry_version: number | null;
  review_id: UUID | null;
  review_version: number | null;
  before_operation_version: number;
  operation_version: number;
  recorded_at: string;
};
export type CoverageOutcome = { original: CoverageOriginal; current: CoverageContext };

export type CoverageClaim = {
  id: UUID;
  version: number;
  scope_id: UUID;
  target: CoverageTarget;
  program_key: string;
  cycle_id: UUID;
  item_id: UUID;
  unit: Unit;
  quantity: Decimal;
  state: 'approved' | 'reserved' | 'released' | 'received' | 'cancelled';
  decision_id: UUID;
  recorded_at: string;
  /** Relief plan 4.6: a make-up pack sits outside the family's allowance. */
  make_up?: { reason_code: string; note: string | null } | null;
};
/** Relief plan 4.6 (owner's decision D6): why a family gets a make-up pack, in the server's codes and staff words. */
export const MAKE_UP_REASONS = [
  { code: 'missed_handout', label: 'Missed the hand-out' },
  { code: 'left_off_list', label: 'Left off the list' },
  { code: 'lost_or_damaged', label: 'Pack lost or damaged' },
  { code: 'large_family', label: 'Large family' },
  { code: 'other', label: 'Other (say why)' },
] as const;
export type MakeUpReason = (typeof MAKE_UP_REASONS)[number]['code'];
export type ManualDecision = {
  id: UUID;
  version: number;
  kind: 'approve' | 'decline';
  actor: Actor;
  assignment_id: UUID;
  assignment_version: number;
  mapping_version: number;
  publication: { id: UUID; revision: number; material_hash: string };
  identity_fingerprint: string;
  coverage_generation: string;
  line: { item_id: UUID; unit: Unit; quantity: Decimal } | null;
  claim: CoverageClaim | null;
  citizen_reason: string | null;
  note: string | null;
  supporting_reference: string | null;
  recorded_at: string;
  /** Relief plan 4.6: a make-up pack, and the second person who approved it (null while it waits). */
  make_up?: { reason_code: string; note: string | null; approval: { actor: Actor; recorded_at: string } | null } | null;
};
/** New B read family; never widen A's manual_decision:null response in place. */
/** A family's allowance in a program now (relief plan 4.3; backend `AllowanceView`). */
export type AllowanceView = {
  can_get_now: boolean;
  next_pack_date: string | null;
  last_pack: { date: string; quantity: string; unit_code: string; intake_id: UUID } | null;
  pending: { intake_id: UUID; stage: string } | null;
  used_in_operation: number;
  cap: number | null;
  reason_code:
    | 'OK'
    | 'RELIEF_NOT_YET_ELIGIBLE'
    | 'RELIEF_PENDING_PACK'
    | 'RELIEF_OPERATION_CAP_REACHED'
    | 'RELIEF_OPERATION_CLOSED'
    | 'COVERAGE_ALREADY_ALLOCATED';
  allowance_text: string;
  period: 'rolling_days' | 'calendar_week' | 'calendar_month' | 'once_per_operation';
  period_days: number | null;
  in_evacuation_centre: boolean;
  extra_amount: string | null;
  make_up_this_period: number;
};
export type DecisionDetail = {
  contract: 'S07-RELIEF-DECISION-1';
  actor: Actor;
  intake: { id: UUID; version: number; stage: 'under_review' | 'approved' | 'declined'; need: string; family_label: string };
  /**
   * Live test G2.8 (24 Dec 2026): `ended` is true when the request's relief operation has ended: nothing can be approved
   * for it, and staff can still decline it or keep the decline of an appeal. Absent on an older server, and once decided.
   */
  operation: { id: UUID; version: number; ended?: boolean };
  /** Relief plan 4.3: present when the program's rule has an allowance and the request is being decided. */
  allowance?: AllowanceView | null;
  applicable_assignment: Assignment | null;
  identity: OperationContext['identity'];
  coverage: { scope: CoverageScope; generation: string; status: 'current' | 'needs_verification'; gaps: CoverageGap[] };
  mapping: Mapping | null;
  evaluation: Evaluation | null;
  /** Relief plan 4.6: the same checks for a make-up pack, when the allowance is what stops the pack. */
  make_up_evaluation?: Evaluation | null;
  manual_decision: ManualDecision | null;
  /** Relief plan 4.8: the family's appeal of the decline in `manual_decision`. */
  appeal?: { reason: string; sent_at: string; declined_at: string } | null;
  /**
   * Live test G1.7 (24 Dec 2026): `back_to_review` is allowed when the request is on the waiting list and the person has
   * Approve relief, so POST .../waiting-list/back-to-review will take it. Absent on an older server: not offered there.
   */
  capabilities: { approve: Capability; decline: Capability; back_to_review?: Capability };
  stock_effect: 'none';
  server_time: string;
};
type DecisionExpected = {
  expected_intake_version: number;
  expected_operation_version: number;
  expected_mapping_version: number;
  expected_publication_id: UUID;
  expected_rule_revision: number;
  expected_material_hash: string;
  expected_identity_fingerprint: string;
  expected_coverage_generation: string;
  expected_scope_version: number;
  evaluation_binding: string | null;
  note: string | null;
  supporting_reference: string | null;
};
export type Decide = Key<'S07-RELIEF-DECISION-1'> &
  DecisionExpected &
  (
    | {
        decision: 'approve';
        evaluation_binding: string;
        lines: [{ item_id: UUID; unit: Unit; quantity: Decimal }];
        citizen_reason: string | null;
        /** Relief plan 4.6: approve as a make-up pack, with `make_up_evaluation`'s binding. */
        make_up?: { reason_code: MakeUpReason; note: string | null } | null;
      }
    | { decision: 'decline'; lines: []; citizen_reason: string }
  );
export type DecisionOriginal = {
  namespace: 'S07-RELIEF-DECISION-1';
  kind: 'approve' | 'decline';
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  intake_id: UUID;
  before_intake_version: number;
  intake_version: number;
  before_operation_version: number;
  operation_version: number;
  decision_id: UUID;
  decision_version: number;
  claim_id: UUID | null;
  claim_version: number | null;
  recorded_at: string;
};
export type DecisionOutcome = { original: DecisionOriginal; current: DecisionDetail };
type ProofBase = {
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
export type B1Rejection = ProofBase &
  (
    | { namespace: 'S07-RELIEF-COVERAGE-1'; kind: 'add_entry' | 'review'; target: { intake_id: UUID; scope_id: UUID } }
    | { namespace: 'S07-RELIEF-COVERAGE-1'; kind: 'correct_entry'; target: { intake_id: UUID; scope_id: UUID; entry_id: UUID } }
    | { namespace: 'S07-RELIEF-DECISION-1'; kind: 'approve' | 'decline'; target: { intake_id: UUID } }
  );
export type B1Error = { error: { code: string; message: string; details?: { rejection?: B1Rejection; reason?: unknown } } };
/** Exact candidate routes, /api/v1 prefix; every GET supplies matching contract.
 * GET /staff/relief-operations/:intake_id/coverage-context ->CoverageContext
 * GET /staff/relief-operations/:intake_id/coverage-sources?limit&cursor ->Page<CoverageSource>
 * GET /staff/relief-operations/:intake_id/coverage-entries?limit&cursor ->Page<CoverageEntry>
 * POST /staff/relief-operations/:intake_id/coverage-entries AddCoverageEntry ->CoverageOutcome
 * POST /staff/relief-operations/:intake_id/coverage-entries/:entry_id/corrections CorrectCoverageEntry ->CoverageOutcome
 * POST /staff/relief-operations/:intake_id/coverage-reviews ReviewCoverage ->CoverageOutcome
 * GET /staff/relief-coverage-commands/:uuid ->CoverageOutcome
 * GET /staff/relief-operations/:intake_id/decision ->DecisionDetail
 * POST /staff/relief-operations/:intake_id/decision Decide ->DecisionOutcome
 * GET /staff/relief-decision-commands/:uuid ->DecisionOutcome
 * POST /staff/relief-operations/:intake_id/waiting-list WaitingList ->WaitingListOutcome (relief plan 4.5)
 * POST /staff/relief-operations/:intake_id/waiting-list/back-to-review WaitingList ->BackToReviewOutcome (live test G1.7,
 *   24 Dec 2026; operationId takeReliefRequestOffWaitingList in the backend's docs/openapi-v1.json)
 * Existing citizen S07-OWN-RELIEF-2 read projection gains actual decision facts only when implemented;
 * no new citizen fields/controls: OwnTracking is the pinned V7 shape.
 */
export type CitizenDecisionProjection = OwnTracking;
/** Relief plan 4.5: the body of both waiting-list writes (put on it; take it off, back to review). */
export type WaitingList = {
  contract: 'S07-RELIEF-DECISION-1';
  client_uuid: UUID;
  attempt_id: UUID;
  expected_intake_version: number;
  note: string | null;
};
export type WaitingListOutcome = { intake_id: UUID; intake_version: number; stage: 'waiting'; eligible_from: string; recorded_at: string };
/**
 * Live test 24 Dec 2026 (G1.7): a request taken off the waiting list before its next pack date is Under review again, and
 * is decided as any other. 409 DECISION_STAGE_REQUIRED when it is not on the list; DECISION_CHANGED on a stale version.
 */
export type BackToReviewOutcome = {
  contract: 'S07-RELIEF-DECISION-1';
  intake_id: UUID;
  intake_version: number;
  stage: 'under_review';
  recorded_at: string;
};
export type CoverageReason = Reason;
