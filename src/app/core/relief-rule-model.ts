import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { askSaved } from './check-save';
import { assessmentBodyHash, canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { RULE_CONTRACT as C } from './relief-operations-api';
import type { ReliefOperationsApi } from './relief-operations-api';
import {
  operationDate,
  operationFailure,
  operationHash,
  operationUUID,
  operationVersion,
  requireOperation,
  sameOperationValue,
  verifyRuleContext,
} from './relief-operation-checks';
import type * as T from './relief-operations-types';
type Actor = T.RuleContext['actor'];
/** Matrix S S7.11: `move` saves and publishes in one command; its result reads as a publish. */
type Kind = T.RuleOriginal['kind'] | 'move';
type Transport = Pick<ReliefOperationsApi, 'programs' | 'rules' | 'saveRule' | 'publishRule' | 'revokeRule' | 'ruleOriginal'> &
  Partial<Pick<ReliefOperationsApi, 'moveRule'>>;
export interface RulePending {
  namespace: typeof C;
  environment: string;
  actor: Actor;
  kind: Kind;
  program_key: string;
  uuid: string;
  attempt_id: string;
}
const PENDING_PREFIX = 'milagros.relief.rules.pending.v2:';

/**
 * The program whose last allowance change this person could not confirm, read from the browser's backup without asking
 * the server (22 Dec 2026: the Programs list is gone, so Operations says it and links to that program's allowance, where
 * "Check if it was saved" runs). Null when there is none, or it is someone else's.
 */
export function pendingRuleProgram(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'>,
  environment: string,
  personId: string,
): string | null {
  const prefix = PENDING_PREFIX + encodeURIComponent(environment) + ':';
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k?.startsWith(prefix)) continue;
      const p = JSON.parse(storage.getItem(k) ?? 'null') as Partial<RulePending> | null;
      if (p?.actor?.person_id === personId && typeof p.program_key === 'string' && p.program_key) return p.program_key;
    }
  } catch {
    // An unreadable backup is reported where the change is made, on the program's allowance page.
  }
  return null;
}

/**
 * Reads a program's allowance and settles the one change this browser could not confirm first, whichever program that was for
 * (30 Dec 2026). With the lost move of the second program, a start and "Finish the move" asked to check the first one, whose
 * page had nothing to check. Resolves the program that still waits, or '' when nothing does.
 */
export async function settleAllowance(model: ReliefRuleModel, personId: string, key: string): Promise<string> {
  await model.initialize(personId, key);
  const other = model.pending()?.program_key;
  if (!other) return '';
  if (other !== key) await model.initialize(personId, other);
  await model.recover();
  if (other !== key) await model.initialize(personId, key);
  return model.pending()?.program_key ?? '';
}

/** Normal configuration commands only; publication and draft are separate server facts. */
export class ReliefRuleModel {
  readonly programs = signal<T.RulePrograms | null>(null);
  readonly context = signal<T.RuleContext | null>(null);
  readonly pending = signal<RulePending | null>(null);
  readonly original = signal<T.RuleOriginal | null>(null);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  /** Matrix G (24 Dec 2026): the program in the link is not there (wrong, archived or unpublished): reading again can't help. */
  readonly gone = signal(false);
  readonly locked = computed(() => this.busy() || !!this.pending() || this.conflict() || this.storageError());
  private actor: Actor | null = null;
  private personId = '';
  private programKey = '';
  private epoch = 0;
  private controller = new AbortController();
  constructor(
    private api: Transport,
    private storage: AssessmentStorage,
    readonly environment: string,
  ) {}
  private key() {
    return PENDING_PREFIX + encodeURIComponent(this.environment) + ':' + encodeURIComponent(canonicalAssessmentJSON(this.actor));
  }
  private clearPrivate() {
    this.context.set(null);
    this.programs.set(null);
    this.original.set(null);
  }
  private fail(error: unknown) {
    if (
      !this.context() &&
      error instanceof ApiError &&
      (error.code === 'RULE_PROGRAM_UNAVAILABLE' || (error.status === 404 && error.code !== 'RULE_COMMAND_UNRESOLVED'))
    )
      this.gone.set(true);
    this.error.set(
      error instanceof ApiError && error.code === 'RULE_COMMAND_UNRESOLVED'
        ? 'The original result is not yet confirmed. Keep its reference; another write remains blocked.'
        : error instanceof ApiError && error.status === 503
          ? 'Required program sources are unavailable. Refresh when they can be verified.'
          : error instanceof ApiError
            ? describeError(error)
            : operationFailure().message,
    );
    if (
      error instanceof ApiError &&
      ([401, 403].includes(error.status) || (error.status === 404 && error.code !== 'RULE_COMMAND_UNRESOLVED'))
    )
      this.clearPrivate();
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearPrivate();
    this.pending.set(null);
    this.actor = null;
    this.personId = '';
    this.programKey = '';
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.error.set('');
    this.gone.set(false);
  }
  async initialize(personId: string, programKey?: string) {
    this.destroy();
    this.personId = personId;
    this.programKey = programKey ?? '';
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      if (programKey) {
        const c = await this.api.rules(programKey, this.controller.signal);
        if (epoch !== this.epoch) return;
        verifyRuleContext(c, personId, programKey);
        this.actor = c.actor;
        this.context.set(c);
      } else {
        const p = await this.api.programs(undefined, this.controller.signal);
        if (epoch !== this.epoch) return;
        this.checkPrograms(p);
        this.actor = p.actor;
        this.programs.set(p);
      }
      this.restore();
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private checkPrograms(p: T.RulePrograms) {
    requireOperation(
      p?.contract === C &&
        operationUUID(p.actor?.user_id) &&
        p.actor.person_id === this.personId &&
        (!this.actor || sameOperationValue(p.actor, this.actor)) &&
        p.complete_page === true &&
        Array.isArray(p.items) &&
        p.items.length <= 20 &&
        new Set(p.items.map((x) => x.program.key)).size === p.items.length &&
        (p.next_cursor === null || typeof p.next_cursor === 'string') &&
        operationDate(p.server_time),
    );
    requireOperation(
      p.items.every(
        (x) => !!x.program.key && !!x.program.label && typeof x.can_open?.allowed === 'boolean' && Array.isArray(x.can_open.reasons),
      ),
    );
  }
  async next() {
    const cursor = this.programs()?.next_cursor;
    if (this.busy() || !cursor) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const page = await this.api.programs(cursor, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.checkPrograms(page);
      this.programs.set(page);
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
      const p = JSON.parse(raw) as RulePending;
      requireOperation(
        Object.keys(p).sort().join(',') === 'actor,attempt_id,environment,kind,namespace,program_key,uuid' &&
          p.namespace === C &&
          p.environment === this.environment &&
          sameOperationValue(p.actor, this.actor) &&
          ['save_draft', 'publish', 'revoke', 'move'].includes(p.kind) &&
          typeof p.program_key === 'string' &&
          !!p.program_key &&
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
    const key = this.context()?.program.key;
    if (this.busy() || this.pending() || !key) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const c = await this.api.rules(key, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyRuleContext(c, this.personId, key);
      requireOperation(sameOperationValue(c.actor, this.actor));
      this.context.set(c);
      this.conflict.set(false);
      this.original.set(null);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private expectation() {
    const h = this.context()?.head;
    return {
      expected_record_version: h?.version ?? 0,
      expected_draft_version: h?.draft?.version ?? 0,
      expected_active_revision: h?.active?.revision ?? null,
    };
  }
  /** A move needs both save and publish, so it is asked as those two. */
  private allowed(kind: 'save_draft' | 'publish' | 'revoke') {
    const c = this.context();
    return !this.locked() && !!c?.applicable_assignment && c.capabilities[kind].allowed;
  }
  async save(form: T.RuleDraftForm, recordVersion: number, draftVersion: number) {
    if (!this.allowed('save_draft')) return false;
    const expected = this.expectation();
    if (recordVersion !== expected.expected_record_version || draftVersion !== expected.expected_draft_version) {
      this.conflict.set(true);
      return false;
    }
    return this.write('save_draft', { ...expected, draft_form: structuredClone(form) });
  }
  async publish(recordVersion: number, draftVersion: number, materialHash: string) {
    const c = this.context(),
      d = c?.head?.draft;
    if (
      !this.allowed('publish') ||
      !d ||
      !d.preview.material ||
      d.preview.issues.some((x) => x.severity === 'error') ||
      !operationHash(d.preview.material_hash) ||
      !operationHash(d.form_hash)
    )
      return false;
    const expected = this.expectation();
    if (
      recordVersion !== expected.expected_record_version ||
      draftVersion !== expected.expected_draft_version ||
      materialHash !== d.preview.material_hash
    ) {
      this.conflict.set(true);
      return false;
    }
    return this.write('publish', { ...expected, reviewed_form_hash: d.form_hash, reviewed_material_hash: materialHash });
  }
  /**
   * Matrix S S7.11 (25 Dec 2026): the server moves a program in one step (POST …/rules/move), so New operation can never
   * leave it saved and not published. Known by the rule context's `draft_pending`, which an older server leaves out.
   */
  canMoveInOneStep() {
    const c = this.context();
    return !!c && 'draft_pending' in c && !!this.api.moveRule;
  }
  async move(cycleId: string) {
    const h = this.context()?.head;
    if (!this.canMoveInOneStep() || !this.allowed('save_draft') || !this.allowed('publish') || !h?.active || !h.draft || !cycleId)
      return false;
    return this.write('move', { ...this.expectation(), cycle_id: cycleId });
  }
  async revoke(reason: string, recordVersion: number) {
    const h = this.context()?.head;
    if (!this.allowed('revoke') || !h?.active || !reason.trim() || reason.length > 2000) return false;
    if (recordVersion !== h.version) {
      this.conflict.set(true);
      return false;
    }
    return this.write('revoke', { expected_record_version: h.version, expected_active_revision: h.active.revision, reason: reason.trim() });
  }
  private proof(error: unknown, p: RulePending, hash: string) {
    const r = error instanceof ApiError ? (error.details as { rejection?: T.WriteRejection })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      r?.namespace === C &&
      r.kind === p.kind &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      sameOperationValue(r.target, { program_key: p.program_key }) &&
      r.request_hash === hash &&
      r.invocation === 'rejected_no_commit' &&
      r.original_uuid === 'not_resolved_by_this_proof' &&
      r.first_dispatch_only === true
    );
  }
  private remove(p: RulePending) {
    requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
    this.storage.removeItem(this.key());
    requireOperation(this.storage.getItem(this.key()) === null);
    this.pending.set(null);
  }
  private async write(
    kind: Kind,
    fields:
      | Omit<T.SaveRuleDraft, 'contract' | 'client_uuid' | 'attempt_id'>
      | Omit<T.PublishRule, 'contract' | 'client_uuid' | 'attempt_id'>
      | Omit<T.RevokeRule, 'contract' | 'client_uuid' | 'attempt_id'>
      | Omit<T.MoveRule, 'contract' | 'client_uuid' | 'attempt_id'>,
  ) {
    const c = this.context();
    if (!c || !this.actor) return false;
    const epoch = this.epoch,
      p: RulePending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        kind,
        program_key: c.program.key,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body = { contract: C, client_uuid: p.uuid, attempt_id: p.attempt_id, ...fields };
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
      let result: T.RuleOutcome;
      try {
        dispatched = true;
        result =
          kind === 'save_draft'
            ? await this.api.saveRule(p.program_key, body as T.SaveRuleDraft)
            : kind === 'publish'
              ? await this.api.publishRule(p.program_key, body as T.PublishRule)
              : kind === 'move'
                ? await this.api.moveRule!(p.program_key, body as T.MoveRule)
                : await this.api.revokeRule(p.program_key, body as T.RevokeRule);
      } catch (error) {
        if (epoch !== this.epoch) return false;
        if (this.proof(error, p, hash)) {
          this.remove(p);
          this.conflict.set(true);
        }
        throw error;
      }
      if (epoch !== this.epoch) return false;
      this.accept(result, p, body as T.SaveRuleDraft | T.PublishRule | T.RevokeRule | T.MoveRule);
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
  private accept(result: T.RuleOutcome, p: RulePending, before?: T.SaveRuleDraft | T.PublishRule | T.RevokeRule | T.MoveRule) {
    verifyRuleContext(result?.current, this.personId, p.program_key);
    requireOperation(sameOperationValue(result.current.actor, this.actor));
    const r = result.original,
      h = result.current.head,
      prior = this.context()?.head;
    // A move's result reads as a publish: two record versions on (save and publish), or none when it was there already.
    const moved = p.kind === 'move';
    requireOperation(
      r?.namespace === C &&
        r.kind === (moved ? 'publish' : p.kind) &&
        r.client_uuid === p.uuid &&
        r.attempt_id === p.attempt_id &&
        r.actor_user_id === p.actor.user_id &&
        r.acting_person_id === p.actor.person_id &&
        r.program_key === p.program_key &&
        operationUUID(r.record_id) &&
        operationVersion(r.before_version, true) &&
        (moved
          ? r.record_version === r.before_version + 2 || r.record_version === r.before_version
          : r.record_version === r.before_version + 1) &&
        operationDate(r.recorded_at) &&
        !!h &&
        h.id === r.record_id &&
        h.version >= r.record_version,
    );
    if (before !== undefined) requireOperation(r.before_version === before.expected_record_version && h.version === r.record_version);
    if (r.kind === 'save_draft') {
      requireOperation(operationUUID(r.draft_id) && operationVersion(r.draft_version));
      if (before !== undefined) requireOperation(h.draft?.id === r.draft_id && h.draft.version === r.draft_version);
    }
    if (r.kind === 'publish') {
      requireOperation(operationUUID(r.publication_id) && operationVersion(r.publication_revision) && operationHash(r.material_hash));
      if (before !== undefined)
        requireOperation(
          h.active?.id === r.publication_id && h.active.revision === r.publication_revision && h.active.material_hash === r.material_hash,
        );
    }
    if (r.kind === 'revoke') {
      requireOperation(operationUUID(r.publication_id) && operationVersion(r.publication_revision));
      if (before !== undefined)
        requireOperation(
          h.active === null &&
            h.last_revocation?.publication_id === r.publication_id &&
            h.last_revocation.revision === r.publication_revision,
        );
    }
    if (before && 'draft_form' in before)
      requireOperation(
        r.draft_version === before.expected_draft_version + 1 &&
          sameOperationValue(h.draft?.form, before.draft_form) &&
          sameOperationValue(h.active, prior?.active ?? null) &&
          h.publication_sequence === (prior?.publication_sequence ?? 0),
      );
    if (before && 'reviewed_material_hash' in before)
      requireOperation(
        r.material_hash === before.reviewed_material_hash &&
          r.publication_revision === (prior?.publication_sequence ?? 0) + 1 &&
          h.publication_sequence === r.publication_revision &&
          sameOperationValue(h.active?.material, prior?.draft?.preview.material) &&
          sameOperationValue(h.draft, prior?.draft),
      );
    if (before && 'cycle_id' in before)
      requireOperation(h.active?.material.cycle_id === before.cycle_id && h.draft?.form.cycle_id === before.cycle_id);
    if (before && 'reason' in before)
      requireOperation(
        r.publication_id === prior?.active?.id &&
          r.publication_revision === before.expected_active_revision &&
          h.publication_sequence === prior?.publication_sequence &&
          sameOperationValue(h.draft, prior?.draft),
      );
    this.remove(p);
    this.original.set(structuredClone(r));
    this.context.set(result.current);
    this.conflict.set(false);
    this.error.set('');
  }
  /**
   * "Check if it was saved": true when it was. One that never reached the server is let go once the allowance was read again
   * (30 Dec 2026): before, it locked every program's allowance in this tab, and a new operation could not be started.
   */
  async recover(): Promise<boolean> {
    const p = this.pending();
    if (this.busy() || !p || !sameOperationValue(p.actor, this.actor) || p.program_key !== this.programKey) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const answer = await askSaved(
        'RULE_COMMAND_UNRESOLVED',
        () => this.api.ruleOriginal(p.uuid, this.controller.signal),
        () => this.api.rules(p.program_key, this.controller.signal),
      );
      if (epoch !== this.epoch) return false;
      if (answer.saved !== null) {
        this.accept(answer.saved, p);
        return true;
      }
      verifyRuleContext(answer.now, this.personId, p.program_key);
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
