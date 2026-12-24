/** Source-only v3. Supersedes v2 wire proposal; old bytes retained. User-directed program configuration + assigned manual approval.
 * These alternatives are supported design proposals, NOT chosen LGU values/defaults.
 * No runtime/approval/implementation readiness; coordinate exact DTO freeze before coded handoff.
 */
import type { Unit as AcceptedStockUnit } from './relief-stock-api';
export type Unit = AcceptedStockUnit;
export type UUID = string;
export type Decimal = string;
export type Key = { client_uuid: UUID; attempt_id: UUID };
export type IntakeKey = Key & { contract: 'S07-INTAKE-1' };
export type RuleKey = Key & { contract: 'S07-PROGRAM-RULES-1' };
export type DistributionKey = Key & { contract: 'S07-DISTRIBUTION-1' };
export type ActualAssignment = {
  assignment_id: UUID;
  assignment_version: number;
  person_id: string;
  scope: { kind: 'program'; program_key: string } | { kind: 'tulong_overall' };
  can_manage_rules: boolean;
  can_manually_approve: boolean;
};
export type RuleMaterial = {
  program_key: string;
  eligibility: { kind: 'published_program'; service_version: number; window_version: number; subject: 'canonical_request_owner' };
  cycle_id: UUID;
  items: {
    item_id: UUID;
    unit: Unit;
    quantity_rule: { kind: 'exact' | 'maximum'; amount: Decimal };
    citizen_selectable: boolean;
    citizen_quantity_choices: Decimal[] | null;
  }[];
  coverage: {
    unit: 'canonical_family' | 'canonical_person';
    shared_family_centre_history_required: true;
    repeat: 'once_per_cycle' | 'within_published_quantity_cap';
    /** Relief plan 4.3 (D1–D5): the family's allowance; absent on rules published before it. */
    allowance?: {
      period: 'rolling_days' | 'calendar_week' | 'calendar_month' | 'once_per_operation';
      days: number | null;
      evacuation_centre_days: number | null;
      count_from: 'received' | 'approved';
      operation_cap: number | null;
      large_family: { min_members: number; extra_amount: Decimal } | null;
    } | null;
  };
  reservation: {
    validity: { kind: 'no_auto_expiry' } | { kind: 'duration'; seconds: number };
    pre_release_cancellation: 'assigned_staff';
    expiry_after_release: 'not_a_stock_return';
  };
  stock_expiry: { supported_lots: 'known_current_or_not_applicable' };
  actors: { separate_approver_issuer: boolean; separate_issuer_receiver: boolean };
  receipt: { mode: 'full_usable_only' | 'record_variance_for_assigned_resolution' };
  delivery: { distinct_record_required: boolean };
  supporting_reference: string | null;
  source_note: string | null;
};
export type RuleRecord = {
  id: UUID;
  version: number;
  material_version: number;
  program_key: string;
  state: 'draft' | 'published' | 'revoked';
  material: RuleMaterial | null;
  draft_material: Partial<RuleMaterial> | null;
  missing_required_configuration: string[];
  published_by: UUID | null;
  published_at: string | null;
};
export type EligibilityResult = {
  status: 'eligible' | 'ineligible' | 'needs_configuration' | 'needs_verification';
  program_key: string;
  rule_id: UUID | null;
  rule_version: number | null;
  request_version: number;
  identity_fingerprint: string;
  coverage_binding: string | null;
  reasons: { code: string; detail: string }[];
  evaluated_at: string;
};
export type CreateIntake = IntakeKey & {
  need: string;
  program_key: string | null;
  // Optional only when exposed by a safe published catalogue; never protected warehouse/lot IDs.
  catalogue_choice: { catalogue_version: number; choice_id: UUID; quantity: Decimal | null } | null;
};
export type EditIntake = CreateIntake & { expected_version: number };
export type SubmitIntake = IntakeKey & { expected_version: number };
export type IntakeStage =
  | 'draft'
  | 'requested'
  | 'under_review'
  | 'approved'
  | 'reserved'
  | 'released'
  | 'delivery_recorded'
  | 'received'
  | 'declined'
  | 'cancelled'
  // Relief plan 4.5, 4.6, 4.8 (18 Dec 2026).
  | 'waiting'
  | 'make_up_pending'
  | 'appeal_under_review';
export type OwnIntake = {
  contract: 'S07-OWN-RELIEF-1';
  id: UUID;
  version: number;
  need: string;
  program: { key: string; label: string } | null;
  stage: IntakeStage;
  capabilities: { edit: boolean; submit: boolean }; // own draft stage, independent from program eligibility
  item: { label: string; unit_code: string; precision: number } | null;
  requested_quantity: Decimal | null;
  approved_quantity: Decimal | null;
  released_quantity: Decimal | null;
  received_quantity: Decimal | null;
  variance: { recorded: Decimal; follow_up_pending: boolean } | null;
  decision: { kind: 'approve' | 'decline'; recorded_at: string; citizen_reason: string | null } | null;
  /** Relief plan 4.5: a waiting request's next pack date (Manila day). */
  eligible_from?: string | null;
  /**
   * Relief plan 4.8: whether the decline can be appealed. Live test G2.8 (24 Dec 2026): `operation_ended` is true once the
   * relief operation of the decision has ended (an appeal is still taken within the 30 days). Absent on an older server.
   */
  appeal?: { allowed: boolean; last_day: string | null; sent_at: string | null; reason: string | null; operation_ended?: boolean } | null;
  dependency: { status: 'available' | 'needs_configuration' | 'needs_verification'; reasons: string[] };
  history_complete: boolean;
  history: { id: UUID; version: number; kind: IntakeStage; recorded_at: string }[];
  server_time: string;
};
export type IntakeOriginal = {
  namespace: 'S07-INTAKE-1';
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  kind: 'create' | 'edit' | 'submit';
  intake_id: UUID;
  intake_version: number;
  recorded_at: string;
};
export type IntakeOutcome = { original: IntakeOriginal; current: OwnIntake };
export type AssessedLine = { item_id: UUID; unit: Unit; quantity: Decimal };
/** Exactly one item/unit/lot lane in the initial distribution slice; not a basket. */
export type ManualApproval = DistributionKey & {
  intake_id: UUID;
  expected_intake_version: number;
  expected_rule_version: number;
  evaluation_binding: string;
  note: string | null;
  supporting_reference: string | null;
} & (
    | { decision: 'approve'; lines: [AssessedLine]; citizen_reason: string | null }
    | { decision: 'decline'; lines: []; citizen_reason: string } // nonblank safe reason required
  );
export type AccountableEvent = {
  id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  action: string;
  recorded_at: string;
  request_id: UUID | null;
  program_key: string;
  rule_version: number | null;
  lines: { item_id: UUID; unit: Unit; quantity: Decimal }[];
  outcome: string;
  command_uuid: UUID;
};
export type SaveRuleDraft = RuleKey & {
  program_key: string;
  expected_version: number;
  expected_material_version: number;
  material: Partial<RuleMaterial>;
};
export type PublishRule = RuleKey & {
  program_key: string;
  expected_version: number;
  expected_material_version: number;
  reviewed_material_hash: string;
};
export type RevokeRule = RuleKey & {
  program_key: string;
  expected_version: number;
  reason: string;
};
export type AssignProgramStaff = RuleKey & {
  person_id: string;
  expected_assignment_version: number;
  scope: ActualAssignment['scope'];
  can_manage_rules: boolean;
  can_manually_approve: boolean;
};
export type MapIntakeForAssessment = DistributionKey & {
  intake_id: UUID;
  expected_intake_version: number;
  program_key: string;
  expected_rule_version: number;
  cycle_id: UUID;
  lines: [AssessedLine];
};
export type StaffCurrentProposal = {
  contract: 'S07-DISTRIBUTION-1';
  intake_id: UUID;
  intake_version: number;
  own_safe_request: OwnIntake;
  program_assignment: ActualAssignment | null;
  rule: RuleRecord | null;
  evaluation: EligibilityResult | null;
  manual_decision: { kind: 'approve' | 'decline'; rule_version: number; recorded_at: string; citizen_reason: string | null } | null;
  capabilities: {
    manage_rules: boolean;
    publish_rules: boolean;
    assess: boolean;
    manually_approve: boolean;
    reserve: boolean;
    release: boolean;
    record_receipt: boolean;
  };
  configuration_reasons: string[];
  server_time: string;
};
/** Route proposal for alignment, not registered API:
 * /citizen/relief-intakes: POST CreateIntake, GET own all-stage list
 * /citizen/relief-intakes/:id: GET own detail, PATCH EditIntake (draft only)
 * /citizen/relief-intakes/:id/submit: POST SubmitIntake ->requested even without configured eligibility
 * /citizen/relief-intake-commands/:uuid: GET immutable own original + independently current
 * /citizen/relief-programs: GET safe published choices; no protected warehouse/item/cycle selection required
 * /staff/relief-programs/:key/rules: GET RuleRecord, POST SaveRuleDraft
 * /staff/relief-programs/:key/rules/publish: POST PublishRule
 * /staff/relief-programs/:key/rules/revoke: POST RevokeRule
 * /staff/relief-program-assignments: explicit assignment control, AssignProgramStaff
 * /staff/relief-intakes/:id: GET StaffCurrentProposal
 * /staff/relief-intakes/:id/assessment: POST MapIntakeForAssessment
 * /staff/relief-intakes/:id/evaluation: GET current computed result; no manual approval inferred
 * /staff/relief-intakes/:id/approval: POST ManualApproval, recompute exact current rules/coverage first
 * Rule/assignment writes recheck authorized assignment control AND fine permissions; never grant by title.
 * No arbitrary condition expressions or new general role/policy engine.
 */
// Backend, not client, establishes current own family, actual assignments/action/scope and rule/coverage.
// Rule material must be complete before publish. Intake free-text submit does not require eligible=true.
// Citizen does not receive RuleMaterial, ActualAssignment, AccountableEvent or private stock data.
// Exact operational bodies/routes and variance semantics still need shared coded-contract alignment.

/** Own views always derive canonical current owner/family, with no caller family/account selector. */
export type OwnListQuery = { contract: 'S07-OWN-RELIEF-1'; limit?: number; cursor?: string };
export type OwnList = {
  contract: 'S07-OWN-RELIEF-1';
  items: OwnIntake[];
  next_cursor: string | null;
  complete_page: true;
  server_time: string;
};
export type OwnViewQuery = { contract: 'S07-OWN-RELIEF-1' };
export type PublishedChoice = {
  choice_id: UUID;
  item_label: string;
  unit_code: string;
  precision: number;
  quantity_choices: Decimal[] | null; // null means free need statement, not an unrestricted quantity field
};
export type SafeProgram = { key: string; label: string; catalogue_version: number; choices: PublishedChoice[] };
export type SafeCatalogue = {
  contract: 'S07-INTAKE-1';
  items: SafeProgram[];
  next_cursor: string | null;
  complete_page: true;
  server_time: string;
};
export type CatalogueQuery = { contract: 'S07-INTAKE-1'; limit?: number; cursor?: string };
export type OwnCommandQuery = { contract: 'S07-INTAKE-1' };
export type IntakeRejectionProof = {
  namespace: 'S07-INTAKE-1';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'create' | 'edit' | 'submit';
  actor_user_id: UUID;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
export type IntakeError = {
  error: {
    code: string;
    message: string;
    details?: {
      rejection?: IntakeRejectionProof;
      reason?: unknown;
    };
  };
};
/** Pagination limit1..20, default10; current-scope/filter-bound opaque cursor, no total inferred.
 * /citizen/relief-intakes GET OwnListQuery ->OwnList; /:id GET OwnViewQuery ->OwnIntake.
 * /citizen/relief-programs GET CatalogueQuery ->SafeCatalogue (published, own-safe only).
 * /citizen/relief-intake-commands/:uuid GET OwnCommandQuery ->IntakeOutcome.
 * Command404 code INTAKE_COMMAND_UNRESOLVED, no rejection proof: absence remains uncertain.
 * Anonymous/revoked401, wrong owner404, stale version/body conflict409; invalid fields400/422.
 * A matching first-dispatch rejection proof resolves only that invocation; no global absence claim.
 * No auto POST retry after401/timeout/5xx or unknown404. Persist own UUID, clear private body,
 * GET-recover under current owner/session. Same UUID/different body409; known original immutable.
 * Decline is a final explicit stage/history event, with safe reason and no allocation/stock effect.
 * Until separately scoped reapplication rules exist, no silent decline->under_review reopening.
 */
