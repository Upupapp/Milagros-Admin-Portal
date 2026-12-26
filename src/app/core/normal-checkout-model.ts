import { computed, signal } from '@angular/core';
import { ApiError, noSuchRecord } from './api-client';
import { neverArrived } from './lost-answer';
import {
  NORMAL_CHECKOUT_CONTRACT as C,
  NormalCheckoutApi,
  NCActor,
  NCCommandKind,
  NCContext,
  NCCurrent,
  NCOptions,
  NCDraft,
  NCDeparture,
  NCDepartureInput,
  NCNoteField,
  NCSelection,
  NCCounters,
  NCCounterResult,
  NCOutcome,
  NCKey,
  NCRejection,
} from './normal-checkout-api';
export interface NCStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
export interface NCPending {
  namespace: typeof C;
  environment: string;
  actor: NCActor;
  aggregate_id: string;
  kind: NCCommandKind;
  uuid: string;
  attempt_id: string;
}
const blank = (): NCDepartureInput => ({
  reported_destination: { status: null, detail: '' },
  follow_up_note: { status: null, detail: '' },
});
export function canonicalCheckoutJSON(v: unknown): string {
  return JSON.stringify(
    Array.isArray(v)
      ? v.map((x) => JSON.parse(canonicalCheckoutJSON(x)))
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, x]) => [k, JSON.parse(canonicalCheckoutJSON(x))]),
          )
        : v,
  );
}
const same = (a: unknown, b: unknown) => canonicalCheckoutJSON(a) === canonicalCheckoutJSON(b),
  text = (v: unknown): v is string => typeof v === 'string' && v.length > 0,
  pos = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0,
  nn = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0,
  hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v),
  id = (v: unknown): v is string =>
    typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v),
  time = (v: unknown) =>
    typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) && Number.isFinite(Date.parse(v));
const keys = (v: unknown, k: string) =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(',') === k.split(',').sort().join(',');
const sorted = (a: string[], max = 100) =>
  Array.isArray(a) && a.length > 0 && a.length <= max && a.every(id) && a.every((v, i) => i === 0 || a[i - 1] < v);
const bad = () =>
  new ApiError(409, 'CHECKOUT_CONTRACT_MISMATCH', 'Checkout records could not be verified. Compare current records before proceeding.');
export async function checkoutRequestHash(v: unknown) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalCheckoutJSON(v)))))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');
}
export function checkoutDeparture(v: NCDepartureInput): NCDeparture | null {
  const out = {} as NCDeparture;
  for (const field of ['reported_destination', 'follow_up_note'] as const) {
    const n = v[field];
    if (n.status === 'not_known_or_not_provided') out[field] = { status: n.status, detail: null };
    else if (n.status === 'recorded' && n.detail.trim() && Array.from(n.detail.trim()).length <= 2000)
      out[field] = { status: n.status, detail: n.detail.trim() };
    else return null;
  }
  return out;
}
function note(v: NCDeparture) {
  return (
    keys(v, 'reported_destination,follow_up_note') &&
    Object.values(v).every(
      (n) =>
        keys(n, 'status,detail') &&
        (n.status === 'not_known_or_not_provided'
          ? n.detail === null
          : n.status === 'recorded' && text(n.detail) && n.detail === n.detail.trim() && Array.from(n.detail).length <= 2000),
    )
  );
}
const reasonCodes = [
  'ACTUAL_ACTOR_REQUIRED',
  'PERMISSION_REQUIRED',
  'EXIT_SCOPE_REQUIRED',
  'IDENTITY_CHANGED',
  'SOURCE_STAY_CHANGED',
  'MEMBER_NOT_PRESENT',
  'MEMBER_TRANSFER_LOCKED',
  'ONE_SOURCE_ROOM_REQUIRED',
  'COUNTER_CHANGED',
  'POPULATION_RECONCILIATION_REQUIRED',
  'RECORDED_SOURCE_UNRESOLVED',
  'DRAFT_CHANGED',
  'CONFIRMATION_REQUIRED',
  'CONFIRMATION_EXPIRED',
  'DEPENDENCY_UNAVAILABLE',
];
const reasons = (r: any) =>
  Array.isArray(r) &&
  r.every(
    (v) =>
      keys(v, 'code,source,detail') &&
      reasonCodes.includes(v.code) &&
      ['actor', 'identity', 'stay', 'population', 'counter', 'scope', 'dependency'].includes(v.source) &&
      text(v.detail),
  );
const authority = (a: any) =>
  keys(a, 'status,reasons') &&
  ['available', 'needs_reconciliation', 'unavailable'].includes(a.status) &&
  reasons(a.reasons) &&
  (a.status === 'available' ? a.reasons.length === 0 : a.reasons.length > 0);
const binding = (b: any) =>
  keys(b, 'centre_id,counter_id,opening_generation,counter_version,population_hash') &&
  id(b.centre_id) &&
  id(b.counter_id) &&
  pos(b.opening_generation) &&
  pos(b.counter_version) &&
  hash(b.population_hash);
function result(r: NCCounterResult) {
  const totals = (v: any) =>
    ['present', 'present_families', 'reserved', 'reserved_families'].every((k) => nn(v[k])) &&
    v.present_families <= v.present &&
    v.reserved_families <= v.reserved;
  return (
    keys(r, 'centre_id,opening_generation,counter_version,counts') &&
    id(r.centre_id) &&
    pos(r.opening_generation) &&
    pos(r.counter_version) &&
    keys(r.counts, 'present,present_families,reserved,reserved_families,rooms') &&
    totals(r.counts) &&
    Array.isArray(r.counts.rooms) &&
    new Set(r.counts.rooms.map((v) => v.room_id)).size === r.counts.rooms.length &&
    r.counts.rooms.every((v) => keys(v, 'room_id,present,present_families,reserved,reserved_families') && id(v.room_id) && totals(v))
  );
}
export function validCheckoutCounters(c: NCCounters) {
  if (!Array.isArray(c?.counter_reads) || !Array.isArray(c.counters) || typeof c.counters_complete !== 'boolean') return false;
  const rs = c.counter_reads;
  if (
    !rs.every(
      (r, i) =>
        id(r.centre_id) &&
        (i === 0 || rs[i - 1].centre_id < r.centre_id) &&
        // E2E 10 Dec 2026: the backend added `centre_label`; this strict check refused it, so every checkout read
        // "Checkout could not be verified". It is optional (older servers omit it): a name, or null when unreadable.
        (keys(r, 'centre_id,status,binding,result,reasons,checked_at') ||
          (keys(r, 'centre_id,centre_label,status,binding,result,reasons,checked_at') &&
            (r.centre_label === null || text(r.centre_label)))) &&
        time(r.checked_at) &&
        reasons(r.reasons) &&
        (r.status === 'current'
          ? binding(r.binding) &&
            result(r.result) &&
            r.binding.centre_id === r.centre_id &&
            r.result.centre_id === r.centre_id &&
            r.result.opening_generation === r.binding.opening_generation &&
            r.result.counter_version === r.binding.counter_version &&
            r.reasons.length === 0
          : r.status === 'unavailable' && r.binding === null && r.result === null && r.reasons.length > 0),
    )
  )
    return false;
  return (
    same(
      c.counters,
      rs.flatMap((r) => (r.status === 'current' ? [r.result] : [])),
    ) &&
    c.counters.every(result) &&
    (c.counters_complete ? rs.every((r) => r.status === 'current') : rs.some((r) => r.status === 'unavailable'))
  );
}
function selection(s: NCSelection) {
  return (
    keys(s, 'aggregate_id,aggregate_version,family_id,identity_fingerprint,stay_fingerprint,member_ids,source,sources') &&
    id(s.aggregate_id) &&
    pos(s.aggregate_version) &&
    id(s.family_id) &&
    hash(s.identity_fingerprint) &&
    hash(s.stay_fingerprint) &&
    sorted(s.member_ids, 31) &&
    keys(s.source, 'centre_id,room_id,centre_label,room_label,label_source,inventory_status,readonly') &&
    id(s.source.centre_id) &&
    id(s.source.room_id) &&
    text(s.source.centre_label) &&
    text(s.source.room_label) &&
    ['recorded_snapshot', 'current_lookup'].includes(s.source.label_source) &&
    ['current', 'archived'].includes(s.source.inventory_status) &&
    s.source.readonly === true &&
    Array.isArray(s.sources) &&
    sorted(s.sources.map((v) => v.centre_id)) &&
    s.sources.every(binding) &&
    s.sources.some((v) => v.centre_id === s.source.centre_id)
  );
}
function draft(d: NCDraft) {
  return (
    keys(
      d,
      'id,version,aggregate_id,actor_user_id,purpose,aggregate_version,selection_revision,selection,departure,selection_hash,confirmation,consumed_at',
    ) &&
    id(d.id) &&
    pos(d.version) &&
    id(d.aggregate_id) &&
    id(d.actor_user_id) &&
    d.purpose === 'checkout' &&
    pos(d.aggregate_version) &&
    pos(d.selection_revision) &&
    selection(d.selection) &&
    d.selection.aggregate_id === d.aggregate_id &&
    d.selection.aggregate_version === d.aggregate_version &&
    note(d.departure) &&
    hash(d.selection_hash) &&
    (d.confirmation === null ||
      (keys(d.confirmation, 'token_id,expires_at') && id(d.confirmation.token_id) && time(d.confirmation.expires_at))) &&
    (d.consumed_at === null || time(d.consumed_at))
  );
}
export class NormalCheckoutModel {
  readonly context = signal<NCContext | null>(null);
  readonly current = signal<NCCurrent | null>(null);
  readonly options = signal<NCOptions | null>(null);
  readonly draft = signal<NCDraft | null>(null);
  readonly pending = signal<NCPending | null>(null);
  readonly outcomes = signal<NCOutcome[]>([]);
  readonly error = signal('');
  /** N14: the address leads to no family (an id that can't be one, or nothing there): the page shows `app-not-here`. */
  readonly missing = signal(false);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly selected = signal<string[]>([]);
  readonly departure = signal<NCDepartureInput>(blank());
  readonly confirmation = signal<NCDraft['confirmation']>(null);
  readonly receipt = computed(() => this.outcomes().at(-1)?.original ?? null);
  readonly locked = computed(() => this.busy() || !!this.pending() || this.conflict() || this.storageError());
  readonly canSave = computed(
    () =>
      !this.locked() &&
      !!this.context()?.operations.draft &&
      !!this.current()?.capabilities.checkout &&
      !this.draft()?.consumed_at &&
      !!checkoutDeparture(this.departure()) &&
      this.reviewed(),
  );
  readonly canAttest = computed(
    () =>
      !this.locked() &&
      !!this.context()?.operations.confirm &&
      !!this.current()?.capabilities.checkout &&
      this.exactDraft() &&
      this.reviewed(),
  );
  readonly canCheckout = computed(
    () =>
      this.canAttest() &&
      !!this.context()?.operations.checkout &&
      !!this.confirmation() &&
      this.confirmation()!.token_id === this.draft()?.confirmation?.token_id &&
      Date.parse(this.confirmation()!.expires_at) > this.serverNow(),
  );
  /** The page's chance to hold what was ticked and typed before a refused read clears it (edge case N25). */
  beforeClear: () => void = () => {};
  private actor: NCActor | null = null;
  private aggregate = '';
  private epoch = 0;
  private controller = new AbortController();
  constructor(
    private api: NormalCheckoutApi,
    private storage: NCStorage,
    readonly environment: string,
    /** Now by the server's clock: the in-person check lasts two minutes, and a computer's clock can be further off. */
    private readonly serverNow: () => number = () => Date.now(),
  ) {}
  private key() {
    return (
      'milagros.normal-checkout.pending.v1:' +
      encodeURIComponent(this.environment) +
      ':' +
      encodeURIComponent(canonicalCheckoutJSON(this.actor))
    );
  }
  private clear() {
    this.context.set(null);
    this.current.set(null);
    this.options.set(null);
    this.draft.set(null);
    this.confirmation.set(null);
    this.selected.set([]);
    this.departure.set(blank());
    this.outcomes.set([]);
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.clear();
    this.actor = null;
    this.pending.set(null);
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.missing.set(false);
    this.error.set('');
  }
  async initialize(actor: NCActor, aggregateId: string) {
    this.destroy();
    this.controller = new AbortController();
    this.actor = structuredClone(actor);
    this.aggregate = aggregateId;
    if (!keys(actor, 'user_id,person_id') || !id(actor.user_id) || !text(actor.person_id)) {
      this.error.set('Your staff account couldn’t be checked, so nothing can be recorded. Sign out, sign in again, then open this page.');
      return;
    }
    if (!id(aggregateId)) {
      this.missing.set(true);
      return;
    }
    try {
      const raw = this.storage.getItem(this.key());
      if (raw) {
        const p = JSON.parse(raw) as NCPending;
        if (
          !keys(p, 'namespace,environment,actor,aggregate_id,kind,uuid,attempt_id') ||
          p.namespace !== C ||
          p.environment !== this.environment ||
          !same(p.actor, actor) ||
          !id(p.aggregate_id) ||
          !id(p.uuid) ||
          !id(p.attempt_id) ||
          !['draft', 'confirm', 'checkout'].includes(p.kind)
        )
          throw bad();
        this.pending.set(p);
      }
    } catch {
      this.storageError.set(true);
      this.error.set('The note of your last save couldn’t be read.');
    }
    await this.refresh();
  }
  /**
   * What staff read when something didn't finish (C1, 25 Dec 2026): records that couldn't be read, a save with no clear
   * answer (its card on the page says what to do), or a check that can't tell yet.
   */
  private unfinished(doing: 'read' | 'save' | 'check', refused: boolean): string {
    const why = refused ? 'You don’t have access to this family’s record now. Ask the Super Admin if you should.' : '';
    // Checking again never helps someone whose access was taken away (25 Dec 2026).
    if (doing === 'check') return 'We still can’t tell if it was saved. ' + (why || 'Check again in a moment, and don’t record it again.');
    if (doing === 'save' && this.pending()) return 'No clear answer came back.';
    if (doing === 'save') return why ? 'The departure was not recorded. ' + why : 'The departure was not recorded.';
    return (
      why ||
      (this.current()
        ? 'The newest records couldn’t be read. Check your connection, then try again.'
        : 'This family’s records couldn’t be read. Check your connection, then reload this page.')
    );
  }
  private fail(e: unknown, doing: 'read' | 'save' | 'check' = 'read') {
    const detail = e instanceof ApiError ? (e.details as { reason?: { reasons?: unknown }; reasons?: unknown } | undefined) : undefined;
    const actionable = detail?.reason?.reasons ?? detail?.reasons,
      refused = e instanceof ApiError && [401, 403].includes(e.status);
    this.error.set(this.unfinished(doing, refused));
    if (reasons(actionable) && Array.isArray(actionable) && actionable.length)
      this.error.update((v) => v + ' ' + actionable.map((r) => r.detail).join(' '));
    if (refused) {
      this.beforeClear();
      this.clear();
    }
  }
  private async checkCurrent(c: NCCurrent) {
    const a = c?.aggregate;
    if (
      !keys(
        c,
        'contract,actor,aggregate,display,drafts,draft_conflicts,authority,capabilities,server_time,counters,counter_reads,counters_complete',
      ) ||
      c.contract !== C ||
      !same(c.actor, this.actor) ||
      !a ||
      !keys(a, 'id,version,created_at,updated_at,family_id,household_id,owner_account_id,owner_user_id,barangay_id,office_id,state') ||
      a.id !== this.aggregate ||
      !pos(a.version) ||
      !['family_id', 'household_id', 'owner_account_id', 'barangay_id', 'office_id'].every((k) => id(a[k as 'family_id'])) ||
      // A walk-in family has no app sign-in: its owner_user_id is null (owner, 11 Dec 2026).
      !(a.owner_user_id === null || id(a.owner_user_id)) ||
      !time(a.created_at) ||
      !time(a.updated_at) ||
      !keys(a.state, 'stays,transfers') ||
      !Array.isArray(a.state?.stays) ||
      !Array.isArray(a.state.transfers) ||
      !keys(c.display, 'family_name,members') ||
      !text(c.display.family_name) ||
      !Array.isArray(c.display.members) ||
      new Set(c.display.members.map((m) => m.member_id)).size !== c.display.members.length ||
      !c.display.members.every(
        (m) => keys(m, 'member_id,name,is_head') && id(m.member_id) && text(m.name) && typeof m.is_head === 'boolean',
      ) ||
      new Set(a.state.stays.map((s) => s.member_id)).size !== a.state.stays.length ||
      // Someone who left may be taken off the family since (FA-1, 25 Dec 2026): the family still opens. Anyone inside or on
      // the way has to be in it.
      !a.state.stays.every(
        (s) =>
          keys(s, 'member_id,family_id,placement,state') &&
          (s.state === 'departed' || c.display.members.some((m) => m.member_id === s.member_id)) &&
          s.family_id === a.family_id &&
          ['present', 'in_transit', 'departed'].includes(s.state) &&
          (s.state === 'present' ? id(s.placement?.centre_id) && id(s.placement?.room_id) : s.placement === null),
      ) ||
      !a.state.transfers.every(
        (t) =>
          keys(t, 'id,family_id,member_ids,source,destination,state,receiver_user_id') &&
          id(t.id) &&
          t.family_id === a.family_id &&
          Array.isArray(t.member_ids) &&
          (['received', 'cancelled'].includes(t.state) || t.member_ids.every((m) => c.display.members.some((v) => v.member_id === m))) &&
          ['reserved', 'in_transit', 'received', 'cancelled'].includes(t.state),
      ) ||
      !Array.isArray(c.drafts) ||
      !c.drafts.every((d) => draft(d) && d.aggregate_id === a.id && d.actor_user_id === this.actor!.user_id) ||
      !Array.isArray(c.draft_conflicts) ||
      !c.draft_conflicts.every(
        (d) => keys(d, 'draft_id,draft_version,reason') && id(d.draft_id) && pos(d.draft_version) && d.reason === 'EXTERNAL_CHANGE',
      ) ||
      !authority(c.authority) ||
      !keys(c.capabilities, 'checkout,transfer') ||
      typeof c.capabilities.checkout !== 'boolean' ||
      c.capabilities.transfer !== false ||
      !validCheckoutCounters(c) ||
      !time(c.server_time) ||
      (!c.counters_complete && c.authority.status === 'available')
    )
      throw bad();
    if (!c.counter_reads.length && (c.authority.status === 'available' || c.capabilities.checkout || this.requiredCentres(c).length))
      throw bad();
    if (!this.requiredCentres(c).every((id) => c.counter_reads.some((r) => r.centre_id === id))) throw bad();
    for (const d of c.drafts) {
      if (d.selection_hash !== (await checkoutRequestHash({ namespace: C, selection: d.selection, departure: d.departure }))) throw bad();
    }
  }
  private requiredCentres(c: NCCurrent) {
    return [
      ...new Set([
        ...c.aggregate.state.stays.flatMap((s) => (s.state === 'present' && s.placement ? [s.placement.centre_id] : [])),
        ...c.aggregate.state.transfers.flatMap((t) =>
          ['reserved', 'in_transit'].includes(t.state) ? [t.source.centre_id, t.destination.centre_id] : [],
        ),
      ]),
    ];
  }
  private checkOptions(o: NCOptions, c: NCCurrent, members: string[]) {
    if (
      !keys(
        o,
        'contract,aggregate_id,aggregate_version,member_ids,source,authority,selection,complete,server_time,counters,counter_reads,counters_complete',
      ) ||
      o.contract !== C ||
      o.aggregate_id !== this.aggregate ||
      o.aggregate_version !== c.aggregate.version ||
      !same(o.member_ids, members) ||
      o.complete !== true ||
      !authority(o.authority) ||
      !validCheckoutCounters(o) ||
      !time(o.server_time) ||
      !this.requiredCentres(c).every((id) => o.counter_reads.some((r) => r.centre_id === id))
    )
      throw bad();
    if (o.authority.status === 'available') {
      const s = o.selection;
      if (
        !o.counters_complete ||
        !s ||
        !selection(s) ||
        !same(s.source, o.source) ||
        s.aggregate_id !== this.aggregate ||
        s.aggregate_version !== c.aggregate.version ||
        s.family_id !== c.aggregate.family_id ||
        !same(s.member_ids, members) ||
        !same(
          s.sources,
          o.counter_reads.map((r) => r.binding),
        ) ||
        !o.counter_reads.length ||
        !o.counters.find((r) => r.centre_id === s.source.centre_id)?.counts.rooms.some((r) => r.room_id === s.source.room_id) ||
        !s.member_ids.every((m) => {
          const stay = c.aggregate.state.stays.find((v) => v.member_id === m);
          return (
            stay?.state === 'present' &&
            stay.placement?.centre_id === s.source.centre_id &&
            stay.placement.room_id === s.source.room_id &&
            !c.aggregate.state.transfers.some((t) => ['reserved', 'in_transit'].includes(t.state) && t.member_ids.includes(m))
          );
        })
      )
        throw bad();
    } else if (o.selection !== null) throw bad();
  }
  private reviewed() {
    const o = this.options();
    return (
      !!o &&
      o.authority.status === 'available' &&
      o.counters_complete &&
      !!o.selection &&
      same(o.member_ids, this.selected()) &&
      o.aggregate_version === this.current()?.aggregate.version
    );
  }
  private exactDraft() {
    const d = this.draft();
    return (
      !!d &&
      !d.consumed_at &&
      same(d.selection, this.options()?.selection) &&
      same(d.departure, checkoutDeparture(this.departure())) &&
      same(d.selection.member_ids, this.selected())
    );
  }
  async refresh() {
    if (this.busy()) return;
    const epoch = this.epoch;
    let opening = false;
    this.busy.set(true);
    try {
      const ctx = await this.api.context(this.controller.signal);
      if (epoch !== this.epoch) return;
      if (
        !keys(ctx, 'contract,actor,office_ids,operations,source_checked,own_read_contract,server_time') ||
        ctx.contract !== C ||
        !same(ctx.actor, this.actor) ||
        !keys(ctx.operations, 'draft,confirm,checkout,transfer') ||
        !['draft', 'confirm', 'checkout'].every((k) => typeof ctx.operations[k as 'draft'] === 'boolean') ||
        ctx.operations.transfer !== false ||
        ctx.source_checked !== false ||
        ctx.own_read_contract !== 'S06-OWN-STAY-2' ||
        !time(ctx.server_time) ||
        !(ctx.office_ids === null || (Array.isArray(ctx.office_ids) && ctx.office_ids.every(id)))
      )
        throw bad();
      opening = true;
      const c = await this.api.current(this.aggregate, this.controller.signal);
      opening = false;
      if (epoch !== this.epoch) return;
      await this.checkCurrent(c);
      if (epoch !== this.epoch) return;
      this.missing.set(false);
      if (!this.pending()) this.error.set('');
      this.context.set(ctx);
      this.current.set(c);
      this.options.set(null);
      this.draft.set(null);
      this.confirmation.set(null);
      this.selected.set([]);
      this.departure.set(blank());
      this.conflict.set(false);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (opening && noSuchRecord(e)) this.missing.set(true);
      else this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  toggleMember(member: string, on: boolean) {
    if (this.locked() || this.draft()?.consumed_at) return;
    const c = this.current(),
      s = c?.aggregate.state.stays.find((s) => s.member_id === member);
    if (
      !s ||
      s.state !== 'present' ||
      c!.aggregate.state.transfers.some((t) => ['reserved', 'in_transit'].includes(t.state) && t.member_ids.includes(member))
    )
      return;
    const next = this.selected().filter((v) => v !== member);
    if (on) next.push(member);
    if (next.length > 31) return;
    this.selected.set(next.sort());
    this.options.set(null);
    this.confirmation.set(null);
  }
  setNote(field: NCNoteField, status: NCDepartureInput[NCNoteField]['status'], detail = '') {
    if (this.locked() || this.draft()?.consumed_at) return;
    this.departure.set({ ...this.departure(), [field]: { status, detail: status === 'recorded' ? detail : '' } });
    this.confirmation.set(null);
  }
  async reviewOptions() {
    if (this.locked() || !this.selected().length) return;
    await this.readNewest();
  }
  /**
   * After a refused departure (Kim, 17 Dec 2026): the newest records replace the old ones, so nothing stays locked. The
   * refused draft is dropped and nothing is sent. When they can't be read, `conflict` stays on and this can be tried again.
   */
  async renew() {
    if (this.busy() || this.pending() || this.storageError()) return;
    await this.readNewest(true);
  }
  /** Reads the family, then the room of the people chosen. Anyone who can't be checked out anymore is no longer chosen. */
  private async readNewest(afterRefusal = false) {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.current(this.aggregate, this.controller.signal);
      if (epoch !== this.epoch) return;
      await this.checkCurrent(c);
      if (epoch !== this.epoch) return;
      const members = this.stillChosen(c),
        o = members.length ? await this.api.options(this.aggregate, [...members], this.controller.signal) : null;
      if (epoch !== this.epoch) return;
      if (o) this.checkOptions(o, c, members);
      this.error.set('');
      this.current.set(c);
      this.selected.set(members);
      this.options.set(o);
      this.confirmation.set(null);
      if (afterRefusal) {
        this.draft.set(null);
        this.conflict.set(false);
      }
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** The chosen people who are still present, not in a transfer, and in one room. */
  private stillChosen(c: NCCurrent) {
    const { stays, transfers } = c.aggregate.state,
      place = (member: string) => stays.find((s) => s.member_id === member && s.state === 'present')?.placement,
      here = this.selected().filter(
        (member) =>
          !!place(member) && !transfers.some((t) => ['reserved', 'in_transit'].includes(t.state) && t.member_ids.includes(member)),
      );
    return here.filter((member) => same(place(member), place(here[0])));
  }
  resumeDraft(draftId: string) {
    if (this.locked()) return;
    const d = this.current()?.drafts.find((v) => v.id === draftId);
    if (!d) return;
    this.draft.set(structuredClone(d));
    this.selected.set([...d.selection.member_ids]);
    this.departure.set(
      Object.fromEntries(
        Object.entries(d.departure).map(([k, v]) => [k, { status: v.status, detail: v.detail ?? '' }]),
      ) as NCDepartureInput,
    );
    this.options.set(null);
    this.confirmation.set(null);
  }
  async save() {
    const o = this.options(),
      d = this.draft(),
      departure = checkoutDeparture(this.departure());
    if (!this.canSave() || !o?.selection || !departure) return;
    await this.command(
      'draft',
      (k) => ({
        ...k,
        aggregate_id: this.aggregate,
        expected_version: o.aggregate_version,
        draft_id: d?.id ?? null,
        expected_draft_version: d?.version ?? 0,
        selection: structuredClone(o.selection!),
        departure,
      }),
      (b) => this.api.save(b),
    );
  }
  async attest(source: string) {
    const d = this.draft();
    source = source.trim();
    if (!this.canAttest() || !d || !source || Array.from(source).length > 2000) return;
    await this.command(
      'confirm',
      (k) => ({
        ...k,
        aggregate_id: this.aggregate,
        draft_id: d.id,
        expected_draft_version: d.version,
        selection_hash: d.selection_hash,
        physical_confirmed: true as const,
        manual_source: source,
      }),
      (b) => this.api.confirm(b),
    );
  }
  async checkout() {
    const d = this.draft(),
      f = this.confirmation();
    if (!this.canCheckout() || !d || !f) return;
    await this.command(
      'checkout',
      (k) => ({
        ...k,
        aggregate_id: this.aggregate,
        expected_version: d.aggregate_version,
        draft_id: d.id,
        expected_draft_version: d.version,
        confirmation_id: f.token_id,
        selection_hash: d.selection_hash,
      }),
      (b) => this.api.checkout(b),
    );
  }
  private proof(e: unknown, p: NCPending, h: string) {
    const r = e instanceof ApiError ? (e.details as { rejection?: NCRejection })?.rejection : null;
    return (
      e instanceof ApiError &&
      [400, 403, 404, 409, 422].includes(e.status) &&
      !!r &&
      keys(
        r,
        'namespace,client_uuid,attempt_id,kind,actor_user_id,acting_person_id,request_hash,invocation,original_uuid,first_dispatch_only',
      ) &&
      r.namespace === C &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.kind === p.kind &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      r.request_hash === h &&
      r.invocation === 'rejected_no_commit' &&
      r.original_uuid === 'not_resolved_by_this_proof' &&
      r.first_dispatch_only === true
    );
  }
  private async command<T extends NCKey>(kind: NCCommandKind, build: (k: NCKey) => T, send: (b: T) => Promise<NCOutcome>) {
    if (this.locked() || !this.actor) return;
    const epoch = this.epoch,
      p: NCPending = {
        namespace: C,
        environment: this.environment,
        actor: structuredClone(this.actor),
        aggregate_id: this.aggregate,
        kind,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body = build({ contract: C, client_uuid: p.uuid, attempt_id: p.attempt_id });
    this.busy.set(true);
    let dispatched = false;
    try {
      const h = await checkoutRequestHash(body);
      if (epoch !== this.epoch) return;
      this.storage.setItem(this.key(), JSON.stringify(p));
      if (this.storage.getItem(this.key()) !== JSON.stringify(p)) throw bad();
      this.pending.set(p);
      let outcome: NCOutcome;
      try {
        dispatched = true;
        outcome = await send(body);
      } catch (e) {
        if (epoch !== this.epoch) return;
        if (this.proof(e, p, h) && this.storage.getItem(this.key()) === JSON.stringify(p)) {
          this.storage.removeItem(this.key());
          this.pending.set(null);
          this.confirmation.set(null);
          this.options.set(null);
          this.conflict.set(true);
        }
        throw e;
      }
      if (epoch === this.epoch) await this.accept(outcome, p, body);
    } catch (e) {
      if (epoch === this.epoch) {
        if (!dispatched) this.storageError.set(true);
        this.fail(e, 'save');
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private async accept(o: NCOutcome, p: NCPending, body?: NCKey) {
    const epoch = this.epoch;
    await this.checkCurrent(o?.current);
    if (epoch !== this.epoch) return;
    const r = o?.original;
    if (
      !keys(o, 'original,current') ||
      !keys(
        r,
        'namespace,client_uuid,attempt_id,kind,actor_user_id,acting_person_id,aggregate_id,aggregate_version,family_id,office_id,draft_id,draft_version,confirmation_id,selection,departure,selection_hash,counter_results,recorded_at',
      ) ||
      r.namespace !== C ||
      r.client_uuid !== p.uuid ||
      r.attempt_id !== p.attempt_id ||
      r.kind !== p.kind ||
      r.actor_user_id !== p.actor.user_id ||
      r.acting_person_id !== p.actor.person_id ||
      r.aggregate_id !== p.aggregate_id ||
      !pos(r.aggregate_version) ||
      !id(r.family_id) ||
      r.family_id !== o.current.aggregate.family_id ||
      !id(r.office_id) ||
      !id(r.draft_id) ||
      !pos(r.draft_version) ||
      !selection(r.selection) ||
      r.selection.aggregate_id !== p.aggregate_id ||
      r.selection.family_id !== r.family_id ||
      !note(r.departure) ||
      !hash(r.selection_hash) ||
      !time(r.recorded_at) ||
      !Array.isArray(r.counter_results) ||
      !r.counter_results.every(result) ||
      !(p.kind === 'checkout'
        ? same(
            r.counter_results.map((v) => v.centre_id),
            r.selection.sources.map((v) => v.centre_id),
          )
        : r.counter_results.length === 0) ||
      r.selection_hash !== (await checkoutRequestHash({ namespace: C, selection: r.selection, departure: r.departure }))
    )
      throw bad();
    if (epoch !== this.epoch) return;
    if ((p.kind !== 'draft' && !id(r.confirmation_id)) || (p.kind === 'draft' && r.confirmation_id !== null)) throw bad();
    for (const [i, v] of r.counter_results.entries()) {
      const s = r.selection.sources[i];
      if (v.opening_generation !== s.opening_generation || v.counter_version !== s.counter_version + (p.kind === 'checkout' ? 1 : 0))
        throw bad();
    }
    if (body) {
      const b = body as NCKey & {
        selection?: NCSelection;
        departure?: NCDeparture;
        selection_hash?: string;
        draft_id?: string | null;
        expected_draft_version: number;
        expected_version?: number;
        confirmation_id?: string;
      };
      if (
        (b.selection && !same(b.selection, r.selection)) ||
        (b.departure && !same(b.departure, r.departure)) ||
        (b.selection_hash && b.selection_hash !== r.selection_hash) ||
        (b.draft_id && b.draft_id !== r.draft_id) ||
        r.draft_version !== b.expected_draft_version + 1 ||
        (b.confirmation_id && b.confirmation_id !== r.confirmation_id) ||
        (b.expected_version !== undefined && r.aggregate_version !== b.expected_version + (p.kind === 'checkout' ? 1 : 0))
      )
        throw bad();
    }
    const d = o.current.drafts.find((v) => v.id === r.draft_id);
    const exact =
      !!d &&
      d.version === r.draft_version &&
      d.selection_hash === r.selection_hash &&
      same(d.selection, r.selection) &&
      same(d.departure, r.departure) &&
      (p.kind === 'draft'
        ? d.confirmation === null
        : p.kind === 'confirm'
          ? d.confirmation?.token_id === r.confirmation_id
          : d.confirmation?.token_id === r.confirmation_id && d.consumed_at !== null) &&
      (p.kind === 'checkout' || d.consumed_at === null);
    if (body && !exact) throw bad();
    if (d && d.confirmation && Date.parse(d.confirmation.expires_at) - Date.parse(o.current.server_time) > 120000) throw bad();
    if (this.storage.getItem(this.key()) !== JSON.stringify(p)) throw bad();
    if (epoch !== this.epoch) return;
    this.storage.removeItem(this.key());
    if (this.storage.getItem(this.key()) !== null) {
      this.storageError.set(true);
      throw bad();
    }
    this.error.set('');
    this.pending.set(null);
    this.outcomes.update((v) => [...v, structuredClone(o)]);
    this.current.set(o.current);
    this.draft.set(exact ? d! : null);
    this.confirmation.set(body && exact && d && !d.consumed_at ? d.confirmation : null);
    if (exact && d) {
      this.selected.set([...d.selection.member_ids]);
      this.departure.set(
        Object.fromEntries(
          Object.entries(d.departure).map(([k, v]) => [k, { status: v.status, detail: v.detail ?? '' }]),
        ) as NCDepartureInput,
      );
    } else {
      this.selected.set([]);
      this.departure.set(blank());
      this.options.set(null);
    }
    if (p.kind === 'checkout' || !body) this.options.set(null);
    this.conflict.set(false);
  }
  /**
   * An earlier save whose answer never came: asks the server what it saved; nothing is sent again. CI-1 (25 Dec 2026): a save
   * that never arrived kept its mark for good, and no other family could be checked out. When the server has nothing under its
   * number the family is read again, and only once that worked the mark goes; any other answer keeps it.
   */
  async recover() {
    const p = this.pending();
    if (!p || p.aggregate_id !== this.aggregate || this.busy()) return;
    const epoch = this.epoch;
    let lost = false;
    this.busy.set(true);
    try {
      const o = await this.api.receipt(p.uuid, this.controller.signal);
      if (epoch === this.epoch) await this.accept(o, p);
    } catch (e) {
      if (epoch !== this.epoch) return;
      lost = neverArrived(e, 'CHECKOUT_COMMAND_UNRESOLVED');
      if (!lost) this.fail(e, 'check');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    if (lost) await this.letGo(p);
  }
  private async letGo(p: NCPending) {
    const epoch = this.epoch,
      was = this.current();
    // Who was chosen and the notes stay; without a first read of the page there is nothing to keep.
    await (this.context() ? this.readNewest(true) : this.refresh());
    if (epoch !== this.epoch || !this.current() || this.current() === was) return;
    if (this.storage.getItem(this.key()) !== JSON.stringify(p)) return;
    this.storage.removeItem(this.key());
    this.pending.set(null);
    this.error.set('');
  }
}
