import { computed, signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { neverArrived } from './lost-answer';
import {
  NORMAL_ARRIVAL_CONTRACT,
  NormalArrivalApi,
  NAActor,
  NACommandKind,
  NAContext,
  NACurrent,
  NADraft,
  NAConfirmation,
  NAOutcome,
  NAPlacement,
  NAReceipt,
  NAGlobalContext,
  NAOptions,
  NASelection,
  NAKey,
  NARejection,
} from './normal-arrival-api';
export interface NAStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface NAPending {
  namespace: typeof NORMAL_ARRIVAL_CONTRACT;
  environment: string;
  actor: NAActor;
  aggregate_id: string;
  kind: NACommandKind;
  uuid: string;
  attempt_id: string;
}
export const canonicalArrivalJSON = (value: unknown): string => JSON.stringify(canonical(value));
function canonical(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map(canonical)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, v]) => [k, canonical(v)]),
        )
      : value;
}
export async function arrivalRequestHash(body: unknown) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalArrivalJSON(body)))))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}
const same = (a: unknown, b: unknown) => canonicalArrivalJSON(a) === canonicalArrivalJSON(b),
  idsSame = (a: string[], b: string[]) => same([...a].sort(), [...b].sort()),
  uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const byKey = <T>(list: readonly T[], key: (v: T) => string) => [...list].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
const selectionFacts = (s: NASelection) => ({
  ...s,
  member_ids: [...s.member_ids].sort(),
  members: byKey(s.members, (m) => m.member_id),
  sources: byKey(s.sources, (v) => v.centre_id),
});
const countFacts = <T extends { rooms: { room_id: string }[] }>(c: T) => ({ ...c, rooms: byKey(c.rooms, (r) => r.room_id) });
/**
 * A family's arrival record as a person reviews it, for comparing two reads (E2E round 9, 11 Dec 2026). The read's own
 * time is left out; ids, people, stays, transfers, drafts, counters and reasons are compared as sets, keys in any order.
 */
function recordFacts(c: NACurrent): string {
  const { server_time: _time, ...record } = c;
  return canonicalArrivalJSON({
    ...record,
    aggregate: {
      ...c.aggregate,
      state: {
        stays: byKey(c.aggregate.state.stays, (s) => s.member_id),
        transfers: byKey(
          c.aggregate.state.transfers.map((t) => ({ ...t, member_ids: [...t.member_ids].sort() })),
          (t) => t.id,
        ),
      },
    },
    display: { ...c.display, members: byKey(c.display.members, (m) => m.member_id) },
    drafts: byKey(
      c.drafts.map((d) => ({ ...d, member_ids: [...d.member_ids].sort(), selection: selectionFacts(d.selection) })),
      (d) => d.id,
    ),
    draft_conflicts: byKey(c.draft_conflicts, (d) => d.draft_id + '\n' + d.draft_version),
    counters: byKey(
      c.counters.map((v) => ({ ...v, counts: countFacts(v.counts) })),
      (v) => v.centre_id,
    ),
    authority: { ...c.authority, reasons: [...c.authority.reasons].sort() },
  });
}
/** One destination centre of an options read, as a person reviews it, compared the same way. */
function centreFacts(c: NAOptions['items'][number]): string {
  return canonicalArrivalJSON({
    ...c,
    reasons: [...c.reasons].sort(),
    counts: c.counts && countFacts(c.counts),
    rooms: byKey(
      c.rooms.map((r) => ({ ...r, reasons: [...r.reasons].sort(), selection: r.selection && selectionFacts(r.selection) })),
      (r) => r.room_id,
    ),
  });
}
/**
 * Whether the destination options a person reviewed still read the same. Only options read for the same people compare;
 * the later read is its first page, so a reviewed centre missing from it counts only when that page is the whole list.
 */
function sameOptions(reviewed: NAOptions | null, latest: NAOptions | null): boolean {
  if (!reviewed || !latest) return true;
  const people = (o: NAOptions) => o.selected_needs.map((n) => n.member_id);
  if (!idsSame(people(reviewed), people(latest))) return true;
  const head = (o: NAOptions) =>
    canonicalArrivalJSON({
      aggregate_version: o.aggregate_version,
      identity_fingerprint: o.identity_fingerprint,
      needs_revision: o.needs_revision,
      selected_needs: byKey(o.selected_needs, (n) => n.member_id),
      members: byKey(o.members, (m) => m.member_id),
    });
  if (head(reviewed) !== head(latest)) return false;
  const before = new Map(reviewed.items.map((c) => [c.centre_id, centreFacts(c)]));
  if (latest.items.some((c) => before.get(c.centre_id) !== centreFacts(c))) return false;
  return latest.next_cursor !== null || reviewed.items.every((c) => latest.items.some((v) => v.centre_id === c.centre_id));
}
const unknownCounts = () => ({ present: null, present_families: null, reserved: null, reserved_families: null, available: null });
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const positive = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
const nonnegative = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function validSelection(s: NASelection | null): s is NASelection {
  return (
    !!s &&
    ['aggregate_id', 'family_id', 'family_barangay_id', 'centre_label', 'room_label'].every((k) => text(s[k as keyof NASelection])) &&
    positive(s.aggregate_version) &&
    hash(s.identity_fingerprint) &&
    nonnegative(s.needs_revision) &&
    Array.isArray(s.member_ids) &&
    s.member_ids.length > 0 &&
    s.member_ids.length <= 31 &&
    s.member_ids.every(text) &&
    new Set(s.member_ids).size === s.member_ids.length &&
    Array.isArray(s.members) &&
    s.members.length === s.member_ids.length &&
    s.members.every((m) => text(m.member_id) && text(m.label)) &&
    idsSame(
      s.members.map((m) => m.member_id),
      s.member_ids,
    ) &&
    text(s.placement?.centre_id) &&
    text(s.placement?.room_id) &&
    Array.isArray(s.sources) &&
    s.sources.length > 0 &&
    new Set(s.sources.map((v) => v.centre_id)).size === s.sources.length &&
    s.sources.some((v) => v.centre_id === s.placement.centre_id) &&
    s.sources.every(
      (v) =>
        ['centre_id', 'configuration_id', 'declaration_id', 'decision_id', 'counter_id'].every((k) => text(v[k as keyof typeof v])) &&
        [
          'profile_revision',
          'configuration_version',
          'inventory_revision',
          'dependency_revision',
          'policy_revision',
          'declaration_version',
          'material_version',
          'opening_generation',
          'counter_version',
        ].every((k) => positive(v[k as keyof typeof v])) &&
        hash(v.source_hash) &&
        hash(v.population_hash),
    )
  );
}
function validCounters(values: NAOutcome['original']['counter_results']) {
  return (
    Array.isArray(values) &&
    new Set(values.map((v) => v.centre_id)).size === values.length &&
    values.every(
      (v) =>
        text(v.centre_id) &&
        positive(v.opening_generation) &&
        positive(v.counter_version) &&
        v.counts &&
        ['present', 'present_families', 'reserved', 'reserved_families'].every((k) => nonnegative(v.counts[k as keyof typeof v.counts])) &&
        Array.isArray(v.counts.rooms) &&
        new Set(v.counts.rooms.map((r) => r.room_id)).size === v.counts.rooms.length &&
        v.counts.rooms.every(
          (r) =>
            text(r.room_id) &&
            ['present', 'present_families', 'reserved', 'reserved_families'].every((k) => nonnegative(r[k as keyof typeof r])),
        ),
    )
  );
}
function validDraft(d: NADraft) {
  return (
    text(d.id) &&
    positive(d.version) &&
    text(d.actor_user_id) &&
    d.purpose === 'arrival' &&
    positive(d.selection_revision) &&
    positive(d.aggregate_version) &&
    validSelection(d.selection) &&
    hash(d.selection_hash) &&
    d.selection.aggregate_id === d.aggregate_id &&
    idsSame(d.member_ids, d.selection.member_ids) &&
    same(d.placement, d.selection.placement) &&
    (d.confirmation === null || (text(d.confirmation?.token_id) && Number.isFinite(Date.parse(d.confirmation?.expires_at)))) &&
    (d.consumed_at === null || text(d.consumed_at))
  );
}

type RoomFact = 'unknown' | 'yes' | 'no' | null;
/**
 * A room's declared facts in plain words (E2E 11 Dec 2026: "Ready yes; accessible no; medical no; assisted no"). They come
 * from the center's approved readiness declaration. The server lets a room take people only when it is ready, and takes a
 * person who needs mobility, medical or assisted-evacuation support only where the room is accessible, has medical support
 * or has assisted-evacuation support (`normal-arrival/authority.ts`).
 */
export function roomSupportText(r: { ready: RoomFact; accessible: RoomFact; medical: RoomFact; assisted: RoomFact }): string {
  const fact = (v: RoomFact, yes: string, no: string, unknown: string) => (v === 'yes' ? yes : v === 'no' ? no : unknown);
  return [
    fact(r.ready, 'Ready for use', 'Not ready', 'Readiness not recorded'),
    fact(r.accessible, 'Accessible', 'Not accessible', 'Access not recorded'),
    fact(r.medical, 'Medical support', 'No medical support', 'Medical support not recorded'),
    fact(r.assisted, 'Assisted-evacuation support', 'No assisted-evacuation support', 'Assisted-evacuation support not recorded'),
  ].join(' · ');
}
export class NormalArrivalModel {
  readonly globalContext = signal<NAGlobalContext | null>(null);
  readonly context = signal<NAContext | null>(null);
  readonly selected = signal<string[]>([]);
  readonly placement = signal<NAPlacement | null>(null);
  readonly draft = signal<NADraft | null>(null);
  readonly confirmation = signal<NAConfirmation | null>(null);
  readonly current = signal<NACurrent | null>(null);
  readonly receipt = signal<NAReceipt | null>(null);
  readonly pending = signal<NAPending | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly latest = signal<NAContext | null>(null);
  /** True after "Compare latest arrival records" found the records as the person reviewed them; any later step clears it. */
  readonly unchanged = signal(false);
  readonly locked = computed(() => this.busy() || !!this.pending() || this.storageError() || this.conflict());
  readonly selectedRoom = computed(() => {
    const p = this.placement();
    return (
      this.context()
        ?.centres.find((c) => c.id === p?.centre_id)
        ?.rooms.find((r) => r.id === p?.room_id) ?? null
    );
  });
  readonly canSave = computed(() => {
    const c = this.context(),
      p = this.placement(),
      r = this.selectedRoom(),
      s = r?.selection;
    return (
      !this.locked() &&
      !!c?.capabilities.prepare &&
      c.options_complete &&
      this.selected().length > 0 &&
      this.selected().length <= 31 &&
      !this.draft()?.consumed_at &&
      this.selected().every((id) => c.members.some((m) => m.id === id && m.eligible)) &&
      idsSame(c.options_selected_member_ids, this.selected()) &&
      !!c.centres.find((v) => v.id === p?.centre_id)?.allowed &&
      !!r?.allowed &&
      !!s &&
      !!r.selection_hash &&
      s.aggregate_id === c.aggregate_id &&
      s.aggregate_version === c.aggregate_version &&
      same(s.placement, p) &&
      idsSame(s.member_ids, this.selected())
    );
  });
  private epoch = 0;
  private controller = new AbortController();
  private actor: NAActor | null = null;
  private aggregate = '';
  private optionPage: NAOptions | null = null;
  private latestRaw: { current: NACurrent; options: NAOptions | null } | null = null;
  constructor(
    private api: NormalArrivalApi,
    private storage: NAStorage,
    readonly environment: string,
    /** Now by the server's clock: the in-person check lasts two minutes, and a computer's clock can be further off. */
    private readonly serverNow: () => number = () => Date.now(),
  ) {}
  private key() {
    return (
      'milagros.normal-arrival.pending.v2:' +
      encodeURIComponent(this.environment) +
      ':' +
      encodeURIComponent(canonicalArrivalJSON(this.actor))
    );
  }
  async connect(actor: NAActor, aggregateId: string) {
    this.destroy();
    this.controller = new AbortController();
    this.actor = structuredClone(actor);
    this.aggregate = aggregateId;
    try {
      const raw = this.storage.getItem(this.key());
      if (raw) {
        const p = JSON.parse(raw) as NAPending;
        if (
          Object.keys(p).sort().join(',') !== 'actor,aggregate_id,attempt_id,environment,kind,namespace,uuid' ||
          p.namespace !== NORMAL_ARRIVAL_CONTRACT ||
          p.environment !== this.environment ||
          !same(p.actor, actor) ||
          !uuid.test(p.uuid) ||
          !uuid.test(p.attempt_id) ||
          !['registry', 'draft', 'confirm', 'arrive'].includes(p.kind) ||
          typeof p.aggregate_id !== 'string'
        )
          throw Error();
        this.pending.set(p);
      }
    } catch {
      this.storageError.set(true);
      this.error.set('The note of your last save couldn’t be read.');
    }
    await this.refresh();
  }
  destroy() {
    this.epoch++;
    this.controller.abort();
    this.clearProtected();
    this.pending.set(null);
    this.busy.set(false);
    this.conflict.set(false);
    this.storageError.set(false);
    this.actor = null;
  }
  private clearProtected() {
    this.globalContext.set(null);
    this.context.set(null);
    this.current.set(null);
    this.latest.set(null);
    this.latestRaw = null;
    this.unchanged.set(false);
    this.optionPage = null;
    this.draft.set(null);
    this.confirmation.set(null);
    this.selected.set([]);
    this.placement.set(null);
    this.receipt.set(null);
    this.error.set('');
  }
  private fail(e: unknown) {
    this.error.set(describeError(e));
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      const text = this.error();
      this.clearProtected();
      this.error.set(text);
    }
  }
  private checkCurrent(c: NACurrent) {
    if (
      !c ||
      c.contract !== NORMAL_ARRIVAL_CONTRACT ||
      !same(c.actor, this.actor) ||
      c.aggregate?.id !== this.aggregate ||
      !positive(c.aggregate.version) ||
      !Array.isArray(c.display?.members) ||
      new Set(c.display.members.map((m) => m.member_id)).size !== c.display.members.length ||
      !c.display.members.every((m) => text(m.member_id) && text(m.name) && typeof m.is_head === 'boolean') ||
      !Array.isArray(c.aggregate?.state?.stays) ||
      new Set(c.aggregate.state.stays.map((s) => s.member_id)).size !== c.aggregate.state.stays.length ||
      // Someone who left may be taken off the family since (FA-1, 25 Dec 2026): the family still opens. Anyone inside or on
      // the way has to be in it.
      !c.aggregate.state.stays.every(
        (s) =>
          (s.state === 'departed' || c.display.members.some((m) => m.member_id === s.member_id)) &&
          s.family_id === c.aggregate.family_id &&
          ['present', 'in_transit', 'departed'].includes(s.state) &&
          (s.state === 'present' ? text(s.placement?.centre_id) && text(s.placement?.room_id) : s.placement === null),
      ) ||
      !Array.isArray(c.aggregate.state.transfers) ||
      !c.aggregate.state.transfers.every(
        (t) =>
          text(t.id) &&
          Array.isArray(t.member_ids) &&
          (['received', 'cancelled'].includes(t.state) || t.member_ids.every((id) => c.display.members.some((m) => m.member_id === id))) &&
          ['reserved', 'in_transit', 'received', 'cancelled'].includes(t.state),
      ) ||
      !Array.isArray(c.drafts) ||
      !c.drafts.every((d) => validDraft(d) && d.aggregate_id === this.aggregate && d.actor_user_id === this.actor?.user_id) ||
      !Array.isArray(c.draft_conflicts) ||
      !c.draft_conflicts.every((d) => text(d.draft_id) && positive(d.draft_version) && d.reason === 'EXTERNAL_CHANGE') ||
      !validCounters(c.counters) ||
      typeof c.authority?.available !== 'boolean' ||
      !Array.isArray(c.authority.reasons) ||
      !c.authority.reasons.every(text) ||
      typeof c.capabilities?.arrival !== 'boolean' ||
      c.capabilities.transfer !== false ||
      c.capabilities.checkout !== false
    )
      throw new ApiError(409, 'ARRIVAL_IDENTITY_MISMATCH', 'Current arrival identity or shape is invalid.');
  }
  private project(raw: NACurrent, o: NAOptions | null): NAContext {
    const operations = this.globalContext()?.operations,
      eligible = (member: string) => {
        const stay = raw.aggregate.state.stays.find((s) => s.member_id === member),
          locked = raw.aggregate.state.transfers.some((t) => ['reserved', 'in_transit'].includes(t.state) && t.member_ids.includes(member));
        return (!stay || stay.state === 'departed') && !locked;
      };
    return {
      contract: NORMAL_ARRIVAL_CONTRACT,
      actor: raw.actor,
      aggregate_id: raw.aggregate.id,
      aggregate_version: raw.aggregate.version,
      family_name: raw.display.family_name,
      members: raw.display.members.map((m) => {
        const stay = raw.aggregate.state.stays.find((s) => s.member_id === m.member_id),
          n = o?.selected_needs.find((n) => n.member_id === m.member_id);
        return {
          id: m.member_id,
          name: m.name,
          eligible: eligible(m.member_id),
          reasons: eligible(m.member_id) ? [] : ['Recorded placement or active transfer blocks arrival'],
          needs_summary: n
            ? `Mobility ${n.mobility}; medical ${n.medical}; assisted ${n.assisted}`
            : 'Select members and check current support options',
          needs: n ? { mobility: n.mobility, medical: n.medical, assisted: n.assisted } : null,
          state: stay?.state ?? 'none',
          centre_id: stay?.placement?.centre_id ?? null,
          room_id: stay?.placement?.room_id ?? null,
          centre_name: o?.items.find((v) => v.centre_id === stay?.placement?.centre_id)?.label ?? null,
          room_name: o?.items.flatMap((v) => v.rooms).find((v) => v.room_id === stay?.placement?.room_id)?.label ?? null,
        };
      }),
      centres: (o?.items ?? []).map((c) => ({
        id: c.centre_id,
        name: c.label,
        limit: c.person_limit,
        counts: c.counts
          ? { ...c.counts, available: c.person_limit === null ? null : c.person_limit - c.counts.present - c.counts.reserved }
          : unknownCounts(),
        allowed: c.available,
        reasons: c.reasons,
        rooms: c.rooms.map((r) => {
          const s = r.selection,
            source = s?.sources.find((v) => v.centre_id === c.centre_id);
          return {
            id: r.room_id,
            name: r.label,
            limit: r.person_limit,
            counts: {
              present: r.present,
              reserved: r.reserved,
              present_families: r.present_families,
              reserved_families: r.reserved_families,
              available:
                r.person_limit === null || r.present === null || r.reserved === null ? null : r.person_limit - r.present - r.reserved,
            },
            allowed: r.available,
            reasons: r.reasons,
            support_summary: roomSupportText(r),
            binding:
              source && s
                ? {
                    ...source,
                    room_id: r.room_id,
                    selected_member_ids: s.member_ids,
                    identity_fingerprint: s.identity_fingerprint,
                    needs_revision: s.needs_revision,
                    affected_centres: s.sources.map((v) => ({
                      centre_id: v.centre_id,
                      counter_version: v.counter_version,
                      population_hash: v.population_hash,
                    })),
                  }
                : null,
            selection: s,
            selection_hash: r.selection_hash,
          };
        }),
      })),
      options_selected_member_ids: o?.selected_needs.map((n) => n.member_id) ?? [],
      options_complete: o?.complete_page === true,
      next_cursor: o?.next_cursor ?? null,
      capabilities: {
        prepare: !!operations?.draft && raw.capabilities.arrival,
        attest: !!operations?.confirm && raw.capabilities.arrival,
        arrive: !!operations?.arrive && raw.capabilities.arrival,
      },
      reasons: raw.authority.reasons,
      server_time: raw.server_time,
    };
  }
  private async fetchCurrent() {
    const global = await this.api.context(this.controller.signal);
    if (global.contract !== NORMAL_ARRIVAL_CONTRACT || !same(global.actor, this.actor) || !global.operations)
      throw new ApiError(409, 'ARRIVAL_IDENTITY_MISMATCH', 'Actual actor context changed.');
    return { global, raw: await this.api.current(this.aggregate, this.controller.signal) };
  }
  async refresh() {
    if (this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.unchanged.set(false);
    try {
      const { global, raw } = await this.fetchCurrent();
      if (epoch !== this.epoch) return;
      this.checkCurrent(raw);
      this.globalContext.set(global);
      this.current.set(raw);
      this.optionPage = null;
      this.context.set(this.project(raw, null));
      this.draft.set(null);
      this.confirmation.set(null);
      this.selected.set([]);
      this.placement.set(null);
      this.latest.set(null);
      this.conflict.set(false);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Puts the last command's receipt away, once the person moves on ("Record another arrival"). Never while one is unresolved. */
  clearReceipt() {
    if (!this.pending()) this.receipt.set(null);
  }
  private invalidate() {
    this.confirmation.set(null);
    this.receipt.set(null);
    this.latest.set(null);
    this.latestRaw = null;
    this.unchanged.set(false);
    this.error.set('');
  }
  chooseMember(id: string, on: boolean) {
    if (this.locked() || !this.context()?.members.find((m) => m.id === id)?.eligible) return;
    this.selected.update((ids) => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
    this.invalidate();
  }
  chooseRoom(centreId: string, roomId: string) {
    if (this.locked()) return;
    const c = this.context()?.centres.find((c) => c.id === centreId),
      r = c?.rooms.find((r) => r.id === roomId);
    if (!c?.allowed || !r?.allowed) return;
    this.placement.set({ centre_id: centreId, room_id: roomId });
    this.invalidate();
  }
  private checkOptions(o: NAOptions, raw: NACurrent, ids: string[]) {
    if (
      o.contract !== NORMAL_ARRIVAL_CONTRACT ||
      o.aggregate_id !== this.aggregate ||
      o.aggregate_version !== raw.aggregate.version ||
      o.complete_page !== true ||
      !Array.isArray(o.items) ||
      !idsSame(
        o.selected_needs.map((v) => v.member_id),
        ids,
      )
    )
      throw new ApiError(409, 'ARRIVAL_OPTIONS_MISMATCH', 'Destination options no longer match this exact selection.');
  }
  /**
   * FA-3 (25 Dec 2026): the rooms come with every center's head count, so one family inside whose resident account was turned
   * off refuses the whole list. The family on screen was read a moment before, so it is never the one meant: it stays, and
   * the page says whose account it is about instead of blaming its records.
   */
  private async readOptions(ids: string[], cursor?: string) {
    try {
      return await this.api.options(this.aggregate, ids, cursor, this.controller.signal);
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'EVAC_ACCOUNT_BLOCKED') throw e;
      throw new ApiError(
        409,
        'ARRIVAL_ROOMS_ACCOUNT_BLOCKED',
        'The rooms can’t be read right now: someone at one of the centers has a resident account that was turned off. Ask the Super Admin to reopen the pair settled as Same person in Duplicate accounts, or to check the household records.',
      );
    }
  }
  async options(more = false) {
    if (this.locked() || !this.selected().length) return;
    const epoch = this.epoch,
      ids = [...this.selected()];
    this.busy.set(true);
    this.unchanged.set(false);
    this.error.set('');
    try {
      const raw = await this.api.current(this.aggregate, this.controller.signal),
        o = await this.readOptions(ids, more ? (this.optionPage?.next_cursor ?? undefined) : undefined);
      if (epoch !== this.epoch) return;
      this.checkCurrent(raw);
      this.checkOptions(o, raw, ids);
      const merged =
        more && this.optionPage
          ? {
              ...o,
              items: [...this.optionPage.items, ...o.items.filter((v) => !this.optionPage!.items.some((p) => p.centre_id === v.centre_id))],
            }
          : o;
      this.optionPage = merged;
      this.current.set(raw);
      this.context.set(this.project(raw, merged));
      this.confirmation.set(null);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  loadMoreOptions() {
    if (!this.optionPage?.next_cursor) return Promise.resolve();
    return this.options(true);
  }
  /**
   * Reads the records again and compares them with the ones reviewed. E2E round 9 (11 Dec 2026): this raised "The reviewed
   * records changed" on every read, as it never compared. Now the same facts are compared on both sides (recordFacts,
   * sameOptions): when they match it says nothing changed; a conflict a write already reported stays until adopted.
   */
  async compare() {
    if (this.busy() || this.pending()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.unchanged.set(false);
    try {
      const raw = await this.api.current(this.aggregate, this.controller.signal),
        o = this.selected().length ? await this.api.options(this.aggregate, [...this.selected()], undefined, this.controller.signal) : null;
      if (epoch !== this.epoch) return;
      this.checkCurrent(raw);
      if (o) this.checkOptions(o, raw, this.selected());
      const reviewed = this.current();
      this.confirmation.set(null);
      if (!this.conflict() && reviewed && recordFacts(reviewed) === recordFacts(raw) && sameOptions(this.optionPage, o)) {
        this.latestRaw = null;
        this.latest.set(null);
        this.unchanged.set(true);
        return;
      }
      this.latestRaw = { current: raw, options: o };
      this.latest.set(this.project(raw, o));
      this.conflict.set(true);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  adopt() {
    if (!this.latestRaw || this.pending() || this.busy()) return;
    const { current, options } = this.latestRaw;
    this.current.set(current);
    this.optionPage = options;
    this.context.set(this.project(current, options));
    this.selected.set(this.selected().filter((id) => this.context()!.members.some((m) => m.id === id && m.eligible)));
    this.confirmation.set(null);
    this.draft.set(null);
    this.invalidate();
    this.conflict.set(false);
  }
  resumeDraft(id: string) {
    if (this.locked()) return;
    const d = this.current()?.drafts.find((d) => d.id === id);
    if (!d || d.actor_user_id !== this.actor?.user_id) return;
    this.draft.set(d);
    this.selected.set([...d.member_ids]);
    this.placement.set(structuredClone(d.placement));
    this.receipt.set(null);
    this.unchanged.set(false);
    this.setConfirmation(d);
  }
  private setConfirmation(d: NADraft) {
    this.confirmation.set(
      d.confirmation && !d.consumed_at
        ? {
            id: d.confirmation.token_id,
            draft_id: d.id,
            draft_version: d.version,
            selection_revision: d.selection_revision,
            actor: this.actor!,
            expires_at: d.confirmation.expires_at,
            binding: d.selection,
          }
        : null,
    );
  }
  async save() {
    const c = this.context(),
      room = this.selectedRoom(),
      s = room?.selection,
      d = this.draft();
    if (!this.canSave() || !c || !s) return;
    await this.command(
      'draft',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        expected_version: c.aggregate_version,
        draft_id: d?.id ?? null,
        expected_draft_version: d?.version ?? 0,
        selection: structuredClone(s),
      }),
      (b) => this.api.draft(this.aggregate, b),
    );
  }
  async attest(source: string) {
    const d = this.draft();
    if (
      this.locked() ||
      !this.context()?.capabilities.attest ||
      !d ||
      d.consumed_at ||
      !source.trim() ||
      source.length > 2000 ||
      !idsSame(d.member_ids, this.selected()) ||
      !same(d.placement, this.placement())
    )
      return;
    await this.command(
      'confirm',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        draft_id: d.id,
        expected_draft_version: d.version,
        selection_hash: d.selection_hash,
        physical_confirmed: true as const,
        manual_source: source.trim(),
      }),
      (b) => this.api.confirm(this.aggregate, b),
    );
  }
  async arrive() {
    const d = this.draft(),
      f = this.confirmation();
    if (
      this.locked() ||
      !this.context()?.capabilities.arrive ||
      !d ||
      d.consumed_at ||
      !f ||
      f.id !== d.confirmation?.token_id ||
      f.draft_version !== d.version ||
      !idsSame(d.member_ids, this.selected()) ||
      !same(d.placement, this.placement()) ||
      !Number.isFinite(Date.parse(f.expires_at)) ||
      Date.parse(f.expires_at) <= this.serverNow()
    )
      return;
    await this.command(
      'arrive',
      (key) => ({
        ...key,
        aggregate_id: this.aggregate,
        expected_version: this.context()!.aggregate_version,
        draft_id: d.id,
        expected_draft_version: d.version,
        confirmation_id: f.id,
        selection_hash: d.selection_hash,
      }),
      (b) => this.api.arrive(this.aggregate, b),
    );
  }
  private proof(e: unknown, p: NAPending, hash: string) {
    if (!(e instanceof ApiError) || ![400, 403, 404, 409, 422].includes(e.status)) return false;
    const r = (e.details as { rejection?: NARejection } | undefined)?.rejection;
    return (
      !!r &&
      r.namespace === p.namespace &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.kind === p.kind &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      r.request_hash === hash &&
      r.invocation === 'rejected_no_commit' &&
      r.original_uuid === 'not_resolved_by_this_proof' &&
      r.first_dispatch_only === true
    );
  }
  private async command<T extends NAKey>(kind: NACommandKind, build: (key: NAKey) => T, send: (body: T) => Promise<NAOutcome>) {
    if (this.locked() || !this.actor) return;
    const epoch = this.epoch,
      p: NAPending = {
        namespace: NORMAL_ARRIVAL_CONTRACT,
        environment: this.environment,
        actor: structuredClone(this.actor),
        aggregate_id: this.aggregate,
        kind,
        uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
      },
      body = build({ contract: NORMAL_ARRIVAL_CONTRACT, client_uuid: p.uuid, attempt_id: p.attempt_id });
    this.busy.set(true);
    this.unchanged.set(false);
    let dispatched = false;
    try {
      const hash = await arrivalRequestHash(body);
      if (epoch !== this.epoch) return;
      this.storage.setItem(this.key(), JSON.stringify(p));
      this.pending.set(p);
      let o: NAOutcome;
      try {
        dispatched = true;
        o = await send(body);
      } catch (e) {
        if (epoch !== this.epoch) return;
        if (this.proof(e, p, hash) && this.storage.getItem(this.key()) === JSON.stringify(p)) {
          this.storage.removeItem(this.key());
          this.pending.set(null);
          this.confirmation.set(null);
          if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
        }
        throw e;
      }
      if (epoch === this.epoch) this.accept(o, p, body);
    } catch (e) {
      if (epoch === this.epoch) {
        if (!dispatched) {
          this.storageError.set(true);
        }
        this.fail(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private accept(o: NAOutcome, p: NAPending, body?: NAKey) {
    const r = o?.original;
    this.checkCurrent(o?.current);
    const receiptValid =
      !!r &&
      r.namespace === p.namespace &&
      r.client_uuid === p.uuid &&
      r.attempt_id === p.attempt_id &&
      r.kind === p.kind &&
      r.aggregate_id === p.aggregate_id &&
      r.actor_user_id === p.actor.user_id &&
      r.acting_person_id === p.actor.person_id &&
      positive(r.aggregate_version) &&
      text(r.family_id) &&
      text(r.office_id) &&
      validCounters(r.counter_results) &&
      (r.kind === 'registry'
        ? r.selection === null
        : validSelection(r.selection) &&
          hash(r.selection_hash) &&
          r.selection.aggregate_id === p.aggregate_id &&
          r.selection.family_id === r.family_id &&
          text(r.draft_id) &&
          positive(r.draft_version));
    if (!receiptValid) throw new ApiError(409, 'ARRIVAL_RECEIPT_MISMATCH', 'Original receipt does not match this pending command.');
    if (body) {
      const b = body as NAKey & {
        selection?: NASelection;
        selection_hash?: string;
        draft_id?: string | null;
        expected_draft_version?: number;
        confirmation_id?: string;
      };
      if (
        (b.selection && !same(r.selection, b.selection)) ||
        (b.selection_hash && r.selection_hash !== b.selection_hash) ||
        (b.draft_id && r.draft_id !== b.draft_id) ||
        (b.expected_draft_version !== undefined && r.draft_version !== b.expected_draft_version + 1) ||
        (b.confirmation_id && r.confirmation_id !== b.confirmation_id) ||
        (p.kind === 'confirm' && !text(r.confirmation_id))
      )
        throw new ApiError(409, 'ARRIVAL_RECEIPT_MISMATCH', 'Original command differs from the exact dispatched selection or token.');
    }
    if (this.storage.getItem(this.key()) !== JSON.stringify(p))
      throw new ApiError(409, 'ARRIVAL_MARKER_CHANGED', 'Stored command reference changed.');
    this.storage.removeItem(this.key());
    this.pending.set(null);
    this.receipt.set(r);
    this.current.set(o.current);
    this.optionPage = null;
    this.context.set(this.project(o.current, null));
    const d = o.current.drafts.find((d) => d.id === r.draft_id);
    this.draft.set(d ?? null);
    this.confirmation.set(null);
    if (d) {
      this.selected.set([...d.member_ids]);
      this.placement.set(structuredClone(d.placement));
      this.setConfirmation(d);
    }
    this.conflict.set(false);
  }
  /**
   * An earlier save whose answer never came: asks the server what it saved; nothing is sent again. CI-1 (25 Dec 2026): a save
   * that never arrived kept its mark for good, and the desk could take no other family. When the server has nothing under its
   * number the family is read again, and only once that worked the mark goes; any other answer keeps it.
   */
  async recover() {
    const p = this.pending();
    if (!p || this.busy()) return;
    const epoch = this.epoch;
    let lost = false;
    this.busy.set(true);
    try {
      const o = await this.api.receipt(p.uuid, this.controller.signal);
      if (epoch === this.epoch) this.accept(o, p);
    } catch (e) {
      if (epoch !== this.epoch) return;
      lost = p.aggregate_id === this.aggregate && neverArrived(e, 'ARRIVAL_COMMAND_UNRESOLVED');
      if (!lost) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    if (lost) await this.letGo(p);
  }
  private async letGo(p: NAPending) {
    const epoch = this.epoch,
      was = this.current();
    await this.refresh();
    if (epoch !== this.epoch || !this.current() || this.current() === was) return;
    if (this.storage.getItem(this.key()) !== JSON.stringify(p)) return;
    this.storage.removeItem(this.key());
    this.pending.set(null);
    this.receipt.set(null);
    this.error.set('');
  }
}
