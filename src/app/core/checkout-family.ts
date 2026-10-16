import type { CheckoutFamily, CheckoutContext } from './synthetic-checkout-api';
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,
  hash = /^[a-f0-9]{64}$/i;
const pos = (v: number) => Number.isSafeInteger(v) && v > 0,
  nonneg = (v: number) => Number.isSafeInteger(v) && v >= 0;
export function validateCheckoutFamily(f: CheckoutFamily, c: CheckoutContext, aggregate: string) {
  const a = f?.aggregate;
  if (
    !a ||
    f.contract !== 'S06-C-1' ||
    f.mode !== 'synthetic_execution' ||
    f.real_authority !== 'unavailable' ||
    f.physical_operations !== 'unavailable' ||
    f.cohort_id !== c.cohort_id ||
    a.id !== aggregate ||
    !id.test(a.id) ||
    !pos(a.version) ||
    !id.test(a.family_id) ||
    !id.test(a.office_id) ||
    !hash.test(f.identity_fingerprint) ||
    !nonneg(f.needs_revision) ||
    !hash.test(f.needs_sha256) ||
    !Number.isFinite(Date.parse(f.server_time)) ||
    !Array.isArray(f.members) ||
    new Set(f.members.map((m) => m.member_id)).size !== f.members.length ||
    !f.members.every(
      (m) =>
        id.test(m.member_id) &&
        typeof m.label === 'string' &&
        m.label.trim().length > 0 &&
        [m.mobility, m.medical, m.assisted].every((s) =>
          ['none', 'required', 'unknown'].includes(s),
        ),
    ) ||
    !Array.isArray(a.state?.stays) ||
    !Array.isArray(a.state.transfers) ||
    new Set(a.state.stays.map((p) => p.member_id)).size !== a.state.stays.length ||
    !a.state.stays.every(
      (p) =>
        f.members.some((m) => m.member_id === p.member_id) &&
        p.family_id === a.family_id &&
        ['present', 'departed', 'in_transit'].includes(p.state) &&
        (p.state === 'present'
          ? !!p.placement && id.test(p.placement.centre_id) && id.test(p.placement.room_id)
          : p.placement === null),
    ) ||
    !Array.isArray(f.sources)
  )
    throw Error('INVALID_CURRENT_CHECKOUT_FAMILY');
  for (const s of f.sources) {
    const p = s.policy;
    if (
      !s.source ||
      !id.test(s.source.id) ||
      !id.test(s.source.centre_id) ||
      !pos(s.source.version) ||
      !hash.test(s.source_sha256) ||
      !hash.test(s.mapping_sha256) ||
      typeof s.exit_applicable !== 'boolean' ||
      !Array.isArray(s.warnings) ||
      !s.warnings.every((w) => typeof w === 'string') ||
      !s.counter ||
      s.counter.source_id !== s.source.id ||
      s.counter.centre_id !== s.source.centre_id ||
      !pos(s.counter.version) ||
      !nonneg(s.counter.present) ||
      !nonneg(s.counter.present_families) ||
      s.counter.present_families > s.counter.present ||
      s.counter.reserved !== 0 ||
      !Array.isArray(s.counter.rooms) ||
      !s.counter.rooms.every(
        (r) =>
          id.test(r.room_id) &&
          nonneg(r.present) &&
          nonneg(r.present_families) &&
          r.present_families <= r.present &&
          r.reserved === 0,
      ) ||
      !Array.isArray(s.source.rooms) ||
      !s.source.rooms.every((r) => id.test(r.room_id)) ||
      (p !== null &&
        (!p ||
          !id.test(p.id) ||
          !pos(p.version) ||
          !pos(p.trust_revision) ||
          p.source_id !== s.source.id ||
          p.centre_id !== s.source.centre_id ||
          p.office_id !== a.office_id ||
          p.purpose !== 'synthetic_selected_member_checkout' ||
          p.qualification !== 'synthetic_only' ||
          typeof p.revoked !== 'boolean' ||
          !Number.isFinite(Date.parse(p.effective)) ||
          !Number.isFinite(Date.parse(p.expires)) ||
          !Array.isArray(p.grants)))
    )
      throw Error('INVALID_CURRENT_CHECKOUT_SOURCE');
  }
}
