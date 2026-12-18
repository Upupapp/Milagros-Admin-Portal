import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { ReliefIntakeAssignmentApi, INTAKE_ASSIGNMENTS_CONTRACT as C } from './relief-intake-assignment-api';
import { canonicalAssessmentJSON as canonical, assessmentBodyHash, AssessmentStorage } from './relief-intake-assessment';
import type * as T from './relief-intake-assignment-types';
type Actor = T.AssignmentControl['actor'];
export interface AssignmentPending {
  namespace: typeof C;
  environment: string;
  actor: Actor;
  target_person_id: string;
  kind: 'assign' | 'revoke';
  uuid: string;
  attempt_id: string;
}
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const positive = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const mismatch = () =>
  new ApiError(
    409,
    'INTAKE_ASSIGNMENT_UNVERIFIED',
    'Review-assignment records could not be verified. Refresh current records before another change.',
  );
const inputScope = (scope: T.AssignmentRecord['scope']): T.AssignmentScopeInput =>
  scope.kind === 'tulong_overall' ? { kind: 'tulong_overall' } : { kind: 'program', program_key: scope.program.key };
export const scopeLabel = (scope: T.AssignmentRecord['scope']) =>
  // Owner, 19 Dec 2026: relief reviews are about relief requests, so the overall scope is named for them, not for Tulong.
  scope.kind === 'tulong_overall' ? 'Every relief request, new ones included' : scope.program.label;

export class ReliefIntakeAssignmentModel {
  readonly control = signal<T.AssignmentControl | null>(null);
  readonly comparison = signal<T.AssignmentControl | null>(null);
  readonly selected = signal('');
  readonly pending = signal<AssignmentPending | null>(null);
  readonly original = signal<T.AssignmentOriginal | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly selectedScope = computed<T.AssignmentScopeInput | null>(() =>
    this.selected() === 'overall'
      ? { kind: 'tulong_overall' }
      : this.selected().startsWith('program:')
        ? { kind: 'program', program_key: this.selected().slice(8) }
        : null,
  );
  readonly record = computed(() => {
    const scope = this.selectedScope();
    return scope ? (this.control()?.assignments.find((record) => same(inputScope(record.scope), scope)) ?? null) : null;
  });
  readonly locked = computed(() => this.busy() || !!this.pending() || this.storageError() || this.conflict() || !this.control());
  readonly canActivate = computed(() => {
    const control = this.control(),
      scope = this.selectedScope();
    return (
      !this.locked() &&
      !!control?.target.active &&
      control.capabilities.grant.allowed &&
      !!scope &&
      !this.record()?.active &&
      (scope.kind === 'tulong_overall' || control.programs.some((program) => program.key === scope.program_key))
    );
  });
  readonly canRevoke = computed(() => !this.locked() && !!this.control()?.capabilities.revoke.allowed && !!this.record()?.active);
  readonly programs = computed(() => {
    const programs = new Map<string, string>();
    for (const program of this.control()?.programs ?? []) programs.set(program.key, program.label);
    for (const record of this.control()?.assignments ?? [])
      if (record.scope.kind === 'program' && !programs.has(record.scope.program.key))
        programs.set(record.scope.program.key, record.scope.program.label + ' (recorded scope)');
    return [...programs].map(([key, label]) => ({ key, label }));
  });
  private actor: Actor | null = null;
  private target = '';
  private epoch = 0;
  private controller = new AbortController();
  constructor(
    private api: ReliefIntakeAssignmentApi,
    private storage: AssessmentStorage,
    readonly environment: string,
  ) {}
  private key() {
    return (
      'milagros.relief.intake-assignment.pending.v1:' +
      encodeURIComponent(this.environment) +
      ':' +
      encodeURIComponent(canonical(this.actor))
    );
  }
  private clearPrivate() {
    this.control.set(null);
    this.comparison.set(null);
    this.original.set(null);
    this.selected.set('');
  }
  private fail(error: unknown) {
    this.error.set(error instanceof ApiError ? describeError(error) : mismatch().message);
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) this.clearPrivate();
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearPrivate();
    this.pending.set(null);
    this.busy.set(false);
    this.error.set('');
    this.conflict.set(false);
    this.storageError.set(false);
    this.actor = null;
    this.target = '';
  }
  private check(control: T.AssignmentControl, target: string) {
    const capability = (value: T.AssignmentControl['capabilities']['grant']) =>
      !!value &&
      typeof value.allowed === 'boolean' &&
      Array.isArray(value.reasons) &&
      value.reasons.every((reason) => typeof reason.code === 'string' && typeof reason.detail === 'string');
    if (
      control?.contract !== C ||
      !uuid(control.actor?.user_id) ||
      !control.actor.person_id ||
      (this.actor && !same(control.actor, this.actor)) ||
      control.target?.person_id !== target ||
      !uuid(control.target.user_id) ||
      !control.target.label?.trim() ||
      typeof control.target.active !== 'boolean' ||
      !capability(control.capabilities?.grant) ||
      !capability(control.capabilities?.revoke) ||
      !Array.isArray(control.assignments) ||
      !Array.isArray(control.programs) ||
      !timestamp(control.server_time)
    )
      throw mismatch();
    const scopes = control.assignments.map((record) => canonical(inputScope(record.scope)));
    if (
      new Set(scopes).size !== scopes.length ||
      new Set(control.assignments.map((record) => record.id)).size !== control.assignments.length ||
      new Set(control.programs.map((program) => program.key)).size !== control.programs.length ||
      control.programs.some(
        (program) => !program.key || !program.label?.trim() || !['current_lookup', 'recorded_snapshot'].includes(program.label_source),
      ) ||
      control.assignments.some(
        (record) =>
          !uuid(record.id) ||
          !positive(record.version) ||
          record.person_id !== target ||
          typeof record.active !== 'boolean' ||
          !timestamp(record.recorded_at) ||
          (record.scope.kind !== 'tulong_overall' &&
            (record.scope.kind !== 'program' ||
              !record.scope.program.key ||
              !record.scope.program.label?.trim() ||
              !['current_lookup', 'recorded_snapshot'].includes(record.scope.program.label_source))),
      )
    )
      throw mismatch();
  }
  async initialize(personId: string, target: string) {
    this.destroy();
    if (!target.trim()) return;
    const epoch = this.epoch;
    this.target = target;
    this.busy.set(true);
    try {
      const control = await this.api.control(target, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.check(control, target);
      if (control.actor.person_id !== personId) throw mismatch();
      this.actor = control.actor;
      this.control.set(control);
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
      const pending = JSON.parse(raw) as AssignmentPending;
      if (
        Object.keys(pending).sort().join(',') !== 'actor,attempt_id,environment,kind,namespace,target_person_id,uuid' ||
        pending.namespace !== C ||
        pending.environment !== this.environment ||
        !same(pending.actor, this.actor) ||
        !pending.target_person_id?.trim() ||
        !['assign', 'revoke'].includes(pending.kind) ||
        !uuid(pending.uuid) ||
        !uuid(pending.attempt_id)
      )
        throw mismatch();
      this.pending.set(pending);
    } catch (error) {
      this.storageError.set(true);
      this.fail(error);
    }
  }
  select(value: string) {
    if (this.locked()) return;
    if (
      value !== '' &&
      value !== 'overall' &&
      (!value.startsWith('program:') || !this.programs().some((program) => program.key === value.slice(8)))
    )
      return;
    this.selected.set(value);
  }
  private remove(pending: AssignmentPending) {
    if (this.storage.getItem(this.key()) !== JSON.stringify(pending)) throw mismatch();
    this.storage.removeItem(this.key());
    if (this.storage.getItem(this.key()) !== null) {
      this.storageError.set(true);
      throw mismatch();
    }
    this.pending.set(null);
  }
  private proof(error: unknown, pending: AssignmentPending, hash: string) {
    const proof = error instanceof ApiError ? (error.details as { rejection?: T.AssignmentProof })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      proof?.namespace === C &&
      proof.kind === pending.kind &&
      proof.client_uuid === pending.uuid &&
      proof.attempt_id === pending.attempt_id &&
      proof.actor_user_id === pending.actor.user_id &&
      proof.acting_person_id === pending.actor.person_id &&
      proof.request_hash === hash &&
      proof.invocation === 'rejected_no_commit' &&
      proof.original_uuid === 'not_resolved_by_this_proof' &&
      proof.first_dispatch_only === true
    );
  }
  async change(active: boolean) {
    const scope = this.selectedScope(),
      control = this.control();
    if (!(active ? this.canActivate() : this.canRevoke()) || !scope || !control || !this.actor) return;
    const epoch = this.epoch,
      pending: AssignmentPending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        target_person_id: control.target.person_id,
        kind: active ? 'assign' : 'revoke',
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body: T.AssignmentBody = {
        contract: C,
        client_uuid: pending.uuid,
        attempt_id: pending.attempt_id,
        expected_version: this.record()?.version ?? 0,
        scope: structuredClone(scope),
        active,
      };
    let dispatched = false;
    this.busy.set(true);
    this.error.set('');
    try {
      const hash = await assessmentBodyHash(body);
      if (epoch !== this.epoch) return;
      const serialized = JSON.stringify(pending);
      this.storage.setItem(this.key(), serialized);
      if (this.storage.getItem(this.key()) !== serialized) throw mismatch();
      this.pending.set(pending);
      let outcome: T.AssignmentOutcome;
      try {
        dispatched = true;
        outcome = await this.api.update(pending.target_person_id, body);
      } catch (error) {
        if (epoch !== this.epoch) return;
        if (this.proof(error, pending, hash)) {
          this.remove(pending);
          this.conflict.set(true);
        }
        this.clearPrivate();
        throw error;
      }
      if (epoch === this.epoch) this.accept(outcome, pending, body);
    } catch (error) {
      if (epoch === this.epoch) {
        if (!dispatched) this.storageError.set(true);
        else if (this.pending()) this.clearPrivate();
        this.fail(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private accept(outcome: T.AssignmentOutcome, pending: AssignmentPending, body?: T.AssignmentBody) {
    this.check(outcome?.current, pending.target_person_id);
    const original = outcome.original;
    if (
      original?.namespace !== C ||
      original.kind !== pending.kind ||
      original.client_uuid !== pending.uuid ||
      original.attempt_id !== pending.attempt_id ||
      original.actor_user_id !== pending.actor.user_id ||
      original.acting_person_id !== pending.actor.person_id ||
      original.target_person_id !== pending.target_person_id ||
      !Number.isSafeInteger(original.before_version) ||
      original.before_version < 0 ||
      !uuid(original.assignment?.id) ||
      !positive(original.assignment.version) ||
      original.assignment.version !== original.before_version + 1 ||
      original.assignment.person_id !== pending.target_person_id ||
      original.assignment.active !== (pending.kind === 'assign') ||
      !timestamp(original.recorded_at)
    )
      throw mismatch();
    const current = outcome.current.assignments.find((record) => record.id === original.assignment.id);
    if (
      !current ||
      current.version < original.assignment.version ||
      !same(inputScope(current.scope), inputScope(original.assignment.scope))
    )
      throw mismatch();
    if (
      body &&
      (original.before_version !== body.expected_version ||
        !same(inputScope(original.assignment.scope), body.scope) ||
        current.version !== original.assignment.version ||
        current.active !== body.active)
    )
      throw mismatch();
    this.remove(pending);
    this.original.set(structuredClone(original));
    this.control.set(outcome.current);
    this.comparison.set(null);
    this.conflict.set(false);
    this.error.set('');
  }
  async recover() {
    const pending = this.pending();
    if (this.busy() || !pending || pending.target_person_id !== this.target || !same(pending.actor, this.actor)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.clearPrivate();
    try {
      const outcome = await this.api.recover(pending.uuid, this.controller.signal);
      if (epoch === this.epoch) this.accept(outcome, pending);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    if (this.busy() || this.pending()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const current = await this.api.control(this.target, this.controller.signal);
      if (epoch === this.epoch) {
        this.check(current, this.target);
        this.comparison.set(current);
        this.conflict.set(true);
      }
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  adopt() {
    if (this.busy() || this.pending() || !this.comparison()) return;
    this.control.set(this.comparison());
    this.comparison.set(null);
    this.selected.set('');
    this.conflict.set(false);
    this.error.set('');
  }
}
