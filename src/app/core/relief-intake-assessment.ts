import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { askSaved } from './check-save';
import { ASSESSMENT_CONTRACT as C, ReliefIntakeApi } from './relief-intake-api';
import type * as T from './relief-intake-types';
import { exactDecimalValid } from './relief-stock-api';
const stages = [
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
];

type Actor = T.StaffContext['actor'];
export interface AssessmentPending {
  namespace: typeof C;
  environment: string;
  actor: Actor;
  kind: 'start_assessment';
  intake_id: string;
  uuid: string;
  attempt_id: string;
}
export interface AssessmentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface AssessmentFilter {
  /** '' is the work queue (New and Under review); the groups list every submitted request for the records. */
  stage: '' | 'requested' | 'under_review' | 'waiting' | 'approved' | 'given_out' | 'closed' | 'all';
  program: string;
  query: string;
  /** FI-32: only the requests matched to one relief operation (an operation's Requests button), when set. */
  cycle?: string;
}
export const canonicalAssessmentJSON = (value: unknown): string => JSON.stringify(canonical(value));
function canonical(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map(canonical)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;
}
export async function assessmentBodyHash(value: unknown) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalAssessmentJSON(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
const same = (a: unknown, b: unknown) => canonicalAssessmentJSON(a) === canonicalAssessmentJSON(b);
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const version = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const date = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const capability = (value: T.Capability) =>
  !!value &&
  typeof value.allowed === 'boolean' &&
  Array.isArray(value.reasons) &&
  value.reasons.every((reason) => typeof reason.code === 'string' && typeof reason.detail === 'string');
const failure = () =>
  new ApiError(
    409,
    'ASSESSMENT_RESPONSE_UNVERIFIED',
    'The current assessment records could not be verified. Refresh and review before another action.',
  );
/** The request stages each list filter shows (owner, 17 Dec 2026: "the admin should still have records of all requests"). */
export const STAGE_GROUPS: Record<Exclude<AssessmentFilter['stage'], ''>, string[]> = {
  requested: ['requested'],
  under_review: ['under_review'],
  waiting: ['waiting'],
  approved: ['approved', 'reserved', 'released', 'delivery_recorded'],
  given_out: ['received'],
  closed: ['declined', 'cancelled'],
  all: [
    'requested',
    'under_review',
    'waiting',
    'make_up_pending',
    'appeal_under_review',
    'approved',
    'reserved',
    'released',
    'delivery_recorded',
    'received',
    'declined',
    'cancelled',
  ],
};
/**
 * Edge cases L23 (25 Dec 2026): a pack is handed out once the family received it. One released from the warehouse and not
 * received yet is still to hand out, so it belongs to Approved. An older server lists it under Handed out.
 */
export const notReceivedYet = (stage: string | undefined) => stage === 'released' || stage === 'delivery_recorded';
/** How many further pages are read when one has nothing to show; after that the page says there is more. */
const EMPTY_PAGES = 10;
const OLD_SERVER_STAGES: AssessmentFilter['stage'][] = ['waiting', 'approved', 'given_out', 'closed', 'all'];
/**
 * Live test M11 (24 Dec 2026): the list's read was refused for the barangay it sent: 403 OUT_OF_SCOPE, or a
 * VALIDATION_FAILED that names the barangay (or comes with no record filter an older server would refuse).
 */
function barangayRefusal(error: unknown, stage: AssessmentFilter['stage']): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === 'OUT_OF_SCOPE') return true;
  if (error.code !== 'VALIDATION_FAILED') return false;
  const paths = Array.isArray(error.details) ? error.details.map((d) => String((d as { path?: unknown })?.path ?? '')) : [];
  return paths.some((p) => /barangay/.test(p)) || !OLD_SERVER_STAGES.includes(stage);
}
const emptyFilter = (): AssessmentFilter => ({ stage: '', program: '', query: '' });

/** Staff need triage only. No rule evaluation, eligibility, approval or stock mutation. */
export class ReliefIntakeAssessmentModel {
  readonly context = signal<T.StaffContext | null>(null);
  readonly page = signal<T.StaffQueue | null>(null);
  readonly detail = signal<T.StaffDetail | null>(null);
  readonly comparison = signal<T.StaffDetail | null>(null);
  readonly original = signal<T.AssessmentOriginal | null>(null);
  readonly pending = signal<AssessmentPending | null>(null);
  /** True only while Start the review is on its way to the server: its note is kept, but it isn't unconfirmed yet (walkthrough, 23 Dec 2026). */
  readonly sending = signal(false);
  readonly filter = signal<AssessmentFilter>(emptyFilter());
  /** True once the server refused the Approved, Given out, Closed or All filter: it doesn't list past requests yet. */
  readonly historyUnavailable = signal(false);
  /** Edge cases L23: on Approved, the packs an older server lists under Handed out (released, not received) couldn't be read. */
  readonly releasedUnread = signal(false);
  readonly applied = signal<AssessmentFilter>(emptyFilter());
  /**
   * Live test M11 (24 Dec 2026): the barangay chosen at the top (by name), sent as `?barangay=`; '' for every barangay.
   * The page sets it before it reads the list; a reset keeps it.
   */
  readonly barangay = signal('');
  /** The server refused the barangay (an older server, or one outside the person's barangays): the list reads without it. */
  readonly barangayRefused = signal(false);
  /** A row or request from this server named its family's barangay, so it knows the filter (kept across resets). */
  readonly familiesNamed = signal(false);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  /** The request in the link is not there (a wrong link, or removed): retrying can't help. */
  readonly gone = signal(false);
  readonly locked = computed(() => this.busy() || !!this.pending() || this.conflict() || this.storageError() || !this.context());
  /** The filters differ from the ones the list was read with (a typed search not applied yet; spaces around it don't count). */
  readonly filtersChanged = computed(() => !same({ ...this.filter(), query: this.filter().query.trim() }, this.applied()));
  readonly canStart = computed(() => {
    const context = this.context(),
      detail = this.detail();
    return (
      !this.locked() &&
      !!context?.capabilities.view_queue.allowed &&
      context.capabilities.start_assessment.allowed &&
      !!detail &&
      this.assignmentApplies(detail.applicable_assignment, detail.program) &&
      detail.intake.stage === 'requested' &&
      detail.intake.history_complete &&
      detail.capabilities.start_assessment.allowed
    );
  });
  private actor: Actor | null = null;
  private epoch = 0;
  private controller = new AbortController();
  constructor(
    private api: ReliefIntakeApi,
    private storage: AssessmentStorage,
    readonly environment: string,
  ) {}
  private key() {
    return (
      'milagros.relief.assessment.pending.v1:' +
      encodeURIComponent(this.environment) +
      ':' +
      encodeURIComponent(canonicalAssessmentJSON(this.actor))
    );
  }
  private clearPrivate() {
    this.page.set(null);
    this.detail.set(null);
    this.comparison.set(null);
    this.original.set(null);
  }
  private fail(error: unknown) {
    this.error.set(error instanceof ApiError ? describeError(error) : failure().message);
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
      this.clearPrivate();
      this.filter.set(emptyFilter());
      this.applied.set(emptyFilter());
    }
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearPrivate();
    this.context.set(null);
    this.pending.set(null);
    this.filter.set(emptyFilter());
    this.applied.set(emptyFilter());
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.error.set('');
    this.gone.set(false);
    this.barangayRefused.set(false);
    this.actor = null;
  }
  /**
   * Reads the person's review context, then the request (`id`) or the list. `filter` is the list's filter to read it with
   * (matrix G Q9, 24 Dec 2026: a link's ?stage=given_out, or the chips chosen before a refresh, are not lost to the reset).
   */
  async initialize(personId: string, id?: string, filter?: Partial<AssessmentFilter>) {
    this.destroy();
    if (filter) this.filter.set({ ...emptyFilter(), ...filter });
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const context = await this.api.context(this.controller.signal);
      if (epoch !== this.epoch) return;
      if (
        context?.contract !== C ||
        !uuid(context.actor?.user_id) ||
        context.actor.person_id !== personId ||
        !Array.isArray(context.assignments) ||
        !date(context.server_time) ||
        !capability(context.capabilities?.view_queue) ||
        !capability(context.capabilities?.start_assessment) ||
        new Set(context.assignments.map((item) => item.id)).size !== context.assignments.length ||
        context.assignments.some((item) => !this.assignment(item))
      )
        throw failure();
      this.actor = context.actor;
      this.context.set(context);
      this.restore();
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    if (epoch !== this.epoch || !this.context()?.capabilities.view_queue.allowed) return;
    if (id) await this.open(id);
    else await this.loadQueue();
  }
  private restore() {
    try {
      const raw = this.storage.getItem(this.key());
      if (raw === null) return;
      const value = JSON.parse(raw) as AssessmentPending;
      if (
        Object.keys(value).sort().join(',') !== 'actor,attempt_id,environment,intake_id,kind,namespace,uuid' ||
        value.namespace !== C ||
        value.environment !== this.environment ||
        !same(value.actor, this.actor) ||
        value.kind !== 'start_assessment' ||
        !uuid(value.intake_id) ||
        !uuid(value.uuid) ||
        !uuid(value.attempt_id)
      )
        throw failure();
      this.pending.set(value);
    } catch (error) {
      this.storageError.set(true);
      this.fail(error);
    }
  }
  private assignment(value: T.Assignment) {
    return (
      !!value &&
      uuid(value.id) &&
      version(value.version) &&
      (value.scope?.kind === 'tulong_overall' ||
        (value.scope?.kind === 'program' &&
          !!value.scope.program.key &&
          !!value.scope.program.label &&
          ['current_lookup', 'recorded_snapshot'].includes(value.scope.program.label_source)))
    );
  }
  private assignmentApplies(assignment: T.Assignment, program: T.ProgramLabel | null) {
    if (!this.assignment(assignment)) return false;
    const known = this.context()?.assignments.find((item) => item.id === assignment.id && item.version === assignment.version);
    const sameScope =
      !!known &&
      known.scope.kind === assignment.scope.kind &&
      (known.scope.kind === 'tulong_overall' ||
        (assignment.scope.kind === 'program' && known.scope.program.key === assignment.scope.program.key));
    return (
      sameScope &&
      (program === null
        ? assignment.scope.kind === 'tulong_overall'
        : assignment.scope.kind === 'tulong_overall' ||
          (assignment.scope.kind === 'program' && assignment.scope.program.key === program.key))
    );
  }
  private checkEntry(value: T.StaffQueue['items'][number]) {
    const intake = value?.intake,
      family = value?.family;
    if (
      intake?.contract !== 'S07-OWN-RELIEF-1' ||
      !uuid(intake.id) ||
      !version(intake.version) ||
      typeof intake.need !== 'string' ||
      !intake.need.trim() ||
      Array.from(intake.need).length > 2000 ||
      !stages.includes(intake.stage) ||
      intake.stage === 'draft' ||
      typeof intake.history_complete !== 'boolean' ||
      !Array.isArray(intake.history) ||
      intake.history.some((event) => !uuid(event.id) || !version(event.version) || !date(event.recorded_at)) ||
      !date(intake.server_time) ||
      !uuid(family?.family_id) ||
      !family.family_name?.trim() ||
      !Array.isArray(family.members) ||
      family.members.some((member) => !uuid(member.member_id) || !member.name?.trim() || typeof member.is_head !== 'boolean') ||
      new Set(family.members.map((member) => member.member_id)).size !== family.members.length ||
      !capability(value.capabilities?.start_assessment) ||
      !this.assignmentApplies(value.applicable_assignment, value.program) ||
      (intake.program?.key ?? null) !== (value.program?.key ?? null)
    )
      throw failure();
    if (
      value.assessment &&
      (!date(value.assessment.started_at) ||
        !uuid(value.assessment.actor_user_id) ||
        !value.assessment.acting_person_id ||
        !uuid(value.assessment.assignment_id) ||
        !version(value.assessment.assignment_version))
    )
      throw failure();
    if (
      new Set(intake.history.map((event) => event.id)).size !== intake.history.length ||
      intake.history.some((event) => !stages.includes(event.kind) || event.version > intake.version)
    )
      throw failure();
    // A waiting request has a started review and no decision yet, like one under review (relief plan 4.5).
    const early = ['requested', 'under_review', 'waiting'].includes(intake.stage),
      item = intake.item;
    if (
      item &&
      (!item.label?.trim() || !item.unit_code?.trim() || !Number.isInteger(item.precision) || item.precision < 0 || item.precision > 6)
    )
      throw failure();
    for (const amount of [intake.requested_quantity, intake.approved_quantity, intake.released_quantity, intake.received_quantity])
      if (amount !== null && (!item || !exactDecimalValid(amount, item.precision, true))) throw failure();
    if (
      intake.variance &&
      (!item ||
        !exactDecimalValid(intake.variance.recorded, item.precision, true) ||
        typeof intake.variance.follow_up_pending !== 'boolean')
    )
      throw failure();
    if (
      early &&
      (intake.approved_quantity !== null ||
        intake.released_quantity !== null ||
        intake.received_quantity !== null ||
        intake.decision !== null ||
        intake.variance !== null)
    )
      throw failure();
    if (
      intake.decision &&
      (!['approve', 'decline'].includes(intake.decision.kind) ||
        !date(intake.decision.recorded_at) ||
        (intake.decision.citizen_reason !== null && typeof intake.decision.citizen_reason !== 'string'))
    )
      throw failure();
    if (
      (['approved', 'reserved', 'released', 'delivery_recorded', 'received'].includes(intake.stage) &&
        intake.decision?.kind !== 'approve') ||
      (intake.stage === 'declined' && (intake.decision?.kind !== 'decline' || !intake.decision.citizen_reason?.trim()))
    )
      throw failure();
    if (!early && value.capabilities.start_assessment.allowed) throw failure();
    if (
      !intake.dependency ||
      !['available', 'needs_configuration', 'needs_verification'].includes(intake.dependency.status) ||
      !Array.isArray(intake.dependency.reasons) ||
      intake.dependency.reasons.some((reason) => typeof reason !== 'string')
    )
      throw failure();
    if (['under_review', 'waiting'].includes(intake.stage) && !value.assessment) throw failure();
  }
  private checkDetail(value: T.StaffDetail, id: string) {
    if (
      value?.contract !== C ||
      !same(value.actor, this.actor) ||
      value.intake?.id !== id ||
      value.rules_evaluated !== false ||
      value.stock_effect !== 'none' ||
      !date(value.server_time)
    )
      throw failure();
    this.checkEntry(value);
  }
  async loadQueue(cursor?: string) {
    if (this.busy() || !this.context()?.capabilities.view_queue.allowed) return;
    const filters = { ...this.filter(), query: this.filter().query.trim() };
    if (filters.query.length > 100) {
      this.error.set('Search must be at most 100 characters.');
      return;
    }
    if (cursor && this.filtersChanged()) {
      this.error.set('Apply the changed filters before requesting another page.');
      return;
    }
    const epoch = this.epoch,
      barangay = this.barangayRefused() ? '' : this.barangay();
    this.busy.set(true);
    this.error.set('');
    this.page.set(null);
    this.releasedUnread.set(false);
    try {
      const query: T.StaffQueueQuery = {
        contract: C,
        limit: 20,
        ...(filters.stage ? { stage: filters.stage } : {}),
        ...(filters.program === 'unassigned'
          ? { unassigned_only: true as const }
          : filters.program
            ? { program_key: filters.program }
            : {}),
        ...(filters.query ? { q: filters.query } : {}),
        ...(filters.cycle ? { cycle_id: filters.cycle } : {}),
        ...(barangay ? { barangay } : {}),
        ...(cursor ? { cursor } : {}),
      };
      let shown = await this.readPage(query, filters, epoch);
      // L23: on an older server a whole page of Handed out can be packs not received yet, shown under Approved instead.
      // The page then looked empty though more followed, so the next ones are read until something shows.
      for (let i = 0; shown && !shown.items.length && shown.next_cursor && i < EMPTY_PAGES; i++)
        shown = await this.readPage({ ...query, cursor: shown.next_cursor }, filters, epoch);
      if (!shown) return;
      this.page.set(shown);
      this.applied.set(filters);
      if (filters.stage === 'approved' && !cursor && !shown.stages?.includes('released')) void this.addReleased(shown, query);
    } catch (error) {
      // Live test M11: a server that refuses the barangay (an older one, or one outside the person's barangays) lists
      // without it, and the page says the list is the whole town.
      if (epoch === this.epoch && barangay && barangayRefusal(error, filters.stage)) {
        this.barangayRefused.set(true);
        this.busy.set(false);
        void this.loadQueue(cursor);
        return;
      }
      // A server without the record filters refuses them: say so in plain words and go back to the open requests.
      if (
        epoch === this.epoch &&
        OLD_SERVER_STAGES.includes(filters.stage) &&
        error instanceof ApiError &&
        error.code === 'VALIDATION_FAILED'
      ) {
        this.filter.update((f) => ({ ...f, stage: '' }));
        this.historyUnavailable.set(true);
        this.busy.set(false);
        void this.loadQueue();
        return;
      }
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** One page of the list, checked, without what the chosen stage doesn't show. Null when the page has moved on. */
  private async readPage(query: T.StaffQueueQuery, filters: AssessmentFilter, epoch: number): Promise<T.StaffQueue | null> {
    const page = await this.api.queue(query, this.controller.signal);
    if (epoch !== this.epoch) return null;
    if (
      page?.contract !== C ||
      !same(page.actor, this.actor) ||
      page.complete_page !== true ||
      !Array.isArray(page.items) ||
      page.items.length > 20 ||
      new Set(page.items.map((item) => item.intake.id)).size !== page.items.length ||
      !date(page.server_time) ||
      (page.next_cursor !== null && typeof page.next_cursor !== 'string')
    )
      throw failure();
    for (const item of page.items) {
      this.checkEntry(item);
      if (
        (filters.stage &&
          !STAGE_GROUPS[filters.stage].includes(item.intake.stage) &&
          !(filters.stage === 'given_out' && notReceivedYet(item.intake.stage))) ||
        (filters.program === 'unassigned' && item.program !== null) ||
        (filters.program && filters.program !== 'unassigned' && item.program?.key !== filters.program)
      )
        throw failure();
    }
    if (page.items.some((item) => typeof item.family.barangay === 'string')) this.familiesNamed.set(true);
    return filters.stage === 'given_out' ? { ...page, items: page.items.filter((i) => !notReceivedYet(i.intake.stage)) } : page;
  }
  /**
   * Edge cases L23: an older server lists the packs released and not received yet under Handed out. Approved's first page
   * reads that list too (at most ten pages) and shows them first. A server that lists them under Approved names the
   * stages it covers (`stages`) or already lists one, and nothing more is read.
   */
  private async addReleased(page: T.StaffQueue, query: T.StaffQueueQuery) {
    if (page.items.some((item) => notReceivedYet(item.intake.stage))) return;
    const found: T.StaffQueue['items'] = [];
    let cursor: string | undefined;
    try {
      for (let i = 0; i < 10; i++) {
        const more = await this.api.queue({ ...query, stage: 'given_out', ...(cursor ? { cursor } : {}) }, this.controller.signal);
        // Another list is on screen by now: these packs are not for it.
        if (this.page() !== page) return;
        for (const item of more.items) {
          if (!notReceivedYet(item.intake.stage)) continue;
          this.checkEntry(item);
          found.push(item);
        }
        cursor = more.next_cursor ?? undefined;
        if (!cursor) break;
      }
    } catch {
      if (this.page() === page) this.releasedUnread.set(true);
    }
    if (found.length && this.page() === page) this.page.set({ ...page, items: [...found, ...page.items] });
  }
  async open(id: string) {
    if (this.busy() || !this.context()?.capabilities.view_queue.allowed) return;
    // Edge matrix N21 (24 Dec 2026): a wrong or removed request link is `gone`: the page offers Back to Requests, not Try again.
    this.gone.set(false);
    if (!uuid(id)) {
      this.error.set('That link doesn’t lead to a request. Open the request from the list instead.');
      this.gone.set(true);
      return;
    }
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.detail.set(null);
    try {
      const detail = await this.api.detail(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.checkDetail(detail, id);
      this.detail.set(detail);
    } catch (error) {
      if (epoch === this.epoch) {
        this.fail(error);
        if (error instanceof ApiError && error.status === 404) this.gone.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private proof(error: unknown, pending: AssessmentPending, hash: string) {
    const proof = error instanceof ApiError ? (error.details as { rejection?: T.AssessmentProof })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      proof?.namespace === C &&
      proof.kind === 'start_assessment' &&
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
  async start() {
    const detail = this.detail();
    if (!this.canStart() || !detail || !this.actor) return;
    const epoch = this.epoch,
      pending: AssessmentPending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        kind: 'start_assessment',
        intake_id: detail.intake.id,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body: T.StartAssessment = {
        contract: C,
        client_uuid: pending.uuid,
        attempt_id: pending.attempt_id,
        expected_version: detail.intake.version,
      };
    let dispatched = false;
    this.busy.set(true);
    this.error.set('');
    try {
      const hash = await assessmentBodyHash(body);
      if (epoch !== this.epoch) return;
      const serialized = JSON.stringify(pending);
      this.storage.setItem(this.key(), serialized);
      if (this.storage.getItem(this.key()) !== serialized) throw failure();
      this.pending.set(pending);
      let outcome: T.AssessmentOutcome;
      try {
        dispatched = true;
        this.sending.set(true);
        outcome = await this.api.start(pending.intake_id, body);
      } catch (error) {
        if (epoch !== this.epoch) return;
        if (this.proof(error, pending, hash)) {
          this.removePending(pending);
          this.conflict.set(true);
        }
        this.clearPrivate();
        throw error;
      }
      if (epoch === this.epoch) this.accept(outcome, pending, body.expected_version);
    } catch (error) {
      if (epoch === this.epoch) {
        if (!dispatched) this.storageError.set(true);
        else if (this.pending()) this.clearPrivate();
        this.fail(error);
      }
    } finally {
      this.sending.set(false);
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private removePending(pending: AssessmentPending) {
    if (this.storage.getItem(this.key()) !== JSON.stringify(pending)) throw failure();
    this.storage.removeItem(this.key());
    if (this.storage.getItem(this.key()) !== null) {
      this.storageError.set(true);
      throw failure();
    }
    this.pending.set(null);
  }
  private accept(outcome: T.AssessmentOutcome, pending: AssessmentPending, before?: number) {
    this.checkDetail(outcome?.current, pending.intake_id);
    const original = outcome.original;
    if (
      original?.namespace !== C ||
      original.kind !== 'start_assessment' ||
      original.client_uuid !== pending.uuid ||
      original.attempt_id !== pending.attempt_id ||
      original.actor_user_id !== pending.actor.user_id ||
      original.acting_person_id !== pending.actor.person_id ||
      original.intake_id !== pending.intake_id ||
      !version(original.before_version) ||
      original.intake_version !== original.before_version + 1 ||
      original.stage !== 'under_review' ||
      original.rule_revision !== null ||
      original.stock_effect !== 'none' ||
      !uuid(original.assignment_id) ||
      !version(original.assignment_version) ||
      !date(original.recorded_at) ||
      outcome.current.intake.version < original.intake_version ||
      (before !== undefined && (original.before_version !== before || outcome.current.intake.stage !== 'under_review'))
    )
      throw failure();
    if (original.program_key !== null && (typeof original.program_key !== 'string' || !original.program_key)) throw failure();
    if (before !== undefined) {
      const assessment = outcome.current.assessment;
      if (
        !assessment ||
        outcome.current.intake.version !== original.intake_version ||
        original.program_key !== (outcome.current.program?.key ?? null) ||
        assessment.actor_user_id !== original.actor_user_id ||
        assessment.acting_person_id !== original.acting_person_id ||
        assessment.assignment_id !== original.assignment_id ||
        assessment.assignment_version !== original.assignment_version
      )
        throw failure();
    }
    this.removePending(pending);
    this.original.set(structuredClone(original));
    this.detail.set(outcome.current);
    this.conflict.set(false);
    this.error.set('');
    this.comparison.set(null);
  }
  /**
   * "Check if it was saved": true when it was. A start that never reached the server is let go once the request was read
   * again (30 Dec 2026): before, no review could be started in this tab any more. A late one changes nothing: the server
   * takes a start only on the version it was made on.
   */
  async recover(): Promise<boolean> {
    const pending = this.pending();
    if (this.busy() || !pending || !same(pending.actor, this.actor)) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.clearPrivate();
    try {
      const answer = await askSaved(
        'ASSESSMENT_COMMAND_UNRESOLVED',
        () => this.api.recover(pending.uuid, this.controller.signal),
        () => this.api.detail(pending.intake_id, this.controller.signal),
      );
      if (epoch !== this.epoch) return false;
      if (answer.saved !== null) {
        this.accept(answer.saved, pending);
        return true;
      }
      this.checkDetail(answer.now, pending.intake_id);
      this.removePending(pending);
      this.detail.set(answer.now);
      this.original.set(null);
      this.conflict.set(false);
      this.comparison.set(null);
      this.error.set(
        answer.now.intake.stage === 'requested'
          ? 'The review was not started. You can start it again.'
          : answer.now.intake.stage === 'under_review'
            ? 'Someone else started this review meanwhile. You can go on from there.'
            : 'This request moved on meanwhile. Its steps below show where it is now.',
      );
      return false;
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare(id: string) {
    if (this.busy() || this.pending() || !uuid(id)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const detail = await this.api.detail(id, this.controller.signal);
      if (epoch === this.epoch) {
        this.checkDetail(detail, id);
        this.comparison.set(detail);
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
    this.detail.set(this.comparison());
    this.comparison.set(null);
    this.conflict.set(false);
    this.error.set('');
  }
}
