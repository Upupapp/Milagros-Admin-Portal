/* A full relief decision read, as the server sends it, for the relief specs. Specs only, and only made-up values. */
import type { DecisionDetailR2 } from '../app/core/relief-coverage-extension';
export const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
export const time = '2026-10-18T10:00:00Z';
export const actor = { user_id: id(1), person_id: 'reviewer' };
export const unit = { unit_code: 'kg', precision: 3, item_version: 1 };
const program = { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' as const },
  office = { id: id(8), label: 'SYNTHETIC office' };
export function decisionFixture(): DecisionDetailR2 {
  const cycle = {
      id: id(6),
      version: 1,
      label: 'SYNTHETIC cycle',
      office,
      opens_at: time,
      closes_at: '2027-01-01T00:00:00Z',
      active: true,
    },
    item = { id: id(7), version: 1, label: 'SYNTHETIC item', office, unit, active: true };
  return {
    contract: 'S07-RELIEF-DECISION-1',
    actor,
    intake: { id: id(2), version: 3, stage: 'under_review', need: 'SYNTHETIC need', family_label: 'SYNTHETIC family' },
    operation: { id: id(3), version: 2 },
    applicable_assignment: { id: id(4), version: 1, scope: { kind: 'tulong_overall' } },
    identity: {
      status: 'current',
      source_label: 'SYNTHETIC identity',
      fingerprint: 'SYNTHETIC fingerprint',
      checked_at: time,
      reasons: [],
    },
    coverage: {
      scope: {
        id: id(5),
        version: 1,
        target: { kind: 'canonical_family', id: id(10), label: 'SYNTHETIC family', identity_fingerprint: 'SYNTHETIC fingerprint' },
        program,
        cycle: { id: cycle.id, version: 1, label: cycle.label, starts_at: time, ends_at: cycle.closes_at },
        item: { id: item.id, version: 1, label: item.label, unit },
      },
      generation: 'SYNTHETIC generation',
      status: 'needs_verification',
      gaps: [],
    },
    mapping: {
      version: 1,
      program,
      publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
      eligibility: {
        key: 'synthetic',
        label: 'SYNTHETIC source',
        program_key: 'synthetic',
        service_version: 1,
        window_version: 0,
        source_hash: 'b'.repeat(64),
      },
      cycle,
      line: { item, quantity: '1.000' },
      identity_fingerprint: 'SYNTHETIC fingerprint',
      coverage_generation: 'SYNTHETIC generation',
      recorded_at: time,
      actor,
      assignment_id: id(4),
      assignment_version: 1,
    },
    evaluation: null,
    manual_decision: null,
    capabilities: { approve: { allowed: false, reasons: [] }, decline: { allowed: true, reasons: [] } },
    stock_effect: 'none',
    server_time: time,
  };
}
/** The decline an appeal is about. */
export function declinedFixture() {
  return {
    id: id(40),
    version: 1,
    kind: 'decline' as const,
    actor,
    assignment_id: id(4),
    assignment_version: 1,
    mapping_version: 1,
    publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
    identity_fingerprint: 'SYNTHETIC fingerprint',
    coverage_generation: 'SYNTHETIC generation',
    line: null,
    claim: null,
    citizen_reason: 'SYNTHETIC: not on the list',
    note: null,
    supporting_reference: null,
    recorded_at: time,
  };
}
