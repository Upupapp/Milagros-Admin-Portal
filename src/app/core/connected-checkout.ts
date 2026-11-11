import { validateBoundCheckoutOutcome } from './checkout-outcome';
import { validateCheckoutFamily } from './checkout-family';
import { signal } from '@angular/core';
import { ApiError } from './api-client';
import {
  SyntheticCheckoutApi,
  CheckoutContext,
  CheckoutFamily,
  CheckoutOutcome,
  CheckoutServerDraft,
  CheckoutServerCommand,
  CheckoutRootKind,
  CheckoutCommandKind,
  CheckoutFields,
  CheckoutDetail,
} from './synthetic-checkout-api';
import {
  CheckoutMarker,
  CheckoutMarkerStore,
  CheckoutRef,
  CheckoutFenceRef,
} from './checkout-marker';
import { ReferenceStorage } from './arrival-workbench';
import { CHECKOUT_TARGET } from './checkout-target';
type Target = { readonly api: string; readonly cohort: string; readonly commandsReleased: boolean };
type AnyRef = CheckoutRef | CheckoutFenceRef;
const copy = <T>(v: T): T => structuredClone(v);
export class ConnectedCheckout {
  readonly context = signal<CheckoutContext | null>(null);
  readonly choices = signal<
    { aggregate_id: string; family_id: string; label: string; version: number }[]
  >([]);
  readonly family = signal<CheckoutFamily | null>(null);
  readonly draft = signal<CheckoutServerDraft | null>(null);
  readonly pending = signal<CheckoutMarker | null>(null);
  readonly outcomes = signal<CheckoutOutcome[]>([]);
  readonly knownOutcome = signal<CheckoutOutcome | null>(null);
  knownUuid = '';
  knownKind: CheckoutRootKind = 'checkout_draft_create';
  readonly latestCurrent = signal<CheckoutOutcome | null>(null);
  readonly fault = signal(false);
  readonly busy = signal(false);
  readonly online = signal(true);
  readonly stale = signal(true);
  readonly notice = signal(
    'Load your current access to begin. Controls stay off until this stage is approved.',
  );
  aggregateId = '';
  sourceId = '';
  roomId = '';
  selected: string[] = [];
  destination: CheckoutDetail = { status: 'stated', detail: '' };
  followUp: CheckoutDetail = { status: 'stated', detail: '' };
  private invalidObservations = new Set<string>();
  manualSource = '';
  observed = false;
  recoveryTarget = '';
  formChanged = true;
  private epoch = 0;
  private controller: AbortController | null = null;
  private stores = new Map<string, CheckoutMarkerStore>();
  private store: CheckoutMarkerStore | null = null;
  private resolved = new Map<string, CheckoutOutcome>();
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private observationExpiry: ReturnType<typeof setTimeout> | null = null;
  constructor(
    readonly api: SyntheticCheckoutApi,
    private readonly storage: ReferenceStorage,
    readonly target: Target = CHECKOUT_TARGET,
  ) {}
  private cancel() {
    this.epoch++;
    this.controller?.abort();
    this.controller = null;
    this.busy.set(false);
  }
  clear() {
    if (this.draft()?.observation) this.invalidObservations.add(this.draft()!.observation!.id);
    this.cancel();
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    if (this.observationExpiry) clearTimeout(this.observationExpiry);
    this.observationExpiry = null;
    this.family.set(null);
    this.knownOutcome.set(null);
    this.knownUuid = '';
    this.knownKind = 'checkout_draft_create';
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
    this.destination = { status: 'stated', detail: '' };
    this.followUp = { status: 'stated', detail: '' };
    this.observed = false;
    this.recoveryTarget = '';
    this.formChanged = true;
    this.stale.set(true);
  }
  private error(e: unknown) {
    return e instanceof ApiError
      ? `${e.status} ${e.code}`
      : e instanceof Error
        ? e.message
        : 'UNAVAILABLE';
  }
  private syncMarker() {
    // Storage faults remain independent from known server outcomes.
    this.pending.set(this.store?.locked ? copy(this.store.locked) : null);
    this.fault.set(this.store?.fault ?? false);
  }
  private scheduleObservationExpiry() {
    if (this.observationExpiry) clearTimeout(this.observationExpiry);
    this.observationExpiry = null;
    const d = this.draft(),
      observation = d?.observation;
    if (!observation || d?.consumed_at) return;
    const expire = () => {
      if (this.draft()?.observation?.id !== observation.id) return;
      this.invalidObservations.add(observation.id);
      this.manualSource = '';
      this.observed = false;
      const latest = this.latestCurrent();
      if (latest?.current.draft?.observation?.id === observation.id)
        this.latestCurrent.set({
          ...copy(latest),
          current: { ...copy(latest.current), observation_current: false },
        });
      this.stale.set(true);
      this.notice.set(
        'Departure observation expired. Original issuance remains immutable; read current family and explicitly observe again. No command or renewal was sent.',
      );
    };
    const remaining = Date.parse(observation.expires_at) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) expire();
    else this.observationExpiry = setTimeout(expire, Math.min(remaining, 120000));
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
        'milagros-s06c.remote.v1:' +
        encodeURIComponent(this.target.api) +
        ':' +
        c.actor_user_id +
        ':' +
        encodeURIComponent(c.acting_person_id);
      let store = this.stores.get(key);
      if (!store) {
        store = new CheckoutMarkerStore(this.storage, key);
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
        c.contract !== 'S06-C-1' ||
        c.real_authority !== 'unavailable' ||
        c.physical_operations !== 'unavailable' ||
        typeof c.actor_user_id !== 'string' ||
        !c.actor_user_id ||
        typeof c.acting_person_id !== 'string' ||
        !c.acting_person_id ||
        !Array.isArray(c.actions) ||
        !c.actions.every((a) => typeof a === 'string') ||
        !Number.isFinite(Date.parse(c.server_time)) ||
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
      if (!c.actions.includes('View checkout private')) {
        this.notice.set(
          'Private checkout details withheld. This is not proof no families or outcomes exist.',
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
      this.notice.set('Pending reference binds another aggregate. Do not retarget it.');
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
    this.destination = { status: 'stated', detail: '' };
    this.followUp = { status: 'stated', detail: '' };
    await this.run(async (s, n) => {
      const f = await this.api.family(id, c.cohort_id, s);
      if (n !== this.epoch) return;
      if (f.cohort_id !== c.cohort_id || f.aggregate.id !== id)
        throw Error('FAMILY_IDENTITY_MISMATCH');
      validateCheckoutFamily(f, c, id);
      this.family.set(copy(f));
      this.stale.set(false);
      const dates = f.sources
        .filter((v) => v.policy)
        .map((v) => Date.parse(v.policy!.expires))
        .filter(Number.isFinite);
      const ms = Math.min(...dates) - Date.parse(f.server_time);
      if (Number.isFinite(ms) && ms > 0)
        this.expiry = setTimeout(
          () => {
            this.stale.set(true);
            this.selected = [];
            this.roomId = '';
            this.manualSource = '';
            this.observed = false;
            this.notice.set(
              'Independent exit policy period ended. New commands blocked; current authorized recovery remains separate. Read explicitly, no renewal.',
            );
          },
          Math.min(ms, 2147483647),
        );
      this.notice.set(
        'Current recorded presence and signed counters read. Admission warnings are separate from exit policy applicability.',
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
      this.action('Recover checkout outcomes') &&
      !!this.context() &&
      !!this.family() &&
      !!this.source()?.exit_applicable &&
      !!this.source()?.policy &&
      !this.source()!.policy!.revoked &&
      Date.parse(this.source()!.policy!.effective) <= Date.now() &&
      this.source()!.policy!.grants.some(
        (g) =>
          g?.actor_user_id === this.context()!.actor_user_id &&
          g.acting_person_id === this.context()!.acting_person_id,
      ) &&
      Date.parse(this.source()!.policy!.expires) > Date.now() &&
      !this.pending() &&
      !this.fault() &&
      !this.stale() &&
      !this.busy() &&
      this.online()
    );
  }
  select(id: string, v: boolean) {
    if (this.pending() || this.busy() || !this.action('Prepare checkout')) return;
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
    if (this.draft()?.observation) this.invalidObservations.add(this.draft()!.observation!.id);
    this.formChanged = true;
    this.observed = false;
    this.notice.set(
      'Unsaved input changed; original draft/receipt unchanged. Explicit new save/review required, including after value reversal.',
    );
  }
  chooseSource() {
    this.roomId = '';
    this.selected = [];
    this.changed();
  }
  chooseRoom() {
    this.selected = [];
    this.changed();
  }
  manualChanged() {
    if (this.draft()?.observation) this.invalidObservations.add(this.draft()!.observation!.id);
    this.observed = false;
  }
  private selectedPresent() {
    const f = this.family(),
      s = this.source();
    return (
      !!f &&
      !!s &&
      this.selected.length > 0 &&
      this.selected.length <= 31 &&
      new Set(this.selected).size === this.selected.length &&
      this.selected.every((id) =>
        f.aggregate.state.stays.some(
          (p) =>
            p.member_id === id &&
            p.family_id === f.aggregate.family_id &&
            p.state === 'present' &&
            p.placement?.centre_id === s.source.centre_id &&
            p.placement.room_id === this.roomId,
        ),
      ) &&
      !s.warnings.includes('recorded_room_mapping_unresolved:' + this.roomId) &&
      !f.aggregate.state.transfers.some(
        (t) =>
          ['reserved', 'in_transit'].includes(t.state) &&
          t.member_ids.some((id) => this.selected.includes(id)),
      )
    );
  }
  validSelection() {
    return (
      this.selectedPresent() &&
      [this.destination, this.followUp].every(
        (d) =>
          ['stated', 'unknown', 'refused'].includes(d.status) &&
          !!d.detail.trim() &&
          d.detail.trim().length <= 2000,
      )
    );
  }
  private fields(): CheckoutFields {
    const f = this.family(),
      s = this.source();
    if (!f || !s || !s.policy || !this.validSelection())
      throw Error('EXPLICIT_CANONICAL_SELECTION_SOURCE_ROOM_REQUIRED');
    return {
      aggregate_version: f.aggregate.version,
      source_id: s.source.id,
      source_version: s.source.version,
      source_sha256: s.source_sha256,
      counter_version: s.counter.version,
      identity_fingerprint: f.identity_fingerprint,
      needs_revision: f.needs_revision,
      needs_sha256: f.needs_sha256,
      mapping_sha256: s.mapping_sha256,
      policy_id: s.policy.id,
      policy_version: s.policy.version,
      policy_trust_revision: s.policy.trust_revision,
      destination: copy(this.destination),
      follow_up: copy(this.followUp),
      member_ids: [...this.selected],
      source_placement: { centre_id: s.source.centre_id, room_id: this.roomId },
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
      d.source_placement.room_id === this.roomId &&
      d.source_id === s.source.id &&
      d.source_version === s.source.version &&
      d.source_placement.centre_id === s.source.centre_id &&
      d.identity_fingerprint === f.identity_fingerprint &&
      d.source_sha256 === s.source_sha256 &&
      d.counter_version === s.counter.version &&
      d.aggregate_version === f.aggregate.version &&
      d.needs_revision === f.needs_revision &&
      d.needs_sha256 === f.needs_sha256 &&
      d.mapping_sha256 === s.mapping_sha256 &&
      d.policy_id === s.policy?.id &&
      d.policy_version === s.policy?.version &&
      d.policy_trust_revision === s.policy?.trust_revision &&
      JSON.stringify(d.destination) === JSON.stringify(this.destination) &&
      JSON.stringify(d.follow_up) === JSON.stringify(this.followUp) &&
      this.selectedPresent() &&
      JSON.stringify([...d.member_ids].sort()) === JSON.stringify([...this.selected].sort())
    );
  }
  adoptDraft() {
    const d = this.draft(),
      f = this.family();
    if (!d || !f || this.pending() || this.busy() || d.aggregate_id !== f.aggregate.id) return;
    this.sourceId = d.source_id;
    this.roomId = d.source_placement.room_id;
    this.selected = [...d.member_ids];
    this.destination = copy(d.destination);
    this.followUp = copy(d.follow_up);
    this.manualSource = '';
    this.observed = false;
    this.formChanged = false;
    this.notice.set('Current own draft explicitly adopted; old receipt is not a new observation.');
  }
  newForm() {
    if (this.pending() || this.busy()) return;
    if (this.draft()?.observation) this.invalidObservations.add(this.draft()!.observation!.id);
    this.draft.set(null);
    this.destination = { status: 'stated', detail: '' };
    this.followUp = { status: 'stated', detail: '' };
    this.selected = [];
    this.roomId = '';
    this.manualSource = '';
    this.observed = false;
    this.formChanged = true;
  }
  async save() {
    if (!this.canNew('Prepare checkout')) return;
    const c = this.context()!,
      d = this.draft();
    let fields: CheckoutFields;
    try {
      fields = this.fields();
    } catch (e) {
      this.notice.set(this.error(e));
      return;
    }
    const body: CheckoutServerCommand =
      d && !d.consumed_at
        ? {
            cohort_id: c.cohort_id,
            client_uuid: crypto.randomUUID(),
            aggregate_id: this.aggregateId,
            kind: 'checkout_draft_edit',
            draft_id: d.id,
            expected_draft_version: d.version,
            fields,
          }
        : {
            cohort_id: c.cohort_id,
            client_uuid: crypto.randomUUID(),
            aggregate_id: this.aggregateId,
            kind: 'checkout_draft_create',
            fields,
          };
    await this.sendRoot(body);
  }
  async observe() {
    if (
      !this.canNew('Observe checkout') ||
      !this.draftMatches() ||
      this.formChanged ||
      !this.observed ||
      !this.manualSource.trim() ||
      this.manualSource.trim().length > 2000
    )
      return;
    const c = this.context()!,
      d = this.draft()!;
    await this.sendRoot({
      cohort_id: c.cohort_id,
      client_uuid: crypto.randomUUID(),
      aggregate_id: this.aggregateId,
      kind: 'checkout_observe',
      draft_id: d.id,
      expected_draft_version: d.version,
      departure_observed: true,
      manual_source: this.manualSource.trim(),
    });
  }
  observationCurrent() {
    const d = this.draft();
    if (
      !d?.observation ||
      this.currentOutcomeSuperseded() ||
      d.consumed_at ||
      this.formChanged ||
      !this.draftMatches() ||
      this.invalidObservations.has(d.observation.id)
    )
      return false;
    const last = this.latestCurrent();
    return (
      last?.current.draft?.id === d.id &&
      last.current.draft.version === d.version &&
      !!last.current.observation_current &&
      Date.parse(d.observation.expires_at) > Date.now() &&
      (this.source()?.exit_applicable ?? false)
    );
  }
  currentOutcomeSuperseded() {
    const latest = this.latestCurrent(), family = this.family();
    if (!latest || !family) return false;
    if (latest.current.aggregate_version !== family.aggregate.version) return true;
    const counter = latest.current.counter;
    return !!counter && !family.sources.some(
      (source) => source.counter.source_id === counter.source_id && source.counter.version === counter.version,
    );
  }
  async checkout() {
    if (!this.canNew('Execute checkout') || !this.observationCurrent()) return;
    const c = this.context()!,
      d = this.draft()!;
    await this.sendRoot({
      cohort_id: c.cohort_id,
      client_uuid: crypto.randomUUID(),
      aggregate_id: this.aggregateId,
      kind: 'checkout',
      draft_id: d.id,
      expected_draft_version: d.version,
      expected_aggregate_version: this.family()!.aggregate.version,
    });
  }
  private markerFor(body: CheckoutServerCommand): CheckoutMarker {
    const c = this.context()!;
    if (body.kind === 'checkout_fence') throw Error('ROOT_CANNOT_BE_FENCE');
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
  private async sendRoot(body: CheckoutServerCommand) {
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
      this.action('Recover checkout outcomes') &&
      this.action('View checkout private') &&
      this.choices().some((f) => f.aggregate_id === this.aggregateId)
    );
  }
  private validateKnownReceipt(r: CheckoutOutcome, ref: CheckoutRef) {
    validateBoundCheckoutOutcome(r, this.context()!, this.target, ref);
  }
  async readKnownOriginal() {
    this.clearKnownResult();
    if (!this.canReadKnown()) return;
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    const ref: CheckoutRef = {
      uuid: this.knownUuid.trim(),
      kind: this.knownKind,
      aggregate_id: this.aggregateId,
    };
    if (
      !uuid.test(ref.uuid) ||
      !['checkout_draft_create', 'checkout_draft_edit', 'checkout_observe', 'checkout'].includes(
        ref.kind,
      )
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
      this.scheduleObservationExpiry();
      this.stale.set(true);
      this.manualSource = '';
      this.observed = false;
      this.formChanged = true;
      this.notice.set(
        'Known original read explicitly. Current values are separate; read current family and explicitly adopt the current draft before any apply. No observation or authority renewed.',
      );
    });
  }
  private validate(r: CheckoutOutcome, ref: AnyRef) {
    const m = this.pending(),
      c = this.context();
    if (
      !m ||
      !c ||
      m.api !== this.target.api ||
      m.cohort_id !== c.cohort_id ||
      m.actor_user_id !== c.actor_user_id ||
      m.acting_person_id !== c.acting_person_id
    )
      throw Error('ORIGINAL_OUTCOME_BINDING_MISMATCH');
    validateBoundCheckoutOutcome(r, c, this.target, ref);
  }
  private accept(r: CheckoutOutcome, uuid: string) {
    const ref = this.refs().find((v) => v.uuid === uuid);
    if (!ref) throw Error('UNTRACKED_ORIGINAL_REFERENCE');
    this.validate(r, ref);
    this.resolved.set(uuid, copy(r));
    this.latestCurrent.set(copy(r));
    this.outcomes.set([...this.resolved.values()].map(copy));
    if (r.current.draft) this.draft.set(copy(r.current.draft));
    if (ref.kind === 'checkout' && r.original.state === 'recorded') this.draft.set(null);
    this.scheduleObservationExpiry();
    this.manualSource = '';
    this.observed = false;
    if (ref.kind === 'checkout_draft_create' || ref.kind === 'checkout_draft_edit')
      this.formChanged = false;
    if (ref.kind === 'checkout_observe') this.formChanged = false;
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
    if (!c || !ref || !this.action('Recover checkout outcomes') || this.busy()) return;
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
      this.action('Close checkout commands') &&
      this.action('Recover checkout outcomes') &&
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
      ref: CheckoutFenceRef = {
        kind: 'checkout_fence',
        uuid: crypto.randomUUID(),
        aggregate_id: target.aggregate_id,
        target_uuid: target.uuid,
        target_kind: target.kind,
      };
    const body: CheckoutServerCommand = {
      cohort_id: c.cohort_id,
      client_uuid: ref.uuid,
      aggregate_id: ref.aggregate_id,
      kind: 'checkout_fence',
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
