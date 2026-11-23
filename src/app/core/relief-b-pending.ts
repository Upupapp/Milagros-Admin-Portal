import { canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { operationUUID, requireOperation, sameOperationValue } from './relief-operation-checks';
import type { CoverageContextR3 } from './relief-coverage-read-types';
export type BActor = CoverageContextR3['actor'];
export type CoveragePending = {
  namespace: 'S07-RELIEF-COVERAGE-1';
  environment: string;
  actor: BActor;
  kind: 'add_entry' | 'correct_entry' | 'review';
  intake_id: string;
  scope_id: string;
  entry_id: string | null;
  uuid: string;
  attempt_id: string;
};
export type DecisionPending = {
  namespace: 'S07-RELIEF-DECISION-1';
  environment: string;
  actor: BActor;
  kind: 'approve' | 'decline';
  intake_id: string;
  uuid: string;
  attempt_id: string;
};
export const reliefBPendingKey = (domain: 'coverage' | 'decision', environment: string, actor: BActor) =>
  'milagros.relief.' + domain + '.pending.v1:' + encodeURIComponent(environment) + ':' + encodeURIComponent(canonicalAssessmentJSON(actor));
export const mappingPendingKey = (environment: string, actor: BActor) =>
  'milagros.relief.mapping.pending.v2:' + encodeURIComponent(environment) + ':' + encodeURIComponent(canonicalAssessmentJSON(actor));
export function readMappingPending(
  storage: AssessmentStorage,
  environment: string,
  actor: BActor,
): import('./relief-operation-model').OperationPending | null {
  const raw = storage.getItem(mappingPendingKey(environment, actor));
  if (raw === null) return null;
  const p = JSON.parse(raw) as import('./relief-operation-model').OperationPending;
  requireOperation(
    Object.keys(p).sort().join(',') === 'actor,attempt_id,environment,intake_id,kind,namespace,uuid' &&
      p.namespace === 'S07-RELIEF-ASSESSMENT-2' &&
      p.environment === environment &&
      sameOperationValue(p.actor, actor) &&
      p.kind === 'map' &&
      operationUUID(p.intake_id) &&
      operationUUID(p.uuid) &&
      operationUUID(p.attempt_id),
  );
  return p;
}
export function readCoveragePending(storage: AssessmentStorage, environment: string, actor: BActor): CoveragePending | null {
  const raw = storage.getItem(reliefBPendingKey('coverage', environment, actor));
  if (raw === null) return null;
  const p = JSON.parse(raw) as CoveragePending;
  requireOperation(
    Object.keys(p).sort().join(',') === 'actor,attempt_id,entry_id,environment,intake_id,kind,namespace,scope_id,uuid' &&
      p.namespace === 'S07-RELIEF-COVERAGE-1' &&
      p.environment === environment &&
      sameOperationValue(p.actor, actor) &&
      ['add_entry', 'correct_entry', 'review'].includes(p.kind) &&
      operationUUID(p.intake_id) &&
      operationUUID(p.scope_id) &&
      operationUUID(p.uuid) &&
      operationUUID(p.attempt_id) &&
      (p.kind === 'correct_entry' ? operationUUID(p.entry_id) : p.entry_id === null),
  );
  return p;
}
export function readDecisionPending(storage: AssessmentStorage, environment: string, actor: BActor): DecisionPending | null {
  const raw = storage.getItem(reliefBPendingKey('decision', environment, actor));
  if (raw === null) return null;
  const p = JSON.parse(raw) as DecisionPending;
  requireOperation(
    Object.keys(p).sort().join(',') === 'actor,attempt_id,environment,intake_id,kind,namespace,uuid' &&
      p.namespace === 'S07-RELIEF-DECISION-1' &&
      p.environment === environment &&
      sameOperationValue(p.actor, actor) &&
      ['approve', 'decline'].includes(p.kind) &&
      operationUUID(p.intake_id) &&
      operationUUID(p.uuid) &&
      operationUUID(p.attempt_id),
  );
  return p;
}
