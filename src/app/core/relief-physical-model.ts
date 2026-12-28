import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { assessmentBodyHash, canonicalAssessmentJSON } from './relief-intake-assessment';
import type { AssessmentStorage } from './relief-intake-assessment';
import { readCoveragePending, readDecisionPending, readMappingPending } from './relief-b-pending';
import { PHYSICAL_CONTRACT as C } from './relief-physical-api';
import type { ReliefPhysicalApi, PhysicalCommandMap, PhysicalFields } from './relief-physical-api';
import { physicalPendingKey, readPhysicalPending } from './relief-physical-pending';
import type { PhysicalPending } from './relief-physical-pending';
import { physicalAtoms, physicalKinds, physicalUnit, verifyPhysicalContext, verifyPhysicalOriginal } from './relief-physical-checks';
import { operationDate, operationUUID, operationVersion, requireOperation, sameOperationValue } from './relief-operation-checks';
import { exactDecimalEquivalent, exactDecimalValid } from './relief-stock-api';
import { batchExpired, stockChoiceReservable } from './relief-stock-selection';
import { reliefReferenceValid } from './relief-qr';
import { reliefQrReason } from './relief-qr-copy';
import { reasonDetailTexts, reasonText } from './relief-reason-text';
import type * as T from './relief-physical-extension';

type Transport = Pick<ReliefPhysicalApi, 'actor' | 'context' | 'stock' | 'history' | 'command' | 'original'>;
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 2000;
const optionalText = (value: unknown) => value === null || text(value);
const ref = (r: { id: string; version: number } | null) => (r ? { id: r.id, version: r.version } : null);
const eqQuantity = (a: string, b: string, u: T.B2Context['approved']['unit']) =>
  exactDecimalValid(a, u.precision, true) && exactDecimalValid(b, u.precision, true) && exactDecimalEquivalent(a, b, u.precision);
const eqInstant = (a: string | undefined, b: unknown) => operationDate(a) && operationDate(b) && Date.parse(a!) === Date.parse(b as string);

/**
 * A1 (25 Dec 2026): several desks hand out from one batch all day. A hold's batch is read live, so every family served at
 * another desk moves its version and its counts. Those alone never stop a step: it is sent with the number just read,
 * and the server checks that number exactly. What was taken off Free to give still counts while the held stock is in the
 * warehouse: no hold or release changes it, so it moves only when someone puts stock of this batch aside.
 */
const holdBasis = (r: T.B2Context['reservation']) =>
  r && {
    ...r,
    lot: { ...r.lot, lot_version: null, balance: r.state === 'active' ? (r.lot.balance?.quarantined ?? null) : null },
  };
/**
 * The parts of the physical basis a staff member reads, named as the page names them. Left out: the binding, its
 * validity window and the read time. The server renews those about once a minute, and a renewal alone changes nothing
 * the person saw (Final-QA F-3b).
 */
const PHYSICAL_BASIS: [string, (c: T.B2Context) => unknown][] = [
  ['the request', (c) => c.intake],
  ['the relief operation', (c) => c.operation],
  ['your assignment', (c) => [c.actor, c.applicable_assignment]],
  ['the approved decision', (c) => [c.manual_decision, c.approved]],
  ['the coverage claim', (c) => c.current_claim],
  ['the physical records', (c) => [c.physical, holdBasis(c.reservation), c.release, c.delivery, c.receipt, c.variance, c.cancellation]],
  ['the recipients', (c) => c.recipients],
  ['what you may record', (c) => c.capabilities],
];
/** What changed between the physical basis a person reviewed and a later read; empty when only the binding renewed. */
export function physicalBasisChanges(before: T.B2Context, after: T.B2Context) {
  return PHYSICAL_BASIS.filter(([, part]) => !sameOperationValue(part(before), part(after))).map(([label]) => label);
}
/** A stamp that is equal for two reads of the same physical basis. */
export function physicalBasis(c: T.B2Context) {
  return canonicalAssessmentJSON(PHYSICAL_BASIS.map(([, part]) => part(c)));
}
type StockRow = T.B2StockOptions['items'][number];
/**
 * A stock choice without its time-bound selection binding, and without what other desks move all day (A1): the batch's
 * version and its free amount. A batch that ran out, expired or can't be used is told by `physical_operation`.
 */
const stockRowBasis = (r: StockRow | undefined) =>
  r ? { ...r, selection_binding: null, lot_version: null, recorded_available: null } : null;
/** Why the chosen batch can't be held any more, in plain words; '' while it can (A1). `readAt` is when its list was read. */
function batchGone(row: StockRow | undefined, readAt: string): string {
  if (!row) return 'The batch you chose is no longer in the list. Choose another batch to go on.';
  const expired = batchExpired(row, readAt);
  if (row.physical_operation.allowed && !expired) return '';
  const why = new Set(row.physical_operation.reasons.flatMap((r) => reasonDetailTexts(r)));
  if (expired) why.add(reasonText('LOT_EXPIRED'));
  return ([...why].join(' ') || "This batch can't be used right now.") + ' Choose another batch to go on.';
}
/** The batch held for the family has expired. A cancelled relief can't be held again, so the family needs a new request. */
export const HELD_BATCH_EXPIRED =
  "The batch held for this family has expired, so it can't be released. Don't hand it out. Cancel this relief, then make a new request for the family.";
/**
 * Why the batch held for the family can't be released as it was reviewed, in plain words (A1); '' when the batch is not the
 * reason, or not the only one, so everything that changed is named.
 */
function heldBatchGone(before: T.B2Context, now: T.B2Context, changes: string[]): string {
  const was = before.reservation?.lot,
    lot = now.reservation?.lot;
  if (!was || !lot || now.reservation?.state !== 'active') return '';
  if (changes.some((part) => part !== 'the physical records' && part !== 'what you may record')) return '';
  if (batchExpired(lot, now.server_time)) return HELD_BATCH_EXPIRED;
  // Stock put back to Free is named with the rest: nothing was taken off then.
  const aside = (l: T.B2Lot) => (l.balance ? physicalAtoms(l.balance.quarantined, l.unit.precision) : 0n);
  if (aside(lot) > aside(was))
    return 'Some of the batch held for this family was taken off Free to give. Check the batch before you release it.';
  return '';
}
/** A stamp that is equal for two reads of the same stock choices. */
export function physicalStockBasis(p: T.B2StockOptions) {
  return canonicalAssessmentJSON([p.items.map(stockRowBasis), p.next_cursor !== null]);
}
/** Signed out, not allowed any more, or gone: what is on screen is taken away. */
const refusedStatus = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status);
/** How many stock pages a reservation re-reads to find its chosen batch again. */
const STOCK_PAGES = 10;

/** The staff permission each hand-out step needs, by its name on Permissions. */
export const physicalPermissions: Record<T.B2Kind, string> = {
  reserve: 'Approve relief',
  cancel: 'Approve relief',
  expire: 'Approve relief',
  release: 'Release relief',
  deliver: 'Distribute relief',
  receive: 'Receive relief',
  resolve_variance: 'Approve relief',
};
/** The same person, as the server compares two staff members: the same account or the same staff record. */
const samePerson = (a: T.B2Context['actor'] | undefined, b: T.B2Context['actor']) =>
  !!a && (a.user_id === b.user_id || a.person_id === b.person_id);
/**
 * Why someone else must take this step, where the program keeps two steps apart (25 Dec 2026); '' when this person may. The
 * server only says that the step is closed.
 */
export function anotherPersonFor(c: T.B2Context, kind: T.B2Kind): string {
  const { separate_approver_issuer, separate_issuer_receiver } = c.approved.policy.actors;
  if (kind === 'release' && separate_approver_issuer && samePerson(c.manual_decision.actor, c.actor))
    return 'You approved this relief, and this program needs a different person to release it. Ask another staff member to open this request and record the release.';
  if (kind === 'receive' && separate_issuer_receiver && samePerson(c.release?.actor, c.actor))
    return 'You released this relief, and this program needs a different person to record the receipt. Ask another staff member to open this request and record it.';
  return '';
}
/**
 * Improvements (14 Dec 2026): why "Hand over now" (reserve, release and the family's full receipt in one confirmation) is
 * not offered for this record, in plain words; empty when it is. It is for a family at the counter only: nothing may be
 * saved yet, the program must need no separate delivery record and let the issuer record the receipt, and this person must
 * be able to take all three steps (25 Dec 2026: the stock was held first, and only then the release was refused). Anything
 * else keeps the separate steps.
 */
export function handOverBlockers(c: T.B2Context): string[] {
  const out: string[] = [],
    lacks = (['release', 'receive'] as const).filter((k) => c.capabilities[k].reasons.some((r) => r.code === 'MISSING_ACTION'));
  if (c.reservation || c.release || c.delivery || c.receipt || c.cancellation) out.push('A hand-out step is already saved.');
  if (!c.capabilities.reserve.allowed) out.push('Holding stock is not open to you for this request.');
  if (anotherPersonFor(c, 'release'))
    out.push(
      'You approved this relief, and this program needs a different person to hand it out. Ask another staff member to open this request and press Hand over now.',
    );
  if (lacks.length)
    out.push(
      `Handing out needs the ${lacks.map((k) => physicalPermissions[k]).join(' and ')} permission${lacks.length > 1 ? 's' : ''}. Ask a colleague who has ${lacks.length > 1 ? 'them' : 'it'}, or the Super Admin.`,
    );
  if (c.approved.policy.delivery.distinct_record_required)
    out.push('This program needs a separate delivery record, so use the steps below.');
  if (c.approved.policy.actors.separate_issuer_receiver)
    out.push('This program needs a different staff member to record the receipt, so use the steps below.');
  if (!c.recipients.length)
    out.push('No family member is listed to receive this relief. Ask the barangay to correct the family record first.');
  return out;
}
/**
 * What "Hand over now" records besides the stock choice: one proof, the person who received it, and the QR's reference.
 * The release and the receipt each take the server's time from the step before them, to the whole second, so each is
 * never before the step it follows and never in the future, whatever this computer's clock says.
 */
export type HandOverAt = {
  source: string;
  recipient: { member_id: string; identity_fingerprint: string };
  reference?: { reference: string; reference_version: number };
};
const expectedOf = (c: T.B2Context) => ({
  expected_intake_version: c.intake.version,
  expected_operation_version: c.operation.version,
  expected_claim_id: c.current_claim.id,
  expected_claim_version: c.current_claim.version,
  expected_physical_version: c.physical.version,
  expected_decision_id: c.approved.decision.id,
  expected_decision_version: c.approved.decision.version,
  expected_binding: c.binding,
});
const handOverWords: Record<'reserve' | 'release' | 'receive', string> = {
  reserve: 'stock held',
  release: 'released from the warehouse',
  receive: 'received by the family',
};

/** How many times one step may go out, each time after the server's proof that the last one saved nothing. */
const SENDS = 4;

/** Current sources and exact actor-owned receipts only; never posts a recovery or mutates stock locally. */
export class ReliefPhysicalModel {
  readonly context = signal<T.B2Context | null>(null);
  readonly options = signal<T.B2StockOptions | null>(null);
  readonly history = signal<T.B2History | null>(null);
  readonly original = signal<T.B2Original | null>(null);
  readonly pending = signal<PhysicalPending | null>(null);
  /**
   * True only while a step is on its way to the server and its answer has not come back. The step is marked pending
   * before it is sent (so a lost answer is never forgotten), but the page must not say "We could not confirm your last
   * step" during that normal wait: the Typhoon Ada run (21 Dec 2026) showed it on a slow answer that had saved.
   */
  readonly sending = signal(false);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  /** The further pages of batches couldn't be read, also not from the first page on: the batches on screen can still be given. */
  readonly moreStopped = signal(false);
  /** The list was already started over once while its further pages were read. */
  private stockRestarted = false;
  readonly storageError = signal(false);
  readonly blockingEarlier = signal(false);
  readonly error = signal('');
  /** Why the last step was not sent, without the words around it, for "Hand over now" to say in its own sentence. */
  private notSent = '';
  /** True while "Hand over now" is between its three steps, so nothing else starts in the gaps. */
  readonly handingOver = signal(false);
  readonly locked = computed(
    () => this.busy() || this.handingOver() || this.conflict() || this.storageError() || this.blockingEarlier() || !!this.pending(),
  );
  private actor: T.B2Context['actor'] | null = null;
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
    return physicalPendingKey(this.environment, this.actor!);
  }
  private earlier() {
    if (!this.actor) return;
    try {
      this.blockingEarlier.set(
        [
          readCoveragePending(this.storage, this.environment, this.actor),
          readDecisionPending(this.storage, this.environment, this.actor),
          readMappingPending(this.storage, this.environment, this.actor),
        ].some((p) => p?.intake_id === this.id),
      );
    } catch (error) {
      this.storageError.set(true);
      throw error;
    }
  }
  private fail(error: unknown) {
    this.error.set(
      error instanceof ApiError && error.code.startsWith('RELIEF_QR_')
        ? reliefQrReason(error.code)
        : error instanceof ApiError
          ? describeError(error)
          : 'The physical records could not be verified. Refresh and review before another action.',
    );
    if (refusedStatus(error)) {
      this.context.set(null);
      this.options.set(null);
      this.history.set(null);
      this.original.set(null);
    }
    if (!(error instanceof ApiError) || error.status === 0 || error.status === 409 || error.status >= 500) this.conflict.set(true);
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.options.set(null);
    this.history.set(null);
    this.original.set(null);
    this.pending.set(null);
    this.actor = null;
    this.personId = '';
    this.id = '';
    this.busy.set(false);
    this.conflict.set(false);
    this.moreStopped.set(false);
    this.stockRestarted = false;
    this.storageError.set(false);
    this.blockingEarlier.set(false);
    this.error.set('');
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
      const a = await this.api.actor(this.controller.signal);
      if (epoch !== this.epoch) return;
      requireOperation(a.contract === 'S07-ASSESSMENT-1' && operationUUID(a.actor.user_id) && a.actor.person_id === personId);
      this.actor = a.actor;
      try {
        this.pending.set(readPhysicalPending(this.storage, this.environment, a.actor));
        this.earlier();
      } catch (error) {
        this.storageError.set(true);
        throw error;
      }
      const c = await this.api.context(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyPhysicalContext(c, personId, id);
      requireOperation(sameOperationValue(c.actor, this.actor));
      this.context.set(c);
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
      await this.read(epoch);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Reads the request again. */
  private async read(epoch: number) {
    const c = await this.api.context(this.id, this.controller.signal);
    if (epoch !== this.epoch) return;
    verifyPhysicalContext(c, this.personId, this.id);
    requireOperation(sameOperationValue(c.actor, this.actor));
    this.context.set(c);
    this.history.set(null);
    this.conflict.set(false);
    this.earlier();
  }
  async refreshStock() {
    if (this.busy() || this.pending()) return;
    await this.refresh();
    if (!this.error() && this.context()) await this.loadStock();
  }
  async loadStock(more = false) {
    const c = this.context(),
      old = this.options();
    if (this.busy() || this.pending() || !c || (more && !old?.next_cursor)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    // The further pages are read by themselves (28 Dec 2026): why the last step was not sent stays on screen meanwhile.
    if (!more) this.error.set('');
    // A list read anew, or a press after the further pages stopped, may start over once again.
    if (!more || this.moreStopped()) this.stockRestarted = false;
    this.moreStopped.set(false);
    try {
      const page = more ? await this.furtherStock(c, old!, epoch) : await this.stockPage(c, null);
      if (epoch === this.epoch) this.options.set(page);
    } catch (error) {
      if (epoch !== this.epoch) return;
      // Nobody asked for the further pages: without them the batches on screen can still be given, so nothing locks.
      if (more && !refusedStatus(error)) this.moreStopped.set(true);
      else {
        this.conflict.set(true);
        this.fail(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /**
   * The page after the ones on screen. The server ties a list's pages to the minute and to every batch in it, so a new
   * minute or another desk's hand-out refuses the next page: the list is then read once more from its first page, as far
   * as it was and one page on, and takes the place of the old one in one go.
   */
  private async furtherStock(c: T.B2Context, old: T.B2StockOptions, epoch: number): Promise<T.B2StockOptions> {
    try {
      return await this.stockPage(c, old);
    } catch (error) {
      if (epoch !== this.epoch || refusedStatus(error) || this.stockRestarted) throw error;
      this.stockRestarted = true;
      let page = await this.stockPage(c, null);
      while (epoch === this.epoch && page.next_cursor && page.items.length <= old.items.length) page = await this.stockPage(c, page);
      return page;
    }
  }
  /** One page of the batches: the first, or the one after `old` joined to it. */
  private async stockPage(c: T.B2Context, old: T.B2StockOptions | null): Promise<T.B2StockOptions> {
    const cursor = old?.next_cursor ?? undefined,
      page = await this.api.stock(this.id, c.approved.policy.program_key, c.approved.item_id, cursor, this.controller.signal);
    requireOperation(
      this.context() === c &&
        page.contract === 'S07-RELIEF-STOCK-OPTIONS-1' &&
        sameOperationValue(page.actor, this.actor) &&
        page.complete_page === true &&
        Array.isArray(page.items) &&
        page.items.length <= 20 &&
        !!page.binding &&
        operationDate(page.valid_until) &&
        operationDate(page.server_time) &&
        (page.next_cursor === null || (typeof page.next_cursor === 'string' && !!page.next_cursor)),
    );
    requireOperation(
      page.items.every(
        (r) =>
          operationUUID(r.lot_id) &&
          operationVersion(r.lot_version) &&
          operationUUID(r.warehouse.id) &&
          operationVersion(r.warehouse.version) &&
          r.item.id === c.approved.item_id &&
          physicalUnit(r.unit) &&
          r.expected_claim_version === c.current_claim.version &&
          !!r.selection_binding,
      ),
    );
    if (old) requireOperation(page.binding === old.binding && page.valid_until === old.valid_until && page.next_cursor !== cursor);
    const items = old ? [...old.items, ...page.items] : page.items;
    requireOperation(new Set(items.map((r) => r.lot_id)).size === items.length);
    return { ...page, items };
  }
  async loadHistory() {
    const c = this.context(),
      old = this.history();
    // Looking back waits only for this request's own unconfirmed step, not for another request's (26 Dec 2026).
    if (this.busy() || this.pending()?.intake_id === this.id || !c || old?.next_cursor === null) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const page = await this.api.history(this.id, old?.next_cursor ?? undefined, this.controller.signal);
      if (epoch !== this.epoch) return;
      requireOperation(
        this.context() === c &&
          page.complete_page === true &&
          Array.isArray(page.items) &&
          page.items.length <= 20 &&
          (page.next_cursor === null || (typeof page.next_cursor === 'string' && !!page.next_cursor)) &&
          page.next_cursor !== old?.next_cursor,
      );
      for (const r of page.items) {
        requireOperation(
          operationUUID(r.id) &&
            physicalKinds.includes(r.kind) &&
            operationDate(r.recorded_at) &&
            sameOperationValue(r.actor, { user_id: r.original.actor_user_id, person_id: r.original.acting_person_id }),
        );
        verifyPhysicalOriginal(r.original, this.id, c.current_claim.id);
      }
      const items = [...(old?.items ?? []), ...page.items];
      requireOperation(new Set(items.map((r) => r.id)).size === items.length);
      this.history.set({ ...page, items });
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /**
   * The step fits the records it is checked against. Whether they are still in time, and whether the step is dated in the
   * future, is the server's to say, by its own clock (its binding covers `valid_until`): a computer whose clock runs a
   * minute fast would refuse every step here (25 Dec 2026).
   */
  private fields<K extends T.B2Kind>(kind: K, f: PhysicalFields<K>, c: T.B2Context, p: T.B2StockOptions | null) {
    requireOperation(
      c.capabilities[kind].allowed &&
        !!c.applicable_assignment &&
        f.expected_intake_version === c.intake.version &&
        f.expected_operation_version === c.operation.version &&
        f.expected_claim_id === c.current_claim.id &&
        f.expected_claim_version === c.current_claim.version &&
        f.expected_physical_version === c.physical.version &&
        f.expected_decision_id === c.approved.decision.id &&
        f.expected_decision_version === c.approved.decision.version &&
        f.expected_binding === c.binding,
    );
    const body = f as unknown as Record<string, unknown>,
      expectedReservation = ref(c.reservation),
      expectedRelease = ref(c.release);
    if (body['distribution_reference'] !== undefined) {
      const g = body['distribution_reference'] as { reference: string; reference_version: number };
      requireOperation(
        (kind === 'release' || kind === 'receive') &&
          !!g &&
          typeof g === 'object' &&
          Object.keys(g).sort().join(',') === 'reference,reference_version' &&
          typeof g.reference === 'string' &&
          reliefReferenceValid(g.reference) &&
          operationVersion(g.reference_version),
      );
    }
    if (['reserve', 'release', 'deliver', 'receive'].includes(kind)) requireOperation(sameOperationValue(body['unit'], c.approved.unit));
    if (['release', 'deliver', 'receive'].includes(kind))
      requireOperation(body['physical_confirmed'] === true && operationDate(body['occurred_at']) && text(body['source']));
    if (['cancel', 'expire', 'release'].includes(kind))
      requireOperation(
        sameOperationValue(body['expected_reservation'], expectedReservation) &&
          body['expected_lot_version'] === (c.reservation?.lot.lot_version ?? null),
      );
    if (['deliver', 'receive'].includes(kind))
      requireOperation(!!expectedRelease && sameOperationValue(body['expected_release'], expectedRelease));
    if (kind === 'reserve') {
      const r = p?.items.find((r) => r.lot_id === body['lot_id'] && r.warehouse.id === body['warehouse_id']);
      requireOperation(
        !!p &&
          !!r &&
          stockChoiceReservable(
            r,
            {
              id: c.current_claim.id,
              version: c.current_claim.version,
              item_id: c.approved.item_id,
              quantity: c.approved.quantity,
              unit: c.approved.unit,
            },
            p.server_time,
          ) &&
          r.expected_claim_version === c.current_claim.version &&
          body['selection_binding'] === r.selection_binding &&
          body['expected_lot_version'] === r.lot_version &&
          body['expected_warehouse_version'] === r.warehouse.version &&
          body['expected_item_version'] === c.approved.unit.item_version &&
          body['quantity'] === c.approved.quantity &&
          text(body['source']),
      );
    }
    if (kind === 'cancel') requireOperation(!c.release && text(body['reason']) && text(body['citizen_reason']));
    if (kind === 'expire') requireOperation(c.reservation?.state === 'active' && c.reservation.due && !c.release && text(body['source']));
    if (kind === 'release')
      requireOperation(c.reservation?.state === 'active' && !c.reservation.due && body['quantity'] === c.reservation.quantity);
    if (kind === 'deliver') requireOperation(body['quantity'] === c.release?.quantity);
    if (kind === 'receive') {
      const f = body as unknown as PhysicalFields<'receive'>,
        r = c.recipients.find((r) => r.member_id === f.recipient?.member_id);
      requireOperation(
        !!r &&
          r.identity_fingerprint === f.recipient.identity_fingerprint &&
          sameOperationValue(f.expected_delivery, ref(c.delivery)) &&
          (!c.approved.policy.delivery.distinct_record_required || !!c.delivery) &&
          eqQuantity(f.issued_quantity, c.release!.quantity, c.approved.unit) &&
          [f.usable_received_quantity, f.damaged_received_quantity, f.missing_quantity].every((v) =>
            exactDecimalValid(v, c.approved.unit.precision, true),
          ) &&
          optionalText(f.citizen_reason),
      );
      const a = (v: string) => physicalAtoms(v, c.approved.unit.precision);
      requireOperation(a(f.usable_received_quantity) + a(f.damaged_received_quantity) + a(f.missing_quantity) === a(f.issued_quantity));
      if (c.approved.policy.receipt.mode === 'full_usable_only')
        requireOperation(
          a(f.usable_received_quantity) === a(f.issued_quantity) && a(f.damaged_received_quantity) === 0n && a(f.missing_quantity) === 0n,
        );
    }
    if (kind === 'resolve_variance') {
      const f = body as unknown as PhysicalFields<'resolve_variance'>;
      requireOperation(
        c.variance?.state === 'follow_up_pending' &&
          sameOperationValue(f.expected_receipt, ref(c.receipt)) &&
          sameOperationValue(f.expected_variance, ref(c.variance)) &&
          f.resolution.kind === 'acknowledged_no_stock_change' &&
          text(f.resolution.source) &&
          optionalText(f.resolution.citizen_reason),
      );
    }
  }
  async command<K extends T.B2Kind>(kind: K, fields: PhysicalFields<K>) {
    const c = this.context(),
      reviewedStock = this.options();
    if (this.locked() || !c || !this.actor || !physicalKinds.includes(kind)) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notSent = '';
    // F-3b: the physical binding (and a stock choice's selection binding) renews about once a minute, so a form filled at a
    // human pace outlives it. Read the basis again just before sending; if only the bindings renewed, or another desk moved
    // the batch's version and free amount (A1), send with the current ones. If anything else the person saw changed, send
    // nothing, keep the entries and name what changed. The server still rechecks everything atomically, and a retry needs
    // its proof that nothing was recorded. On a slow line at a busy counter several can be needed: the minute turns, or
    // another desk saves, while the step is on its way (25 Dec 2026).
    try {
      this.earlier();
      requireOperation(!this.blockingEarlier());
      this.fields(kind, fields, c, reviewedStock);
      for (let attempt = 0; ; attempt++) {
        const fresh = await this.api.context(this.id, this.controller.signal);
        if (epoch !== this.epoch) return false;
        verifyPhysicalContext(fresh, this.personId, this.id);
        requireOperation(sameOperationValue(fresh.actor, this.actor));
        const changes = physicalBasisChanges(c, fresh);
        let stock: T.B2StockOptions | null = null,
          batch = kind === 'release' ? heldBatchGone(c, fresh, changes) : '',
          next = fields;
        if (kind === 'reserve' && !changes.length) {
          const f = fields as PhysicalFields<'reserve'>,
            same = (r: StockRow) => r.lot_id === f.lot_id && r.warehouse.id === f.warehouse_id;
          stock = await this.findStock(fresh, f.lot_id, epoch);
          if (epoch !== this.epoch) return false;
          const row = stock?.items.find(same);
          batch = batchGone(row, stock?.server_time ?? fresh.server_time);
          if (!stock || !row || !sameOperationValue(stockRowBasis(row), stockRowBasis(reviewedStock?.items.find(same))))
            changes.push('the selected stock batch');
          else
            next = {
              ...f,
              expected_lot_version: row.lot_version,
              selection_binding: row.selection_binding,
            } as unknown as PhysicalFields<K>;
        } else if (kind === 'release' || kind === 'cancel' || kind === 'expire')
          next = { ...next, expected_lot_version: fresh.reservation?.lot.lot_version ?? null };
        this.context.set(fresh);
        this.earlier();
        if (batch || changes.length) {
          if (stock) this.options.set(stock);
          this.notSent = batch || `Changed since you reviewed it: ${changes.join(', ')}.`;
          this.error.set(
            `Nothing was sent. ${this.notSent} Your entries are kept${batch ? '' : '; review the current records, then record again'}.`,
          );
          return false;
        }
        if (this.blockingEarlier()) return false;
        next = { ...next, expected_binding: fresh.binding };
        this.fields(kind, next, fresh, stock);
        const sent = await this.send(kind, next, fresh, epoch, attempt < SENDS - 1);
        if (sent !== 'renew') return sent;
      }
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
      return false;
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /**
   * Improvements (14 Dec 2026): "Hand over now" for a family at the counter. Sends the reservation, then the release, then
   * the family's full usable receipt, each built from the record the step before it saved and each checked and sent exactly
   * as the separate steps are (`command`). It stops at the first step that is not saved and says which steps were; those stay
   * saved, and the separate steps below carry on from there.
   */
  async handOver(
    reserve: PhysicalFields<'reserve'>,
    at: HandOverAt,
  ): Promise<{ saved: ('reserve' | 'release' | 'receive')[]; stopped: 'reserve' | 'release' | 'receive' | null }> {
    const saved: ('reserve' | 'release' | 'receive')[] = [],
      first = this.context(),
      epoch = this.epoch;
    if (this.locked() || !first || handOverBlockers(first).length) return { saved, stopped: 'reserve' };
    const stop = (kind: 'reserve' | 'release' | 'receive') => {
      const done = saved.length ? ` Saved: ${saved.map((k) => handOverWords[k]).join(' and ')}.` : '',
        why = this.notSent || this.error();
      // Staff went on to another request meanwhile: nothing of this family is said on that one.
      if (epoch === this.epoch) {
        // The step went out and no answer came back: it may be saved, so it is not called "Not saved", and the check comes
        // before anything else (every step stays locked until then).
        if (this.pending())
          this.error.set(
            `Hand over stopped.${done} Not confirmed yet: ${handOverWords[kind]}. Press Check if it was saved before doing anything else.`,
          );
        else if (saved.length)
          this.error.set(
            `Hand over stopped.${done} Not saved: ${handOverWords[kind]}.${why ? ' ' + why : ''}${why === HELD_BATCH_EXPIRED ? '' : ' Carry on with the steps below; what is saved stays saved.'}`,
          );
      }
      return { saved, stopped: kind };
    };
    const reference = at.reference ? { distribution_reference: { ...at.reference } } : {},
      attest = (c: T.B2Context) => ({
        physical_confirmed: true as const,
        occurred_at: new Date(Math.floor(Date.parse(c.server_time) / 1000) * 1000).toISOString(),
        source: at.source,
      });
    // `command` refuses while the page is locked, and "Hand over now" holds the lock between steps; it lets go only for
    // the step being sent, which holds `busy` itself.
    const send = async <K extends 'reserve' | 'release' | 'receive'>(kind: K, fields: PhysicalFields<K>) => {
      this.handingOver.set(false);
      try {
        return await this.command(kind, fields);
      } finally {
        this.handingOver.set(true);
      }
    };
    this.handingOver.set(true);
    try {
      if (!(await send('reserve', reserve))) return stop('reserve');
      saved.push('reserve');
      let c = this.context();
      if (
        !c?.reservation ||
        !(await send('release', {
          ...expectedOf(c),
          ...attest(c),
          expected_reservation: { id: c.reservation.id, version: c.reservation.version },
          expected_lot_version: c.reservation.lot.lot_version,
          unit: structuredClone(c.reservation.lot.unit),
          quantity: c.reservation.quantity,
          ...reference,
        }))
      )
        return stop('release');
      saved.push('release');
      c = this.context();
      if (
        !c?.release ||
        !(await send('receive', {
          ...expectedOf(c),
          ...attest(c),
          expected_release: { id: c.release.id, version: c.release.version },
          expected_delivery: c.delivery ? { id: c.delivery.id, version: c.delivery.version } : null,
          recipient: { ...at.recipient },
          unit: structuredClone(c.release.unit),
          issued_quantity: c.release.quantity,
          usable_received_quantity: c.release.quantity,
          damaged_received_quantity: '0',
          missing_quantity: '0',
          citizen_reason: null,
          ...reference,
        }))
      )
        return stop('receive');
      saved.push('receive');
      return { saved, stopped: null };
    } finally {
      this.handingOver.set(false);
    }
  }
  /** Reads the stock pages again until the chosen batch is found, for a reservation's current selection binding. */
  private async findStock(c: T.B2Context, lotId: string, epoch: number) {
    let items: StockRow[] = [],
      page: T.B2StockOptions | null = null,
      cursor: string | undefined;
    for (let n = 0; n < STOCK_PAGES; n++) {
      const p = await this.api.stock(this.id, c.approved.policy.program_key, c.approved.item_id, cursor, this.controller.signal);
      if (epoch !== this.epoch) return null;
      requireOperation(
        p.contract === 'S07-RELIEF-STOCK-OPTIONS-1' &&
          sameOperationValue(p.actor, this.actor) &&
          p.complete_page === true &&
          Array.isArray(p.items) &&
          !!p.binding &&
          operationDate(p.valid_until) &&
          (!page || p.binding === page.binding),
      );
      items = [...items, ...p.items];
      page = { ...p, items };
      if (p.items.some((r) => r.lot_id === lotId) || !p.next_cursor) break;
      cursor = p.next_cursor;
    }
    return page;
  }
  /**
   * One dispatch. `'renew'` means the server proved it recorded nothing because the binding renewed, or another desk moved
   * or used up the batch (A1), while this was in flight: the records are read again before anything else is sent.
   */
  private async send<K extends T.B2Kind>(
    kind: K,
    fields: PhysicalFields<K>,
    c: T.B2Context,
    epoch: number,
    mayRenew: boolean,
  ): Promise<boolean | 'renew'> {
    let p: PhysicalPending | null = null,
      dispatched = false;
    try {
      const uuid = crypto.randomUUID(),
        attempt = crypto.randomUUID(),
        body = { ...fields, contract: C, client_uuid: uuid, attempt_id: attempt } as PhysicalCommandMap[K],
        hash = await assessmentBodyHash(body);
      if (epoch !== this.epoch) return false;
      p = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor!),
        kind,
        intake_id: this.id,
        claim_id: c.current_claim.id,
        uuid,
        attempt_id: attempt,
        request_hash: hash,
      };
      requireOperation(this.storage.getItem(this.key()) === null);
      this.storage.setItem(this.key(), JSON.stringify(p));
      requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
      this.pending.set(p);
      this.original.set(null);
      dispatched = true;
      this.sending.set(true);
      let result: T.B2Outcome;
      try {
        result = await this.api.command(this.id, kind, body);
      } finally {
        this.sending.set(false);
      }
      if (epoch !== this.epoch) return false;
      this.accept(result, p, fields, c);
      return true;
    } catch (error) {
      if (epoch === this.epoch) {
        if (dispatched && p && this.proof(error, p)) {
          try {
            this.remove(p);
          } catch (storageError) {
            this.storageError.set(true);
            this.fail(storageError);
            return false;
          }
          const moved = error instanceof ApiError ? error.code : '';
          if (mayRenew && (moved === 'PHYSICAL_CHANGED' || (kind === 'reserve' && moved === 'PHYSICAL_STOCK_UNAVAILABLE'))) return 'renew';
        } else if (p && !dispatched) this.storageError.set(true);
        this.fail(error);
      }
      return false;
    }
  }
  private proof(error: unknown, p: PhysicalPending) {
    const r = error instanceof ApiError ? (error.details as { rejection?: T.B2Rejection })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      r?.namespace === C &&
      r.kind === p.kind &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      sameOperationValue(r.target, { intake_id: p.intake_id, claim_id: p.claim_id }) &&
      r.request_hash === p.request_hash &&
      r.invocation === 'rejected_no_commit' &&
      r.original_uuid === 'not_resolved_by_this_proof' &&
      r.first_dispatch_only === true
    );
  }
  private remove(p: PhysicalPending) {
    requireOperation(this.storage.getItem(this.key()) === JSON.stringify(p));
    this.storage.removeItem(this.key());
    requireOperation(this.storage.getItem(this.key()) === null);
    this.pending.set(null);
  }
  private accept(result: T.B2Outcome, p: PhysicalPending, before?: PhysicalFields<T.B2Kind>, prior?: T.B2Context) {
    verifyPhysicalContext(result?.current, this.personId, p.intake_id);
    const c = result.current,
      r = result.original;
    verifyPhysicalOriginal(r, p.intake_id, p.claim_id);
    requireOperation(
      sameOperationValue(c.actor, this.actor) &&
        r.kind === p.kind &&
        r.client_uuid === p.uuid &&
        r.attempt_id === p.attempt_id &&
        r.actor_user_id === p.actor.user_id &&
        r.acting_person_id === p.actor.person_id &&
        r.request_hash === p.request_hash &&
        c.current_claim.id === p.claim_id &&
        c.approved.decision.id === r.decision_id &&
        c.intake.version >= r.intake_version &&
        c.operation.version >= r.operation_version &&
        c.current_claim.version >= r.claim_version &&
        c.physical.version >= r.physical_version,
    );
    if (before) {
      requireOperation(
        r.before_intake_version === before.expected_intake_version &&
          r.before_operation_version === before.expected_operation_version &&
          r.before_claim_version === before.expected_claim_version &&
          r.before_physical_version === before.expected_physical_version &&
          r.decision_id === before.expected_decision_id &&
          c.intake.version === r.intake_version &&
          c.operation.version === r.operation_version &&
          c.current_claim.version === r.claim_version &&
          c.physical.version === r.physical_version,
      );
      const stage: Record<T.B2Kind, string> = {
        reserve: 'reserved',
        cancel: 'cancelled',
        expire: 'approved',
        release: 'released',
        deliver: 'delivery_recorded',
        receive: 'received',
        resolve_variance: 'received',
      };
      requireOperation(c.intake.stage === stage[p.kind]);
      requireOperation(!!prior && sameOperationValue(c.manual_decision, prior.manual_decision));
      for (const key of ['reservation', 'release', 'delivery', 'receipt', 'variance', 'cancellation'] as const)
        requireOperation(sameOperationValue(c[key], r[key]));
      const b = before as unknown as Record<string, unknown>;
      if (p.kind === 'reserve')
        requireOperation(
          !!r.reservation &&
            r.reservation.created_source === b['source'] &&
            r.reservation.lot.lot_id === b['lot_id'] &&
            r.reservation.lot.warehouse.id === b['warehouse_id'] &&
            eqQuantity(r.reservation.quantity, b['quantity'] as string, c.approved.unit),
        );
      if (p.kind === 'cancel')
        requireOperation(
          r.cancellation?.reason === b['reason'] &&
            r.cancellation?.citizen_reason === b['citizen_reason'] &&
            r.cancellation?.reservation_id === ((b['expected_reservation'] as { id: string } | null)?.id ?? null),
        );
      if (p.kind === 'expire') requireOperation(r.reservation?.closure?.source === b['source']);
      if (p.kind === 'release')
        requireOperation(
          !!r.release &&
            r.release.source === b['source'] &&
            eqInstant(r.release.occurred_at, b['occurred_at']) &&
            eqQuantity(r.release.quantity, b['quantity'] as string, r.release.unit) &&
            sameOperationValue(r.release.unit, b['unit']),
        );
      if (p.kind === 'deliver')
        requireOperation(
          !!r.delivery &&
            r.delivery.source === b['source'] &&
            eqInstant(r.delivery.occurred_at, b['occurred_at']) &&
            eqQuantity(r.delivery.quantity, b['quantity'] as string, r.delivery.unit) &&
            sameOperationValue(r.delivery.unit, b['unit']),
        );
      if (p.kind === 'receive') {
        const f = before as PhysicalFields<'receive'>;
        requireOperation(
          !!r.receipt &&
            r.receipt.source === f.source &&
            eqInstant(r.receipt.occurred_at, f.occurred_at) &&
            r.receipt.recipient.member_id === f.recipient.member_id &&
            r.receipt.recipient.identity_fingerprint === f.recipient.identity_fingerprint &&
            eqQuantity(r.receipt.issued_quantity, f.issued_quantity, r.receipt.unit) &&
            eqQuantity(r.receipt.usable_received_quantity, f.usable_received_quantity, r.receipt.unit) &&
            eqQuantity(r.receipt.damaged_received_quantity, f.damaged_received_quantity, r.receipt.unit) &&
            eqQuantity(r.receipt.missing_quantity, f.missing_quantity, r.receipt.unit),
        );
      }
      if (p.kind === 'resolve_variance')
        requireOperation(
          sameOperationValue(
            r.variance?.resolution && {
              kind: r.variance.resolution.kind,
              source: r.variance.resolution.source,
              citizen_reason: r.variance.resolution.citizen_reason,
            },
            b['resolution'],
          ),
        );
      if (p.kind === 'cancel') requireOperation(prior?.reservation?.state === 'active' ? !!r.stock_effect : r.stock_effect === null);
      const e = r.stock_effect;
      if (e) {
        requireOperation(
          e.lot_before_version === b['expected_lot_version'] &&
            e.lot_id === (r.reservation?.lot.lot_id ?? r.release?.lot_id) &&
            sameOperationValue(e.unit, c.approved.unit),
        );
        const q = r.reservation?.quantity ?? r.release?.quantity;
        requireOperation(!!q && exactDecimalValid(q, e.unit.precision));
        const a = (v: string) => physicalAtoms(v, e.unit.precision),
          delta = physicalAtoms(q, e.unit.precision);
        requireOperation(a(e.after.quarantined) === a(e.before.quarantined));
        if (p.kind === 'reserve')
          requireOperation(
            a(e.after.on_hand) === a(e.before.on_hand) &&
              a(e.after.reserved) === a(e.before.reserved) + delta &&
              a(e.after.available) === a(e.before.available) - delta,
          );
        else if (p.kind === 'cancel' || p.kind === 'expire')
          requireOperation(
            a(e.after.on_hand) === a(e.before.on_hand) &&
              a(e.after.reserved) === a(e.before.reserved) - delta &&
              a(e.after.available) === a(e.before.available) + delta,
          );
        else
          requireOperation(
            p.kind === 'release' &&
              a(e.after.on_hand) === a(e.before.on_hand) - delta &&
              a(e.after.reserved) === a(e.before.reserved) - delta &&
              a(e.after.available) === a(e.before.available),
          );
      }
    }
    this.remove(p);
    this.context.set(c);
    this.original.set(structuredClone(r));
    this.options.set(null);
    this.history.set(null);
    this.conflict.set(false);
    this.error.set('');
    this.earlier();
  }
  /** The kept step as the server saved it; null when the server doesn't know it. No answer, or any other one, is thrown. */
  private async find(p: PhysicalPending): Promise<T.B2Outcome | null> {
    try {
      return await this.api.original(p.uuid, this.controller.signal);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && error.code === 'PHYSICAL_COMMAND_UNRESOLVED') return null;
      throw error;
    }
  }
  /**
   * "Check if it was saved": true when it was. A step that never reached the server used to stay unconfirmed for good, and
   * locked the desk for every next family (25 Dec 2026). One the server doesn't know is let go once the request was read
   * again, and can be done again. If it still comes in late, nothing is given twice: both servers save a step only on the
   * versions it was made from, so of the late one and the one done again they take the first and refuse the other.
   */
  async recover(): Promise<boolean> {
    const p = this.pending();
    if (this.busy() || !p || p.intake_id !== this.id || !sameOperationValue(p.actor, this.actor)) return false;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      let saved = await this.find(p);
      if (epoch !== this.epoch) return false;
      if (!saved) {
        const before = this.context()?.physical.version;
        await this.read(epoch);
        // The records moved since: the step may have come in between the two answers.
        if (epoch === this.epoch && this.context()?.physical.version !== before) saved = await this.find(p);
        if (epoch !== this.epoch) return false;
      }
      if (saved) {
        this.accept(saved, p);
        return true;
      }
      this.remove(p);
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
