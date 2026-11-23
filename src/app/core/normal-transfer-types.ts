/** PROPOSAL v1, 2026-10-18. Fixture contract only; no handlers or runtime authority.
 * Baseline BE699bb0b. Freeze only after web/mobile alignment; changes need a new proposal version.
 * UUID = UUID string; Version = positive safe integer; Revision = nonnegative safe integer.
 * All bodies/objects are closed shapes. Member IDs sorted, unique, 1..31; bindings 1..100.
 */
import type { NASource, NAAggregate } from './normal-arrival-api';
import type { NCCounterBinding, NCCounterResult, NCRecordedSource, NCCurrent } from './normal-checkout-api';
export const NORMAL_TRANSFER_CONTRACT = 'S06-TRANSFER-1' as const;
export type UUID = string;
export type SHA256 = string;
export type Version = number;
export type Revision = number;
export type Timestamp = string;
export type Contract = 'S06-TRANSFER-1';
export type AdmissionBinding = NASource;
export type CounterBinding = NCCounterBinding;
export type CounterResult = NCCounterResult;
export type Counts = CounterResult['counts'];
export type RecordedSource = NCRecordedSource;
export type Aggregate = NAAggregate;
export type FamilyDisplay = NCCurrent['display'];
export type Actor = { user_id: UUID; person_id: string };
export type Phase = 'reserve' | 'depart' | 'receive' | 'cancel';
export type TransferState = 'reserved' | 'in_transit' | 'received' | 'cancelled';
export type Reason = {
  code:
    | 'ACTUAL_ACTOR_REQUIRED'
    | 'PERMISSION_REQUIRED'
    | 'SCOPE_REQUIRED'
    | 'RECEIVING_ASSIGNMENT_REQUIRED'
    | 'IDENTITY_CHANGED'
    | 'SOURCE_STAY_CHANGED'
    | 'ONE_SOURCE_ROOM_REQUIRED'
    | 'DIFFERENT_CENTRE_REQUIRED'
    | 'MEMBER_TRANSFER_LOCKED'
    | 'TRANSFER_STATE_CHANGED'
    | 'DESTINATION_UNAVAILABLE'
    | 'CAPACITY_UNAVAILABLE'
    | 'SUPPORT_UNAVAILABLE'
    | 'COUNTER_CHANGED'
    | 'POPULATION_RECONCILIATION_REQUIRED'
    | 'DRAFT_CHANGED'
    | 'CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_EXPIRED'
    | 'DEPENDENCY_UNAVAILABLE';
  source: 'actor' | 'scope' | 'identity' | 'stay' | 'transfer' | 'destination' | 'population' | 'counter' | 'draft' | 'dependency';
  detail: string;
};
export type Capability = { allowed: boolean; reasons: Reason[] };
export type Authority = { status: 'available' | 'needs_reconciliation' | 'unavailable'; reasons: Reason[] };
export type CounterRead =
  | { centre_id: UUID; status: 'current'; binding: CounterBinding; result: CounterResult; reasons: []; checked_at: Timestamp }
  | { centre_id: UUID; status: 'unavailable'; binding: null; result: null; reasons: Reason[]; checked_at: Timestamp };
export type CounterView = { counters: CounterResult[]; counter_reads: CounterRead[]; counters_complete: boolean };
export type Destination = {
  centre_id: UUID;
  room_id: UUID;
  centre_label: string;
  room_label: string;
  label_source: 'current_lookup' | 'recorded_snapshot';
};
/** Full pre/post centre union; no zero-delta omissions. Positive destination authority is separate. */
export type Selection = {
  aggregate_id: UUID;
  aggregate_version: Version;
  family_id: UUID;
  identity_fingerprint: SHA256;
  needs_revision: Revision;
  stay_fingerprint: SHA256;
  member_ids: UUID[];
  source: RecordedSource;
  destination: Destination;
  sources: CounterBinding[];
} & (
  | { phase: 'reserve'; transfer_id: null; transfer_state: null; transfer_fingerprint: null; destination_authority: AdmissionBinding }
  | {
      phase: 'receive';
      transfer_id: UUID;
      transfer_state: 'in_transit';
      transfer_fingerprint: SHA256;
      destination_authority: AdmissionBinding;
    }
  | { phase: 'depart' | 'cancel'; transfer_id: UUID; transfer_state: 'reserved'; transfer_fingerprint: SHA256; destination_authority: null }
);
/** AdmissionBinding is required only for positive reservation/receipt, not negative releases.
 * Reserve/receive require current_lookup and current positive authority. For depart/cancel,
 * recorded_snapshot labels may describe an existing transfer without granting admission authority.
 */
export type ExistingTransferSelection = Selection;
export type TransferView = {
  id: UUID;
  family_id: UUID;
  member_ids: UUID[];
  state: TransferState;
  source: RecordedSource;
  destination: Omit<Destination, 'label_source'> & { label_source: 'current_lookup' | 'recorded_snapshot' };
  capabilities: { depart: Capability; receive: Capability; cancel: Capability };
};
export type Draft = {
  id: UUID;
  version: Version;
  aggregate_id: UUID;
  actor_user_id: UUID;
  purpose: 'departure' | 'receipt';
  aggregate_version: Version;
  selection_revision: Version;
  selection: ExistingTransferSelection;
  selection_hash: SHA256;
  confirmation: { token_id: UUID; expires_at: Timestamp } | null;
  consumed_at: Timestamp | null;
};
export type Current = CounterView & {
  contract: Contract;
  actor: Actor;
  aggregate: Aggregate;
  display: FamilyDisplay;
  transfers: TransferView[];
  drafts: Draft[];
  draft_conflicts: { draft_id: UUID; draft_version: Version; reason: 'EXTERNAL_CHANGE' }[];
  authority: Authority;
  capabilities: { reserve: Capability };
  server_time: Timestamp;
};
export type Context = {
  contract: Contract;
  actor: Actor;
  office_ids: UUID[] | null;
  /** Explicit IDs, including for super admin. Null is NOT an assignment. */
  receiving_centre_ids: UUID[];
  /** Current canonical labels for exactly these explicitly assigned centres, including empty inboxes. */
  receiving_centres: { id: UUID; label: string }[];
  capabilities: { view: Capability; reserve: Capability; depart: Capability; receive: Capability; cancel: Capability };
  server_time: Timestamp;
};
export type OptionsQuery =
  | { contract: Contract; phase: 'reserve'; member_ids: string; limit?: number; cursor?: string }
  | { contract: Contract; phase: 'depart' | 'receive' | 'cancel'; transfer_id: UUID };
export type RoomOption = {
  room_id: UUID;
  label: string;
  available: boolean;
  reasons: Reason[];
  ready: 'yes' | 'no' | 'unknown' | null;
  accessible: 'yes' | 'no' | 'unknown' | null;
  medical: 'yes' | 'no' | 'unknown' | null;
  assisted: 'yes' | 'no' | 'unknown' | null;
  person_limit: Revision | null;
  present: Revision | null;
  reserved: Revision | null;
  present_families: Revision | null;
  reserved_families: Revision | null;
  selection: ExistingTransferSelection | null;
  selection_hash: SHA256 | null;
};
export type Options = CounterView & {
  contract: Contract;
  aggregate_id: UUID;
  aggregate_version: Version;
  phase: Phase;
  member_ids: UUID[];
  source: RecordedSource | null;
  authority: Authority;
  /** reserve: destination page; other phases: empty, with exact selection below. */
  items: {
    centre_id: UUID;
    label: string;
    available: boolean;
    reasons: Reason[];
    person_limit: Revision | null;
    counts: Counts | null;
    rooms: RoomOption[];
  }[];
  selection: ExistingTransferSelection | null;
  selection_hash: SHA256 | null;
  next_cursor: string | null;
  complete_page: true;
  server_time: Timestamp;
};
export type Key = { contract: Contract; client_uuid: UUID; attempt_id: UUID };
export type ReserveBody = Key & {
  aggregate_id: UUID;
  expected_version: Version;
  transfer_id: UUID;
  selection: Selection & { phase: 'reserve' };
  selection_hash: SHA256;
};
export type DraftBody = Key & {
  aggregate_id: UUID;
  expected_version: Version;
  draft_id: UUID | null;
  expected_draft_version: Revision;
  selection: ExistingTransferSelection & { phase: 'depart' | 'receive' };
  selection_hash: SHA256;
};
export type ConfirmBody = Key & {
  aggregate_id: UUID;
  draft_id: UUID;
  expected_draft_version: Version;
  selection_hash: SHA256;
  physical_confirmed: true;
  manual_source: string;
};
export type PhysicalBody = Key & {
  aggregate_id: UUID;
  expected_version: Version;
  transfer_id: UUID;
  draft_id: UUID;
  expected_draft_version: Version;
  confirmation_id: UUID;
  selection_hash: SHA256;
};
export type DepartBody = PhysicalBody;
export type ReceiveBody = PhysicalBody;
export type CancelBody = Key & {
  aggregate_id: UUID;
  expected_version: Version;
  transfer_id: UUID;
  selection: ExistingTransferSelection & { phase: 'cancel' };
  selection_hash: SHA256;
};
export type Kind = 'draft' | 'confirm' | 'reserve' | 'depart' | 'receive' | 'cancel';
export type Original = {
  namespace: Contract;
  client_uuid: UUID;
  attempt_id: UUID;
  kind: Kind;
  actor_user_id: UUID;
  acting_person_id: string;
  aggregate_id: UUID;
  aggregate_version: Version;
  family_id: UUID;
  office_id: UUID;
  transfer_id: UUID;
  transfer_state: TransferState;
  draft_id: UUID | null;
  draft_version: Revision;
  confirmation_id: UUID | null;
  selection: ExistingTransferSelection;
  selection_hash: SHA256;
  counter_results: CounterResult[];
  recorded_at: Timestamp;
};
export type Outcome = { original: Original; current: Current };
export type RejectionProof = {
  namespace: Contract;
  client_uuid: UUID;
  attempt_id: UUID;
  kind: Kind;
  actor_user_id: UUID;
  acting_person_id: string;
  request_hash: SHA256;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
export type ErrorEnvelope = { error: { code: string; message: string; details?: { reasons?: Reason[]; rejection?: RejectionProof } } };
export type InboxQuery = {
  contract: Contract;
  centre_id: UUID;
  state?: 'reserved' | 'in_transit';
  limit?: number;
  cursor?: string;
};
export type Inbox = {
  contract: Contract;
  actor: Actor;
  centre_id: UUID;
  items: { aggregate_id: UUID; aggregate_version: Version; family_id: UUID; display: FamilyDisplay; transfer: TransferView }[];
  /** Incoming transfers to this centre of families outside the person's office or barangay scope, across all pages:
   * counted, never listed or identified. Absent from older backends. */
  restricted_incoming?: { families: number; transfers: number };
  next_cursor: string | null;
  complete_page: true;
  server_time: Timestamp;
};
/** Proposed routes, all under /api/v1/staff/normal-transfer:
 * GET /context -> Context
 * GET /families/:id?contract=S06-TRANSFER-1 -> Current
 * GET /families/:id/options + OptionsQuery -> Options
 * GET /receiving-inbox + InboxQuery -> Inbox (explicit centre assignment AND normal office/scope)
 * POST /reservations ReserveBody -> Outcome
 * POST /drafts DraftBody -> Outcome (new or deliberate edit; edit clears attestation)
 * POST /confirmations ConfirmBody -> Outcome
 * POST /departures DepartBody -> Outcome
 * POST /receipts ReceiveBody -> Outcome
 * POST /cancellations CancelBody -> Outcome (reserved only; no physical return)
 * GET /commands/:client_uuid?contract=S06-TRANSFER-1 -> Outcome
 * GET unknown own command ->404, never definitive absence; recheck actual actor/action/current scope.
 * All mutations ->200 immutable original+fresh current; same-key/different-body409.
 * Other failures use ErrorEnvelope, never synthetic Outcome. Late/ambiguous delivery ->ownGET recovery.
 * No inbox total count or guessed empty list if scope/dependency incomplete.
 */
