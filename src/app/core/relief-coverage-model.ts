import { NEEDS_PROGRAM, needsProgram } from './relief-needs-program';
import { isRefused } from './refused-read';
import { coverageHasKnownRecords } from './relief-coverage-records';
import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { askSaved } from './check-save';
import { assessmentBodyHash } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { COVERAGE_CONTRACT as C } from './relief-coverage-api';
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
import { coverageOpenStage, noneOfItem, verifyCoverageContext, verifyEntryPage, verifySourcePage } from './relief-coverage-checks';
import { readCoveragePending, readDecisionPending, readMappingPending, reliefBPendingKey } from './relief-b-pending';
import type { BActor, CoveragePending, DecisionPending } from './relief-b-pending';
import type * as T from './relief-coverage-types';
import type { AddCoverageEntryR2, CorrectCoverageEntryR2 } from './relief-coverage-extension';
import type { CoverageContextR3, CoverageOutcomeR3 } from './relief-coverage-read-types';
type Keys = 'contract' | 'client_uuid' | 'attempt_id';
type Kind = CoveragePending['kind'];
type Fields = Omit<AddCoverageEntryR2, Keys> | Omit<CorrectCoverageEntryR2, Keys> | Omit<T.ReviewCoverage, Keys>;
type Transport = Pick<ReliefCoverageApi, 'context' | 'sources' | 'entries' | 'add' | 'correct' | 'review' | 'original'>;
const validText = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 2000;
const refs = (rows: T.SourceRef[]) => [...rows].sort((a, b) => (a.source_id < b.source_id ? -1 : a.source_id > b.source_id ? 1 : 0));
/** Scoped historical evidence and review, never an entitlement or stock engine. */
export class ReliefCoverageModel {
  readonly context = signal<CoverageContextR3 | null>(null);
  readonly sources = signal<T.CoverageSource[]>([]);
  readonly entries = signal<T.CoverageEntry[]>([]);
  readonly pending = signal<CoveragePending | null>(null);
  readonly blockingDecision = signal<DecisionPending | null>(null);
  readonly blockingMapping = signal<import('./relief-operation-model').OperationPending | null>(null);
  readonly original = signal<CoverageOutcomeR3['original'] | null>(null);
  readonly sourceCursor = signal<string | null>(null);
  readonly entryCursor = signal<string | null>(null);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  /** The request has no program yet, so this step cannot open: the page points back to step 2. */
  readonly needsProgram = signal(false);
  /** The code of a read the server refused because of the person's access; '' otherwise. Trying again can't help then. */
  readonly refused = signal('');
  readonly sourcesComplete = computed(
    () => !!this.context() && this.sourceCursor() === null && this.sources().length === this.context()!.source_count,
  );
  readonly entriesComplete = computed(
    () => !!this.context() && this.entryCursor() === null && this.entries().length === this.context()!.entry_count,
  );
  readonly locked = computed(
    () =>
      this.busy() || this.conflict() || this.storageError() || !!this.pending() || !!this.blockingDecision() || !!this.blockingMapping(),
  );
  private actor: BActor | null = null;
  private personId = '';
  private id = '';
  private epoch = 0;
  private controller = new AbortController();
  private sourceSeen = new Set<string>();
  private entrySeen = new Set<string>();
  constructor(
    private api: Transport,
    private storage: AssessmentStorage,
    readonly environment: string,
  ) {}
  private key() {
    return reliefBPendingKey('coverage', this.environment, this.actor!);
  }
  private clearPrivate() {
    this.context.set(null);
    this.sources.set([]);
    this.entries.set([]);
    this.original.set(null);
    this.sourceCursor.set(null);
    this.entryCursor.set(null);
  }
  /** `sent`: it was a save that went out, so a 503 leaves open whether it arrived. */
  private fail(error: unknown, sent = false) {
    this.needsProgram.set(needsProgram(error));
    this.refused.set(error instanceof ApiError && isRefused(error) ? error.code : '');
    this.error.set(
      error instanceof ApiError && (error.code === 'COVERAGE_COMMAND_UNRESOLVED' || (sent && error.status === 503))
        ? 'We don’t know yet whether your last answer was saved. Check that first; nothing else can be saved here until then.'
        : needsProgram(error)
          ? NEEDS_PROGRAM
          : error instanceof ApiError && error.status === 503
            ? 'What this family received before couldn’t be read just now, so this page can’t say that there was none. Try again in a moment.'
            : error instanceof ApiError
              ? describeError(error)
              : operationFailure().message,
    );
    if (
      error instanceof ApiError &&
      ([401, 403].includes(error.status) || (error.status === 404 && error.code !== 'COVERAGE_COMMAND_UNRESOLVED'))
    )
      this.clearPrivate();
    if (error instanceof ApiError && error.status === 409) this.conflict.set(true);
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearPrivate();
    this.pending.set(null);
    this.blockingDecision.set(null);
    this.blockingMapping.set(null);
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.error.set('');
    this.sourceSeen.clear();
    this.entrySeen.clear();
    this.actor = null;
    this.personId = '';
    this.id = '';
  }
  private apply(c: CoverageContextR3) {
    this.context.set(c);
    this.sources.set(c.sources.items);
    this.entries.set(c.entries.items);
    this.sourceCursor.set(c.sources.next_cursor);
    this.entryCursor.set(c.entries.next_cursor);
    this.sourceSeen.clear();
    this.entrySeen.clear();
  }
  private checkOther() {
    if (!this.actor) return;
    try {
      const mapping = readMappingPending(this.storage, this.environment, this.actor);
      this.blockingMapping.set(mapping?.intake_id === this.id ? mapping : null);
      const p = readDecisionPending(this.storage, this.environment, this.actor);
      this.blockingDecision.set(p?.intake_id === this.id ? p : null);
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
      const c = await this.api.context(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyCoverageContext(c, personId, id);
      this.actor = c.actor;
      this.apply(c);
      try {
        this.pending.set(readCoveragePending(this.storage, this.environment, c.actor));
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
      const c = await this.api.context(this.id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyCoverageContext(c, this.personId, this.id);
      requireOperation(sameOperationValue(c.actor, this.actor));
      this.apply(c);
      this.conflict.set(false);
      this.checkOther();
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async nextSources() {
    const c = this.context(),
      cursor = this.sourceCursor();
    // Reading further waits only for this request's own unconfirmed save, not for another request's (26 Dec 2026).
    if (this.busy() || this.pending()?.intake_id === this.id || this.conflict() || !c || !cursor) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      requireOperation(!this.sourceSeen.has(cursor));
      const p = await this.api.sources(this.id, cursor, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifySourcePage(p);
      requireOperation(
        this.context() === c &&
          p.next_cursor !== cursor &&
          !this.sourceSeen.has(p.next_cursor ?? '') &&
          p.items.every((x) => !this.sources().some((old) => old.source_id === x.source_id)) &&
          this.sources().length + p.items.length <= c.source_count,
      );
      const rows = [...this.sources(), ...p.items];
      requireOperation(p.next_cursor !== null || rows.length === c.source_count);
      this.sourceSeen.add(cursor);
      this.sources.set(rows);
      this.sourceCursor.set(p.next_cursor);
    } catch (error) {
      if (epoch === this.epoch) {
        if (error instanceof ApiError && error.code === 'RELIEF_OPERATION_UNVERIFIED') this.conflict.set(true);
        this.fail(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async nextEntries() {
    const c = this.context(),
      cursor = this.entryCursor();
    if (this.busy() || this.pending()?.intake_id === this.id || this.conflict() || !c || !cursor) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      requireOperation(!this.entrySeen.has(cursor));
      const p = await this.api.entries(this.id, cursor, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyEntryPage(p);
      requireOperation(
        this.context() === c &&
          p.next_cursor !== cursor &&
          !this.entrySeen.has(p.next_cursor ?? '') &&
          p.items.every((x) => !this.entries().some((old) => old.id === x.id)) &&
          this.entries().length + p.items.length <= c.entry_count,
      );
      const rows = [...this.entries(), ...p.items];
      requireOperation(p.next_cursor !== null || rows.length === c.entry_count);
      this.entrySeen.add(cursor);
      this.entries.set(rows);
      this.entryCursor.set(p.next_cursor);
    } catch (error) {
      if (epoch === this.epoch) {
        if (error instanceof ApiError && error.code === 'RELIEF_OPERATION_UNVERIFIED') this.conflict.set(true);
        this.fail(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private allowed(kind: Kind) {
    this.checkOther();
    const c = this.context();
    return !this.locked() && !!c?.applicable_assignment && coverageOpenStage(c.intake_stage) && c.capabilities[kind].allowed;
  }
  private expected(f: Fields, c: CoverageContextR3) {
    const valid =
      f.expected_intake_version === c.intake_version &&
      f.expected_operation_version === c.operation_version &&
      f.scope_id === c.scope.id &&
      f.expected_scope_version === c.scope.version &&
      f.expected_identity_fingerprint === c.scope.target.identity_fingerprint &&
      f.expected_generation === c.generation;
    if (!valid) {
      this.conflict.set(true);
      this.error.set('The displayed register no longer matches these fields. Refresh and review.');
    }
    return valid;
  }
  private provenance(p: T.Provenance) {
    const source = this.sources().find((x) => x.source_id === p.source.source_id && x.source_version === p.source.source_version);
    return (
      !!source &&
      source.status !== 'unavailable' &&
      validText(p.reference) &&
      operationDate(p.effective_at) &&
      Date.parse(p.effective_at) >= Date.parse(source.interval.starts_at) &&
      Date.parse(p.effective_at) <= Date.parse(source.interval.ends_at)
    );
  }
  private fact(f: AddCoverageEntryR2['fact'], c: CoverageContextR3) {
    return (
      this.sources().some(
        (s) => s.source_id === f.source.source_id && s.source_version === f.source.source_version && s.kind !== 'authoritative_system',
      ) &&
      this.provenance({ source: f.source, reference: f.reference, effective_at: f.effective_at }) &&
      validText(f.external_record_key) &&
      sameOperationValue(f.unit, c.scope.item.unit) &&
      exactDecimalValid(f.quantity, f.unit.precision, noneOfItem(c, this.sources(), f.external_record_key)) &&
      ['issued', 'received'].includes(f.stage) &&
      operationDate(f.occurred_at) &&
      (f.assistance_key === null || this.entries().some((e) => e.state === 'current' && e.assistance_key === f.assistance_key))
    );
  }
  async add(fields: Omit<AddCoverageEntryR2, Keys>) {
    const c = this.context();
    if (!this.allowed('add_entry') || !c || !this.expected(fields, c) || !this.fact(fields.fact, c)) return false;
    return this.write('add_entry', fields, null);
  }
  async correct(entryId: string, fields: Omit<CorrectCoverageEntryR2, Keys>) {
    const c = this.context(),
      e = this.entries().find((x) => x.id === entryId),
      source = e ? this.sources().find((x) => x.source_id === e.provenance.source.source_id) : null;
    if (
      !this.allowed('correct_entry') ||
      !c ||
      !e ||
      e.state !== 'current' ||
      !source ||
      source.kind === 'authoritative_system' ||
      e.version !== fields.expected_entry_version ||
      !validText(fields.reason) ||
      !this.expected(fields, c)
    )
      return false;
    if (fields.correction.kind === 'replace' ? !this.fact(fields.correction.fact, c) : !this.provenance(fields.correction.provenance))
      return false;
    return this.write('correct_entry', fields, entryId);
  }
  async review(fields: Omit<T.ReviewCoverage, Keys>) {
    const c = this.context();
    if (
      !this.allowed('review') ||
      !c ||
      !this.expected(fields, c) ||
      !this.sourcesComplete() ||
      !this.entriesComplete() ||
      c.gaps.some((g) => g.resolution !== 'review_source') ||
      this.sources().some((s) => s.status === 'unavailable') ||
      fields.expected_source_inventory_hash !== c.source_inventory_hash ||
      !validText(fields.reference) ||
      !['confirmed_no_records', 'reconciled_records'].includes(fields.result) ||
      (fields.result === 'confirmed_no_records' && coverageHasKnownRecords(this.entries(), this.sources()))
    )
      return false;
    const expected = this.sources().map((s) => ({ source_id: s.source_id, source_version: s.source_version }));
    if (!sameOperationValue(refs(fields.reviewed_sources), refs(expected))) return false;
    return this.write('review', fields, null);
  }
  private proof(error: unknown, p: CoveragePending, hash: string) {
    const r = error instanceof ApiError ? (error.details as { rejection?: T.B1Rejection })?.rejection : null,
      target = { intake_id: p.intake_id, scope_id: p.scope_id, ...(p.kind === 'correct_entry' ? { entry_id: p.entry_id } : {}) };
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      r?.namespace === C &&
      r.kind === p.kind &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      sameOperationValue(r.target, target) &&
      r.request_hash === hash &&
      r.invocation === 'rejected_no_commit' &&
      r.original_uuid === 'not_resolved_by_this_proof' &&
      r.first_dispatch_only === true
    );
  }
  private remove(p: CoveragePending) {
    requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
    this.storage.removeItem(this.key());
    requireOperation(this.storage.getItem(this.key()) === null);
    this.pending.set(null);
  }
  private async write(kind: Kind, fields: Fields, entryId: string | null) {
    const c = this.context();
    if (!c || !this.actor) return false;
    const epoch = this.epoch,
      p: CoveragePending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        kind,
        intake_id: this.id,
        scope_id: c.scope.id,
        entry_id: entryId,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body = { ...fields, contract: C, client_uuid: p.uuid, attempt_id: p.attempt_id };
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
      let result: CoverageOutcomeR3;
      try {
        dispatched = true;
        result =
          kind === 'add_entry'
            ? await this.api.add(this.id, body as AddCoverageEntryR2)
            : kind === 'correct_entry'
              ? await this.api.correct(this.id, entryId!, body as CorrectCoverageEntryR2)
              : await this.api.review(this.id, body as T.ReviewCoverage);
      } catch (error) {
        if (epoch !== this.epoch) return false;
        if (this.proof(error, p, hash)) {
          this.remove(p);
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
        this.fail(error, dispatched);
      }
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private accept(result: CoverageOutcomeR3, p: CoveragePending, before?: Fields) {
    verifyCoverageContext(result?.current, this.personId, p.intake_id);
    requireOperation(sameOperationValue(result.current.actor, this.actor));
    const r = result.original,
      c = result.current;
    requireOperation(
      r?.namespace === C &&
        r.kind === p.kind &&
        r.client_uuid === p.uuid &&
        r.attempt_id === p.attempt_id &&
        r.actor_user_id === p.actor.user_id &&
        r.acting_person_id === p.actor.person_id &&
        r.intake_id === p.intake_id &&
        r.scope_id === p.scope_id &&
        operationVersion(r.scope_version) &&
        r.target_entry_id === p.entry_id &&
        typeof r.before_generation === 'string' &&
        !!r.before_generation &&
        typeof r.generation === 'string' &&
        !!r.generation &&
        r.generation !== r.before_generation &&
        operationVersion(r.before_operation_version) &&
        r.operation_version === r.before_operation_version + 1 &&
        c.operation_version >= r.operation_version &&
        operationDate(r.recorded_at),
    );
    if (p.kind === 'review')
      requireOperation(r.entry_id === null && r.entry_version === null && operationUUID(r.review_id) && operationVersion(r.review_version));
    else
      requireOperation(
        operationUUID(r.entry_id) &&
          operationVersion(r.entry_version) &&
          r.review_id === null &&
          r.review_version === null &&
          (p.kind !== 'correct_entry' || r.entry_id !== p.entry_id),
      );
    if (before) {
      requireOperation(
        r.before_generation === before.expected_generation &&
          r.before_operation_version === before.expected_operation_version &&
          r.scope_version === before.expected_scope_version &&
          c.scope.id === before.scope_id &&
          c.intake_version === before.expected_intake_version &&
          c.operation_version === r.operation_version &&
          c.generation === r.generation &&
          coverageOpenStage(c.intake_stage),
      );
      const row = c.entries.items.find((e) => e.id === r.entry_id),
        fact =
          'fact' in before ? before.fact : 'correction' in before && before.correction.kind === 'replace' ? before.correction.fact : null;
      if (row) requireOperation(row.version === r.entry_version && sameOperationValue(row.actor, p.actor));
      if (row && fact)
        requireOperation(
          row.version === r.entry_version &&
            row.state === 'current' &&
            sameOperationValue(row.unit, fact.unit) &&
            exactDecimalEquivalent(row.quantity, fact.quantity, fact.unit.precision) &&
            row.external_record_key === fact.external_record_key &&
            sameOperationValue(row.provenance.source, fact.source) &&
            row.provenance.reference === fact.reference &&
            Date.parse(row.provenance.effective_at) === Date.parse(fact.effective_at) &&
            Date.parse(row.occurred_at) === Date.parse(fact.occurred_at) &&
            sameOperationValue(row.actor, p.actor),
        );
      if (row && p.kind === 'correct_entry')
        requireOperation(
          row.supersedes_id === p.entry_id &&
            'correction' in before &&
            row.correction_reason === before.reason &&
            (before.correction.kind !== 'void' || row.state === 'void'),
        );
      if (row && 'correction' in before && before.correction.kind === 'void')
        requireOperation(
          sameOperationValue(row.provenance.source, before.correction.provenance.source) &&
            row.provenance.reference === before.correction.provenance.reference &&
            Date.parse(row.provenance.effective_at) === Date.parse(before.correction.provenance.effective_at),
        );
      if (p.kind === 'review')
        requireOperation(
          c.review?.id === r.review_id &&
            c.review.version === r.review_version &&
            c.review.generation === r.generation &&
            'result' in before &&
            c.review.result === before.result &&
            sameOperationValue(c.review.actor, p.actor),
        );
    }
    this.remove(p);
    this.original.set(structuredClone(r));
    this.apply(c);
    this.conflict.set(false);
    this.error.set('');
    this.checkOther();
  }
  /**
   * "Check if it was saved": true when it was. One that never reached the server is let go once the lists were read again
   * (30 Dec 2026): before, it locked past relief for every next request in this tab. A late one can't be saved beside the
   * one done again: both carry the versions they were made on.
   */
  async recover(): Promise<boolean> {
    const p = this.pending();
    if (this.busy() || !p || p.intake_id !== this.id || !sameOperationValue(p.actor, this.actor)) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const answer = await askSaved(
        'COVERAGE_COMMAND_UNRESOLVED',
        () => this.api.original(p.uuid, this.controller.signal),
        () => this.api.context(p.intake_id, this.controller.signal),
      );
      if (epoch !== this.epoch) return false;
      if (answer.saved !== null) {
        this.accept(answer.saved, p);
        return true;
      }
      verifyCoverageContext(answer.now, this.personId, this.id);
      requireOperation(sameOperationValue(answer.now.actor, this.actor));
      this.remove(p);
      this.original.set(null);
      this.apply(answer.now);
      this.conflict.set(false);
      this.checkOther();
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
