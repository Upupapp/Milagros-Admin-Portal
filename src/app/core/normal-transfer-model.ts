import { computed, signal } from '@angular/core';
import { ApiError, describeError, noSuchRecord } from './api-client';
import { neverArrived } from './lost-answer';
import { canonicalCheckoutJSON as canonicalJSON, checkoutRequestHash as requestHash } from './normal-checkout-model';
import { NormalTransferApi } from './normal-transfer-api';
import { NORMAL_TRANSFER_CONTRACT as C } from './normal-transfer-types';
import type * as T from './normal-transfer-types';
import { selectionMatchesOptions, transferMemberChoices } from './normal-transfer-presentation';

export interface TransferStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface TransferPending {
  namespace: typeof C;
  environment: string;
  actor: T.Actor;
  aggregate_id: string;
  kind: T.Kind;
  uuid: string;
  attempt_id: string;
}
const same = (a: unknown, b: unknown) => canonicalJSON(a) === canonicalJSON(b);
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const positive = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const capability = (value: T.Capability) =>
  !!value &&
  typeof value.allowed === 'boolean' &&
  Array.isArray(value.reasons) &&
  value.reasons.every(
    (reason) => !!reason && typeof reason.code === 'string' && typeof reason.source === 'string' && typeof reason.detail === 'string',
  ) &&
  (!value.allowed || value.reasons.length === 0);
const counts = (value: T.Counts) =>
  !!value &&
  ['present', 'present_families', 'reserved', 'reserved_families'].every(
    (key) => Number.isSafeInteger(value[key as keyof Omit<T.Counts, 'rooms'>]) && Number(value[key as keyof Omit<T.Counts, 'rooms'>]) >= 0,
  ) &&
  value.present_families <= value.present &&
  value.reserved_families <= value.reserved &&
  Array.isArray(value.rooms) &&
  new Set(value.rooms.map((room) => room.room_id)).size === value.rooms.length &&
  value.rooms.every(
    (room) =>
      uuid(room.room_id) &&
      ['present', 'present_families', 'reserved', 'reserved_families'].every(
        (key) =>
          Number.isSafeInteger(room[key as keyof Omit<typeof room, 'room_id'>]) &&
          Number(room[key as keyof Omit<typeof room, 'room_id'>]) >= 0,
      ) &&
      room.present_families <= room.present &&
      room.reserved_families <= room.reserved,
  );
const counters = (view: T.CounterView) =>
  Array.isArray(view.counters) &&
  Array.isArray(view.counter_reads) &&
  typeof view.counters_complete === 'boolean' &&
  new Set(view.counter_reads.map((read) => read.centre_id)).size === view.counter_reads.length &&
  view.counter_reads.every(
    (read) =>
      uuid(read.centre_id) &&
      Array.isArray(read.reasons) &&
      (read.status === 'current'
        ? !!read.binding &&
          !!read.result &&
          read.binding.centre_id === read.centre_id &&
          uuid(read.binding.counter_id) &&
          positive(read.binding.opening_generation) &&
          positive(read.binding.counter_version) &&
          hash(read.binding.population_hash) &&
          read.result.centre_id === read.centre_id &&
          read.result.counter_version === read.binding.counter_version &&
          read.result.opening_generation === read.binding.opening_generation &&
          counts(read.result.counts) &&
          read.reasons.length === 0
        : read.status === 'unavailable' && read.binding === null && read.result === null && read.reasons.length > 0),
  ) &&
  view.counters.length === view.counter_reads.filter((read) => read.status === 'current').length &&
  view.counters.every(
    (result) => counts(result.counts) && view.counter_reads.some((read) => read.status === 'current' && same(read.result, result)),
  ) &&
  (view.counters_complete
    ? view.counter_reads.every((read) => read.status === 'current')
    : view.counter_reads.some((read) => read.status === 'unavailable'));
const mismatch = () =>
  new ApiError(
    409,
    'TRANSFER_CONTRACT_MISMATCH',
    'Transfer records could not be verified. Refresh and review current records before proceeding.',
  );
const kinds: T.Kind[] = ['draft', 'confirm', 'reserve', 'depart', 'receive', 'cancel'];

/** Normal API state only. Generated fixtures are supplied by the review adapter, not this model. */
export class NormalTransferModel {
  readonly context = signal<T.Context | null>(null);
  readonly current = signal<T.Current | null>(null);
  readonly options = signal<T.Options | null>(null);
  readonly selection = signal<T.ExistingTransferSelection | null>(null);
  readonly selectionHash = signal<string | null>(null);
  readonly selected = signal<string[]>([]);
  readonly phase = signal<T.Phase>('reserve');
  readonly transferId = signal<string | null>(null);
  readonly draft = signal<T.Draft | null>(null);
  readonly confirmation = signal<T.Draft['confirmation']>(null);
  readonly pending = signal<TransferPending | null>(null);
  readonly outcomes = signal<T.Outcome[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  /** N14: the address leads to no family (an id that can't be one, or nothing there): the page shows `app-not-here`. */
  readonly missing = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly comparison = signal<T.Current | null>(null);
  readonly receipt = computed(() => this.outcomes().at(-1)?.original ?? null);
  readonly locked = computed(() => this.busy() || !!this.pending() || this.storageError() || this.conflict());
  readonly members = computed(() => (this.current() ? transferMemberChoices(this.current()!, this.selected()) : []));
  readonly reviewed = computed(() => {
    const current = this.current(),
      options = this.options(),
      selection = this.selection();
    return (
      !!current && !!options && !!selection && !!this.selectionHash() && selectionMatchesOptions(options, selection, this.phase(), current)
    );
  });
  readonly allowed = computed(() => {
    const phase = this.phase(),
      context = this.context(),
      current = this.current();
    if (!context || !current || !context.capabilities[phase].allowed) return false;
    if (phase === 'reserve') return current.capabilities.reserve.allowed;
    const transfer = current.transfers.find((item) => item.id === this.transferId());
    return (
      !!transfer &&
      transfer.capabilities[phase].allowed &&
      (phase !== 'receive' || context.receiving_centre_ids.includes(transfer.destination.centre_id))
    );
  });
  readonly canReserve = computed(() => !this.locked() && this.phase() === 'reserve' && this.allowed() && this.reviewed());
  readonly canCancel = computed(() => !this.locked() && this.phase() === 'cancel' && this.allowed() && this.reviewed());
  readonly canSave = computed(
    () => !this.locked() && ['depart', 'receive'].includes(this.phase()) && this.allowed() && this.reviewed() && !this.draft()?.consumed_at,
  );
  readonly canAttest = computed(() => this.canSave() && this.exactDraft());
  readonly draftMatchesReview = computed(() => this.exactDraft());
  readonly canExecute = computed(
    () => this.canAttest() && !!this.confirmation() && Date.parse(this.confirmation()!.expires_at) > this.serverNow(),
  );
  private actor: T.Actor | null = null;
  private aggregate = '';
  private epoch = 0;
  private controller = new AbortController();

  constructor(
    private readonly api: NormalTransferApi,
    private readonly storage: TransferStorage,
    readonly environment: string,
    private readonly ownerBinding: () => string | null = () => 'standalone',
    /** Now by the server's clock: the in-person check lasts two minutes, and a computer's clock can be further off. */
    private readonly serverNow: () => number = () => Date.now(),
  ) {}

  private key() {
    return (
      'milagros.normal-transfer.pending.v1:' + encodeURIComponent(this.environment) + ':' + encodeURIComponent(canonicalJSON(this.actor))
    );
  }
  private invalidateReview() {
    this.options.set(null);
    this.selection.set(null);
    this.selectionHash.set(null);
    this.confirmation.set(null);
  }
  private fail(error: unknown) {
    this.error.set(error instanceof ApiError ? describeError(error) : mismatch().message);
  }

  destroy() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.current.set(null);
    this.invalidateReview();
    this.selected.set([]);
    this.phase.set('reserve');
    this.transferId.set(null);
    this.draft.set(null);
    this.pending.set(null);
    this.outcomes.set([]);
    this.comparison.set(null);
    this.busy.set(false);
    this.error.set('');
    this.missing.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.actor = null;
    this.aggregate = '';
  }

  async initialize(actor: T.Actor, aggregateId: string, providedContext?: T.Context) {
    this.destroy();
    this.actor = structuredClone(actor);
    this.aggregate = aggregateId;
    if (!uuid(actor.user_id) || !actor.person_id) throw mismatch();
    if (!uuid(aggregateId)) {
      this.missing.set(true);
      return;
    }
    const epoch = this.epoch;
    let opening = false;
    this.busy.set(true);
    try {
      const context = providedContext ?? (await this.api.context(this.controller.signal));
      if (epoch !== this.epoch) return;
      if (
        context.contract !== C ||
        !same(context.actor, actor) ||
        !Array.isArray(context.receiving_centre_ids) ||
        !context.receiving_centre_ids.every(uuid) ||
        !context.capabilities ||
        !Array.isArray(context.receiving_centres) ||
        context.receiving_centres.some((centre) => !uuid(centre.id) || !centre.label?.trim()) ||
        new Set(context.receiving_centres.map((centre) => centre.id)).size !== context.receiving_centres.length ||
        !same(context.receiving_centres.map((centre) => centre.id).sort(), [...context.receiving_centre_ids].sort()) ||
        !['view', 'reserve', 'depart', 'receive', 'cancel'].every((phase) =>
          capability(context.capabilities[phase as keyof T.Context['capabilities']]),
        ) ||
        !context.capabilities.view.allowed
      )
        throw mismatch();
      this.context.set(context);
      this.readPending();
      opening = true;
      const current = await this.api.current(aggregateId, this.controller.signal);
      opening = false;
      if (epoch !== this.epoch) return;
      this.checkCurrent(current);
      this.current.set(current);
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (opening && noSuchRecord(error)) this.missing.set(true);
      else this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private readPending() {
    try {
      const raw = this.storage.getItem(this.key());
      if (raw === null) return;
      const value = JSON.parse(raw) as TransferPending;
      if (
        Object.keys(value).sort().join(',') !== 'actor,aggregate_id,attempt_id,environment,kind,namespace,uuid' ||
        value.namespace !== C ||
        value.environment !== this.environment ||
        !same(value.actor, this.actor) ||
        !uuid(value.aggregate_id) ||
        !uuid(value.uuid) ||
        !uuid(value.attempt_id) ||
        !kinds.includes(value.kind)
      )
        throw mismatch();
      this.pending.set(value);
    } catch (error) {
      this.storageError.set(true);
      this.fail(error);
    }
  }

  toggleMember(memberId: string, checked: boolean) {
    if (this.locked() || this.phase() !== 'reserve') return;
    const member = this.members().find((item) => item.id === memberId);
    if (!member || (checked && !member.eligible)) return;
    this.selected.set(checked ? [...new Set([...this.selected(), memberId])].sort() : this.selected().filter((id) => id !== memberId));
    this.draft.set(null);
    this.invalidateReview();
  }

  prepareReservation() {
    if (this.locked()) return;
    this.phase.set('reserve');
    this.transferId.set(null);
    this.selected.set([]);
    this.draft.set(null);
    this.invalidateReview();
  }

  async reviewReservation(cursor?: string) {
    if (this.locked() || this.phase() !== 'reserve' || !this.selected().length) return;
    await this.loadOptions({
      contract: C,
      phase: 'reserve',
      member_ids: this.selected().join(','),
      limit: 10,
      ...(cursor ? { cursor } : {}),
    });
  }

  chooseDestination(centreId: string, roomId: string) {
    if (this.locked() || this.phase() !== 'reserve') return;
    const options = this.options(),
      current = this.current();
    const centre = options?.items.find((item) => item.centre_id === centreId),
      room = centre?.rooms.find((item) => item.room_id === roomId);
    if (
      !options ||
      !current ||
      !centre?.available ||
      !room?.available ||
      !room.selection ||
      !room.selection_hash ||
      !selectionMatchesOptions(options, room.selection, 'reserve', current)
    )
      return;
    this.selection.set(structuredClone(room.selection));
    this.selectionHash.set(room.selection_hash);
    this.confirmation.set(null);
  }

  async reviewTransfer(transferId: string, phase: 'depart' | 'receive' | 'cancel') {
    if (this.locked()) return;
    const transfer = this.current()?.transfers.find((item) => item.id === transferId);
    if (!transfer) return;
    this.phase.set(phase);
    this.transferId.set(transferId);
    this.selected.set([...transfer.member_ids]);
    this.draft.set(null);
    this.invalidateReview();
    await this.loadOptions({ contract: C, phase, transfer_id: transferId });
  }

  async resumeDraft(draftId: string) {
    if (this.locked()) return;
    const saved = this.current()?.drafts.find(
      (item) => item.id === draftId && item.actor_user_id === this.actor?.user_id && !item.consumed_at,
    );
    if (!saved || !saved.selection.transfer_id || (saved.selection.phase !== 'depart' && saved.selection.phase !== 'receive')) return;
    const epoch = this.epoch;
    await this.reviewTransfer(saved.selection.transfer_id, saved.selection.phase);
    if (epoch !== this.epoch || !this.options()) return;
    const currentDraft = this.current()?.drafts.find(
      (item) => item.id === draftId && item.actor_user_id === this.actor?.user_id && !item.consumed_at,
    );
    if (currentDraft) this.draft.set(structuredClone(currentDraft));
    this.confirmation.set(null);
  }

  private async loadOptions(query: T.OptionsQuery) {
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.invalidateReview();
    try {
      const current = await this.api.current(this.aggregate, this.controller.signal);
      const options = await this.api.options(this.aggregate, query, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.checkCurrent(current);
      this.checkOptions(options, current, query.phase);
      this.current.set(current);
      this.options.set(options);
      if (query.phase !== 'reserve' && options.selection && options.selection_hash) {
        this.selection.set(structuredClone(options.selection));
        this.selectionHash.set(options.selection_hash);
      }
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
    this.confirmation.set(null);
    try {
      const current = await this.api.current(this.aggregate, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.checkCurrent(current);
      this.comparison.set(current);
      this.conflict.set(true);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  adopt() {
    if (this.busy() || this.pending() || !this.comparison()) return;
    this.current.set(this.comparison());
    this.comparison.set(null);
    this.conflict.set(false);
    this.error.set('');
    this.selected.set([]);
    this.phase.set('reserve');
    this.transferId.set(null);
    this.draft.set(null);
    this.invalidateReview();
  }

  async reserve() {
    const selection = this.selection(),
      selectionHash = this.selectionHash();
    if (!this.canReserve() || selection?.phase !== 'reserve' || !selectionHash) return;
    await this.command(
      'reserve',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        expected_version: selection.aggregate_version,
        transfer_id: crypto.randomUUID(),
        selection: structuredClone(selection),
        selection_hash: selectionHash,
      }),
      (body, guard) => this.api.reserve(body, guard),
    );
  }

  async save() {
    const selection = this.selection(),
      selectionHash = this.selectionHash(),
      draft = this.draft();
    if (!this.canSave() || !selection || !['depart', 'receive'].includes(selection.phase) || !selectionHash) return;
    const physicalSelection = selection as T.DraftBody['selection'];
    await this.command(
      'draft',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        expected_version: selection.aggregate_version,
        draft_id: draft?.id ?? null,
        expected_draft_version: draft?.version ?? 0,
        selection: structuredClone(physicalSelection),
        selection_hash: selectionHash,
      }),
      (body, guard) => this.api.draft(body, guard),
    );
  }

  async attest(manualSource: string) {
    manualSource = manualSource.trim();
    const draft = this.draft();
    if (!this.canAttest() || !draft || !manualSource || Array.from(manualSource).length > 2000) return;
    await this.command(
      'confirm',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        draft_id: draft.id,
        expected_draft_version: draft.version,
        selection_hash: draft.selection_hash,
        physical_confirmed: true as const,
        manual_source: manualSource,
      }),
      (body, guard) => this.api.confirm(body, guard),
    );
  }

  async execute() {
    const draft = this.draft(),
      confirmation = this.confirmation(),
      phase = this.phase();
    if (
      !this.canExecute() ||
      !draft ||
      !confirmation ||
      Date.parse(confirmation.expires_at) <= this.serverNow() ||
      (phase !== 'depart' && phase !== 'receive')
    )
      return;
    await this.command(
      phase,
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        expected_version: draft.aggregate_version,
        transfer_id: draft.selection.transfer_id!,
        draft_id: draft.id,
        expected_draft_version: draft.version,
        confirmation_id: confirmation.token_id,
        selection_hash: draft.selection_hash,
      }),
      (body, guard) => (phase === 'depart' ? this.api.depart(body, guard) : this.api.receive(body, guard)),
    );
  }

  async cancel() {
    const selection = this.selection(),
      selectionHash = this.selectionHash();
    if (!this.canCancel() || selection?.phase !== 'cancel' || !selectionHash) return;
    const cancelSelection = selection as T.CancelBody['selection'];
    await this.command(
      'cancel',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        expected_version: selection.aggregate_version,
        transfer_id: selection.transfer_id,
        selection: structuredClone(cancelSelection),
        selection_hash: selectionHash,
      }),
      (body, guard) => this.api.cancel(body, guard),
    );
  }

  private exactDraft() {
    const draft = this.draft(),
      selection = this.selection();
    return (
      !!draft &&
      !!selection &&
      !draft.consumed_at &&
      draft.actor_user_id === this.actor?.user_id &&
      draft.selection_hash === this.selectionHash() &&
      same(draft.selection, selection) &&
      draft.purpose === (this.phase() === 'depart' ? 'departure' : 'receipt')
    );
  }

  private checkCurrent(current: T.Current) {
    if (
      current?.contract !== C ||
      !same(current.actor, this.actor) ||
      current.aggregate?.id !== this.aggregate ||
      !positive(current.aggregate.version) ||
      !uuid(current.aggregate.family_id) ||
      !Array.isArray(current.display?.members) ||
      !Array.isArray(current.aggregate.state?.stays) ||
      !Array.isArray(current.aggregate.state.transfers) ||
      !Array.isArray(current.transfers) ||
      !Array.isArray(current.drafts) ||
      !Array.isArray(current.draft_conflicts) ||
      !counters(current) ||
      !capability(current.capabilities?.reserve)
    )
      throw mismatch();
    const canonical = current.display.members.map((member) => member.member_id);
    // Someone who left may be taken off the family since (FA-1, 25 Dec 2026): the family still opens. Anyone inside or on the
    // way has to be in it.
    if (
      canonical.some((id) => !uuid(id)) ||
      new Set(canonical).size !== canonical.length ||
      new Set(current.aggregate.state.stays.map((stay) => stay.member_id)).size !== current.aggregate.state.stays.length ||
      new Set(current.transfers.map((transfer) => transfer.id)).size !== current.transfers.length ||
      current.transfers.length !== current.aggregate.state.transfers.length ||
      current.aggregate.state.stays.some(
        (stay) =>
          (stay.state !== 'departed' && !canonical.includes(stay.member_id)) ||
          stay.family_id !== current.aggregate.family_id ||
          !['present', 'in_transit', 'departed'].includes(stay.state) ||
          (stay.state === 'present' ? !stay.placement : stay.placement !== null),
      )
    )
      throw mismatch();
    if (
      current.transfers.some(
        (transfer) =>
          !uuid(transfer.id) ||
          transfer.family_id !== current.aggregate.family_id ||
          !transfer.member_ids.length ||
          (!['received', 'cancelled'].includes(transfer.state) && transfer.member_ids.some((id) => !canonical.includes(id))) ||
          transfer.source.centre_id === transfer.destination.centre_id ||
          !current.aggregate.state.transfers.some(
            (item) =>
              item.id === transfer.id &&
              item.state === transfer.state &&
              same(item.member_ids, transfer.member_ids) &&
              item.source.centre_id === transfer.source.centre_id &&
              item.source.room_id === transfer.source.room_id &&
              item.destination.centre_id === transfer.destination.centre_id &&
              item.destination.room_id === transfer.destination.room_id,
          ) ||
          !['depart', 'receive', 'cancel'].every((phase) =>
            capability(transfer.capabilities[phase as keyof T.TransferView['capabilities']]),
          ),
      )
    )
      throw mismatch();
    for (const draft of current.drafts)
      if (
        !uuid(draft.id) ||
        !positive(draft.version) ||
        draft.aggregate_id !== this.aggregate ||
        !uuid(draft.actor_user_id) ||
        !['departure', 'receipt'].includes(draft.purpose) ||
        !hash(draft.selection_hash) ||
        !['depart', 'receive'].includes(draft.selection.phase) ||
        !['reserved', 'in_transit'].includes(draft.selection.transfer_state!) ||
        (draft.confirmation !== null && (!uuid(draft.confirmation.token_id) || !Number.isFinite(Date.parse(draft.confirmation.expires_at))))
      )
        throw mismatch();
  }

  private checkOptions(options: T.Options, current: T.Current, phase: T.Phase) {
    if (
      options?.contract !== C ||
      options.aggregate_id !== this.aggregate ||
      options.aggregate_version !== current.aggregate.version ||
      options.phase !== phase ||
      options.complete_page !== true ||
      !Array.isArray(options.items) ||
      !Array.isArray(options.member_ids) ||
      !same(options.member_ids, [...this.selected()].sort()) ||
      !counters(options)
    )
      throw mismatch();
    if (
      phase !== 'reserve' &&
      options.selection &&
      (!hash(options.selection_hash) || !selectionMatchesOptions(options, options.selection, phase, current))
    )
      throw mismatch();
    if (
      phase === 'reserve' &&
      options.items.some(
        (centre) =>
          !uuid(centre.centre_id) ||
          !centre.label ||
          !Array.isArray(centre.rooms) ||
          centre.rooms.some(
            (room) =>
              !uuid(room.room_id) ||
              !room.label ||
              (room.selection !== null &&
                (room.selection.destination.centre_id !== centre.centre_id ||
                  room.selection.destination.room_id !== room.room_id ||
                  !hash(room.selection_hash))),
          ),
      )
    )
      throw mismatch();
  }

  private rejection(error: unknown, pending: TransferPending, bodyHash: string) {
    const proof = error instanceof ApiError ? (error.details as { rejection?: T.RejectionProof })?.rejection : null;
    return (
      error instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(error.status) &&
      !!proof &&
      proof.namespace === C &&
      proof.kind === pending.kind &&
      proof.client_uuid === pending.uuid &&
      proof.attempt_id === pending.attempt_id &&
      proof.actor_user_id === pending.actor.user_id &&
      proof.acting_person_id === pending.actor.person_id &&
      proof.request_hash === bodyHash &&
      proof.invocation === 'rejected_no_commit' &&
      proof.original_uuid === 'not_resolved_by_this_proof' &&
      proof.first_dispatch_only === true
    );
  }

  private async command<B extends T.Key>(
    kind: T.Kind,
    build: (key: T.Key) => B,
    send: (body: B, guard: () => boolean) => Promise<T.Outcome>,
  ) {
    if (this.locked() || !this.actor) return;
    const owner = this.ownerBinding();
    if (owner === null) return;
    const reviewed = () =>
        canonicalJSON([
          this.actor,
          this.aggregate,
          this.context(),
          this.current(),
          this.options(),
          this.selection(),
          this.selectionHash(),
          this.selected(),
          this.phase(),
          this.transferId(),
          this.draft(),
          this.confirmation(),
        ]),
      binding = reviewed();
    const epoch = this.epoch,
      pending: TransferPending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        aggregate_id: this.aggregate,
        kind,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body = build({ contract: C, client_uuid: pending.uuid, attempt_id: pending.attempt_id });
    this.busy.set(true);
    this.error.set('');
    let dispatched = false;
    try {
      const bodyHash = await requestHash(body);
      if (epoch !== this.epoch) return;
      const serialized = JSON.stringify(pending);
      this.storage.setItem(this.key(), serialized);
      if (this.storage.getItem(this.key()) !== serialized) throw mismatch();
      this.pending.set(pending);
      let outcome: T.Outcome;
      const guard = () =>
        epoch === this.epoch &&
        owner === this.ownerBinding() &&
        binding === reviewed() &&
        this.pending() === pending &&
        this.storage.getItem(this.key()) === serialized &&
        this.allowed() &&
        this.reviewed() &&
        (!['depart', 'receive'].includes(kind) ||
          (!!this.confirmation() && Date.parse(this.confirmation()!.expires_at) > this.serverNow()));
      try {
        dispatched = true;
        outcome = await send(body, guard);
      } catch (error) {
        if (epoch !== this.epoch) return;
        if (this.rejection(error, pending, bodyHash) && this.storage.getItem(this.key()) === serialized) {
          this.storage.removeItem(this.key());
          if (this.storage.getItem(this.key()) !== null) throw mismatch();
          this.pending.set(null);
          this.confirmation.set(null);
          this.conflict.set(true);
          this.invalidateReview();
        }
        throw error;
      }
      if (epoch === this.epoch) this.accept(outcome, pending, body);
    } catch (error) {
      if (epoch === this.epoch) {
        if (!dispatched) this.storageError.set(true);
        this.fail(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private accept(outcome: T.Outcome, pending: TransferPending, body?: T.Key) {
    this.checkCurrent(outcome?.current);
    const original = outcome.original;
    if (
      original?.namespace !== C ||
      original.kind !== pending.kind ||
      original.client_uuid !== pending.uuid ||
      original.attempt_id !== pending.attempt_id ||
      original.actor_user_id !== pending.actor.user_id ||
      original.acting_person_id !== pending.actor.person_id ||
      original.aggregate_id !== pending.aggregate_id ||
      original.family_id !== outcome.current.aggregate.family_id ||
      !uuid(original.transfer_id) ||
      !positive(original.aggregate_version) ||
      !hash(original.selection_hash) ||
      !Array.isArray(original.counter_results)
    )
      throw mismatch();
    const request = body as
      | (T.Key & {
          selection?: T.Selection;
          selection_hash?: string;
          transfer_id?: string;
          draft_id?: string | null;
          expected_draft_version?: number;
          expected_version?: number;
          confirmation_id?: string;
        })
      | undefined;
    if (
      request &&
      ((request.selection && !same(request.selection, original.selection)) ||
        (request.selection_hash && request.selection_hash !== original.selection_hash) ||
        (request.transfer_id && request.transfer_id !== original.transfer_id) ||
        (request.draft_id && request.draft_id !== original.draft_id) ||
        (request.confirmation_id && request.confirmation_id !== original.confirmation_id))
    )
      throw mismatch();
    const mutates = ['reserve', 'depart', 'receive', 'cancel'].includes(original.kind);
    if (request?.expected_version !== undefined && original.aggregate_version !== request.expected_version + (mutates ? 1 : 0))
      throw mismatch();
    if (mutates) {
      if (
        original.counter_results.length !== original.selection.sources.length ||
        new Set(original.counter_results.map((result) => result.centre_id)).size !== original.counter_results.length ||
        original.counter_results.some((result) => {
          const binding = original.selection.sources.find((item) => item.centre_id === result.centre_id);
          return (
            !binding ||
            !counts(result.counts) ||
            result.opening_generation !== binding.opening_generation ||
            result.counter_version !== binding.counter_version + 1
          );
        })
      )
        throw mismatch();
      const transfer = outcome.current.aggregate.state.transfers.find((item) => item.id === original.transfer_id);
      const expected = { reserve: 'reserved', depart: 'in_transit', receive: 'received', cancel: 'cancelled' } as const;
      if (
        !transfer ||
        original.transfer_state !== expected[original.kind as keyof typeof expected] ||
        !same(transfer.member_ids, original.selection.member_ids) ||
        transfer.source.centre_id !== original.selection.source.centre_id ||
        transfer.source.room_id !== original.selection.source.room_id ||
        transfer.destination.centre_id !== original.selection.destination.centre_id ||
        transfer.destination.room_id !== original.selection.destination.room_id ||
        outcome.current.aggregate.version < original.aggregate_version ||
        (body && transfer.state !== expected[original.kind as keyof typeof expected])
      )
        throw mismatch();
    } else if (original.counter_results.length) throw mismatch();
    const currentDraft = original.draft_id ? outcome.current.drafts.find((item) => item.id === original.draft_id) : null;
    if (body && (original.kind === 'draft' || original.kind === 'confirm')) {
      if (
        !currentDraft ||
        currentDraft.consumed_at ||
        currentDraft.actor_user_id !== pending.actor.user_id ||
        currentDraft.version !== original.draft_version ||
        !same(currentDraft.selection, original.selection) ||
        currentDraft.selection_hash !== original.selection_hash ||
        request?.expected_draft_version === undefined ||
        original.draft_version !== request.expected_draft_version + 1 ||
        (original.kind === 'draft' ? currentDraft.confirmation !== null : currentDraft.confirmation?.token_id !== original.confirmation_id)
      )
        throw mismatch();
    }
    if (
      body &&
      (original.kind === 'depart' || original.kind === 'receive') &&
      (!currentDraft ||
        !currentDraft.consumed_at ||
        currentDraft.actor_user_id !== pending.actor.user_id ||
        currentDraft.version !== original.draft_version ||
        request?.expected_draft_version === undefined ||
        currentDraft.version !== request.expected_draft_version + 1 ||
        currentDraft.confirmation?.token_id !== original.confirmation_id ||
        !same(currentDraft.selection, original.selection) ||
        currentDraft.selection_hash !== original.selection_hash)
    )
      throw mismatch();
    if (
      (original.kind === 'reserve' || original.kind === 'cancel') &&
      (original.draft_id !== null || original.draft_version !== 0 || original.confirmation_id !== null)
    )
      throw mismatch();
    if (this.storage.getItem(this.key()) !== JSON.stringify(pending)) throw mismatch();
    this.storage.removeItem(this.key());
    if (this.storage.getItem(this.key()) !== null) {
      this.storageError.set(true);
      throw mismatch();
    }
    this.pending.set(null);
    this.error.set('');
    this.conflict.set(false);
    this.current.set(outcome.current);
    this.outcomes.update((items) => [...items, structuredClone(outcome)]);
    this.draft.set(currentDraft ?? null);
    this.confirmation.set(body && currentDraft && !currentDraft.consumed_at ? currentDraft.confirmation : null);
    if (mutates || !body) {
      this.selected.set([]);
      this.invalidateReview();
    }
  }

  /**
   * An earlier step whose answer never came: asks the server what it saved; nothing is sent again. CI-1 (25 Dec 2026): a step
   * that never arrived kept its mark for good, and no other family could be moved. When the server has nothing under its number
   * the family is read again, and only once that worked the mark goes; any other answer keeps it.
   */
  async recover() {
    const pending = this.pending();
    if (this.busy() || !pending || pending.aggregate_id !== this.aggregate) return;
    const epoch = this.epoch;
    let lost = false;
    this.busy.set(true);
    try {
      const outcome = await this.api.receipt(pending.uuid, this.controller.signal);
      if (epoch === this.epoch) this.accept(outcome, pending);
    } catch (error) {
      if (epoch !== this.epoch) return;
      lost = neverArrived(error, 'TRANSFER_COMMAND_UNRESOLVED');
      if (!lost) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    if (lost) await this.letGo(pending);
  }
  private async letGo(pending: TransferPending) {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const current = await this.api.current(this.aggregate, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.checkCurrent(current);
      if (this.storage.getItem(this.key()) !== JSON.stringify(pending)) return;
      this.storage.removeItem(this.key());
      this.pending.set(null);
      this.comparison.set(current);
    } catch (error) {
      if (epoch === this.epoch) this.fail(error);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    // The choosing starts again on the records just read.
    if (epoch === this.epoch) this.adopt();
  }
}
