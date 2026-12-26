/** SOURCE AGREEMENT ONLY v7. No registered routes, implementation, wire freeze or approval claim.
 * Intake V3/V4/V5/V6 remain unchanged. A=config+mapping/evaluation; B=manual/physical execution later.
 */
import type { RuleMaterial as EarlierMaterial, IntakeStage, Unit, Decimal } from './relief-program-proposal';
import type { Assignment, ProgramLabel, Capability } from './relief-intake-types';
type UUID = string;
type Actor = { user_id: UUID; person_id: string };
type Reason = { code: string; detail: string };
type Key<C extends string> = { contract: C; client_uuid: UUID; attempt_id: UUID };
type Page<T> = { items: T[]; next_cursor: string | null; complete_page: true; server_time: string };
export type RuleMaterial = Omit<EarlierMaterial, 'items'> & { items: [EarlierMaterial['items'][number]] };

/** All fields required. Blank selector='', unfinished/raw text retained EXACTLY, no trim/default on save.
 * Explicit wire names map UI RuleEditorDraft camelCase fields; this is not Partial<RuleMaterial>.
 */
export type RuleDraftForm = {
  eligibility_key: string;
  cycle_id: string;
  item_id: string;
  quantity_kind: '' | 'exact' | 'maximum';
  quantity_raw: string;
  citizen_selectable: '' | 'yes' | 'no';
  citizen_quantity_mode: '' | 'no_quantity' | 'explicit_choices';
  citizen_quantities_raw: string;
  coverage_unit: '' | 'canonical_family' | 'canonical_person';
  repeat_rule: '' | 'once_per_cycle' | 'within_published_quantity_cap';
  reservation_lifetime: '' | 'no_auto_expiry' | 'duration';
  reservation_seconds_raw: string;
  stock_expiry: '' | 'known_current_or_not_applicable';
  separate_approver_issuer: '' | 'yes' | 'no';
  separate_issuer_receiver: '' | 'yes' | 'no';
  receipt_mode: '' | 'full_usable_only' | 'record_variance_for_assigned_resolution';
  distinct_delivery_required: '' | 'yes' | 'no';
  supporting_reference_raw: string;
  source_note_raw: string;
  // Relief plan 4.3 (owner's decisions D1–D5, 18 Dec 2026): the allowance. Absent on forms saved before it.
  allowance_period?: '' | 'rolling_days' | 'calendar_week' | 'calendar_month' | 'once_per_operation';
  allowance_days_raw?: string;
  allowance_evacuation_days_raw?: string;
  allowance_count_from?: '' | 'received' | 'approved';
  allowance_cap_raw?: string;
  large_family_min_raw?: string;
  large_family_extra_raw?: string;
};
type FormIssue = { field: keyof RuleDraftForm; code: string; detail: string; severity: 'error' | 'warning' };
export type EligibilityOption = {
  key: string;
  label: string;
  program_key: string;
  service_version: number;
  window_version: number;
  source_hash: string;
};
export type CycleOption = {
  id: UUID;
  version: number;
  label: string;
  office: { id: UUID; label: string };
  opens_at: string;
  closes_at: string;
  active: boolean;
};
export type ItemOption = { id: UUID; version: number; label: string; office: { id: UUID; label: string }; unit: Unit; active: boolean };
export type DraftRecord = {
  id: UUID;
  version: number;
  form: RuleDraftForm;
  form_hash: string;
  preview: {
    material: RuleMaterial | null;
    material_hash: string | null;
    issues: FormIssue[];
    not_applicable_fields: (keyof RuleDraftForm)[];
  };
  updated_at: string;
};
export type PublishedRule = {
  id: UUID;
  revision: number;
  material: RuleMaterial;
  material_hash: string;
  published_at: string;
  actor: Actor;
};
export type RuleHead = {
  id: UUID;
  version: number;
  program_key: string;
  publication_sequence: number;
  active: PublishedRule | null;
  draft: DraftRecord | null;
  last_revocation: { publication_id: UUID; revision: number; reason: string; recorded_at: string } | null;
};
type RuleLedger = {
  id: UUID;
  action: 'save_draft' | 'publish' | 'revoke';
  actor: Actor;
  actor_label: string;
  recorded_at: string;
  record_version: number;
  draft_version: number | null;
  publication_revision: number | null;
};
export type RuleContext = {
  contract: 'S07-PROGRAM-RULES-2';
  actor: Actor;
  program: ProgramLabel;
  applicable_assignment: Assignment | null;
  head: RuleHead | null;
  options: { eligibility: EligibilityOption[]; cycles: CycleOption[]; items: ItemOption[]; complete: true };
  capabilities: { save_draft: Capability; publish: Capability; revoke: Capability };
  history: RuleLedger[];
  history_complete: boolean;
  server_time: string;
  /**
   * Matrix S S7.11 (25 Dec 2026): a saved draft that differs from the published allowance and was never published (a move
   * left half done shows here). Only on a server that has POST …/rules/move; left out by an older one.
   */
  draft_pending?: { draft_version: number; saved_at: string; cycle_id: string; moves_operation: boolean } | null;
};
export type RulePrograms = Page<{ program: ProgramLabel; applicable_assignment: Assignment | null; can_open: Capability }> & {
  contract: 'S07-PROGRAM-RULES-2';
  actor: Actor;
};
type RuleExpectation = { expected_record_version: number; expected_draft_version: number; expected_active_revision: number | null };
export type SaveRuleDraft = Key<'S07-PROGRAM-RULES-2'> & RuleExpectation & { draft_form: RuleDraftForm };
export type PublishRule = Key<'S07-PROGRAM-RULES-2'> & RuleExpectation & { reviewed_form_hash: string; reviewed_material_hash: string };
export type RevokeRule = Key<'S07-PROGRAM-RULES-2'> & { expected_record_version: number; expected_active_revision: number; reason: string };
/** Matrix S S7.11: POST …/rules/move, the published allowance pointed at another operation, saved and published together. */
export type MoveRule = Key<'S07-PROGRAM-RULES-2'> & RuleExpectation & { cycle_id: string };
export type RuleOriginal = {
  namespace: 'S07-PROGRAM-RULES-2';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'save_draft' | 'publish' | 'revoke';
  actor_user_id: UUID;
  acting_person_id: string;
  program_key: string;
  record_id: UUID;
  before_version: number;
  record_version: number;
  draft_id: UUID | null;
  draft_version: number | null;
  publication_id: UUID | null;
  publication_revision: number | null;
  material_hash: string | null;
  recorded_at: string;
};
export type RuleOutcome = { original: RuleOriginal; current: RuleContext };

export type Mapping = {
  version: number;
  program: ProgramLabel;
  publication: { id: UUID; revision: number; material_hash: string };
  eligibility: EligibilityOption;
  cycle: CycleOption;
  line: { item: ItemOption; quantity: Decimal };
  identity_fingerprint: string;
  coverage_generation: string | null;
  recorded_at: string;
  actor: Actor;
  assignment_id: UUID;
  assignment_version: number;
};
export type Coverage = {
  status: 'current' | 'unknown' | 'overlap' | 'changed';
  complete_family_and_centre: boolean;
  generation: string | null;
  checked_at: string | null;
  reasons: Reason[];
  entries: {
    id: UUID;
    target_kind: 'family' | 'person' | 'centre';
    target_label: string;
    quantity: Decimal;
    unit_code: string;
    stage: string;
  }[];
};
export type Evaluation = {
  status: 'eligible' | 'ineligible' | 'needs_configuration' | 'needs_verification';
  intake_id: UUID;
  intake_version: number;
  operation_version: number;
  mapping_version: number;
  publication_id: UUID | null;
  publication_revision: number | null;
  material_hash: string | null;
  identity_fingerprint: string;
  coverage_generation: string | null;
  binding: string | null;
  reasons: Reason[];
  evaluated_at: string;
  valid_until: string | null;
  manual_approval_recorded: false;
  stock_effect: 'none';
};
/** A pack the family got (received) or was approved for, on a Manila day (YYYY-MM-DD). */
export type FamilyPack = {
  cycle_id: UUID;
  date: string;
  quantity: string;
  unit_code: string;
  stage: 'approved' | 'received';
  make_up: boolean;
};
export type OperationChoice = {
  publication: PublishedRule;
  cycle: CycleOption;
  items: ItemOption[];
  latest: boolean;
  family_last_pack: FamilyPack | null;
};
export type OperationContext = {
  contract: 'S07-RELIEF-ASSESSMENT-2';
  actor: Actor;
  intake: { id: UUID; version: number; stage: 'under_review'; need: string; original_program: ProgramLabel | null; family_label: string };
  operation: { id: UUID | null; version: number };
  applicable_assignment: Assignment | null;
  /**
   * publication, cycle and items are the program's newest relief operation. operations (Ella, 20 Dec 2026): every
   * relief operation still open that the request can go into, the newest first, each with the family's last pack in
   * it; family_last_pack is the last from any operation of the program. A server from before 20 Dec sends neither.
   * eligibility (26 Dec 2026) is the program as it is now; an older server doesn't send it.
   */
  programs: {
    program: ProgramLabel;
    publication: PublishedRule;
    cycle: CycleOption;
    items: ItemOption[];
    eligibility?: EligibilityOption;
    operations?: OperationChoice[];
    family_last_pack?: (FamilyPack & { operation_label: string | null }) | null;
  }[];
  identity: {
    status: 'current' | 'needs_verification';
    source_label: string | null;
    fingerprint: string;
    checked_at: string;
    reasons: Reason[];
  };
  coverage: Coverage;
  mapping: Mapping | null;
  evaluation: Evaluation | null;
  capabilities: { map: Capability; evaluate: Capability };
  manual_decision: null;
  stock_effect: 'none';
  server_time: string;
};
export type MapAssessment = Key<'S07-RELIEF-ASSESSMENT-2'> & {
  expected_intake_version: number;
  expected_operation_version: number;
  expected_identity_fingerprint: string;
  expected_coverage_generation: string | null;
  program_key: string;
  expected_publication_id: UUID;
  expected_rule_revision: number;
  expected_material_hash: string;
  cycle_id: UUID;
  expected_cycle_version: number;
  line: { item_id: UUID; unit: Unit; quantity: Decimal };
};
export type MappingOriginal = {
  namespace: 'S07-RELIEF-ASSESSMENT-2';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'map';
  actor_user_id: UUID;
  acting_person_id: string;
  intake_id: UUID;
  intake_version: number;
  operation_id: UUID;
  before_version: number;
  operation_version: number;
  mapping_version: number;
  publication_id: UUID;
  publication_revision: number;
  assignment_id: UUID;
  assignment_version: number;
  recorded_at: string;
};
export type MappingOutcome = { original: MappingOriginal; current: OperationContext };
/** Only a matching first-dispatch response can establish rejection without commit. */
type RejectionBase = {
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
export type WriteRejection = RejectionBase &
  (
    | { namespace: 'S07-PROGRAM-RULES-2'; kind: 'save_draft' | 'publish' | 'revoke'; target: { program_key: string } }
    | { namespace: 'S07-RELIEF-ASSESSMENT-2'; kind: 'map'; target: { intake_id: UUID } }
  );
export type WriteError = { error: { code: string; message: string; details?: { rejection?: WriteRejection; reason?: unknown } } };
/** Optional scoped READ options for later physical UI. No reservation capability in increment A. */
export type StockOptions = Page<{
  lot_id: UUID;
  lot_version: number;
  lot_label: string;
  warehouse: { id: UUID; label: string };
  item: ItemOption;
  unit: Unit;
  expiry_kind: 'known' | 'unknown' | 'not_applicable';
  expires_on: string | null;
  opening: 'unknown' | 'declared';
  recorded_available: Decimal | null;
  physical_operation: Capability;
}> & { contract: 'S07-RELIEF-STOCK-OPTIONS-1'; actor: Actor };

/** B citizen-safe presentation contract. New read family; no staff/warehouse/policy IDs or controls. */
export type SafeHistoryKind =
  | 'draft_created'
  | 'need_edited'
  | 'submitted'
  | 'assessment_started'
  | 'review_updated'
  | 'approved'
  | 'declined'
  | 'reserved'
  | 'released'
  | 'delivery_recorded'
  | 'receipt_recorded'
  | 'variance_resolved'
  | 'cancelled';
export type OwnTracking = {
  contract: 'S07-OWN-RELIEF-2';
  id: UUID;
  version: number;
  tracking_version: number;
  need: string;
  program: { key: string; label: string } | null;
  stage: IntakeStage;
  item: { label: string; unit_code: string; precision: number } | null;
  requested_quantity: Decimal | null;
  approved_quantity: Decimal | null;
  reserved_quantity: Decimal | null;
  released_quantity: Decimal | null;
  delivery_quantity: Decimal | null;
  received_quantity: Decimal | null;
  assessment: {
    status: 'not_evaluated' | 'eligible' | 'ineligible' | 'needs_configuration' | 'needs_verification';
    checked_at: string | null;
    citizen_reasons: string[];
  } | null;
  decision: { kind: 'approve' | 'decline'; recorded_at: string; citizen_reason: string | null } | null;
  delivery: { recorded_at: string; quantity: Decimal } | null;
  receipt_breakdown: {
    issued_quantity: Decimal;
    usable_received_quantity: Decimal;
    damaged_received_quantity: Decimal;
    missing_quantity: Decimal;
    recorded_at: string;
  } | null;
  variance: {
    state: 'none' | 'follow_up_pending' | 'resolved';
    damaged_received_quantity: Decimal;
    missing_quantity: Decimal;
    citizen_reason: string | null;
    recorded_at: string;
    resolved_at: string | null;
  } | null;
  capabilities: { edit_draft: boolean; submit_draft: boolean };
  dependency: { status: 'available' | 'needs_configuration' | 'needs_verification'; citizen_reasons: string[] };
  history_complete: boolean;
  history: {
    id: UUID;
    sequence: number;
    kind: SafeHistoryKind;
    stage: IntakeStage;
    recorded_at: string;
    quantity: Decimal | null;
    citizen_reason: string | null;
  }[];
  server_time: string;
};
export type OwnTrackingPage = Page<OwnTracking> & { contract: 'S07-OWN-RELIEF-2' };

/** A EXACT PROPOSED ROUTES (all /api/v1, matching contract query on every GET):
 * GET /staff/relief-program-rule-context ->RulePrograms
 * GET /staff/relief-programs/:program_key/rules ->RuleContext
 * PUT /staff/relief-programs/:program_key/rules/draft SaveRuleDraft ->RuleOutcome
 * POST /staff/relief-programs/:program_key/rules/publish PublishRule ->RuleOutcome
 * POST /staff/relief-programs/:program_key/rules/revoke RevokeRule ->RuleOutcome
 * GET /staff/relief-rule-commands/:uuid ->RuleOutcome
 * GET /staff/relief-operations/:intake_id ->OperationContext
 * POST /staff/relief-operations/:intake_id/mapping MapAssessment ->MappingOutcome
 * GET /staff/relief-operations/:intake_id/evaluation ->Evaluation (pure read, no command mutation)
 * GET /staff/relief-mapping-commands/:uuid ->MappingOutcome
 * GET /staff/relief-operations/:intake_id/stock-options?program_key&item_id&limit&cursor ->StockOptions
 * B PROPOSED CITIZEN READS:
 * GET /citizen/relief-tracking?contract=S07-OWN-RELIEF-2&limit&cursor ->OwnTrackingPage
 * GET /citizen/relief-tracking/:intake_id?contract=S07-OWN-RELIEF-2 ->OwnTracking
 * Existing V4 intake/context/queue/detail/writes/recovery routes stay byte-shape compatible.
 */
