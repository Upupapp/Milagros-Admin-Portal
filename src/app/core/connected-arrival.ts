import { signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import {
  SyntheticArrivalApi,
  ArrivalContext,
  ArrivalFamily,
  ArrivalOutcome,
  ArrivalServerDraft,
  ArrivalServerCommand,
  ArrivalRootKind,
  ArrivalCommandKind,
  ArrivalFields,
} from './synthetic-arrival-api';
import { ArrivalMarker, ArrivalMarkerStore, ArrivalRef, ArrivalFenceRef } from './arrival-marker';
import { ReferenceStorage } from './arrival-workbench';
import { ARRIVAL_TARGET } from './arrival-target';
type Target = { readonly api: string; readonly cohort: string; readonly commandsReleased: boolean };
type AnyRef = ArrivalRef | ArrivalFenceRef;
const copy = <T>(v: T): T => structuredClone(v);
export class ConnectedArrival {
  readonly context = signal<ArrivalContext | null>(null);
  readonly choices = signal<
    { aggregate_id: string; family_id: string; label: string; version: number }[]
  >([]);
  readonly family = signal<ArrivalFamily | null>(null);
  readonly draft = signal<ArrivalServerDraft | null>(null);
  readonly pending = signal<ArrivalMarker | null>(null);
  readonly outcomes = signal<ArrivalOutcome[]>([]);
  readonly knownOutcome = signal<ArrivalOutcome | null>(null);
  knownUuid = '';
  knownKind: ArrivalRootKind = 'draft_create';
  readonly latestCurrent = signal<ArrivalOutcome | null>(null);
  readonly fault = signal(false);
  readonly busy = signal(false);
  readonly online = signal(true);
  readonly stale = signal(true);
  readonly notice = signal(
    'Load your current access to begin. Actions are paused; this screen is view-only for now.',
  );
  aggregateId = '';
  sourceId = '';
  roomId = '';
  selected: string[] = [];
  manualSource = '';
  observed = false;
  recoveryTarget = '';
  formChanged = true;
  private epoch = 0;
  private controller: AbortController | null = null;
  private stores = new Map<string, ArrivalMarkerStore>();
  private store: ArrivalMarkerStore | null = null;
  private resolved = new Map<string, ArrivalOutcome>();
  private expiry: ReturnType<typeof setTimeout> | null = null;
  constructor(
    readonly api: SyntheticArrivalApi,
    private readonly storage: ReferenceStorage,
    readonly target: Target = ARRIVAL_TARGET,
  ) {}
  private cancel() {
    this.epoch++;
    this.controller?.abort();
    this.controller = null;
    this.busy.set(false);
  }
  clear() {
    this.cancel();
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    this.family.set(null);
    this.knownOutcome.set(null);
    this.knownUuid = '';
    this.knownKind = 'draft_create';
    this.draft.set(null);
    this.outcomes.set([]);
    this.latestCurrent.set(null);
    this.resolved.clear();
    this.choices.set([]);
    this.context.set(null);
    this.pending.set(null);
    this.fault.set(false);
    this.store = null;
    this.aggregateId = '';
    this.sourceId = '';
    this.roomId = '';
    this.selected = [];
    this.manualSource = '';
    this.observed = false;
    this.recoveryTarget = '';
    this.formChanged = true;
    this.stale.set(true);
  }
  private error(e: unknown) {
    return e instanceof ApiError
      ? describeError(e)
      : e instanceof Error
        ? e.message
        : 'Not available right now.';
  }
  private syncMarker() {
    this.pending.set(this.store?.locked ? copy(this.store.locked) : null);
    this.fault.set(this.store?.fault ?? false);
  }
  private async run(fn: (s: AbortSignal, n: number) => Promise<void>) {
    if (!this.online() || this.busy()) return;
    this.cancel();
    const n = this.epoch;
    this.controller = new AbortController();
    this.busy.set(true);
    try {
      await fn(this.controller.signal, n);
    } catch (e) {
      if (n !== this.epoch) return;
      this.manualSource = '';
      this.observed = false;
      this.notice.set(
        this.error(e) +
          '. No nonexecution inferred; keep original references, no automatic replay or replacement.',
      );
      if (e instanceof ApiError && [401, 403, 503].includes(e.status)) {
        const store = this.store;
        this.clear();
        this.store = store;
        this.syncMarker();
      }
    } finally {
      if (n === this.epoch) this.busy.set(false);
    }
  }
  async readAccess() {
    if (this.busy()) return;
    this.clear();
    this.fault.set(false);
    await this.run(async (s, n) => {
      const c = await this.api.context(s);
      if (n !== this.epoch) return;
      const key =
        'milagros-s06a.remote.v1:' +
        encodeURIComponent(this.target.api) +
        ':' +
        c.actor_user_id +
        ':' +
        encodeURIComponent(c.acting_person_id);
      let store = this.stores.get(key);
      if (!store) {
        store = new ArrivalMarkerStore(this.storage, key);
        this.stores.set(key, store);
      }
      this.store = store;
      try {
        const p = store.read();
        this.pending.set(p ? copy(p) : null);
      } catch {
        this.syncMarker();
      }
      if (
        c.mode !== 'synthetic_execution' ||
        c.contract !== 'S06-A-1' ||
        c.cohort_id !== this.target.cohort
      )
        throw Error('CONFIGURED_API_COHORT_MISMATCH');
      const marker = this.pending();
      if (
        marker &&
        (marker.api !== this.target.api ||
          marker.cohort_id !== c.cohort_id ||
          marker.actor_user_id !== c.actor_user_id ||
          marker.acting_person_id !== c.acting_person_id)
      ) {
        store.fault = true;
        this.syncMarker();
        throw Error('FOREIGN_API_COHORT_OR_ACTOR_REFERENCE_PRESERVED');
      }
      this.context.set(c);
      this.fault.set(store.fault);
      if (!c.actions.includes('View arrival private')) {
        this.notice.set(
          'Private arrival details withheld. This is not proof no families or outcomes exist.',
        );
        return;
      }
      const list = await this.api.families(c.cohort_id, s);
      if (n !== this.epoch) return;
      this.choices.set(list.items);
      if (marker) {
        this.aggregateId = marker.root.aggregate_id;
        this.recoveryTarget = marker.root.uuid;
      }
      this.notice.set(
        'Actual actor and durable cohort read. Choose a registered family or recover an existing pending reference. No command was forwarded.',
      );
    });
  }
  async readFamily() {
    if (this.knownOutcome() && this.knownOutcome()!.original.aggregate_id !== this.aggregateId)
      this.clearKnownResult();
    const c = this.context(),
      id = this.aggregateId;
    if (!c || !id || this.busy()) return;
    const marker = this.pending();
    if (marker && marker.root.aggregate_id !== id) {
      this.notice.set('This pending reference belongs to another record. Do not point it elsewhere.');
      return;
    }
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    this.family.set(null);
    this.selected = [];
    this.roomId = '';
    this.sourceId = '';
    this.manualSource = '';
    this.observed = false;
    this.formChanged = true;
    await this.run(async (s, n) => {
      const f = await this.api.family(id, c.cohort_id, s);
      if (n !== this.epoch) return;
      if (f.cohort_id !== c.cohort_id || f.aggregate.id !== id)
        throw Error('FAMILY_IDENTITY_MISMATCH');
      this.family.set(copy(f));
      this.stale.set(false);
      const dates = f.sources
        .flatMap((v) => [
          v.source.capacity.expires,
          v.source.eligibility.expires,
          v.source.baseline.expires,
        ])
        .map(Date.parse)
        .filter(Number.isFinite);
      const ms = Math.min(...dates) - Date.parse(f.server_time);
      if (ms > 0)
        this.expiry = setTimeout(
          () => {
            this.stale.set(true);
            this.selected = [];
            this.roomId = '';
            this.manualSource = '';
            this.observed = false;
            this.notice.set(
              'Input qualification period ended. New execution blocked; current authorized original recovery remains separate. Read explicitly, no source renewal.',
            );
          },
          Math.min(ms, 2147483647),
        );
      this.notice.set(
        'Current dedicated source/counters/events read. General evacuation authority remains unavailable.',
      );
    });
  }
  source() {
    return this.family()?.sources.find((v) => v.source.id === this.sourceId) ?? null;
  }
  action(a: string) {
    return this.context()?.actions.includes(a) ?? false;
  }
  canNew(a: string) {
    return (
      this.target.commandsReleased &&
      this.action(a) &&
      this.action('Recover arrival outcomes') &&
      !!this.context() &&
      !!this.family() &&
      (this.family()?.needs_revision ?? 0) > 0 &&
      !!this.source()?.qualified &&
      !this.pending() &&
      !this.fault() &&
      !this.stale() &&
      !this.busy() &&
      this.online()
    );
  }
  select(id: string, v: boolean) {
    if (this.pending() || this.busy() || !this.action('Prepare arrival')) return;
    if (v) {
      if (this.selected.length >= 31) {
        this.notice.set('Select up to 31 members.');
        return;
      }
      if (!this.selected.includes(id)) this.selected.push(id);
    } else this.selected = this.selected.filter((x) => x !== id);
    this.changed();
  }
  changed() {
    this.formChanged = true;
    this.observed = false;
    this.notice.set(
      'Unsaved input changed; original draft/receipt unchanged. Explicit new save/review required, including after value reversal.',
    );
  }
  chooseSource() {
    this.roomId = '';
    this.changed();
  }
  private fields(): ArrivalFields {
    const f = this.family(),
      s = this.source();
    if (!f || !s || !this.roomId || !this.selected.length || this.selected.length > 31)
      throw Error('EXPLICIT_CANONICAL_SELECTION_SOURCE_ROOM_REQUIRED');
    return {
      aggregate_version: f.aggregate.version,
      source_id: s.source.id,
      source_version: s.source.version,
      source_sha256: s.source_sha256,
      counter_version: s.counter.version,
      identity_fingerprint: f.identity_fingerprint,
      needs_revision: f.needs_revision,
      member_ids: [...this.selected],
      placement: { centre_id: s.source.centre_id, room_id: this.roomId },
    };
  }
  draftMatches() {
    const d = this.draft(),
      s = this.source(),
      f = this.family();
    return (
      !!d &&
      !!s &&
      !!f &&
      !d.consumed_at &&
      d.aggregate_id === f.aggregate.id &&
      d.placement.room_id === this.roomId &&
      d.source_id === s.source.id &&
      d.source_version === s.source.version &&
      d.placement.centre_id === s.source.centre_id &&
      d.identity_fingerprint === f.identity_fingerprint &&
      d.source_sha256 === s.source_sha256 &&
      d.counter_version === s.counter.version &&
      d.aggregate_version === f.aggregate.version &&
      d.needs_revision === f.needs_revision &&
      JSON.stringify([...d.member_ids].sort()) === JSON.stringify([...this.selected].sort())
    );
  }
  adoptDraft() {
    const d = this.draft(),
      f = this.family();
    if (!d || !f || this.pending() || this.busy() || d.aggregate_id !== f.aggregate.id) return;
    this.sourceId = d.source_id;
    this.roomId = d.placement.room_id;
    this.selected = [...d.member_ids];
    this.manualSource = '';
    this.observed = false;
    this.formChanged = false;
    this.notice.set('Your current draft is loaded; the old receipt does not count as a new observation.');
  }
  newForm() {
    if (this.pending() || this.busy()) return;
    this.draft.set(null);
    this.selected = [];
    this.roomId = '';
    this.manualSource = '';
    this.observed = false;
    this.formChanged = true;
  }
  async save() {
    if (!this.canNew('Prepare arrival')) return;
    const c = this.context()!,
      d = this.draft();
    let fields: ArrivalFields;
    try {
      fields = this.fields();
    } catch (e) {
      this.notice.set(this.error(e));
      return;
    }
    const body: ArrivalServerCommand =
      d && !d.consumed_at
        ? {
            cohort_id: c.cohort_id,
            client_uuid: crypto.randomUUID(),
            aggregate_id: this.aggregateId,
            kind: 'draft_edit',
            draft_id: d.id,
            expected_draft_version: d.version,
            fields,
          }
        : {
            cohort_id: c.cohort_id,
            client_uuid: crypto.randomUUID(),
            aggregate_id: this.aggregateId,
            kind: 'draft_create',
            fields,
          };
    await this.sendRoot(body);
  }
  async confirm() {
    if (
      !this.canNew('Confirm arrival') ||
      !this.draftMatches() ||
      this.formChanged ||
      !this.observed ||
      !this.manualSource.trim()
    )
      return;
    const c = this.context()!,
      d = this.draft()!;
    await this.sendRoot({
      cohort_id: c.cohort_id,
      client_uuid: crypto.randomUUID(),
      aggregate_id: this.aggregateId,
      kind: 'confirm',
      draft_id: d.id,
      expected_draft_version: d.version,
      physical_confirmed: true,
      manual_source: this.manualSource.trim(),
    });
  }
  confirmationCurrent() {
    const d = this.draft();
    if (!d?.confirmation || d.consumed_at || this.formChanged || !this.draftMatches()) return false;
    const last = this.latestCurrent();
    return (
      last?.current.draft?.id === d.id &&
      last.current.draft.version === d.version &&
      !!last.current.confirmation_current &&
      Date.parse(d.confirmation.expires_at) > Date.now() &&
      (this.source()?.qualified ?? false)
    );
  }
  async arrive() {
    if (!this.canNew('Execute arrival') || !this.confirmationCurrent()) return;
    const c = this.context()!,
      d = this.draft()!;
    await this.sendRoot({
      cohort_id: c.cohort_id,
      client_uuid: crypto.randomUUID(),
      aggregate_id: this.aggregateId,
      kind: 'arrive',
      draft_id: d.id,
      expected_draft_version: d.version,
      expected_aggregate_version: this.family()!.aggregate.version,
    });
  }
  private markerFor(body: ArrivalServerCommand): ArrivalMarker {
    const c = this.context()!;
    if (body.kind === 'fence') throw Error('ROOT_CANNOT_BE_FENCE');
    return {
      version: 1,
      api: this.target.api,
      cohort_id: c.cohort_id,
      actor_user_id: c.actor_user_id,
      acting_person_id: c.acting_person_id,
      root: { kind: body.kind, uuid: body.client_uuid, aggregate_id: body.aggregate_id },
      fences: [],
    };
  }
  private refs() {
    const m = this.pending();
    return m ? [m.root, ...m.fences] : [];
  }
  private async sendRoot(body: ArrivalServerCommand) {
    if (!this.store) return;
    await this.run(async (s, n) => {
      try {
        const marker = this.store!.write(this.markerFor(body), null);
        this.pending.set(marker);
        this.recoveryTarget = body.client_uuid;
      } catch (e) {
        this.syncMarker();
        throw e;
      }
      const r = await this.api.command(body, s);
      if (n !== this.epoch) return;
      this.accept(r, body.client_uuid);
    });
  }
  private readKnownMarker() {
    try {
      return this.store!.read();
    } finally {
      this.syncMarker();
    }
  }
  clearKnownResult() {
    if (this.knownOutcome()) {
      this.draft.set(null);
      this.latestCurrent.set(null);
      this.stale.set(true);
    }
    this.knownOutcome.set(null);
  }
  canReadKnown() {
    return (
      !!this.context() &&
      !!this.store &&
      !this.pending() &&
      !this.fault() &&
      !this.store?.fault &&
      !this.busy() &&
      this.online() &&
      this.action('Recover arrival outcomes') &&
      this.action('View arrival private') &&
      this.choices().some((f) => f.aggregate_id === this.aggregateId)
    );
  }
  private validateKnownReceipt(r: ArrivalOutcome, ref: ArrivalRef) {
    const c = this.context()!,
      o = r?.original;
    if (
      !c ||
      !o ||
      r.mode !== 'synthetic_execution' ||
      r.contract !== 'S06-A-1' ||
      r.real_authority !== 'unavailable' ||
      r.physical_operations !== 'unavailable' ||
      r.cohort_id !== this.target.cohort ||
      c.cohort_id !== this.target.cohort ||
      o.cohort_id !== c.cohort_id ||
      o.actor_user_id !== c.actor_user_id ||
      o.acting_person_id !== c.acting_person_id ||
      o.client_uuid !== ref.uuid ||
      o.aggregate_id !== ref.aggregate_id ||
      o.kind !== ref.kind ||
      !r.current ||
      !Number.isSafeInteger(r.current.aggregate_version) ||
      r.current.aggregate_version < 1 ||
      typeof r.current.source_current !== 'boolean' ||
      typeof r.current.confirmation_current !== 'boolean' ||
      !Number.isFinite(Date.parse(o.recorded_at)) ||
      !Number.isFinite(Date.parse(r.server_time))
    )
      throw Error('KNOWN_ORIGINAL_BINDING_OR_SHAPE_MISMATCH');
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    const validateDraft = (d: ArrivalServerDraft) => {
      if (
        !d ||
        !uuid.test(d.id) ||
        d.aggregate_id !== ref.aggregate_id ||
        d.actor_user_id !== c.actor_user_id ||
        !Number.isSafeInteger(d.version) ||
        d.version < 1 ||
        !Number.isSafeInteger(d.selection_revision) ||
        d.selection_revision < 1 ||
        !Array.isArray(d.member_ids) ||
        d.member_ids.length < 1 ||
        d.member_ids.length > 31 ||
        new Set(d.member_ids).size !== d.member_ids.length ||
        !d.member_ids.every((id) => uuid.test(id)) ||
        !d.placement ||
        !uuid.test(d.placement.centre_id) ||
        !uuid.test(d.placement.room_id) ||
        !uuid.test(d.source_id) ||
        !Number.isSafeInteger(d.source_version) ||
        d.source_version < 1 ||
        !Number.isSafeInteger(d.counter_version) ||
        d.counter_version < 1 ||
        !Number.isSafeInteger(d.aggregate_version) ||
        d.aggregate_version < 1 ||
        !Number.isSafeInteger(d.needs_revision) ||
        d.needs_revision < 1 ||
        !/^[a-f0-9]{64}$/i.test(d.source_sha256) ||
        !/^[a-f0-9]{64}$/i.test(d.identity_fingerprint) ||
        !/^[a-f0-9]{64}$/i.test(d.needs_sha256) ||
        (d.consumed_at !== null && !Number.isFinite(Date.parse(d.consumed_at))) ||
        (d.confirmation !== null &&
          (!uuid.test(d.confirmation.id) ||
            !Number.isFinite(Date.parse(d.confirmation.expires_at))))
      )
        throw Error('MALFORMED_OR_FOREIGN_CURRENT_DRAFT');
    };
    if (o.state === 'closed_without_execution') {
      if (!o.definitive_no_execution || o.result !== null) throw Error('INVALID_TERMINAL_OUTCOME');
    } else if (o.state === 'recorded') {
      if (
        o.definitive_no_execution ||
        !o.result ||
        o.result.kind !== (ref.kind === 'arrive' ? 'arrival' : 'draft')
      )
        throw Error('WRONG_TYPED_KNOWN_ORIGINAL');
      if (o.result.kind === 'draft') validateDraft(o.result.draft);
    } else throw Error('INVALID_ORIGINAL_STATE');
    if (r.current.draft !== null) validateDraft(r.current.draft);
  }
  async readKnownOriginal() {
    this.clearKnownResult();
    if (!this.canReadKnown()) return;
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    const ref: ArrivalRef = {
      uuid: this.knownUuid.trim(),
      kind: this.knownKind,
      aggregate_id: this.aggregateId,
    };
    if (
      !uuid.test(ref.uuid) ||
      !['draft_create', 'draft_edit', 'confirm', 'arrive'].includes(ref.kind)
    ) {
      this.notice.set(
        'Enter the exact action reference and its type. Nothing is assumed about whether it ran.',
      );
      return;
    }
    await this.run(async (signal, n) => {
      // Read/validate only; NEVER create/replace/clear a pending reference for this lookup.
      const before = this.readKnownMarker();
      if (before || this.fault()) throw Error('PENDING_OR_STORAGE_FAULT_USE_GRAPH_RECOVERY');
      const r = await this.api.outcome(ref.uuid, this.target.cohort, signal);
      if (n !== this.epoch) return;
      const after = this.readKnownMarker();
      if (after || this.fault()) throw Error('PENDING_OR_STORAGE_FAULT_USE_GRAPH_RECOVERY');
      if (
        this.aggregateId !== ref.aggregate_id ||
        this.knownUuid.trim() !== ref.uuid ||
        this.knownKind !== ref.kind
      )
        throw Error('LOOKUP_INPUT_CHANGED');
      this.validateKnownReceipt(r, ref);
      this.knownOutcome.set(copy(r));
      this.latestCurrent.set(copy(r));
      this.draft.set(r.current.draft ? copy(r.current.draft) : null);
      this.stale.set(true);
      this.manualSource = '';
      this.observed = false;
      this.formChanged = true;
      this.notice.set(
        'Original result loaded. Current values are separate; reload the family and use the current draft before applying anything. No observation or authority was renewed.',
      );
    });
  }
  private validate(r: ArrivalOutcome, ref: AnyRef) {
    const c = this.context(),
      m = this.pending(),
      o = r.original;
    if (
      !c ||
      !m ||
      m.api !== this.target.api ||
      m.cohort_id !== this.target.cohort ||
      c.cohort_id !== m.cohort_id ||
      c.actor_user_id !== m.actor_user_id ||
      c.acting_person_id !== m.acting_person_id ||
      r.cohort_id !== m.cohort_id ||
      r.contract !== 'S06-A-1' ||
      r.mode !== 'synthetic_execution' ||
      o.cohort_id !== m.cohort_id ||
      o.actor_user_id !== m.actor_user_id ||
      o.acting_person_id !== m.acting_person_id ||
      o.client_uuid !== ref.uuid ||
      o.kind !== ref.kind ||
      o.aggregate_id !== ref.aggregate_id
    )
      throw Error('ORIGINAL_OUTCOME_BINDING_MISMATCH');
    if (o.state === 'closed_without_execution') {
      if (!o.definitive_no_execution || o.result !== null) throw Error('INVALID_TERMINAL_OUTCOME');
    } else {
      if (o.definitive_no_execution || !o.result) throw Error('INVALID_RECORDED_OUTCOME');
      const kind = ref.kind === 'fence' ? 'fence' : ref.kind === 'arrive' ? 'arrival' : 'draft';
      if (o.result.kind !== kind) throw Error('WRONG_TYPED_ORIGINAL');
      if (
        ref.kind === 'fence' &&
        o.result.kind === 'fence' &&
        (o.result.target_uuid !== ref.target_uuid || o.result.target_kind !== ref.target_kind)
      )
        throw Error('FENCE_TARGET_MISMATCH');
    }
  }
  private accept(r: ArrivalOutcome, uuid: string) {
    const ref = this.refs().find((v) => v.uuid === uuid);
    if (!ref) throw Error('UNTRACKED_ORIGINAL_REFERENCE');
    this.validate(r, ref);
    this.resolved.set(uuid, copy(r));
    this.latestCurrent.set(copy(r));
    this.outcomes.set([...this.resolved.values()].map(copy));
    if (r.current.draft) this.draft.set(copy(r.current.draft));
    if (ref.kind === 'arrive' && r.original.state === 'recorded') this.draft.set(null);
    this.manualSource = '';
    this.observed = false;
    if (ref.kind === 'draft_create' || ref.kind === 'draft_edit') this.formChanged = false;
    if (ref.kind === 'confirm') this.formChanged = false;
    this.stale.set(true);
    const marker = this.pending()!;
    if (this.refs().every((v) => this.resolved.has(v.uuid))) {
      try {
        this.store!.clear(marker);
        this.pending.set(null);
        this.fault.set(false);
        this.notice.set(
          'Every original target AND fence outcome is known. Marker cleanup verified; fresh current inputs still required before a new command.',
        );
      } catch (e) {
        this.syncMarker();
        this.notice.set(
          this.error(e) +
            '. Original outcomes known, marker storage unreconciled; no new command or raw erasure.',
        );
      }
    } else
      this.notice.set(
        'This original outcome is known. Other target/fence references remain unresolved and retained; no replacement command.',
      );
  }
  async recover(uuid = this.recoveryTarget) {
    const c = this.context(),
      ref = this.refs().find((r) => r.uuid === uuid);
    if (!c || !ref || !this.action('Recover arrival outcomes') || this.busy()) return;
    await this.run(async (s, n) => {
      const r = await this.api.outcome(uuid, c.cohort_id, s);
      if (n !== this.epoch) return;
      this.accept(r, uuid);
    });
  }
  canFence(uuid = this.recoveryTarget) {
    const m = this.pending();
    return (
      this.target.commandsReleased &&
      !!m &&
      m.fences.length < 8 &&
      this.action('Close arrival commands') &&
      this.action('Recover arrival outcomes') &&
      !this.fault() &&
      !this.store?.fault &&
      !this.busy() &&
      this.online() &&
      this.refs().some((r) => r.uuid === uuid) &&
      !this.resolved.has(uuid) &&
      !m.fences.some((f) => f.target_uuid === uuid && !this.resolved.has(f.uuid))
    );
  }
  async fence() {
    if (!this.canFence() || !this.store) return;
    const previous = copy(this.pending()!),
      target = this.refs().find((r) => r.uuid === this.recoveryTarget)!,
      c = this.context()!,
      ref: ArrivalFenceRef = {
        kind: 'fence',
        uuid: crypto.randomUUID(),
        aggregate_id: target.aggregate_id,
        target_uuid: target.uuid,
        target_kind: target.kind,
      };
    const body: ArrivalServerCommand = {
      cohort_id: c.cohort_id,
      client_uuid: ref.uuid,
      aggregate_id: ref.aggregate_id,
      kind: 'fence',
      target_uuid: ref.target_uuid,
      target_kind: ref.target_kind,
    };
    await this.run(async (s, n) => {
      try {
        this.pending.set(
          this.store!.write({ ...previous, fences: [...previous.fences, ref] }, previous),
        );
      } catch (e) {
        this.syncMarker();
        throw e;
      }
      const r = await this.api.command(body, s);
      if (n !== this.epoch) return;
      this.accept(r, ref.uuid);
    });
  }
  references() {
    return this.refs();
  }
  resolvedUuid(uuid: string) {
    return this.resolved.has(uuid);
  }
  offline() {
    this.online.set(false);
    this.clear();
    this.notice.set(
      'Offline: private family, needs, evidence, results and form details were cleared. Pending action references are kept; nothing is resent automatically.',
    );
  }
  reconnect() {
    this.online.set(true);
    this.notice.set(
      'Back online. Reload your access and the current list, then recover any pending action. Nothing is sent automatically.',
    );
  }
  destroy() {
    this.clear();
  }
}

