import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { askSaved } from './check-save';
import { assessmentBodyHash, canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { OPERATION_CONTRACT as C } from './relief-operations-api';
import type { ReliefOperationsApi } from './relief-operations-api';
import { exactDecimalValid } from './relief-stock-api';
import {
  operationDate,
  operationFailure,
  operationUUID,
  operationVersion,
  requireOperation,
  sameOperationValue,
  verifyEvaluation,
  verifyOperationContext,
} from './relief-operation-checks';
import type * as T from './relief-operations-types';
import { operationChoices } from './relief-operation-choice';
type Actor = T.OperationContext['actor'];
type Transport = Pick<ReliefOperationsApi, 'operation' | 'map' | 'evaluate' | 'mappingOriginal'>;
export interface OperationPending {
  namespace: typeof C;
  environment: string;
  actor: Actor;
  kind: 'map';
  intake_id: string;
  uuid: string;
  attempt_id: string;
}
export interface MappingSelection {
  program_key: string;
  rule_revision: number;
  cycle_id: string;
  item_id: string;
  unit: T.ItemOption['unit'];
  quantity: string;
}

/** Mapping and pure server evaluation. No manual approval, entitlement or stock execution. */
export class ReliefOperationModel {
  readonly context = signal<T.OperationContext | null>(null);
  readonly original = signal<T.MappingOriginal | null>(null);
  readonly pending = signal<OperationPending | null>(null);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  readonly locked = computed(() => this.busy() || this.conflict() || !!this.pending() || this.storageError());
  private actor: Actor | null = null;
  private personId = '';
  private id = '';
  private epoch = 0;
  private controller = new AbortController();
  constructor(
    private api: Transport,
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
    this.error.set(
      error instanceof ApiError && error.code === 'MAPPING_COMMAND_UNRESOLVED'
        ? 'It is not known yet whether your last choice was saved. Check it before you save another one.'
        : error instanceof ApiError && error.status === 503
          ? 'The family’s record or the program can’t be read right now. Try again in a few minutes.'
          : // Today's server also refuses an allowance made before its item was edited, after every reload (26 Dec 2026).
            error instanceof ApiError && error.code === 'RULE_VERSION_CONFLICT'
            ? 'The program, its allowance or this request changed since you opened it. Reload the page and save again. If it is refused again, ask the staff assigned to the program’s allowance to publish it again.'
            : error instanceof ApiError
              ? describeError(error)
              : operationFailure().message,
    );
    if (
      error instanceof ApiError &&
      ([401, 403].includes(error.status) || (error.status === 404 && error.code !== 'MAPPING_COMMAND_UNRESOLVED'))
    ) {
      this.context.set(null);
      this.original.set(null);
    }
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.original.set(null);
    this.pending.set(null);
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.error.set('');
    this.actor = null;
    this.personId = '';
    this.id = '';
  }
  async initialize(personId: string, id: string) {
    this.destroy();
    this.personId = personId;
    this.id = id;
    if (!operationUUID(id)) {
      this.error.set('The relief request reference is invalid.');
      return;
    }
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.operation(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyOperationContext(c, personId, id);
      this.actor = c.actor;
      this.context.set(c);
      this.restore();
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private restore() {
    try {
      const raw = this.storage.getItem(this.key());
      if (raw === null) return;
      const p = JSON.parse(raw) as OperationPending;
      requireOperation(
        Object.keys(p).sort().join(',') === 'actor,attempt_id,environment,intake_id,kind,namespace,uuid' &&
          p.namespace === C &&
          p.environment === this.environment &&
          sameOperationValue(p.actor, this.actor) &&
          p.kind === 'map' &&
          operationUUID(p.intake_id) &&
          operationUUID(p.uuid) &&
          operationUUID(p.attempt_id),
      );
      this.pending.set(p);
    } catch (error) {
      this.storageError.set(true);
      this.fail(error);
    }
  }
  async refresh() {
    if (this.busy() || this.pending() || !this.actor) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const c = await this.api.operation(this.id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyOperationContext(c, this.personId, this.id);
      requireOperation(sameOperationValue(c.actor, this.actor));
      this.context.set(c);
      this.original.set(null);
      this.conflict.set(false);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async map(selection: MappingSelection, intakeVersion: number) {
    const c = this.context();
    if (this.locked() || !c?.applicable_assignment || !c.capabilities.map.allowed || !this.actor) return false;
    // The relief operation chosen in step 2: the newest, or an earlier one still open (Ella, 20 Dec 2026).
    const program = c.programs.find((x) => x.program.key === selection.program_key),
      chosen = program ? operationChoices(program).find((o) => o.cycle.id === selection.cycle_id) : undefined,
      item = chosen?.items.find((x) => x.id === selection.item_id);
    if (
      !program ||
      !chosen ||
      !item ||
      chosen.publication.revision !== selection.rule_revision ||
      c.intake.version !== intakeVersion ||
      !sameOperationValue(item.unit, selection.unit) ||
      !exactDecimalValid(selection.quantity, item.unit.precision)
    ) {
      this.conflict.set(true);
      this.error.set('The program details changed. Reload and choose the program again.');
      return false;
    }
    const p: OperationPending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        kind: 'map',
        intake_id: this.id,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body: T.MapAssessment = {
        contract: C,
        client_uuid: p.uuid,
        attempt_id: p.attempt_id,
        expected_intake_version: c.intake.version,
        expected_operation_version: c.operation.version,
        expected_identity_fingerprint: c.identity.fingerprint,
        expected_coverage_generation: c.coverage.generation,
        program_key: program.program.key,
        expected_publication_id: chosen.publication.id,
        expected_rule_revision: chosen.publication.revision,
        expected_material_hash: chosen.publication.material_hash,
        cycle_id: chosen.cycle.id,
        expected_cycle_version: chosen.cycle.version,
        line: { item_id: item.id, unit: structuredClone(item.unit), quantity: selection.quantity },
      };
    const epoch = this.epoch;
    let dispatched = false;
    this.busy.set(true);
    this.error.set('');
    try {
      const hash = await assessmentBodyHash(body);
      if (epoch !== this.epoch) return false;
      const raw = JSON.stringify(p);
      this.storage.setItem(this.key(), raw);
      requireOperation(this.storage.getItem(this.key()) === raw);
      this.pending.set(p);
      let result: T.MappingOutcome;
      try {
        dispatched = true;
        result = await this.api.map(this.id, body);
      } catch (error) {
        if (epoch !== this.epoch) return false;
        if (this.proof(error, p, hash)) {
          this.remove(p);
          // Matrix G J28.3 (24 Dec 2026): a refused value (400, 422: the quantity breaks the allowance) is not a changed
          // request. Nothing was recorded, so the boxes stay open to correct it; only a real change locks them.
          if (!(error instanceof ApiError && (error.status === 400 || error.status === 422))) this.conflict.set(true);
        }
        throw error;
      }
      if (epoch !== this.epoch) return false;
      this.accept(result, p, body);
      return true;
    } catch (error) {
      if (epoch === this.epoch) {
        if (!dispatched) this.storageError.set(true);
        this.fail(error);
      }
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private proof(error: unknown, p: OperationPending, hash: string) {
    const r = error instanceof ApiError ? (error.details as { rejection?: T.WriteRejection })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      r?.namespace === C &&
      r.kind === 'map' &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      sameOperationValue(r.target, { intake_id: p.intake_id }) &&
      r.request_hash === hash &&
      r.invocation === 'rejected_no_commit' &&
      r.original_uuid === 'not_resolved_by_this_proof' &&
      r.first_dispatch_only === true
    );
  }
  private remove(p: OperationPending) {
    requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
    this.storage.removeItem(this.key());
    requireOperation(this.storage.getItem(this.key()) === null);
    this.pending.set(null);
  }
  private accept(result: T.MappingOutcome, p: OperationPending, before?: T.MapAssessment) {
    verifyOperationContext(result?.current, this.personId, p.intake_id);
    requireOperation(sameOperationValue(result.current.actor, this.actor));
    const r = result.original,
      c = result.current,
      prior = this.context();
    requireOperation(
      r?.namespace === C &&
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
        operationDate(r.recorded_at) &&
        c.intake.version >= r.intake_version &&
        c.operation.id === r.operation_id &&
        c.operation.version >= r.operation_version,
    );
    if (before) {
      const m = c.mapping;
      requireOperation(
        r.before_version === before.expected_operation_version &&
          r.intake_version === before.expected_intake_version &&
          r.publication_id === before.expected_publication_id &&
          r.publication_revision === before.expected_rule_revision &&
          c.intake.version === before.expected_intake_version &&
          c.intake.need === prior?.intake.need &&
          sameOperationValue(c.intake.original_program, prior?.intake.original_program) &&
          c.operation.version === r.operation_version &&
          !!m &&
          m.version === r.mapping_version &&
          m.version === (prior?.mapping?.version ?? 0) + 1 &&
          m.program.key === before.program_key &&
          m.cycle.id === before.cycle_id &&
          m.cycle.version === before.expected_cycle_version &&
          m.publication.id === before.expected_publication_id &&
          m.publication.revision === before.expected_rule_revision &&
          m.publication.material_hash === before.expected_material_hash &&
          m.identity_fingerprint === before.expected_identity_fingerprint &&
          m.coverage_generation === before.expected_coverage_generation &&
          m.line.item.id === before.line.item_id &&
          sameOperationValue(m.line.item.unit, before.line.unit) &&
          m.line.quantity === before.line.quantity &&
          m.actor.user_id === r.actor_user_id &&
          m.actor.person_id === r.acting_person_id &&
          m.assignment_id === r.assignment_id &&
          m.assignment_version === r.assignment_version,
      );
    }
    this.remove(p);
    this.original.set(structuredClone(r));
    this.context.set(c);
    this.conflict.set(false);
    this.error.set('');
  }
  async evaluate() {
    const c = this.context();
    if (this.locked() || !c?.mapping || !c.applicable_assignment || !c.capabilities.evaluate.allowed) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const e = await this.api.evaluate(this.id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyEvaluation(e, c);
      requireOperation(this.context() === c);
      this.context.set({ ...c, evaluation: e });
    } catch (error) {
      if (epoch === this.epoch) {
        if (error instanceof ApiError && error.code === 'RELIEF_OPERATION_UNVERIFIED') this.conflict.set(true);
        this.fail(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** "Check if it was saved": true when it was. One that never reached the server is let go (30 Dec 2026, see the decision). */
  async recover(): Promise<boolean> {
    const p = this.pending();
    if (this.busy() || !p || !sameOperationValue(p.actor, this.actor) || p.intake_id !== this.id) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const answer = await askSaved(
        'MAPPING_COMMAND_UNRESOLVED',
        () => this.api.mappingOriginal(p.uuid, this.controller.signal),
        () => this.api.operation(p.intake_id, this.controller.signal),
      );
      if (epoch !== this.epoch) return false;
      if (answer.saved !== null) {
        this.accept(answer.saved, p);
        return true;
      }
      verifyOperationContext(answer.now, this.personId, this.id);
      requireOperation(sameOperationValue(answer.now.actor, this.actor));
      this.remove(p);
      this.context.set(answer.now);
      this.original.set(null);
      this.conflict.set(false);
      this.error.set('It was not saved. You can do it again.');
      return false;
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
