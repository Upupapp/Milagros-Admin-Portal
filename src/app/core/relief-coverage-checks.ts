import { operationDate, operationUUID, operationVersion, requireOperation, sameOperationValue } from './relief-operation-checks';
import type { Assignment } from './relief-intake-types';
import { exactDecimalEquivalent, exactDecimalValid } from './relief-stock-api';
import type * as T from './relief-coverage-types';
import type { DecisionDetailR2 } from './relief-coverage-extension';
import type { CoverageContextR3 } from './relief-coverage-read-types';
export const reliefStages = [
  'draft',
  'requested',
  'under_review',
  'approved',
  'reserved',
  'released',
  'delivery_recorded',
  'received',
  'declined',
  'cancelled',
  // Relief plan 4.5, 4.6, 4.8 (18 Dec 2026).
  'waiting',
  'make_up_pending',
  'appeal_under_review',
] as const;
/**
 * Matrix G G2.9 (24 Dec 2026): past relief can be checked while a request is under review, and again while the family's
 * appeal waits (an appeal whose earlier check went stale is approved only after it is checked again).
 */
export const coverageOpenStage = (stage: string) => stage === 'under_review' || stage === 'appeal_under_review';
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const actor = (v: CoverageContextR3['actor']) => !!v && operationUUID(v.user_id) && text(v.person_id);
const cap = (v: { allowed: boolean; reasons: { code: string; detail: string }[] }) =>
  !!v && typeof v.allowed === 'boolean' && Array.isArray(v.reasons) && v.reasons.every((x) => text(x.code) && typeof x.detail === 'string');
const coverageUnit = (u: T.CoverageScope['item']['unit']) =>
  !!u && text(u.unit_code) && operationVersion(u.item_version) && Number.isInteger(u.precision) && u.precision >= 0 && u.precision <= 6;
const target = (t: T.CoverageTarget) =>
  !!t && ['canonical_family', 'canonical_person'].includes(t.kind) && operationUUID(t.id) && text(t.label) && text(t.identity_fingerprint);
const assignment = (a: Assignment | null | undefined) =>
  a === null ||
  (!!a &&
    operationUUID(a.id) &&
    operationVersion(a.version) &&
    (a.scope.kind === 'tulong_overall' || (a.scope.kind === 'program' && text(a.scope.program.key) && text(a.scope.program.label))));
function scope(s: T.CoverageScope) {
  requireOperation(
    !!s &&
      operationUUID(s.id) &&
      operationVersion(s.version) &&
      target(s.target) &&
      text(s.program?.key) &&
      text(s.program?.label) &&
      operationUUID(s.cycle?.id) &&
      operationVersion(s.cycle.version) &&
      text(s.cycle.label) &&
      operationDate(s.cycle.starts_at) &&
      operationDate(s.cycle.ends_at) &&
      Date.parse(s.cycle.starts_at) <= Date.parse(s.cycle.ends_at) &&
      operationUUID(s.item?.id) &&
      operationVersion(s.item.version) &&
      text(s.item.label) &&
      coverageUnit(s.item.unit),
  );
}
function verifyCoverageSource(s: T.CoverageSource) {
  requireOperation(
    !!s &&
      operationUUID(s.source_id) &&
      operationVersion(s.source_version) &&
      text(s.label) &&
      ['authoritative_system', 'reviewed_family_register', 'reviewed_centre_register'].includes(s.kind) &&
      ['available', 'unavailable', 'unreviewed'].includes(s.status) &&
      operationDate(s.interval?.starts_at) &&
      operationDate(s.interval.ends_at) &&
      Date.parse(s.interval.starts_at) <= Date.parse(s.interval.ends_at) &&
      operationDate(s.updated_at) &&
      (s.centre === null || (operationUUID(s.centre.id) && text(s.centre.label))) &&
      (s.reference === null || typeof s.reference === 'string') &&
      (s.provenance_label === null || typeof s.provenance_label === 'string'),
  );
}
/** When a center gave the help ("S06 assistance recorded at …" in its own record), or empty for any other list. */
export function centerHelpAt(s: T.CoverageSource): string {
  const at = /^S06 assistance recorded at ([^;]+);/.exec(s.provenance_label ?? '')?.[1] ?? '';
  return Number.isFinite(Date.parse(at)) ? at : '';
}
/**
 * R1 (25 Dec 2026): what a center gave may be none of this item (clothes, medicine); its record is then matched with 0. The
 * server that takes a 0 says so in what is still to do. Until that version runs, 0 is neither offered nor sent.
 */
export function noneOfItem(c: Pick<CoverageContextR3, 'gaps'>, sources: readonly T.CoverageSource[], record: string): boolean {
  return (
    c.gaps.some((g) => g.code === 'ASSISTANCE_RECONCILIATION_REQUIRED' && g.detail.includes('0 when it was none of this item')) &&
    sources.some((s) => !!record && s.reference === record && !!centerHelpAt(s))
  );
}
function verifyCoverageEntry(e: T.CoverageEntry) {
  requireOperation(
    !!e &&
      operationUUID(e.id) &&
      operationVersion(e.version) &&
      operationUUID(e.scope_id) &&
      target(e.target) &&
      text(e.assistance_key) &&
      text(e.external_record_key) &&
      coverageUnit(e.unit) &&
      ['current', 'superseded', 'void'].includes(e.state) &&
      // 0 is a center's record that was none of this item, or a record removed as a mistake.
      exactDecimalValid(e.quantity, e.unit.precision, true) &&
      ['issued', 'received'].includes(e.stage) &&
      operationDate(e.occurred_at) &&
      operationDate(e.recorded_at) &&
      actor(e.actor) &&
      operationUUID(e.provenance?.source?.source_id) &&
      operationVersion(e.provenance.source.source_version) &&
      text(e.provenance.reference) &&
      operationDate(e.provenance.effective_at) &&
      (e.supersedes_id === null || operationUUID(e.supersedes_id)) &&
      (e.correction_reason === null || text(e.correction_reason)),
  );
}
export function verifySourcePage(p: CoverageContextR3['sources']) {
  requireOperation(
    !!p &&
      p.complete_page === true &&
      Array.isArray(p.items) &&
      p.items.length <= 20 &&
      (p.next_cursor === null || text(p.next_cursor)) &&
      operationDate(p.server_time) &&
      new Set(p.items.map((x) => x.source_id)).size === p.items.length,
  );
  p.items.forEach(verifyCoverageSource);
}
export function verifyEntryPage(p: CoverageContextR3['entries']) {
  requireOperation(
    !!p &&
      p.complete_page === true &&
      Array.isArray(p.items) &&
      p.items.length <= 20 &&
      (p.next_cursor === null || text(p.next_cursor)) &&
      operationDate(p.server_time) &&
      new Set(p.items.map((x) => x.id)).size === p.items.length,
  );
  p.items.forEach(verifyCoverageEntry);
}
export function verifyCoverageContext(c: CoverageContextR3, personId: string, id: string) {
  requireOperation(
    c?.contract === 'S07-RELIEF-COVERAGE-1' &&
      actor(c.actor) &&
      c.actor.person_id === personId &&
      c.intake_id === id &&
      operationUUID(id) &&
      operationVersion(c.intake_version) &&
      operationVersion(c.operation_version) &&
      reliefStages.includes(c.intake_stage) &&
      assignment(c.applicable_assignment) &&
      text(c.generation) &&
      text(c.source_inventory_hash) &&
      operationVersion(c.source_count, true) &&
      operationVersion(c.entry_count, true) &&
      ['current', 'needs_verification'].includes(c.status) &&
      c.gaps_complete === true &&
      Array.isArray(c.gaps) &&
      c.gaps.every(
        (g) =>
          text(g.id) &&
          text(g.code) &&
          typeof g.detail === 'string' &&
          ['review_source', 'correct_identity', 'reconcile_membership', 'resolve_duplicate', 'restore_source'].includes(g.resolution),
      ) &&
      cap(c.capabilities?.add_entry) &&
      cap(c.capabilities?.correct_entry) &&
      cap(c.capabilities?.review) &&
      operationDate(c.server_time),
  );
  scope(c.scope);
  verifySourcePage(c.sources);
  verifyEntryPage(c.entries);
  requireOperation(
    c.sources.items.length <= c.source_count &&
      c.entries.items.length <= c.entry_count &&
      (c.sources.next_cursor !== null || c.sources.items.length === c.source_count) &&
      (c.entries.next_cursor !== null || c.entries.items.length === c.entry_count),
  );
  if (!coverageOpenStage(c.intake_stage))
    requireOperation(!c.capabilities.add_entry.allowed && !c.capabilities.correct_entry.allowed && !c.capabilities.review.allowed);
  if (c.review)
    requireOperation(
      operationUUID(c.review.id) &&
        operationVersion(c.review.version) &&
        operationUUID(c.review.scope_id) &&
        operationVersion(c.review.scope_version) &&
        text(c.review.generation) &&
        text(c.review.identity_fingerprint) &&
        text(c.review.source_inventory_hash) &&
        Array.isArray(c.review.sources) &&
        c.review.sources.every((s) => operationUUID(s.source_id) && operationVersion(s.source_version)) &&
        ['confirmed_no_records', 'reconciled_records'].includes(c.review.result) &&
        actor(c.review.actor) &&
        operationDate(c.review.recorded_at),
    );
}
export function verifyDecisionDetail(c: DecisionDetailR2, personId: string, id: string) {
  requireOperation(
    c?.contract === 'S07-RELIEF-DECISION-1' &&
      actor(c.actor) &&
      c.actor.person_id === personId &&
      c.intake?.id === id &&
      operationUUID(id) &&
      operationVersion(c.intake.version) &&
      reliefStages.includes(c.intake.stage) &&
      text(c.intake.need) &&
      text(c.intake.family_label) &&
      operationUUID(c.operation?.id) &&
      operationVersion(c.operation.version) &&
      assignment(c.applicable_assignment) &&
      cap(c.capabilities?.approve) &&
      cap(c.capabilities?.decline) &&
      c.stock_effect === 'none' &&
      operationDate(c.server_time),
  );
  scope(c.coverage?.scope);
  requireOperation(
    text(c.identity?.fingerprint) &&
      ['current', 'needs_verification'].includes(c.identity.status) &&
      operationDate(c.identity.checked_at) &&
      Array.isArray(c.identity.reasons) &&
      text(c.coverage.generation) &&
      ['current', 'needs_verification'].includes(c.coverage.status) &&
      Array.isArray(c.coverage.gaps),
  );
  if (c.mapping)
    requireOperation(
      operationVersion(c.mapping.version) &&
        operationUUID(c.mapping.publication.id) &&
        operationVersion(c.mapping.publication.revision) &&
        text(c.mapping.publication.material_hash) &&
        operationUUID(c.mapping.line.item.id) &&
        coverageUnit(c.mapping.line.item.unit) &&
        exactDecimalValid(c.mapping.line.quantity, c.mapping.line.item.unit.precision) &&
        actor(c.mapping.actor),
    );
  // Relief plan 4.8: an appealed decline is decided again, so it carries an evaluation and capabilities too.
  if (c.intake.stage !== 'under_review' && c.intake.stage !== 'appeal_under_review')
    requireOperation(!c.capabilities.approve.allowed && !c.capabilities.decline.allowed && c.evaluation === null);
  if (c.evaluation) {
    const e = c.evaluation;
    requireOperation(
      e.intake_id === id &&
        e.intake_version === c.intake.version &&
        e.operation_version === c.operation.version &&
        e.mapping_version === (c.mapping?.version ?? 0) &&
        e.identity_fingerprint === c.identity.fingerprint &&
        e.coverage_generation === c.coverage.generation &&
        e.manual_approval_recorded === false &&
        e.stock_effect === 'none' &&
        operationDate(e.evaluated_at),
    );
    if (e.status === 'eligible')
      requireOperation(
        !!e.binding &&
          c.identity.status === 'current' &&
          c.coverage.status === 'current' &&
          c.coverage.gaps.length === 0 &&
          e.publication_id === c.mapping?.publication.id &&
          e.publication_revision === c.mapping?.publication.revision &&
          e.material_hash === c.mapping?.publication.material_hash,
      );
  }
  const d = c.manual_decision;
  if (!d) {
    requireOperation(!['approved', 'declined', 'reserved', 'released', 'delivery_recorded', 'received'].includes(c.intake.stage));
    return;
  }
  requireOperation(
    c.intake.stage !== 'under_review' &&
      operationUUID(d.id) &&
      operationVersion(d.version) &&
      ['approve', 'decline'].includes(d.kind) &&
      actor(d.actor) &&
      operationUUID(d.assignment_id) &&
      operationVersion(d.assignment_version) &&
      operationVersion(d.mapping_version) &&
      operationUUID(d.publication.id) &&
      operationVersion(d.publication.revision) &&
      text(d.publication.material_hash) &&
      text(d.identity_fingerprint) &&
      text(d.coverage_generation) &&
      operationDate(d.recorded_at),
  );
  if (d.kind === 'decline') {
    // Relief plan 4.8: a decline the family appealed reads Appeal under review until it is decided again.
    requireOperation(
      ['declined', 'cancelled', 'appeal_under_review'].includes(c.intake.stage) &&
        d.line === null &&
        d.claim === null &&
        text(d.citizen_reason),
    );
    return;
  }
  requireOperation(
    // Relief plan 4.6: a make-up pack waits for its second approval as make_up_pending.
    ['approved', 'reserved', 'released', 'delivery_recorded', 'received', 'cancelled', 'make_up_pending'].includes(c.intake.stage) &&
      !!d.line &&
      operationUUID(d.line.item_id) &&
      coverageUnit(d.line.unit) &&
      exactDecimalValid(d.line.quantity, d.line.unit.precision) &&
      !!d.claim &&
      operationUUID(d.claim.id) &&
      operationVersion(d.claim.version) &&
      d.claim.state === 'approved' &&
      operationUUID(d.claim.scope_id) &&
      text(d.claim.program_key) &&
      operationUUID(d.claim.cycle_id) &&
      d.claim.decision_id === d.id &&
      coverageUnit(d.claim.unit) &&
      sameOperationValue(d.claim.unit, d.line.unit) &&
      d.claim.item_id === d.line.item_id &&
      exactDecimalEquivalent(d.claim.quantity, d.line.quantity, d.line.unit.precision) &&
      target(d.claim.target) &&
      operationDate(d.claim.recorded_at),
  );
}
