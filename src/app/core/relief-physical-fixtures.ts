/** Generated contract fixtures for bounded component/model checks, never an operational provider. */
import type * as T from './relief-physical-extension';
export const physicalId = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
export const physicalFixtureTime = new Date(Date.now() - 60000).toISOString();
export const physicalFixtureActor = { user_id: physicalId(1), person_id: 'synthetic-physical-staff' };
const physicalFixtureUnit = { unit_code: 'kg', precision: 3, item_version: 1 };
export const physicalClone = <V>(value: V): V => structuredClone(value);
type Mode = 'approved' | 'reserved' | 'due' | 'released' | 'delivery_recorded' | 'received' | 'resolved' | 'cancelled';
export function physicalFixture(mode: Mode = 'approved'): T.B2Context {
  const id = physicalId,
    unit = physicalClone(physicalFixtureUnit),
    actor = physicalClone(physicalFixtureActor),
    time = physicalFixtureTime,
    stage = mode === 'due' ? 'reserved' : mode === 'resolved' ? 'received' : mode;
  const approver = { user_id: id(7), person_id: 'synthetic-approver' },
    issuer = { user_id: id(6), person_id: 'synthetic-issuer' };
  const claim: T.B2Context['current_claim'] = {
    id: id(21),
    version: 1,
    scope_id: id(22),
    target: { kind: 'canonical_family', id: id(23), label: 'SYNTHETIC family', identity_fingerprint: 'SYNTHETIC canonical identity' },
    program_key: 'synthetic-b2',
    cycle_id: id(24),
    item_id: id(8),
    unit: physicalClone(unit),
    quantity: '1.000',
    state: 'approved',
    decision_id: id(20),
    recorded_at: time,
  };
  const policy: T.B2Context['approved']['policy'] = {
    program_key: 'synthetic-b2',
    eligibility: { kind: 'published_program', service_version: 1, window_version: 1, subject: 'canonical_request_owner' },
    cycle_id: id(24),
    items: [
      {
        item_id: id(8),
        unit: physicalClone(unit),
        quantity_rule: { kind: 'maximum', amount: '3.000' },
        citizen_selectable: false,
        citizen_quantity_choices: null,
      },
    ],
    coverage: { unit: 'canonical_family', shared_family_centre_history_required: true, repeat: 'within_published_quantity_cap' },
    reservation: {
      validity: mode === 'due' ? { kind: 'duration', seconds: 30 } : { kind: 'no_auto_expiry' },
      pre_release_cancellation: 'assigned_staff',
      expiry_after_release: 'not_a_stock_return',
    },
    stock_expiry: { supported_lots: 'known_current_or_not_applicable' },
    actors: { separate_approver_issuer: true, separate_issuer_receiver: true },
    receipt: { mode: 'record_variance_for_assigned_resolution' },
    delivery: { distinct_record_required: false },
    supporting_reference: 'SYNTHETIC approved policy source',
    source_note: 'SYNTHETIC generated fixture only',
  };
  const phase = { approved: 0, reserved: 1, released: 2, delivery_recorded: 3, received: 4, cancelled: 1 }[stage],
    physicalVersion = phase + (mode === 'resolved' ? 1 : 0),
    held = stage === 'reserved',
    issued = ['released', 'delivery_recorded', 'received'].includes(stage);
  const lot: T.B2Lot = {
    lot_id: id(10),
    lot_version: 2 + phase,
    lot_label: 'SYNTHETIC rice lot',
    warehouse: { id: id(11), version: 1, label: 'SYNTHETIC warehouse' },
    item_id: id(8),
    unit: physicalClone(unit),
    expiry_kind: 'not_applicable',
    expires_on: null,
    opening: 'declared',
    balance: {
      on_hand: issued ? '4.000' : '5.000',
      reserved: held ? '1.000' : '0.000',
      quarantined: '0.000',
      available: held || issued ? '4.000' : '5.000',
    },
  };
  const reservation: T.B2Reservation | null =
    held || issued
      ? {
          id: id(41),
          version: held ? 1 : 2,
          claim_id: claim.id,
          lot: physicalClone(lot),
          quantity: '1.000',
          state: held ? 'active' : 'released',
          created_at: time,
          expires_at: mode === 'due' ? new Date(Date.parse(time) + 30000).toISOString() : null,
          due: mode === 'due',
          closed_at: held ? null : time,
          close_reason: held ? null : 'SYNTHETIC physical issue',
          created_source: 'SYNTHETIC reservation register',
          created_by: physicalClone(actor),
          closure: held
            ? null
            : { kind: 'release', actor: physicalClone(issuer), source: 'SYNTHETIC issue evidence', reason: null, recorded_at: time },
        }
      : null;
  const release: T.B2Release | null = issued
    ? {
        id: id(42),
        version: 1,
        reservation_id: id(41),
        lot_id: id(10),
        quantity: '1.000',
        unit: physicalClone(unit),
        actor: physicalClone(issuer),
        occurred_at: time,
        recorded_at: time,
        source: 'SYNTHETIC issue evidence',
      }
    : null;
  const delivery: T.B2Delivery | null =
    stage === 'delivery_recorded' || stage === 'received'
      ? {
          id: id(43),
          version: 1,
          release_id: id(42),
          quantity: '1.000',
          unit: physicalClone(unit),
          actor: physicalClone(issuer),
          occurred_at: time,
          recorded_at: time,
          source: 'SYNTHETIC delivery evidence',
        }
      : null;
  const recipient = {
    member_id: id(30),
    label: 'SYNTHETIC verified recipient',
    identity_fingerprint: 'SYNTHETIC current recipient fingerprint',
  };
  const receipt: T.B2Receipt | null =
    stage === 'received'
      ? {
          id: id(44),
          version: 1,
          release_id: id(42),
          delivery_id: delivery?.id ?? null,
          recipient: physicalClone(recipient),
          actor: physicalClone(actor),
          issued_quantity: '1.000',
          usable_received_quantity: '0.750',
          damaged_received_quantity: '0.250',
          missing_quantity: '0.000',
          unit: physicalClone(unit),
          occurred_at: time,
          recorded_at: time,
          source: 'SYNTHETIC physical receipt evidence',
        }
      : null;
  const variance: T.B2Variance | null = receipt
    ? {
        id: id(45),
        version: mode === 'resolved' ? 2 : 1,
        receipt_id: receipt.id,
        state: mode === 'resolved' ? 'resolved' : 'follow_up_pending',
        damaged_received_quantity: '0.250',
        missing_quantity: '0.000',
        resolution:
          mode === 'resolved'
            ? {
                kind: 'acknowledged_no_stock_change',
                actor: physicalClone(actor),
                source: 'SYNTHETIC accountable follow-up',
                citizen_reason: 'SYNTHETIC safe follow-up acknowledgement',
                recorded_at: time,
              }
            : null,
      }
    : null;
  const states = {
    approved: 'approved',
    reserved: 'reserved',
    released: 'released',
    delivery_recorded: 'released',
    received: 'received',
    cancelled: 'cancelled',
  } as const;
  return {
    contract: 'S07-RELIEF-PHYSICAL-1',
    actor,
    intake: { id: id(2), version: 5 + phase, stage, need: 'SYNTHETIC physical rice need', family_label: 'SYNTHETIC family' },
    operation: { id: id(12), version: 2 + physicalVersion },
    applicable_assignment: { id: id(26), version: 1, scope: { kind: 'tulong_overall' } },
    manual_decision: {
      id: id(20),
      version: 1,
      kind: 'approve',
      actor: approver,
      assignment_id: id(26),
      assignment_version: 1,
      mapping_version: 1,
      publication: { id: id(25), revision: 1, material_hash: 'a'.repeat(64) },
      identity_fingerprint: 'SYNTHETIC canonical identity',
      coverage_generation: 'SYNTHETIC reviewed coverage',
      line: { item_id: id(8), unit: physicalClone(unit), quantity: '1.000' },
      claim: physicalClone(claim),
      citizen_reason: 'SYNTHETIC approved rice support',
      note: null,
      supporting_reference: 'SYNTHETIC staff approval source',
      recorded_at: time,
    },
    current_claim: { ...physicalClone(claim), version: 1 + phase, state: states[stage] },
    physical: { id: physicalVersion ? id(40) : null, version: physicalVersion },
    approved: {
      decision: { id: id(20), version: 1 },
      publication: { id: id(25), revision: 1, material_hash: 'a'.repeat(64) },
      item_id: id(8),
      item_label: 'SYNTHETIC rice',
      quantity: '1.000',
      unit: physicalClone(unit),
      policy,
      source_status: 'current',
      reasons: [],
    },
    recipients: [recipient],
    recipients_complete: true,
    reservation,
    release,
    delivery,
    receipt,
    variance,
    cancellation:
      stage === 'cancelled'
        ? {
            id: id(46),
            version: 1,
            actor: physicalClone(actor),
            reason: 'SYNTHETIC whole entitlement cancellation',
            citizen_reason: 'SYNTHETIC safe cancellation reason',
            reservation_id: null,
            recorded_at: time,
          }
        : null,
    capabilities: {
      reserve: { allowed: stage === 'approved', reasons: [] },
      cancel: { allowed: ['approved', 'reserved'].includes(stage), reasons: [] },
      expire: { allowed: mode === 'due', reasons: [] },
      release: { allowed: stage === 'reserved' && mode !== 'due', reasons: [] },
      deliver: { allowed: stage === 'released', reasons: [] },
      receive: { allowed: stage === 'released' || stage === 'delivery_recorded', reasons: [] },
      resolve_variance: { allowed: stage === 'received' && mode !== 'resolved', reasons: [] },
    },
    binding: 'SYNTHETIC physical binding ' + physicalVersion,
    valid_until: new Date(Date.now() + 3600000).toISOString(),
    stock_effect: 'none_on_read',
    server_time: time,
  };
}
export function physicalStockFixture(c = physicalFixture()): T.B2StockOptions {
  return {
    contract: 'S07-RELIEF-STOCK-OPTIONS-1',
    actor: physicalClone(c.actor),
    binding: 'SYNTHETIC inventory generation',
    valid_until: c.valid_until,
    items: [
      {
        lot_id: physicalId(10),
        lot_version: 2,
        lot_label: 'SYNTHETIC rice lot',
        warehouse: { id: physicalId(11), version: 1, label: 'SYNTHETIC warehouse' },
        item: {
          id: c.approved.item_id,
          version: 1,
          label: c.approved.item_label,
          office: { id: physicalId(13), label: 'SYNTHETIC office' },
          unit: physicalClone(c.approved.unit),
          active: true,
        },
        unit: physicalClone(c.approved.unit),
        expiry_kind: 'not_applicable',
        expires_on: null,
        opening: 'declared',
        recorded_available: '5.000',
        physical_operation: { allowed: true, reasons: [] },
        expected_claim_version: c.current_claim.version,
        selection_binding: 'SYNTHETIC exact selection',
      },
    ],
    next_cursor: null,
    complete_page: true,
    server_time: c.server_time,
  };
}
