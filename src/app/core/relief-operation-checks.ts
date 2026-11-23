import { ApiError } from './api-client';
import { canonicalAssessmentJSON } from './relief-intake-assessment';
import { exactDecimalValid } from './relief-stock-api';
import { validRuleForm } from './relief-rule-form';
import type * as T from './relief-operations-types';
export const sameOperationValue = (a: unknown, b: unknown) => canonicalAssessmentJSON(a) === canonicalAssessmentJSON(b);
export const operationUUID = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
export const operationVersion = (v: unknown, zero = false) => Number.isSafeInteger(v) && Number(v) >= (zero ? 0 : 1);
export const operationDate = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
export const operationHash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const operationFailure = () =>
  new ApiError(409, 'RELIEF_OPERATION_UNVERIFIED', 'These relief records could not be verified. Refresh and review before another action.');
export function requireOperation(v: unknown): asserts v {
  if (!v) throw operationFailure();
}
const cap = (v: { allowed: boolean; reasons: { code: string; detail: string }[] }) =>
  !!v &&
  typeof v.allowed === 'boolean' &&
  Array.isArray(v.reasons) &&
  v.reasons.every((r) => typeof r.code === 'string' && typeof r.detail === 'string');
const actor = (v: T.RuleContext['actor']) => !!v && operationUUID(v.user_id) && typeof v.person_id === 'string' && !!v.person_id;
const unit = (v: T.ItemOption['unit']) =>
  !!v &&
  typeof v.unit_code === 'string' &&
  !!v.unit_code &&
  operationVersion(v.item_version) &&
  Number.isInteger(v.precision) &&
  v.precision >= 0 &&
  v.precision <= 6;
const assignment = (v: T.RuleContext['applicable_assignment']) =>
  v === null ||
  (operationUUID(v.id) &&
    operationVersion(v.version) &&
    (v.scope.kind === 'tulong_overall' || (v.scope.kind === 'program' && !!v.scope.program.key && !!v.scope.program.label)));
export function verifyRuleContext(c: T.RuleContext, personId: string, key: string) {
  requireOperation(
    c?.contract === 'S07-PROGRAM-RULES-2' &&
      actor(c.actor) &&
      c.actor.person_id === personId &&
      c.program?.key === key &&
      !!c.program.label &&
      assignment(c.applicable_assignment) &&
      operationDate(c.server_time),
  );
  requireOperation(
    c.options?.complete === true &&
      Array.isArray(c.options.eligibility) &&
      Array.isArray(c.options.cycles) &&
      Array.isArray(c.options.items) &&
      cap(c.capabilities?.save_draft) &&
      cap(c.capabilities?.publish) &&
      cap(c.capabilities?.revoke),
  );
  requireOperation(
    c.options.eligibility.every(
      (x) =>
        x.program_key === key &&
        !!x.key &&
        !!x.label &&
        operationVersion(x.service_version) &&
        operationVersion(x.window_version, true) &&
        operationHash(x.source_hash),
    ),
  );
  requireOperation(
    c.options.cycles.every((x) => operationUUID(x.id) && operationVersion(x.version) && !!x.label && typeof x.active === 'boolean') &&
      c.options.items.every(
        (x) => operationUUID(x.id) && operationVersion(x.version) && !!x.label && unit(x.unit) && typeof x.active === 'boolean',
      ),
  );
  requireOperation(
    new Set(c.options.items.map((x) => x.id)).size === c.options.items.length &&
      new Set(c.options.cycles.map((x) => x.id)).size === c.options.cycles.length &&
      new Set(c.options.eligibility.map((x) => x.key)).size === c.options.eligibility.length,
  );
  requireOperation(
    Array.isArray(c.history) &&
      typeof c.history_complete === 'boolean' &&
      c.history.every(
        (x) =>
          operationUUID(x.id) && actor(x.actor) && !!x.actor_label && operationDate(x.recorded_at) && operationVersion(x.record_version),
      ),
  );
  const h = c.head;
  if (!h) return;
  requireOperation(
    operationUUID(h.id) && h.program_key === key && operationVersion(h.version) && operationVersion(h.publication_sequence, true),
  );
  if (h.draft) {
    const d = h.draft;
    requireOperation(
      operationUUID(d.id) &&
        operationVersion(d.version) &&
        operationHash(d.form_hash) &&
        operationDate(d.updated_at) &&
        validRuleForm(d.form) &&
        Array.isArray(d.preview?.issues) &&
        Array.isArray(d.preview.not_applicable_fields),
    );
    if (d.preview.material !== null)
      requireOperation(
        operationHash(d.preview.material_hash) && d.preview.material.program_key === key && d.preview.material.items.length === 1,
      );
  }
  if (h.active)
    requireOperation(
      operationUUID(h.active.id) &&
        operationVersion(h.active.revision) &&
        h.active.revision <= h.publication_sequence &&
        operationHash(h.active.material_hash) &&
        operationDate(h.active.published_at) &&
        actor(h.active.actor) &&
        h.active.material?.program_key === key &&
        h.active.material.items.length === 1,
    );
  if (h.last_revocation)
    requireOperation(
      operationUUID(h.last_revocation.publication_id) &&
        operationVersion(h.last_revocation.revision) &&
        !!h.last_revocation.reason &&
        operationDate(h.last_revocation.recorded_at),
    );
}
export function verifyEvaluation(e: T.Evaluation, c: T.OperationContext) {
  requireOperation(
    !!e &&
      ['eligible', 'ineligible', 'needs_configuration', 'needs_verification'].includes(e.status) &&
      e.intake_id === c.intake.id &&
      e.intake_version === c.intake.version &&
      e.operation_version === c.operation.version &&
      e.mapping_version === (c.mapping?.version ?? 0) &&
      e.identity_fingerprint === c.identity.fingerprint &&
      e.coverage_generation === c.coverage.generation &&
      e.manual_approval_recorded === false &&
      e.stock_effect === 'none' &&
      Array.isArray(e.reasons) &&
      operationDate(e.evaluated_at) &&
      (e.valid_until === null || operationDate(e.valid_until)),
  );
  if (e.status === 'eligible')
    requireOperation(
      c.identity.status === 'current' &&
        c.coverage.status === 'current' &&
        c.coverage.complete_family_and_centre &&
        !!c.mapping &&
        !!e.binding &&
        e.publication_id === c.mapping.publication.id &&
        e.publication_revision === c.mapping.publication.revision &&
        e.material_hash === c.mapping.publication.material_hash &&
        c.programs.some((p) => p.publication.id === e.publication_id && p.publication.material_hash === e.material_hash),
    );
}
export function verifyOperationContext(c: T.OperationContext, personId: string, id: string) {
  requireOperation(
    c?.contract === 'S07-RELIEF-ASSESSMENT-2' &&
      actor(c.actor) &&
      c.actor.person_id === personId &&
      c.intake?.id === id &&
      operationUUID(id) &&
      operationVersion(c.intake.version) &&
      c.intake.stage === 'under_review' &&
      typeof c.intake.need === 'string' &&
      !!c.intake.need.trim() &&
      !!c.intake.family_label &&
      operationVersion(c.operation?.version, true) &&
      (c.operation.id === null || operationUUID(c.operation.id)) &&
      assignment(c.applicable_assignment) &&
      cap(c.capabilities?.map) &&
      cap(c.capabilities?.evaluate) &&
      c.manual_decision === null &&
      c.stock_effect === 'none' &&
      operationDate(c.server_time),
  );
  requireOperation(
    !!c.identity?.fingerprint &&
      ['current', 'needs_verification'].includes(c.identity.status) &&
      (c.identity.source_label === null || typeof c.identity.source_label === 'string') &&
      operationDate(c.identity.checked_at) &&
      Array.isArray(c.identity.reasons),
  );
  requireOperation(
    ['current', 'unknown', 'overlap', 'changed'].includes(c.coverage?.status) &&
      typeof c.coverage.complete_family_and_centre === 'boolean' &&
      (c.coverage.generation === null || typeof c.coverage.generation === 'string') &&
      Array.isArray(c.coverage.entries) &&
      Array.isArray(c.coverage.reasons),
  );
  requireOperation(
    Array.isArray(c.programs) &&
      new Set(c.programs.map((p) => p.program.key)).size === c.programs.length &&
      c.programs.every(
        (p) =>
          !!p.program.key &&
          !!p.program.label &&
          operationUUID(p.publication.id) &&
          operationVersion(p.publication.revision) &&
          operationHash(p.publication.material_hash) &&
          operationUUID(p.cycle.id) &&
          operationVersion(p.cycle.version) &&
          p.items.every((x) => operationUUID(x.id) && unit(x.unit)),
      ),
  );
  if (c.mapping)
    requireOperation(
      operationVersion(c.mapping.version) &&
        c.operation.version > 0 &&
        !!c.operation.id &&
        operationUUID(c.mapping.publication.id) &&
        operationVersion(c.mapping.publication.revision) &&
        operationHash(c.mapping.publication.material_hash) &&
        operationDate(c.mapping.recorded_at) &&
        actor(c.mapping.actor) &&
        operationUUID(c.mapping.assignment_id) &&
        operationVersion(c.mapping.assignment_version) &&
        unit(c.mapping.line.item.unit) &&
        exactDecimalValid(c.mapping.line.quantity, c.mapping.line.item.unit.precision),
    );
  if (c.evaluation) verifyEvaluation(c.evaluation, c);
}
