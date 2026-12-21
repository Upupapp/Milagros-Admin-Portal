/** SOURCE AGREEMENT PROPOSAL ONLY. No routes/provider/backend implementation trigger.
 * Additive to frozen V7/B1/R2/R3. Explicit narrow single-item/single-lot/full-quantity slice.
 */
import type { Unit, Decimal, IntakeStage } from './relief-program-proposal';
import type { Capability, Assignment } from './relief-intake-types';
import type { OwnTracking, StockOptions, RuleMaterial } from './relief-operations-types';
import type { CoverageClaim, ManualDecision } from './relief-coverage-types';
type UUID = string;
type Actor = { user_id: UUID; person_id: string };
type Reason = { code: string; detail: string };
type Page<T> = { items: T[]; next_cursor: string | null; complete_page: true; server_time: string };
type Key = { contract: 'S07-RELIEF-PHYSICAL-1'; client_uuid: UUID; attempt_id: UUID };
type Ref = { id: UUID; version: number };
export type B2Kind = 'reserve' | 'cancel' | 'expire' | 'release' | 'deliver' | 'receive' | 'resolve_variance';
export type B2Balance = { on_hand: Decimal; reserved: Decimal; quarantined: Decimal; available: Decimal };
export type B2Lot = {
  lot_id: UUID;
  lot_version: number;
  lot_label: string;
  warehouse: { id: UUID; version: number; label: string };
  item_id: UUID;
  unit: Unit;
  expiry_kind: 'known' | 'unknown' | 'not_applicable';
  expires_on: string | null;
  opening: 'unknown' | 'declared';
  balance: B2Balance | null;
};
export type B2Reservation = Ref & {
  claim_id: UUID;
  lot: B2Lot;
  quantity: Decimal;
  state: 'active' | 'cancelled' | 'expired' | 'released';
  created_at: string;
  expires_at: string | null;
  due: boolean;
  closed_at: string | null;
  close_reason: string | null;
};
export type B2Release = Ref & {
  reservation_id: UUID;
  lot_id: UUID;
  quantity: Decimal;
  unit: Unit;
  actor: Actor;
  occurred_at: string;
  recorded_at: string;
  source: string;
};
export type B2Delivery = Ref & {
  release_id: UUID;
  quantity: Decimal;
  unit: Unit;
  actor: Actor;
  occurred_at: string;
  recorded_at: string;
  source: string;
};
export type B2Recipient = { member_id: UUID; label: string; identity_fingerprint: string };
export type B2Receipt = Ref & {
  release_id: UUID;
  delivery_id: UUID | null;
  recipient: B2Recipient;
  actor: Actor;
  issued_quantity: Decimal;
  usable_received_quantity: Decimal;
  damaged_received_quantity: Decimal;
  missing_quantity: Decimal;
  unit: Unit;
  occurred_at: string;
  recorded_at: string;
  source: string;
};
export type B2Variance = Ref & {
  receipt_id: UUID;
  state: 'follow_up_pending' | 'resolved';
  damaged_received_quantity: Decimal;
  missing_quantity: Decimal;
  resolution: {
    kind: 'acknowledged_no_stock_change';
    actor: Actor;
    source: string;
    citizen_reason: string | null;
    recorded_at: string;
  } | null;
};
export type B2Context = {
  contract: 'S07-RELIEF-PHYSICAL-1';
  actor: Actor;
  intake: { id: UUID; version: number; stage: IntakeStage; need: string; family_label: string };
  operation: Ref;
  applicable_assignment: Assignment | null;
  manual_decision: ManualDecision; // immutable B1 snapshot; NEVER replace its claim with current_claim
  current_claim: CoverageClaim;
  physical: { id: UUID | null; version: number };
  approved: {
    decision: Ref;
    publication: { id: UUID; revision: number; material_hash: string };
    item_id: UUID;
    item_label: string;
    quantity: Decimal;
    unit: Unit;
    policy: RuleMaterial;
    source_status: 'current' | 'changed' | 'unavailable';
    reasons: Reason[];
  };
  recipients: B2Recipient[];
  recipients_complete: true;
  reservation: B2Reservation | null;
  release: B2Release | null;
  delivery: B2Delivery | null;
  receipt: B2Receipt | null;
  variance: B2Variance | null;
  capabilities: Record<B2Kind, Capability>;
  binding: string;
  valid_until: string;
  stock_effect: 'none_on_read';
  server_time: string;
};

/** Preserves V7 read shape; additive warehouse version and exact selection binding. */
export type B2StockOptions = Omit<StockOptions, 'items'> & {
  binding: string;
  valid_until: string;
  /** Relief stage C (backend b745441): the warehouse the operation's plan names for this barangay and item; a suggestion. */
  site_warehouse_id?: UUID | null;
  items: (StockOptions['items'][number] & {
    warehouse: { id: UUID; label: string; version: number };
    expected_claim_version: number;
    selection_binding: string;
  })[];
};

type Expected = {
  expected_intake_version: number;
  expected_operation_version: number;
  expected_claim_id: UUID;
  expected_claim_version: number;
  expected_physical_version: number;
  expected_decision_id: UUID;
  expected_decision_version: number;
  expected_binding: string;
};
type PhysicalAttestation = { physical_confirmed: true; occurred_at: string; source: string };
export type B2Reserve = Key &
  Expected & {
    lot_id: UUID;
    expected_lot_version: number;
    warehouse_id: UUID;
    expected_warehouse_version: number;
    expected_item_version: number;
    unit: Unit;
    quantity: Decimal;
    selection_binding: string;
    source: string;
  };
/** cancel means explicit WHOLE entitlement cancellation before release, not a stock adjustment. */
export type B2Cancel = Key &
  Expected & { expected_reservation: Ref | null; expected_lot_version: number | null; reason: string; citizen_reason: string };
/** Explicit due cleanup, not a client clock claim or an unreported background mutation. */
export type B2Expire = Key & Expected & { expected_reservation: Ref; expected_lot_version: number; source: string };
export type B2ReleaseBody = Key &
  Expected &
  PhysicalAttestation & { expected_reservation: Ref; expected_lot_version: number; unit: Unit; quantity: Decimal };
export type B2Deliver = Key & Expected & PhysicalAttestation & { expected_release: Ref; unit: Unit; quantity: Decimal };
export type B2Receive = Key &
  Expected &
  PhysicalAttestation & {
    expected_release: Ref;
    expected_delivery: Ref | null;
    recipient: { member_id: UUID; identity_fingerprint: string };
    unit: Unit;
    issued_quantity: Decimal;
    usable_received_quantity: Decimal;
    damaged_received_quantity: Decimal;
    missing_quantity: Decimal;
    citizen_reason: string | null;
  };
export type B2ResolveVariance = Key &
  Expected & {
    expected_receipt: Ref;
    expected_variance: Ref;
    resolution: { kind: 'acknowledged_no_stock_change'; source: string; citizen_reason: string | null };
  };

export type B2StockEffect = {
  movement_id: UUID;
  lot_id: UUID;
  lot_before_version: number;
  lot_after_version: number;
  before: B2Balance;
  after: B2Balance;
  unit: Unit;
} | null;
export type B2Original = {
  namespace: 'S07-RELIEF-PHYSICAL-1';
  kind: B2Kind;
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  intake_id: UUID;
  claim_id: UUID;
  decision_id: UUID;
  before_intake_version: number;
  intake_version: number;
  before_operation_version: number;
  operation_version: number;
  before_claim_version: number;
  claim_version: number;
  before_physical_version: number;
  physical_version: number;
  reservation: B2Reservation | null;
  release: B2Release | null;
  delivery: B2Delivery | null;
  receipt: B2Receipt | null;
  variance: B2Variance | null;
  stock_effect: B2StockEffect;
  recorded_at: string;
};
export type B2Outcome = { original: B2Original; current: B2Context };
export type B2History = Page<{ id: UUID; kind: B2Kind; actor: Actor; recorded_at: string; original: B2Original }>;
export type B2Rejection = {
  namespace: 'S07-RELIEF-PHYSICAL-1';
  kind: B2Kind;
  client_uuid: UUID;
  attempt_id: UUID;
  actor_user_id: UUID;
  acting_person_id: string;
  target: { intake_id: UUID; claim_id: UUID };
  request_hash: string;
  invocation: 'rejected_no_commit';
  original_uuid: 'not_resolved_by_this_proof';
  first_dispatch_only: true;
};
/** Own V2 stays the frozen V7 type; no warehouse/lot/staff/claim/recipient/private source IDs added. */
export type B2OwnTracking = OwnTracking;

/** PROPOSED paths, /api/v1 prefix; not registered by B1:
 * GET /staff/relief-operations/:intake_id/physical?contract=S07-RELIEF-PHYSICAL-1 ->B2Context
 * GET /staff/relief-operations/:intake_id/stock-options?contract=S07-RELIEF-STOCK-OPTIONS-1&program_key&item_id&limit&cursor ->B2StockOptions
 * POST /staff/relief-operations/:intake_id/reservations ->B2Reserve
 * POST /staff/relief-operations/:intake_id/pre-release-cancellations ->B2Cancel
 * POST /staff/relief-operations/:intake_id/reservation-expiries ->B2Expire
 * POST /staff/relief-operations/:intake_id/releases ->B2ReleaseBody
 * POST /staff/relief-operations/:intake_id/deliveries ->B2Deliver
 * POST /staff/relief-operations/:intake_id/receipts ->B2Receive
 * POST /staff/relief-operations/:intake_id/variance-resolutions ->B2ResolveVariance
 * All POSTs ->B2Outcome; GET /staff/relief-physical-commands/:uuid?contract=S07-RELIEF-PHYSICAL-1 ->B2Outcome
 * GET /staff/relief-operations/:intake_id/physical-history?contract=S07-RELIEF-PHYSICAL-1&limit&cursor ->B2History
 */
