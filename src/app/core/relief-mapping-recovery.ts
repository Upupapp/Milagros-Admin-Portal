import { signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import type { ApiClient } from './api-client';
import { askSaved } from './check-save';
import type { ReliefIntakeApi } from './relief-intake-api';
import { canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import type { OperationPending } from './relief-operation-model';
import type { MappedRecoveryOutcome } from './relief-mapping-recovery-types';
import {
  operationUUID,
  operationVersion,
  operationDate,
  requireOperation,
  sameOperationValue,
  operationFailure,
} from './relief-operation-checks';
import { reliefStages } from './relief-coverage-checks';
/** B release's explicit read-only adapter for existing A pending mapping identities. */
export class ReliefMappingRecoveryModel {
  readonly pending = signal<OperationPending | null>(null);
  readonly result = signal<MappedRecoveryOutcome | null>(null);
  /** The request whose choice never reached the server: it was let go and can be made again. '' otherwise. */
  readonly notSaved = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly storageError = signal(false);
  private actor: OperationPending['actor'] | null = null;
  private epoch = 0;
  private controller = new AbortController();
  constructor(
    private contextApi: Pick<ReliefIntakeApi, 'context'>,
    private api: Pick<ApiClient, 'get'>,
    private storage: AssessmentStorage,
    readonly environment: string,
  ) {}
  private key() {
    return (
      'milagros.relief.mapping.pending.v2:' +
      encodeURIComponent(this.environment) +
      ':' +
      encodeURIComponent(canonicalAssessmentJSON(this.actor))
    );
  }
  private fail(error: unknown) {
    this.error.set(error instanceof ApiError ? describeError(error) : operationFailure().message);
    this.result.set(null);
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.actor = null;
    this.pending.set(null);
    this.result.set(null);
    this.notSaved.set('');
    this.busy.set(false);
    this.storageError.set(false);
    this.error.set('');
  }
  async initialize(personId: string) {
    this.destroy();
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const context = await this.contextApi.context(this.controller.signal);
      if (epoch !== this.epoch) return;
      requireOperation(
        context.contract === 'S07-ASSESSMENT-1' && operationUUID(context.actor?.user_id) && context.actor.person_id === personId,
      );
      this.actor = context.actor;
      try {
        const raw = this.storage.getItem(this.key());
        if (raw !== null) {
          const p = JSON.parse(raw) as OperationPending;
          requireOperation(
            Object.keys(p).sort().join(',') === 'actor,attempt_id,environment,intake_id,kind,namespace,uuid' &&
              p.namespace === 'S07-RELIEF-ASSESSMENT-2' &&
              p.environment === this.environment &&
              sameOperationValue(p.actor, this.actor) &&
              p.kind === 'map' &&
              operationUUID(p.intake_id) &&
              operationUUID(p.uuid) &&
              operationUUID(p.attempt_id),
          );
          this.pending.set(p);
        }
      } catch (error) {
        this.storageError.set(true);
        throw error;
      }
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /**
   * "Check again". A choice that never reached the server is let go (30 Dec 2026): before, it stayed unconfirmed for good, and
   * no program could be chosen for any request in this tab. Nothing is saved twice: the server takes a choice only on the
   * versions it was made on.
   */
  async recover() {
    const p = this.pending();
    if (this.busy() || !p || !sameOperationValue(p.actor, this.actor)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.result.set(null);
    this.notSaved.set('');
    try {
      const answer = await askSaved(
        'MAPPING_COMMAND_UNRESOLVED',
        () =>
          this.api.get<MappedRecoveryOutcome>('/staff/relief-mapping-command-tracking/' + encodeURIComponent(p.uuid), {
            query: { contract: 'S07-RELIEF-MAPPING-RECOVERY-3' },
            signal: this.controller.signal,
          }),
        // Only an answer counts here: with no signal, nothing is let go.
        () => this.contextApi.context(this.controller.signal),
      );
      if (epoch !== this.epoch) return;
      if (answer.saved !== null) this.verify(answer.saved, p);
      requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
      this.storage.removeItem(this.key());
      requireOperation(this.storage.getItem(this.key()) === null);
      this.pending.set(null);
      if (answer.saved !== null) this.result.set(answer.saved);
      else this.notSaved.set(p.intake_id);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private verify(v: MappedRecoveryOutcome, p: OperationPending) {
    const r = v?.original,
      c = v?.current;
    requireOperation(
      r?.namespace === p.namespace &&
        r.kind === 'map' &&
        r.client_uuid === p.uuid &&
        r.attempt_id === p.attempt_id &&
        r.actor_user_id === p.actor.user_id &&
        r.acting_person_id === p.actor.person_id &&
        r.intake_id === p.intake_id &&
        operationVersion(r.intake_version) &&
        operationUUID(r.operation_id) &&
        operationVersion(r.before_version, true) &&
        r.operation_version === r.before_version + 1 &&
        operationVersion(r.mapping_version) &&
        operationUUID(r.publication_id) &&
        operationVersion(r.publication_revision) &&
        operationUUID(r.assignment_id) &&
        operationVersion(r.assignment_version) &&
        operationDate(r.recorded_at),
    );
    requireOperation(
      c?.contract === 'S07-RELIEF-MAPPING-RECOVERY-3' &&
        sameOperationValue(c.actor, this.actor) &&
        c.intake.id === p.intake_id &&
        operationVersion(c.intake.version) &&
        c.intake.version >= r.intake_version &&
        reliefStages.includes(c.intake.stage) &&
        typeof c.intake.need === 'string' &&
        typeof c.intake.family_label === 'string' &&
        c.operation.id === r.operation_id &&
        operationVersion(c.operation.version) &&
        c.operation.version >= r.operation_version &&
        operationUUID(c.applicable_assignment?.id) &&
        operationVersion(c.applicable_assignment.version) &&
        typeof c.identity?.fingerprint === 'string' &&
        ['current', 'needs_verification'].includes(c.identity.status) &&
        operationDate(c.identity.checked_at) &&
        typeof c.capabilities?.map?.allowed === 'boolean' &&
        Array.isArray(c.capabilities.map.reasons) &&
        c.read_effect === 'none' &&
        operationDate(c.server_time),
    );
    if (c.intake.stage !== 'under_review') requireOperation(c.capabilities.map.allowed === false);
    if (['approved', 'reserved', 'released', 'delivery_recorded', 'received'].includes(c.intake.stage))
      requireOperation(c.manual_decision?.kind === 'approve');
    if (c.intake.stage === 'declined')
      requireOperation(
        c.manual_decision?.kind === 'decline' &&
          typeof c.manual_decision.citizen_reason === 'string' &&
          !!c.manual_decision.citizen_reason.trim(),
      );
    if (c.intake.stage === 'under_review') requireOperation(c.manual_decision === null);
    if (c.manual_decision)
      requireOperation(
        operationUUID(c.manual_decision.id) &&
          operationVersion(c.manual_decision.version) &&
          ['approve', 'decline'].includes(c.manual_decision.kind) &&
          operationDate(c.manual_decision.recorded_at),
      );
    if (c.mapping)
      requireOperation(
        operationVersion(c.mapping.version) && operationUUID(c.mapping.publication.id) && operationVersion(c.mapping.publication.revision),
      );
  }
}
