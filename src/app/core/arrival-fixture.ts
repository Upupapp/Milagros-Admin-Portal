/** NEW volatile frontend fixture. No HTTP, operational adapter or real evacuation authority. */
export type ArrivalKind = 'draft_create' | 'draft_edit' | 'confirmation' | 'arrival';
export type FixtureActor = 'operator' | 'limited';
export type Transport = 'deliver' | 'lose_after_commit' | 'drop_before_forward' | 'delay';
export type ArrivalScenario =
  | 'ready'
  | 'baseline_unknown'
  | 'needs_zero'
  | 'room_zero'
  | 'shared_low'
  | 'linked_active'
  | 'room_archived'
  | 'source_expired';
export interface RecoveryRef {
  actor: string;
  api: string;
  kind: ArrivalKind;
  uuid: string;
}
export interface FixtureMember {
  id: string;
  label: string;
  mobility: 'none' | 'required' | 'unknown';
}
export interface FixtureRoom {
  id: string;
  label: string;
  accessible: boolean;
  limit: number;
}
export interface ArrivalDraft {
  id: string;
  version: number;
  selection_revision: number;
  actor: string;
  member_ids: string[];
  room_id: string;
  aggregate_version: number;
  source_revision: number;
  needs_revision: number;
  consumed: boolean;
  confirmation: {
    id: string;
    actor: string;
    selection_revision: number;
    aggregate_version: number;
    source_revision: number;
    needs_revision: number;
    expires: number;
    manual_source: string;
  } | null;
}
export interface ArrivalReceipt {
  uuid: string;
  kind: ArrivalKind;
  actor: string;
  api: string;
  outcome: 'committed' | 'closed_without_execution';
  original: {
    aggregate_version: number;
    draft: ArrivalDraft | null;
    present: { member_id: string; room_id: string }[];
    event_count: number;
  };
}
export interface FixtureCommand {
  kind: ArrivalKind;
  uuid: string;
  actor: string;
  draft_id: string | null;
  expected_aggregate: number;
  expected_draft: number | null;
  member_ids?: string[];
  room_id?: string;
  observed?: boolean;
  manual_source?: string;
}
interface Ledger {
  kind: ArrivalKind;
  digest: string;
  receipt: ArrivalReceipt;
}
interface FixtureState {
  aggregate_version: number;
  draft: ArrivalDraft | null;
  present: { member_id: string; room_id: string }[];
  events: { kind: string; member_ids: string[]; room_id: string | null }[];
  ledger: Record<string, Ledger>;
}
export interface FixtureView {
  api: string;
  family_id: string;
  centre_id: string;
  aggregate_version: number;
  source_revision: number;
  needs_revision: number;
  clock: number;
  qualification_expires: number;
  source_id: string;
  qualified: boolean;
  baseline_known: boolean;
  shared_limit: number;
  rooms: FixtureRoom[];
  members: FixtureMember[];
  present: FixtureState['present'];
  draft: ArrivalDraft | null;
  confirmation_current: boolean;
  events: FixtureState['events'];
  present_persons: number;
  present_families: number;
  room_counts: { room_id: string; present: number }[];
}
export function immutable<T>(v: T): T {
  const copy = structuredClone(v);
  const freeze = (x: unknown) => {
    if (x && typeof x === 'object') {
      Object.values(x).forEach(freeze);
      Object.freeze(x);
    }
  };
  freeze(copy);
  return copy;
}
export class FixtureProblem extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
function fail(code: string): never {
  throw new FixtureProblem(code);
}
export class ArrivalFixture {
  readonly api = 'local-volatile-arrival:' + crypto.randomUUID();
  readonly family_id = crypto.randomUUID();
  readonly centre_id = crypto.randomUUID();
  readonly source_id = crypto.randomUUID();
  readonly operator = '00000000-0000-4000-8000-00000000a001';
  readonly limited = '00000000-0000-4000-8000-00000000a002';
  readonly members: FixtureMember[] = Array.from({ length: 33 }, (_, i) => ({
    id: crypto.randomUUID(),
    label: 'NEW SYNTHETIC member ' + (i + 1),
    mobility: i === 1 ? 'required' : i === 2 ? 'unknown' : 'none',
  }));
  readonly rooms: FixtureRoom[] = [
    { id: crypto.randomUUID(), label: 'NEW SYNTHETIC room1', accessible: false, limit: 2 },
    { id: crypto.randomUUID(), label: 'NEW SYNTHETIC room2', accessible: true, limit: 2 },
  ];
  clock = Date.parse('2026-10-17T00:00:00.000Z');
  readonly qualification_expires = this.clock + 3_600_000;
  source_revision = 1;
  needs_revision = 1;
  scenario: ArrivalScenario = 'ready';
  revoked = false;
  viewAs = false;
  calls = 0;
  reads = 0;
  fences = 0;
  private state: FixtureState = {
    aggregate_version: 1,
    draft: null,
    present: [],
    events: [],
    ledger: {},
  };
  private queue: Promise<unknown> = Promise.resolve();
  private serial<T>(fn: () => T): Promise<T> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => undefined);
    return next;
  }
  actor(role: FixtureActor) {
    return role === 'operator' ? this.operator : this.limited;
  }
  authorize(actor: string) {
    if (actor !== this.operator || this.revoked || this.viewAs) fail('PRIVATE_ACTION_UNAVAILABLE');
  }
  configure(s: ArrivalScenario) {
    this.scenario = s;
    this.source_revision++;
    this.needs_revision = s === 'needs_zero' ? 0 : 1;
  }
  advance(ms: number) {
    this.clock += Math.max(0, ms);
  }
  private qualified() {
    return this.scenario !== 'source_expired' && this.clock < this.qualification_expires;
  }
  private confirmationCurrent(d: ArrivalDraft | null) {
    const c = d?.confirmation;
    return !!(
      d &&
      !d.consumed &&
      c &&
      c.actor === this.operator &&
      c.expires > this.clock &&
      c.selection_revision === d.selection_revision &&
      c.aggregate_version === this.state.aggregate_version &&
      c.source_revision === this.source_revision &&
      c.needs_revision === this.needs_revision &&
      this.qualified()
    );
  }
  view(actor: string): FixtureView {
    this.authorize(actor);
    this.reads++;
    const s = this.state;
    return immutable({
      api: this.api,
      family_id: this.family_id,
      centre_id: this.centre_id,
      aggregate_version: s.aggregate_version,
      source_revision: this.source_revision,
      needs_revision: this.needs_revision,
      clock: this.clock,
      qualification_expires: this.qualification_expires,
      source_id: this.source_id,
      qualified: this.qualified(),
      baseline_known: this.scenario !== 'baseline_unknown',
      shared_limit: this.scenario === 'shared_low' ? 1 : 3,
      rooms: this.rooms.map((r, i) => ({
        ...r,
        limit: this.scenario === 'room_zero' && i === 0 ? 0 : r.limit,
      })),
      members: this.members,
      present: s.present,
      draft: s.draft,
      confirmation_current: this.confirmationCurrent(s.draft),
      events: s.events,
      present_persons: s.present.length,
      present_families: s.present.length ? 1 : 0,
      room_counts: this.rooms.map((r) => ({
        room_id: r.id,
        present: s.present.filter((p) => p.room_id === r.id).length,
      })),
    });
  }
  private eligible(ids: string[], roomId: string, state: FixtureState) {
    if (!ids.length || ids.length > 31 || new Set(ids).size !== ids.length)
      fail('SELECT_1_TO_31_UNIQUE_MEMBERS');
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) fail('CANONICAL_ROOM_REQUIRED');
    if (this.scenario === 'room_archived') fail('ROOM_ARCHIVED');
    if (!this.qualified()) fail('QUALIFICATION_UNAVAILABLE');
    if (this.scenario === 'baseline_unknown') fail('BASELINE_UNKNOWN_NOT_ZERO');
    if (!this.needs_revision) fail('NEEDS_REVISION_ZERO_UNKNOWN');
    if (this.scenario === 'linked_active' && ids.includes(this.members[0].id))
      fail('LINKED_PERSON_ALREADY_ACTIVE');
    for (const id of ids) {
      const m = this.members.find((m) => m.id === id);
      if (!m) fail('FOREIGN_CANONICAL_MEMBER');
      if (state.present.some((p) => p.member_id === id)) fail('PERSON_ALREADY_PRESENT');
      if (m.mobility === 'unknown') fail('SELECTED_NEED_UNKNOWN');
      if (m.mobility === 'required' && !room.accessible) fail('SELECTED_ROOM_SUPPORT_UNAVAILABLE');
    }
    const limit = this.scenario === 'room_zero' && room.id === this.rooms[0].id ? 0 : room.limit;
    const count = state.present.filter((p) => p.room_id === room.id).length;
    if (count + ids.length > limit) fail('CURRENT_ROOM_LIMIT_EXCEEDED');
    if (state.present.length + ids.length > (this.scenario === 'shared_low' ? 1 : 3))
      fail('CURRENT_SHARED_LIMIT_EXCEEDED');
    return room;
  }
  private receipt(
    c: FixtureCommand,
    s: FixtureState,
    outcome: ArrivalReceipt['outcome'],
  ): ArrivalReceipt {
    return immutable({
      uuid: c.uuid,
      kind: c.kind,
      actor: c.actor,
      api: this.api,
      outcome,
      original: {
        aggregate_version: s.aggregate_version,
        draft: s.draft,
        present: s.present,
        event_count: s.events.length,
      },
    });
  }
  execute(c: FixtureCommand): Promise<ArrivalReceipt> {
    return this.serial(() => {
      this.authorize(c.actor);
      this.calls++;
      const key = c.actor + ':' + c.uuid,
        digest = JSON.stringify(c),
        old = this.state.ledger[key];
      if (old) {
        if (old.kind !== c.kind || old.digest !== digest) fail('UUID_BOUND_TO_DIFFERENT_OPERATION');
        return immutable(old.receipt);
      }
      const s = structuredClone(this.state);
      if (c.expected_aggregate !== s.aggregate_version) fail('AGGREGATE_VERSION_CHANGED');
      if (c.kind === 'draft_create' || c.kind === 'draft_edit') {
        this.eligible(c.member_ids ?? [], c.room_id ?? '', s);
        if (
          c.kind === 'draft_edit' &&
          (!s.draft ||
            s.draft.id !== c.draft_id ||
            s.draft.version !== c.expected_draft ||
            s.draft.consumed)
        )
          fail('DRAFT_VERSION_OR_STATE_CHANGED');
        if (c.kind === 'draft_create' && s.draft && !s.draft.consumed)
          fail('EXISTING_DRAFT_REQUIRES_EDIT');
        s.draft = {
          id: c.kind === 'draft_edit' ? s.draft!.id : crypto.randomUUID(),
          version: c.kind === 'draft_edit' ? s.draft!.version + 1 : 1,
          selection_revision: c.kind === 'draft_edit' ? s.draft!.selection_revision + 1 : 1,
          actor: c.actor,
          member_ids: [...c.member_ids!],
          room_id: c.room_id!,
          aggregate_version: s.aggregate_version,
          source_revision: this.source_revision,
          needs_revision: this.needs_revision,
          confirmation: null,
          consumed: false,
        };
        s.events.push({ kind: c.kind, member_ids: [...c.member_ids!], room_id: c.room_id! });
      } else {
        const d = s.draft;
        if (
          !d ||
          d.id !== c.draft_id ||
          d.version !== c.expected_draft ||
          d.actor !== c.actor ||
          d.consumed
        )
          fail('OWN_CURRENT_DRAFT_REQUIRED');
        if (
          d.aggregate_version !== s.aggregate_version ||
          d.source_revision !== this.source_revision ||
          d.needs_revision !== this.needs_revision
        )
          fail('DRAFT_MANIFEST_CHANGED_REPREPARE');
        this.eligible(d.member_ids, d.room_id, s);
        if (c.kind === 'confirmation') {
          if (c.observed !== true || !c.manual_source?.trim())
            fail('EXPLICIT_OBSERVATION_AND_PRIVATE_MANUAL_SOURCE_REQUIRED');
          d.confirmation = {
            id: crypto.randomUUID(),
            actor: c.actor,
            selection_revision: d.selection_revision,
            aggregate_version: s.aggregate_version,
            source_revision: this.source_revision,
            needs_revision: this.needs_revision,
            expires: this.clock + 120_000,
            manual_source: c.manual_source.trim(),
          };
          d.version++;
          s.events.push({
            kind: 'confirmation',
            member_ids: [...d.member_ids],
            room_id: d.room_id,
          });
        } else {
          if (!this.confirmationCurrent(d)) fail('FRESH_EXACT_CONFIRMATION_REQUIRED');
          for (const id of d.member_ids) s.present.push({ member_id: id, room_id: d.room_id });
          s.aggregate_version++;
          d.consumed = true;
          d.version++;
          s.events.push({ kind: 'arrival', member_ids: [...d.member_ids], room_id: d.room_id });
        }
      }
      const receipt = this.receipt(c, s, 'committed');
      s.ledger[key] = { kind: c.kind, digest, receipt };
      this.state = s;
      return receipt;
    });
  }
  recover(ref: RecoveryRef): ArrivalReceipt {
    this.authorize(ref.actor);
    if (ref.api !== this.api) fail('VOLATILE_FIXTURE_RESET_OUTCOME_UNRESOLVED');
    this.reads++;
    const old = this.state.ledger[ref.actor + ':' + ref.uuid];
    if (!old) fail('404_UNKNOWN_NOT_NONEXECUTION');
    if (old.kind !== ref.kind) fail('UUID_KIND_MISMATCH');
    return immutable(old.receipt);
  }
  fence(ref: RecoveryRef, original: FixtureCommand | null): Promise<ArrivalReceipt> {
    return this.serial(() => {
      this.authorize(ref.actor);
      if (ref.api !== this.api) fail('VOLATILE_FIXTURE_RESET_CANNOT_CLOSE_OR_RETRY');
      const key = ref.actor + ':' + ref.uuid,
        old = this.state.ledger[key];
      if (old) {
        if (old.kind !== ref.kind) fail('UUID_KIND_MISMATCH');
        return immutable(old.receipt);
      }
      if (
        !original ||
        original.actor !== ref.actor ||
        original.uuid !== ref.uuid ||
        original.kind !== ref.kind
      )
        fail('EXACT_ORIGINAL_BINDING_UNAVAILABLE');
      const s = structuredClone(this.state);
      s.events.push({ kind: 'terminal_nonexecution_fence', member_ids: [], room_id: null });
      const receipt = this.receipt(original, s, 'closed_without_execution');
      s.ledger[key] = { kind: original.kind, digest: JSON.stringify(original), receipt };
      this.state = s;
      this.fences++;
      return receipt;
    });
  }
}
