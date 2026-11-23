import { exactDecimalEquivalent, exactDecimalValid } from './relief-stock-api';
import {
  operationDate,
  operationHash,
  operationUUID,
  operationVersion,
  requireOperation,
  sameOperationValue,
} from './relief-operation-checks';
import type { Unit } from './relief-program-proposal';
import type * as T from './relief-physical-extension';

export const physicalKinds: T.B2Kind[] = ['reserve', 'cancel', 'expire', 'release', 'deliver', 'receive', 'resolve_variance'];
const actor = (a: { user_id: string; person_id: string }) =>
  !!a && operationUUID(a.user_id) && typeof a.person_id === 'string' && !!a.person_id;
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const ref = (r: { id: string; version: number }) => !!r && operationUUID(r.id) && operationVersion(r.version);
const cap = (c: T.B2Context['capabilities']['reserve']) =>
  !!c &&
  typeof c.allowed === 'boolean' &&
  Array.isArray(c.reasons) &&
  c.reasons.every((r) => typeof r.code === 'string' && typeof r.detail === 'string');
export const physicalUnit = (u: Unit) =>
  !!u && text(u.unit_code) && Number.isInteger(u.precision) && u.precision >= 0 && u.precision <= 6 && operationVersion(u.item_version);
const quantity = (v: string, u: Unit, zero = false) => physicalUnit(u) && exactDecimalValid(v, u.precision, zero);
const sameQuantity = (a: string, b: string, u: Unit) =>
  quantity(a, u, true) && quantity(b, u, true) && exactDecimalEquivalent(a, b, u.precision);
const balance = (b: T.B2Balance | null, u: Unit) =>
  !!b && (['on_hand', 'reserved', 'quarantined', 'available'] as const).every((k) => quantity(b[k], u, true));
export const physicalAtoms = (value: string, precision: number) => {
  const [w, f = ''] = value.split('.');
  return BigInt(w + f.padEnd(precision, '0'));
};
function lot(l: T.B2Lot) {
  requireOperation(
    !!l &&
      operationUUID(l.lot_id) &&
      operationVersion(l.lot_version) &&
      text(l.lot_label) &&
      ref(l.warehouse) &&
      text(l.warehouse.label) &&
      operationUUID(l.item_id) &&
      physicalUnit(l.unit) &&
      ['known', 'unknown', 'not_applicable'].includes(l.expiry_kind) &&
      ['unknown', 'declared'].includes(l.opening) &&
      (l.expires_on === null || typeof l.expires_on === 'string') &&
      (l.balance === null || balance(l.balance, l.unit)),
  );
}
function recipient(r: T.B2Recipient) {
  requireOperation(!!r && operationUUID(r.member_id) && text(r.label) && text(r.identity_fingerprint));
}
function event(r: T.B2Release | T.B2Delivery) {
  requireOperation(
    ref(r) &&
      actor(r.actor) &&
      quantity(r.quantity, r.unit) &&
      operationDate(r.occurred_at) &&
      operationDate(r.recorded_at) &&
      text(r.source),
  );
}

export function verifyPhysicalContext(c: T.B2Context, personId: string, id: string) {
  requireOperation(
    c?.contract === 'S07-RELIEF-PHYSICAL-1' &&
      actor(c.actor) &&
      c.actor.person_id === personId &&
      c.intake?.id === id &&
      operationUUID(id) &&
      operationVersion(c.intake.version) &&
      text(c.intake.need) &&
      text(c.intake.family_label) &&
      ref(c.operation) &&
      c.stock_effect === 'none_on_read' &&
      operationDate(c.server_time) &&
      text(c.binding) &&
      operationDate(c.valid_until),
  );
  requireOperation(
    !!c.physical &&
      operationVersion(c.physical.version, true) &&
      (c.physical.id === null ? c.physical.version === 0 : ref({ id: c.physical.id, version: c.physical.version })),
  );
  const d = c.manual_decision,
    a = c.approved,
    claim = c.current_claim;
  requireOperation(
    ref(d) &&
      actor(d.actor) &&
      operationDate(d.recorded_at) &&
      d.kind === 'approve' &&
      !!d.claim &&
      ref(d.claim) &&
      !!d.line &&
      ref(claim) &&
      claim.id === d.claim.id &&
      claim.decision_id === d.id &&
      claim.version >= d.claim.version &&
      d.claim.state === 'approved' &&
      physicalUnit(claim.unit) &&
      physicalUnit(d.claim.unit) &&
      sameOperationValue(claim.unit, d.claim.unit) &&
      sameQuantity(claim.quantity, d.claim.quantity, claim.unit) &&
      claim.scope_id === d.claim.scope_id &&
      sameOperationValue(claim.target, d.claim.target) &&
      claim.program_key === d.claim.program_key &&
      claim.cycle_id === d.claim.cycle_id &&
      claim.item_id === d.claim.item_id &&
      operationDate(claim.recorded_at) &&
      operationDate(d.claim.recorded_at) &&
      Date.parse(claim.recorded_at) === Date.parse(d.claim.recorded_at),
  );
  requireOperation(
    !!a &&
      ref(a.decision) &&
      a.decision.id === d.id &&
      a.decision.version === d.version &&
      operationUUID(a.publication.id) &&
      operationVersion(a.publication.revision) &&
      a.publication.id === d.publication.id &&
      a.publication.material_hash === d.publication.material_hash &&
      operationUUID(a.item_id) &&
      a.item_id === d.line.item_id &&
      text(a.item_label) &&
      quantity(a.quantity, a.unit) &&
      sameOperationValue(a.unit, d.line.unit) &&
      sameOperationValue(a.unit, claim.unit) &&
      sameQuantity(a.quantity, d.line.quantity, a.unit) &&
      sameQuantity(a.quantity, claim.quantity, a.unit) &&
      ['current', 'changed', 'unavailable'].includes(a.source_status) &&
      Array.isArray(a.reasons),
  );
  const policy = a.policy;
  requireOperation(
    !!policy &&
      text(policy.program_key) &&
      ['no_auto_expiry', 'duration'].includes(policy.reservation?.validity.kind) &&
      ['full_usable_only', 'record_variance_for_assigned_resolution'].includes(policy.receipt?.mode) &&
      typeof policy.delivery?.distinct_record_required === 'boolean' &&
      typeof policy.actors?.separate_approver_issuer === 'boolean' &&
      typeof policy.actors.separate_issuer_receiver === 'boolean',
  );
  if (policy.reservation.validity.kind === 'duration') requireOperation(operationVersion(policy.reservation.validity.seconds));
  requireOperation(
    !!c.capabilities &&
      physicalKinds.every((k) => cap(c.capabilities[k])) &&
      c.recipients_complete === true &&
      Array.isArray(c.recipients) &&
      new Set(c.recipients.map((r) => r.member_id)).size === c.recipients.length,
  );
  c.recipients.forEach(recipient);
  const expectedClaim = {
    approved: 'approved',
    reserved: 'reserved',
    released: 'released',
    delivery_recorded: 'released',
    received: 'received',
    cancelled: 'cancelled',
  } as const;
  requireOperation(c.intake.stage in expectedClaim && claim.state === expectedClaim[c.intake.stage as keyof typeof expectedClaim]);
  if (physicalKinds.some((k) => c.capabilities[k].allowed))
    requireOperation(
      !!c.applicable_assignment &&
        ref(c.applicable_assignment) &&
        (c.applicable_assignment.scope.kind === 'tulong_overall' || c.applicable_assignment.scope.program.key === policy.program_key),
    );
  if (c.reservation) {
    const r = c.reservation;
    requireOperation(
      ref(r) &&
        r.claim_id === claim.id &&
        quantity(r.quantity, a.unit) &&
        sameQuantity(r.quantity, a.quantity, a.unit) &&
        ['active', 'cancelled', 'expired', 'released'].includes(r.state) &&
        operationDate(r.created_at) &&
        text(r.created_source) &&
        actor(r.created_by) &&
        typeof r.due === 'boolean' &&
        (r.expires_at === null || operationDate(r.expires_at)) &&
        (r.closed_at === null || operationDate(r.closed_at)),
    );
    lot(r.lot);
    requireOperation(r.lot.item_id === a.item_id);
    if (r.state === 'active') requireOperation(r.closure === null);
    else {
      requireOperation(
        !!r.closure &&
          actor(r.closure.actor) &&
          operationDate(r.closure.recorded_at) &&
          operationDate(r.closed_at) &&
          r.closure.kind === ({ cancelled: 'cancel', expired: 'expire', released: 'release' } as const)[r.state],
      );
      if (r.closure.kind === 'cancel') requireOperation(text(r.closure.reason) && r.closure.source === null);
      else requireOperation(['expire', 'release'].includes(r.closure.kind) && text(r.closure.source) && r.closure.reason === null);
    }
  }
  if (c.cancellation)
    requireOperation(
      ref(c.cancellation) &&
        actor(c.cancellation.actor) &&
        text(c.cancellation.reason) &&
        text(c.cancellation.citizen_reason) &&
        operationDate(c.cancellation.recorded_at) &&
        c.cancellation.reservation_id === (c.reservation?.id ?? null) &&
        c.intake.stage === 'cancelled',
    );
  if (c.intake.stage === 'cancelled') requireOperation(!!c.cancellation);
  if (c.release) {
    event(c.release);
    requireOperation(
      !!c.reservation &&
        c.release.reservation_id === c.reservation.id &&
        c.release.lot_id === c.reservation.lot.lot_id &&
        sameOperationValue(c.release.unit, a.unit) &&
        sameQuantity(c.release.quantity, a.quantity, a.unit),
    );
  }
  if (c.delivery) {
    event(c.delivery);
    requireOperation(
      !!c.release &&
        c.delivery.release_id === c.release.id &&
        sameOperationValue(c.delivery.unit, c.release.unit) &&
        sameQuantity(c.delivery.quantity, c.release.quantity, c.release.unit),
    );
  }
  if (c.receipt) {
    const r = c.receipt;
    requireOperation(
      ref(r) &&
        actor(r.actor) &&
        !!c.release &&
        r.release_id === c.release.id &&
        r.delivery_id === (c.delivery?.id ?? null) &&
        sameOperationValue(r.unit, c.release.unit) &&
        sameQuantity(r.issued_quantity, c.release.quantity, r.unit) &&
        operationDate(r.occurred_at) &&
        operationDate(r.recorded_at) &&
        text(r.source),
    );
    recipient(r.recipient);
    const values = [r.usable_received_quantity, r.damaged_received_quantity, r.missing_quantity];
    requireOperation(
      values.every((v) => quantity(v, r.unit, true)) &&
        values.reduce((s, v) => s + physicalAtoms(v, r.unit.precision), 0n) === physicalAtoms(r.issued_quantity, r.unit.precision),
    );
  }
  if (c.variance) {
    const v = c.variance;
    requireOperation(
      ref(v) &&
        !!c.receipt &&
        v.receipt_id === c.receipt.id &&
        ['follow_up_pending', 'resolved'].includes(v.state) &&
        sameQuantity(v.damaged_received_quantity, c.receipt.damaged_received_quantity, a.unit) &&
        sameQuantity(v.missing_quantity, c.receipt.missing_quantity, a.unit),
    );
    if (v.state === 'resolved')
      requireOperation(
        !!v.resolution &&
          v.resolution.kind === 'acknowledged_no_stock_change' &&
          actor(v.resolution.actor) &&
          text(v.resolution.source) &&
          operationDate(v.resolution.recorded_at),
      );
    else requireOperation(v.resolution === null);
  }
  if (c.capabilities.release.allowed)
    requireOperation(
      c.reservation?.state === 'active' &&
        !c.reservation.due &&
        !c.release &&
        c.reservation.lot.opening === 'declared' &&
        c.reservation.lot.expiry_kind !== 'unknown' &&
        balance(c.reservation.lot.balance, a.unit) &&
        sameOperationValue(c.reservation.lot.unit, a.unit),
    );
  if (c.capabilities.expire.allowed)
    requireOperation(
      c.reservation?.state === 'active' && c.reservation.due && !c.release && policy.reservation.validity.kind === 'duration',
    );
  if (c.capabilities.cancel.allowed) requireOperation(!c.release);
}

export function verifyPhysicalOriginal(r: T.B2Original, id: string, claimId: string) {
  requireOperation(
    r?.namespace === 'S07-RELIEF-PHYSICAL-1' &&
      physicalKinds.includes(r.kind) &&
      operationHash(r.request_hash) &&
      operationUUID(r.client_uuid) &&
      operationUUID(r.attempt_id) &&
      operationUUID(r.actor_user_id) &&
      text(r.acting_person_id) &&
      r.intake_id === id &&
      r.claim_id === claimId &&
      operationUUID(r.decision_id) &&
      operationVersion(r.before_intake_version) &&
      operationVersion(r.intake_version) &&
      r.intake_version >= r.before_intake_version &&
      operationVersion(r.before_operation_version) &&
      operationVersion(r.operation_version) &&
      r.operation_version > r.before_operation_version &&
      operationVersion(r.before_claim_version) &&
      operationVersion(r.claim_version) &&
      r.claim_version >= r.before_claim_version &&
      operationVersion(r.before_physical_version, true) &&
      operationVersion(r.physical_version) &&
      r.physical_version > r.before_physical_version &&
      operationDate(r.recorded_at),
  );
  const ownActor = { user_id: r.actor_user_id, person_id: r.acting_person_id };
  if (r.kind === 'reserve')
    requireOperation(
      !!r.reservation &&
        ref(r.reservation) &&
        r.reservation.state === 'active' &&
        r.reservation.claim_id === claimId &&
        sameOperationValue(r.reservation.created_by, ownActor) &&
        text(r.reservation.created_source) &&
        !!r.stock_effect,
    );
  if (r.kind === 'cancel')
    requireOperation(
      !!r.cancellation &&
        ref(r.cancellation) &&
        sameOperationValue(r.cancellation.actor, ownActor) &&
        text(r.cancellation.reason) &&
        text(r.cancellation.citizen_reason) &&
        operationDate(r.cancellation.recorded_at),
    );
  if (r.kind === 'expire')
    requireOperation(
      r.reservation?.state === 'expired' &&
        r.reservation.closure?.kind === 'expire' &&
        sameOperationValue(r.reservation.closure.actor, ownActor) &&
        text(r.reservation.closure.source) &&
        !!r.stock_effect,
    );
  if (r.kind === 'release') {
    requireOperation(
      !!r.release &&
        r.reservation?.state === 'released' &&
        r.release.reservation_id === r.reservation.id &&
        sameOperationValue(r.release.actor, ownActor) &&
        !!r.stock_effect,
    );
    event(r.release);
  }
  if (r.kind === 'deliver') {
    requireOperation(
      !!r.delivery &&
        !!r.release &&
        r.delivery.release_id === r.release.id &&
        sameOperationValue(r.delivery.actor, ownActor) &&
        r.stock_effect === null,
    );
    event(r.delivery);
  }
  if (r.kind === 'receive')
    requireOperation(
      !!r.receipt &&
        ref(r.receipt) &&
        !!r.release &&
        r.receipt.release_id === r.release.id &&
        sameOperationValue(r.receipt.actor, ownActor) &&
        r.stock_effect === null,
    );
  if (r.kind === 'resolve_variance')
    requireOperation(
      r.variance?.state === 'resolved' &&
        r.variance.resolution?.kind === 'acknowledged_no_stock_change' &&
        sameOperationValue(r.variance.resolution.actor, ownActor) &&
        text(r.variance.resolution.source) &&
        r.stock_effect === null,
    );
  if (r.stock_effect) {
    const e = r.stock_effect;
    requireOperation(
      operationUUID(e.movement_id) &&
        operationUUID(e.lot_id) &&
        operationVersion(e.lot_before_version) &&
        operationVersion(e.lot_after_version) &&
        e.lot_after_version > e.lot_before_version &&
        physicalUnit(e.unit) &&
        balance(e.before, e.unit) &&
        balance(e.after, e.unit),
    );
  }
}
