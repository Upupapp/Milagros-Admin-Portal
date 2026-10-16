import type {
  CheckoutContext,
  CheckoutOutcome,
  CheckoutServerDraft,
  CheckoutCounter,
} from './synthetic-checkout-api';
import type { CheckoutRef, CheckoutFenceRef } from './checkout-marker';
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,
  hash = /^[a-f0-9]{64}$/i;
const pos = (v: number) => Number.isSafeInteger(v) && v > 0,
  nonneg = (v: number) => Number.isSafeInteger(v) && v >= 0,
  date = (v: string) => typeof v === 'string' && Number.isFinite(Date.parse(v));
function requireShape(ok: unknown) {
  if (!ok) throw Error('MALFORMED_OR_FOREIGN_CHECKOUT_OUTCOME');
}
function members(v: string[]) {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= 31 &&
    new Set(v).size === v.length &&
    v.every((s) => typeof s === 'string' && id.test(s))
  );
}
function placement(v: { centre_id: string; room_id: string }) {
  return !!v && id.test(v.centre_id) && id.test(v.room_id);
}
function counter(v: CheckoutCounter) {
  requireShape(
    v &&
      id.test(v.id) &&
      pos(v.version) &&
      id.test(v.source_id) &&
      id.test(v.centre_id) &&
      nonneg(v.present) &&
      nonneg(v.present_families) &&
      v.present_families <= v.present &&
      v.reserved === 0 &&
      v.baseline === 'new_synthetic_zero_reconciled' &&
      Array.isArray(v.rooms) &&
      new Set(v.rooms.map((r) => r.room_id)).size === v.rooms.length &&
      v.rooms.every(
        (r) =>
          id.test(r.room_id) &&
          nonneg(r.present) &&
          nonneg(r.present_families) &&
          r.present_families <= r.present &&
          r.reserved === 0,
      ),
  );
}
export function validateBoundCheckoutOutcome(
  r: CheckoutOutcome,
  c: CheckoutContext,
  target: { api: string; cohort: string },
  ref: CheckoutRef | CheckoutFenceRef,
) {
  const o = r?.original;
  requireShape(
    c &&
      r &&
      o &&
      r.contract === 'S06-C-1' &&
      r.mode === 'synthetic_execution' &&
      r.real_authority === 'unavailable' &&
      r.physical_operations === 'unavailable' &&
      r.cohort_id === target.cohort &&
      c.cohort_id === target.cohort &&
      o.cohort_id === c.cohort_id &&
      o.actor_user_id === c.actor_user_id &&
      o.acting_person_id === c.acting_person_id &&
      o.client_uuid === ref.uuid &&
      o.kind === ref.kind &&
      o.aggregate_id === ref.aggregate_id &&
      date(o.recorded_at) &&
      date(r.server_time) &&
      r.current &&
      pos(r.current.aggregate_version) &&
      typeof r.current.exit_applicable === 'boolean' &&
      typeof r.current.observation_current === 'boolean' &&
      Array.isArray(r.current.warnings) &&
      r.current.warnings.every((w) => typeof w === 'string'),
  );
  const draft = (d: CheckoutServerDraft) => {
    requireShape(
      d &&
        id.test(d.id) &&
        pos(d.version) &&
        d.aggregate_id === ref.aggregate_id &&
        d.actor_user_id === c.actor_user_id &&
        d.acting_person_id === c.acting_person_id &&
        pos(d.selection_revision) &&
        pos(d.aggregate_version) &&
        pos(d.counter_version) &&
        nonneg(d.needs_revision) &&
        id.test(d.source_id) &&
        pos(d.source_version) &&
        hash.test(d.source_sha256) &&
        hash.test(d.identity_fingerprint) &&
        hash.test(d.needs_sha256) &&
        hash.test(d.mapping_sha256) &&
        id.test(d.policy_id) &&
        pos(d.policy_version) &&
        pos(d.policy_trust_revision) &&
        members(d.member_ids) &&
        placement(d.source_placement) &&
        (d.consumed_at === null || date(d.consumed_at)) &&
        [d.destination, d.follow_up].every(
          (v) =>
            !!v &&
            ['stated', 'unknown', 'refused'].includes(v.status) &&
            typeof v.detail === 'string' &&
            v.detail.trim().length > 0 &&
            v.detail.length <= 2000,
        ),
    );
    if (d.observation) {
      const p = d.observation;
      requireShape(
        id.test(p.id) &&
          date(p.expires_at) &&
          p.actor_user_id === c.actor_user_id &&
          p.acting_person_id === c.acting_person_id &&
          p.purpose === 'synthetic_checkout_departure' &&
          p.selection_revision === d.selection_revision &&
          p.aggregate_version === d.aggregate_version &&
          p.policy_trust_revision === d.policy_trust_revision &&
          typeof p.manual_source === 'string' &&
          p.manual_source.trim().length > 0 &&
          p.manual_source.length <= 2000,
      );
    } else requireShape(d.observation === null);
  };
  if (o.state === 'closed_without_execution')
    requireShape(o.definitive_no_execution === true && o.result === null);
  else {
    requireShape(o.state === 'recorded' && o.definitive_no_execution === false && o.result);
    const result = o.result!;
    const expected =
      ref.kind === 'checkout_fence'
        ? 'checkout_fence'
        : ref.kind === 'checkout'
          ? 'checkout'
          : 'checkout_draft';
    requireShape(result.kind === expected);
    if (result.kind === 'checkout_draft') draft(result.draft);
    else if (result.kind === 'checkout') {
      requireShape(
        pos(result.aggregate_version) &&
          members(result.member_ids) &&
          placement(result.source_placement) &&
          id.test(result.observation_id),
      );
      counter(result.counter);
    } else if (result.kind === 'checkout_fence') {
      requireShape(
        ref.kind === 'checkout_fence' &&
          result.target_uuid === ref.target_uuid &&
          result.target_kind === ref.target_kind &&
          ['recorded', 'closed_without_execution'].includes(result.settlement),
      );
    }
  }
  if (r.current.draft !== null) draft(r.current.draft);
  if (r.current.counter !== null) counter(r.current.counter);
}
