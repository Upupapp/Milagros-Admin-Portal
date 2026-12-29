import { NEEDS_PROGRAM, needsProgram } from './relief-needs-program';
import { isRefused } from './refused-read';
import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { askSaved } from './check-save';
import { assessmentBodyHash, canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { DECISION_CONTRACT as C } from './relief-coverage-api';
import type { ReliefCoverageApi } from './relief-coverage-api';
import {
  operationDate,
  operationFailure,
  operationUUID,
  operationVersion,
  requireOperation,
  sameOperationValue,
} from './relief-operation-checks';
import { exactDecimalEquivalent, exactDecimalValid } from './relief-stock-api';
import { verifyDecisionDetail } from './relief-coverage-checks';
import { readCoveragePending, readDecisionPending, readMappingPending, reliefBPendingKey } from './relief-b-pending';
import type { BActor, CoveragePending, DecisionPending } from './relief-b-pending';
import type * as T from './relief-coverage-types';
import type { DecisionDetailR2, DecisionOutcomeR2 } from './relief-coverage-extension';
/**
 * A request is decided while Under review with no decision yet, and, after the family appeals a decline (relief plan
 * 4.8, D7), while its appeal is under review.
 */
export function decisionOpen(c: { intake: { stage: string }; manual_decision: { kind: string } | null }) {
  return (
    (c.intake.stage === 'under_review' && !c.manual_decision) ||
    (c.intake.stage === 'appeal_under_review' && c.manual_decision?.kind === 'decline')
  );
}
type Keys = 'contract' | 'client_uuid' | 'attempt_id';
export type ApproveFields = Omit<Extract<T.Decide, { decision: 'approve' }>, Keys>;
export type DeclineFields = Omit<Extract<T.Decide, { decision: 'decline' }>, Keys>;
type Fields = ApproveFields | DeclineFields;
type Transport = Pick<ReliefCoverageApi, 'decision' | 'decide' | 'decisionOriginal'>;
const validText = (v: unknown, max = 2000): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const optionalText = (v: unknown, max = 2000) => v === null || validText(v, max);
/** The staff note on a relief decision: the server takes up to 4,000 characters (relief-coverage `Decide`, 24 Dec 2026). */
export const RELIEF_NOTE_MAX = 4000;
/** A result as the reviewer reads it, the ordinary one or the one for a make-up pack. */
const asRead = (e: DecisionDetailR2['make_up_evaluation']) =>
  e ? { ...e, binding: !!e.binding, evaluated_at: null, valid_until: null } : null;
/**
 * The parts of a decision basis the reviewer reads, named as the page names them. Left out: the evaluation binding (only
 * whether there is one), its validity window and the read times. The server renews those about once a minute, and a
 * renewal alone changes nothing the reviewer saw (Final-QA F-3).
 */
const BASIS: [string, (c: DecisionDetailR2) => unknown][] = [
  ['the request', (c) => c.intake],
  ['the relief operation', (c) => c.operation],
  ['your decision assignment', (c) => [c.actor, c.applicable_assignment]],
  ['the recipient identity check', (c) => ({ ...c.identity, checked_at: null })],
  ['the shared coverage', (c) => c.coverage],
  ['the assessment mapping or published allowance', (c) => c.mapping],
  ['the eligibility result', (c) => [asRead(c.evaluation), asRead(c.make_up_evaluation)]],
  ['a recorded decision', (c) => c.manual_decision],
  ['what you may decide', (c) => c.capabilities],
];
/** What changed between the basis a reviewer saw and a later one; empty when only the time-bound binding renewed. */
export function decisionBasisChanges(before: DecisionDetailR2, after: DecisionDetailR2) {
  return BASIS.filter(([, part]) => !sameOperationValue(part(before), part(after))).map(([label]) => label);
}
/** A stamp that is equal for two reads of the same basis. */
export function decisionBasis(c: DecisionDetailR2) {
  return canonicalAssessmentJSON(BASIS.map(([, part]) => part(c)));
}
/** Explicit assigned decision only. Approval claims coverage but never reserves or issues stock. */
export class ReliefDecisionModel {
  readonly context = signal<DecisionDetailR2 | null>(null);
  readonly original = signal<T.DecisionOriginal | null>(null);
  readonly pending = signal<DecisionPending | null>(null);
  readonly blockingCoverage = signal<CoveragePending | null>(null);
  readonly blockingMapping = signal<import('./relief-operation-model').OperationPending | null>(null);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  /** The request has no program yet, so this step cannot open: the page points back to step 2. */
  readonly needsProgram = signal(false);
  /** The code of a read the server refused because of the person's access; '' otherwise. Trying again can't help then. */
  readonly refused = signal('');
  readonly locked = computed(
    () =>
      this.busy() || this.conflict() || this.storageError() || !!this.pending() || !!this.blockingCoverage() || !!this.blockingMapping(),
  );
  private actor: BActor | null = null;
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
    return reliefBPendingKey('decision', this.environment, this.actor!);
  }
  private fail(error: unknown) {
    this.needsProgram.set(needsProgram(error));
    this.refused.set(error instanceof ApiError && isRefused(error) ? error.code : '');
    this.error.set(
      error instanceof ApiError && error.code === 'DECISION_COMMAND_UNRESOLVED'
        ? 'The original decision result is not yet confirmed. Keep its reference; another decision remains blocked.'
        : error instanceof ApiError && error.code === 'DECISION_BINDING_CHANGED'
          ? // Edge matrix I32 (24 Dec 2026): name the card's real button.
            'This request changed while your decision was being sent, so nothing was recorded. Press Load the latest details, check them, then record the decision again.'
          : needsProgram(error)
            ? NEEDS_PROGRAM
            : error instanceof ApiError && error.status === 503
              ? 'Required decision evidence is unavailable. No eligibility or approval is inferred.'
              : error instanceof ApiError
                ? describeError(error)
                : operationFailure().message,
    );
    if (
      error instanceof ApiError &&
      ([401, 403].includes(error.status) || (error.status === 404 && error.code !== 'DECISION_COMMAND_UNRESOLVED'))
    ) {
      this.context.set(null);
      this.original.set(null);
    }
    if (error instanceof ApiError && error.status === 409) this.conflict.set(true);
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.original.set(null);
    this.pending.set(null);
    this.blockingCoverage.set(null);
    this.blockingMapping.set(null);
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.error.set('');
    this.actor = null;
    this.personId = '';
    this.id = '';
  }
  private checkOther() {
    if (!this.actor) return;
    try {
      const mapping = readMappingPending(this.storage, this.environment, this.actor);
      this.blockingMapping.set(mapping?.intake_id === this.id ? mapping : null);
      const p = readCoveragePending(this.storage, this.environment, this.actor);
      this.blockingCoverage.set(p?.intake_id === this.id ? p : null);
    } catch (error) {
      this.storageError.set(true);
      this.fail(error);
    }
  }
  async initialize(personId: string, id: string) {
    this.destroy();
    this.personId = personId;
    this.id = id;
    if (!operationUUID(id)) {
      this.error.set('The request reference is invalid.');
      return;
    }
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.decision(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyDecisionDetail(c, personId, id);
      this.actor = c.actor;
      this.context.set(c);
      try {
        this.pending.set(readDecisionPending(this.storage, this.environment, c.actor));
        this.checkOther();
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
  async refresh() {
    if (this.busy() || this.pending() || !this.actor) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const c = await this.api.decision(this.id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyDecisionDetail(c, this.personId, this.id);
      requireOperation(sameOperationValue(c.actor, this.actor));
      this.context.set(c);
      this.original.set(null);
      this.conflict.set(false);
      this.checkOther();
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async decide(kind: DecisionPending['kind'], fields: Fields) {
    this.checkOther();
    const c = this.context(),
      m = c?.mapping,
      // Relief plan 4.6: a make-up pack goes by its own result. The ordinary one says no, or there was nothing to make up.
      makeUp = fields.decision === 'approve' && !!fields.make_up,
      result = (d: DecisionDetailR2) => (makeUp ? d.make_up_evaluation : d.evaluation) ?? null;
    if (this.locked() || !this.actor) return false;
    if (!c || !m || !c.applicable_assignment || !decisionOpen(c) || !(makeUp || c.capabilities[kind].allowed) || fields.decision !== kind)
      return this.notSent();
    const expected =
      fields.expected_intake_version === c.intake.version &&
      fields.expected_operation_version === c.operation.version &&
      fields.expected_mapping_version === m.version &&
      fields.expected_publication_id === m.publication.id &&
      fields.expected_rule_revision === m.publication.revision &&
      fields.expected_material_hash === m.publication.material_hash &&
      fields.expected_identity_fingerprint === c.identity.fingerprint &&
      fields.expected_coverage_generation === c.coverage.generation &&
      fields.expected_scope_version === c.coverage.scope.version;
    if (!expected) {
      this.conflict.set(true);
      this.error.set('The displayed decision no longer matches these sources. Refresh and review.');
      return false;
    }
    if (!optionalText(fields.note, RELIEF_NOTE_MAX) || !optionalText(fields.supporting_reference) || !optionalText(fields.citizen_reason))
      return this.notSent();
    if (fields.decision === 'approve') {
      const line = fields.lines?.[0],
        e = result(c);
      if (
        fields.lines.length !== 1 ||
        !line ||
        !e ||
        e.status !== 'eligible' ||
        !e.binding ||
        fields.evaluation_binding !== e.binding ||
        c.identity.status !== 'current' ||
        c.coverage.status !== 'current' ||
        c.coverage.gaps.length ||
        line.item_id !== m.line.item.id ||
        !sameOperationValue(line.unit, m.line.item.unit) ||
        !exactDecimalValid(line.quantity, line.unit.precision) ||
        !exactDecimalEquivalent(line.quantity, m.line.quantity, line.unit.precision)
      )
        return this.notSent();
    } else if (
      fields.lines.length !== 0 ||
      !validText(fields.citizen_reason) ||
      (fields.evaluation_binding !== null && fields.evaluation_binding !== c.evaluation?.binding)
    )
      return this.notSent();
    // F-3: the server renews the evaluation binding about once a minute, so a human-paced review always outlives the one
    // it was shown. Read the basis again just before sending. If only the binding renewed, send with the current binding;
    // if anything the reviewer saw changed, send nothing and hand the current basis back (the editor keeps the entries and
    // names what changed). The server still rechecks everything atomically.
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      for (let attempt = 0; ; attempt++) {
        const fresh = await this.api.decision(this.id, this.controller.signal);
        if (epoch !== this.epoch) return false;
        verifyDecisionDetail(fresh, this.personId, this.id);
        requireOperation(sameOperationValue(fresh.actor, this.actor));
        this.context.set(fresh);
        this.checkOther();
        // QA follow-up: a decision recorded in another session closes this form; say so instead of swapping it silently.
        if (!decisionOpen(fresh)) {
          this.error.set(
            fresh.manual_decision
              ? 'This request was decided elsewhere while you were reviewing; nothing you entered was sent. The recorded decision is shown below.'
              : 'This request left Under review while you were reviewing; nothing you entered was sent.',
          );
          return false;
        }
        if (decisionBasisChanges(c, fresh).length || this.storageError() || this.blockingCoverage() || this.blockingMapping()) return false;
        const binding =
          fields.decision === 'approve'
            ? result(fresh)!.binding!
            : fields.evaluation_binding === null
              ? null
              : (fresh.evaluation?.binding ?? null);
        const sent = await this.send(kind, { ...fields, evaluation_binding: binding } as Fields, epoch, attempt === 0);
        if (sent !== 'renew') return sent;
      }
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Never a button that does nothing: until 26 Dec 2026 "Send for second approval" sent nothing and said nothing. */
  private notSent() {
    this.error.set('Nothing was sent, because something here has changed or is missing. Refresh the page and look again.');
    return false;
  }
  /** One dispatch. `'renew'` means the server proved it recorded nothing because the binding renewed while this was in flight. */
  private async send(kind: DecisionPending['kind'], fields: Fields, epoch: number, mayRenew: boolean): Promise<boolean | 'renew'> {
    const p: DecisionPending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor!),
        kind,
        intake_id: this.id,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body = { ...fields, contract: C, client_uuid: p.uuid, attempt_id: p.attempt_id } as T.Decide;
    let dispatched = false;
    try {
      const hash = await assessmentBodyHash(body);
      if (epoch !== this.epoch) return false;
      const raw = JSON.stringify(p);
      this.storage.setItem(this.key(), raw);
      requireOperation(this.storage.getItem(this.key()) === raw);
      this.pending.set(p);
      let result: DecisionOutcomeR2;
      try {
        dispatched = true;
        result = await this.api.decide(this.id, body);
      } catch (error) {
        if (epoch !== this.epoch) return false;
        if (this.proof(error, p, hash)) {
          this.remove(p);
          if (mayRenew && error instanceof ApiError && error.code === 'DECISION_BINDING_CHANGED') return 'renew';
          this.conflict.set(true);
        }
        throw error;
      }
      if (epoch !== this.epoch) return false;
      this.accept(result, p, fields);
      return true;
    } catch (error) {
      if (epoch === this.epoch) {
        if (!dispatched) this.storageError.set(true);
        this.fail(error);
      }
      return false;
    }
  }
  private proof(error: unknown, p: DecisionPending, hash: string) {
    const r = error instanceof ApiError ? (error.details as { rejection?: T.B1Rejection })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      r?.namespace === C &&
      r.kind === p.kind &&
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
  private remove(p: DecisionPending) {
    requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
    this.storage.removeItem(this.key());
    requireOperation(this.storage.getItem(this.key()) === null);
    this.pending.set(null);
  }
  private accept(result: DecisionOutcomeR2, p: DecisionPending, before?: Fields) {
    verifyDecisionDetail(result?.current, this.personId, p.intake_id);
    requireOperation(sameOperationValue(result.current.actor, this.actor));
    const r = result.original,
      c = result.current,
      d = c.manual_decision;
    requireOperation(
      r?.namespace === C &&
        r.kind === p.kind &&
        r.client_uuid === p.uuid &&
        r.attempt_id === p.attempt_id &&
        r.actor_user_id === p.actor.user_id &&
        r.acting_person_id === p.actor.person_id &&
        r.intake_id === p.intake_id &&
        operationVersion(r.before_intake_version) &&
        r.intake_version === r.before_intake_version + 1 &&
        operationVersion(r.before_operation_version) &&
        r.operation_version === r.before_operation_version + 1 &&
        operationUUID(r.decision_id) &&
        operationVersion(r.decision_version) &&
        operationDate(r.recorded_at) &&
        c.intake.version >= r.intake_version &&
        c.operation.version >= r.operation_version,
    );
    if (p.kind === 'approve') requireOperation(operationUUID(r.claim_id) && operationVersion(r.claim_version));
    else requireOperation(r.claim_id === null && r.claim_version === null);
    // Today's decision is compared only right after saving. Checked later, it can be another one: the make-up pack was refused,
    // or the decline was appealed. Before 30 Dec 2026 that check failed every time, and no other family could be decided.
    if (before) {
      requireOperation(
        !!d && d.id === r.decision_id && d.version === r.decision_version && d.kind === p.kind && sameOperationValue(d.actor, p.actor),
      );
      requireOperation(
        p.kind === 'approve' ? d.claim?.id === r.claim_id && d.claim?.version === r.claim_version : d.claim === null && d.line === null,
      );
      requireOperation(
        r.before_intake_version === before.expected_intake_version &&
          r.before_operation_version === before.expected_operation_version &&
          c.intake.version === r.intake_version &&
          c.operation.version === r.operation_version &&
          c.intake.stage ===
            (p.kind === 'approve' ? ('make_up' in before && before.make_up ? 'make_up_pending' : 'approved') : 'declined') &&
          d.mapping_version === before.expected_mapping_version &&
          d.publication.id === before.expected_publication_id &&
          d.publication.revision === before.expected_rule_revision &&
          d.publication.material_hash === before.expected_material_hash &&
          d.identity_fingerprint === before.expected_identity_fingerprint &&
          d.coverage_generation === before.expected_coverage_generation &&
          d.citizen_reason === before.citizen_reason &&
          d.note === before.note &&
          d.supporting_reference === before.supporting_reference,
      );
      if (before.decision === 'approve')
        requireOperation(
          !!d.line &&
            d.line.item_id === before.lines[0].item_id &&
            sameOperationValue(d.line.unit, before.lines[0].unit) &&
            exactDecimalEquivalent(d.line.quantity, before.lines[0].quantity, d.line.unit.precision),
        );
    }
    this.remove(p);
    this.context.set(c);
    this.original.set(structuredClone(r));
    this.conflict.set(false);
    this.error.set('');
    this.checkOther();
  }
  /**
   * "Check if it was saved": true when it was. A decision that never reached the server stayed unconfirmed for good and
   * locked every next request in this tab (30 Dec 2026; handing out got this on 25 Dec). One the server doesn't know is let
   * go once the request was read again. If it still comes in late, nothing is decided twice: it carries the versions it was
   * made on, and the server refuses it once another decision is saved.
   */
  async recover(): Promise<boolean> {
    const p = this.pending();
    if (this.busy() || !p || p.intake_id !== this.id || !sameOperationValue(p.actor, this.actor)) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const answer = await askSaved(
        'DECISION_COMMAND_UNRESOLVED',
        () => this.api.decisionOriginal(p.uuid, this.controller.signal),
        () => this.api.decision(p.intake_id, this.controller.signal),
      );
      if (epoch !== this.epoch) return false;
      if (answer.saved !== null) {
        this.accept(answer.saved, p);
        return true;
      }
      verifyDecisionDetail(answer.now, this.personId, this.id);
      requireOperation(sameOperationValue(answer.now.actor, this.actor));
      this.remove(p);
      this.context.set(answer.now);
      this.original.set(null);
      this.conflict.set(false);
      this.checkOther();
      this.error.set(
        decisionOpen(answer.now)
          ? 'It was not saved. You can do it again.'
          : answer.now.manual_decision
            ? 'This request was decided meanwhile, so your decision was not saved. The saved one is shown in step 4.'
            : 'This request no longer waits for a decision, so yours was not saved.',
      );
      return false;
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
