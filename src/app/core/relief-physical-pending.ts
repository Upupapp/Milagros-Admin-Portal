import { canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { operationDate, operationHash, operationUUID, requireOperation, sameOperationValue } from './relief-operation-checks';
import { physicalKinds } from './relief-physical-checks';
import type { B2Context, B2Kind } from './relief-physical-extension';
export type PhysicalPending = {
  namespace: 'S07-RELIEF-PHYSICAL-1';
  environment: string;
  actor: B2Context['actor'];
  kind: B2Kind;
  intake_id: string;
  claim_id: string;
  uuid: string;
  attempt_id: string;
  request_hash: string;
  /** When it was sent, by this computer's clock; absent on a step kept before 25 Dec 2026. */
  sent_at?: string;
};
const KEYS = 'actor,attempt_id,claim_id,environment,intake_id,kind,namespace,request_hash,uuid',
  KEYS_WITH_TIME = 'actor,attempt_id,claim_id,environment,intake_id,kind,namespace,request_hash,sent_at,uuid';
export const physicalPendingKey = (environment: string, actor: B2Context['actor']) =>
  'milagros.relief.physical.pending.v1:' + encodeURIComponent(environment) + ':' + encodeURIComponent(canonicalAssessmentJSON(actor));
/** Recovery references and the canonical command fingerprint persist; source/recipient text does not. */
export function readPhysicalPending(storage: AssessmentStorage, environment: string, actor: B2Context['actor']): PhysicalPending | null {
  const raw = storage.getItem(physicalPendingKey(environment, actor));
  if (raw === null) return null;
  const p = JSON.parse(raw) as PhysicalPending;
  requireOperation(
    [KEYS, KEYS_WITH_TIME].includes(Object.keys(p).sort().join(',')) &&
      (p.sent_at === undefined || operationDate(p.sent_at)) &&
      p.namespace === 'S07-RELIEF-PHYSICAL-1' &&
      p.environment === environment &&
      sameOperationValue(p.actor, actor) &&
      physicalKinds.includes(p.kind) &&
      operationUUID(p.intake_id) &&
      operationUUID(p.claim_id) &&
      operationUUID(p.uuid) &&
      operationUUID(p.attempt_id) &&
      operationHash(p.request_hash),
  );
  return p;
}
