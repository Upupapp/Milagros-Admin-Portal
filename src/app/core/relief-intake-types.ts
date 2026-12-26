/** INTAKE-FIRST alignment v4; no implementation or frozen approval yet.
 * Reuses v3 own/free-need shapes. Later rule configuration/distribution stays a separate gated contract.
 */
import type {
  OwnIntake,
  CreateIntake,
  EditIntake,
  SubmitIntake,
  IntakeOutcome,
  OwnList,
  OwnListQuery,
  SafeCatalogue,
  CatalogueQuery,
  OwnCommandQuery,
  IntakeError,
  IntakeRejectionProof,
} from './relief-program-proposal';
export type {
  OwnIntake,
  CreateIntake,
  EditIntake,
  SubmitIntake,
  IntakeOutcome,
  OwnList,
  OwnListQuery,
  SafeCatalogue,
  CatalogueQuery,
  OwnCommandQuery,
  IntakeError,
  IntakeRejectionProof,
};
type UUID = string;
type Actor = { user_id: UUID; person_id: string };
export type ProgramLabel = { key: string; label: string; label_source: 'current_lookup' | 'recorded_snapshot' };
export type Assignment = { id: UUID; version: number; scope: { kind: 'program'; program: ProgramLabel } | { kind: 'tulong_overall' } };
export type Capability = { allowed: boolean; reasons: { code: string; detail: string }[] };
export type OwnContext = {
  contract: 'S07-INTAKE-1';
  actor: { user_id: UUID };
  availability: 'available' | 'family_unavailable';
  family: { id: UUID; label: string } | null;
  can_create: boolean;
  reasons: { code: string; detail: string }[];
  server_time: string;
};
export type OwnPending = {
  namespace: 'S07-INTAKE-1';
  environment: string;
  actor_user_id: UUID;
  kind: 'create' | 'edit' | 'submit';
  uuid: UUID;
  attempt_id: UUID;
  intake_id: UUID | null;
};
export type StaffContext = {
  contract: 'S07-ASSESSMENT-1';
  actor: Actor;
  assignments: Assignment[];
  capabilities: { view_queue: Capability; start_assessment: Capability };
  // Current assignment PLUS existing Relief & logistics View/Approve relief fine actions and geography.
  // Tab/role title/Approve on an unrelated program is not an assignment.
  server_time: string;
};
export type CanonicalFamilyDisplay = {
  family_id: UUID;
  family_name: string;
  members: { member_id: UUID; name: string; is_head: boolean }[];
  /** Live test M11 (24 Dec 2026): the family's barangay, on a server that sends it; absent on an older one. */
  barangay?: string;
  barangay_id?: UUID;
};
export type Assessment = {
  started_at: string;
  actor_user_id: UUID;
  acting_person_id: string;
  assignment_id: UUID;
  assignment_version: number;
};
/** The relief operation a request belongs to (22 Dec 2026). */
export type RequestOperation = { id: UUID; code: string; name: string };
export type StaffDetail = {
  contract: 'S07-ASSESSMENT-1';
  actor: Actor;
  intake: OwnIntake;
  family: CanonicalFamilyDisplay;
  program: ProgramLabel | null;
  /** Requests by operation (22 Dec 2026): as on the list; absent on an older server. */
  operation?: RequestOperation | null;
  applicable_assignment: Assignment;
  assessment: Assessment | null;
  capabilities: { start_assessment: Capability };
  rules_evaluated: false;
  stock_effect: 'none';
  server_time: string;
};
export type StaffQueueQuery = {
  contract: 'S07-ASSESSMENT-1';
  stage?: 'requested' | 'under_review' | 'waiting' | 'approved' | 'given_out' | 'closed' | 'all';
  program_key?: string;
  unassigned_only?: true;
  /** Requests by operation (22 Dec 2026): only requests matched to this operation, on a server that has it. */
  cycle_id?: string;
  /**
   * Live test M11 (24 Dec 2026): only one barangay's families' requests, by name (or by id). A barangay outside the
   * person's barangays is refused with 403 OUT_OF_SCOPE, an unknown one with 400 VALIDATION_FAILED.
   */
  barangay?: string;
  barangay_id?: UUID;
  q?: string;
  limit?: number;
  cursor?: string;
};
export type StaffQueue = {
  contract: 'S07-ASSESSMENT-1';
  actor: Actor;
  items: {
    intake: OwnIntake;
    family: CanonicalFamilyDisplay;
    program: ProgramLabel | null;
    /**
     * Requests by operation (22 Dec 2026): the relief operation the request was matched to in step 2, or null before
     * then. Always present (null or set) on a server that has it; absent on an older one.
     */
    operation?: RequestOperation | null;
    applicable_assignment: Assignment;
    assessment: Assessment | null;
    capabilities: { start_assessment: Capability };
  }[];
  /** Edge cases L23 (25 Dec 2026): the stages the asked filter covers, on a server that says so; absent on an older one. */
  stages?: string[];
  next_cursor: string | null;
  complete_page: true;
  server_time: string;
};
export type StartAssessment = {
  contract: 'S07-ASSESSMENT-1';
  client_uuid: UUID;
  attempt_id: UUID;
  expected_version: number;
};
export type AssessmentOriginal = {
  namespace: 'S07-ASSESSMENT-1';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'start_assessment';
  actor_user_id: UUID;
  acting_person_id: string;
  intake_id: UUID;
  before_version: number;
  intake_version: number;
  program_key: string | null;
  assignment_id: UUID;
  assignment_version: number;
  stage: 'under_review';
  rule_revision: null;
  stock_effect: 'none';
  recorded_at: string;
};
export type AssessmentOutcome = { original: AssessmentOriginal; current: StaffDetail };
export type AssessmentProof = {
  namespace: 'S07-ASSESSMENT-1';
  client_uuid: UUID;
  attempt_id: UUID;
  kind: 'start_assessment';
  actor_user_id: UUID;
  acting_person_id: string;
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
export type AssessmentError = {
  error: {
    code: string;
    message: string;
    details?: {
      rejection?: AssessmentProof;
      reason?: unknown;
    };
  };
};
/** EXACT FIRST-SLICE ROUTES PROPOSED FOR SHARED ALIGNMENT:
 * POST  /api/v1/citizen/relief-intakes CreateIntake ->IntakeOutcome
 * PATCH /api/v1/citizen/relief-intakes/:id EditIntake ->IntakeOutcome (own draft only)
 * POST  /api/v1/citizen/relief-intakes/:id/submit SubmitIntake ->IntakeOutcome
 * GET   /api/v1/citizen/relief-intakes +OwnListQuery ->OwnList (all actual own stages)
 * GET   /api/v1/citizen/relief-intakes/:id?contract=S07-OWN-RELIEF-1 ->OwnIntake
 * GET   /api/v1/citizen/relief-intake-commands/:uuid +OwnCommandQuery ->IntakeOutcome
 * GET   /api/v1/citizen/relief-programs +CatalogueQuery ->SafeCatalogue
 * GET   /api/v1/citizen/relief-intake-context?contract=S07-INTAKE-1 ->OwnContext
 * GET   /api/v1/staff/relief-intake-context?contract=S07-ASSESSMENT-1 ->StaffContext
 * GET   /api/v1/staff/relief-intakes +StaffQueueQuery ->StaffQueue
 * GET   /api/v1/staff/relief-intakes/:id?contract=S07-ASSESSMENT-1 ->StaffDetail
 * POST  /api/v1/staff/relief-intakes/:id/start-assessment StartAssessment ->AssessmentOutcome
 * GET   /api/v1/staff/relief-assessment-commands/:uuid?contract=S07-ASSESSMENT-1 ->AssessmentOutcome
 *
 * need trimmed1..2000, q<=100, paging default10/max20. program_key and unassigned_only cannot coexist.
 * Safe catalogue/own list/queue have complete_page=true and opaque current-scope/filter-bound cursors;
 * no inferred total. SafeCatalogue may be empty without preventing free-text submission.
 * Every response no-store; unavailable dependencies are explicit, never fake complete empty pages.
 * Drafts are owner-only: staff queue excludes them, staff detail/assessment on a draft returns404.
 * Own context family_unavailable means can_create=false/family=null with actionable reason;
 * create returns409 INTAKE_FAMILY_UNAVAILABLE if the canonical own family disappeared.
 * Program=null or missing ration/rules does NOT disable can_create when own family/session is current.
 * Unassigned program=null ->explicit authorized tulong_overall assignment only.
 * Chosen program ->matching actual program assignment OR explicit overall assignment, PLUS fine action/scope.
 * Context is not a lease: current assignment/action/session/family/geography rechecked at each request/recovery.
 * Start only requested->under_review, intake version+1, immutable own original+history/audit atomically.
 * NO rule/cycle/item/quantity/warehouse/eligibility/stock/receipt prerequisite or claim for starting assessment.
 * It records who started review, not an exclusive staff claim, approval, entitlement or custody handover.
 * A second different UUID cannot repeat start; current under_review can be read by other assigned staff.
 * Same UUID+same path/body/actual identity ->same original+independently scoped current; mismatch409.
 * Missing own command404 code INTAKE_COMMAND_UNRESOLVED / ASSESSMENT_COMMAND_UNRESOLVED is uncertain,
 * never definitive absence or auto-repost permission; no first-dispatch rejection proof on GET.
 * Only exact matching namespace/kind/actor/UUID/attempt/canonical body hash first-dispatch proof resolves
 * a rejected invocation. Preserve minimal pending UUID; no POST redispatch on401/timeout/5xx/unknown404.
 * Anonymous/revoked401; assignment/action/scope403; wrong owner/not-visible404; stale state/version409;
 * invalid fields400/422; dependency/completeness503. Private body cleared before GET-only recovery.
 * Persist only minimal OwnPending metadata under owner+environment key, never need text/quantity,
 * body digest, credentials or token. First-dispatch body hash stays in memory for proof comparison.
 * On app restart/refresh/new request, restore matching-owner pending marker FIRST and block writes;
 * GET-recover it under the same current owner. New request/app restart never clears uncertainty.
 * Logout clears private views/body; another actor cannot recover or erase the first actor's marker.
 * Known matching original+authorized current resolves marker; unknown404/401/403/timeout retains it.
 * Citizen history receives only stage/time and explicit safe decision/variance facts; no staff actor,
 * assignment, canonical family display, rule internals, warehouse/lot/stock/private notes leak.
 * First implementation emits only draft/requested/under_review. V3 later stages (including explicit
 * declined+safe reason) are not success claims or enabled operations in this intake-first slice.
 * Later mapping has exactly ONE AssessedLine, later approve exactly one line/decline zero lines;
 * multi-item requests need a separately versioned contract rather than singular citizen amount corruption.
 */
