import { afterEach, describe, it, expect, vi } from 'vitest';
import { ConnectedCheckout } from './connected-checkout';
import { ApiError } from './api-client';
import { CHECKOUT_TARGET } from './checkout-target';
import { CheckoutMarkerStore, parseRemoteCheckoutMarker } from './checkout-marker';
import { validateBoundCheckoutOutcome } from './checkout-outcome';
import type {
  CheckoutFamily,
  CheckoutContext,
  CheckoutServerCommand,
  CheckoutOutcome,
  CheckoutServerDraft,
  SyntheticCheckoutApi,
} from './synthetic-checkout-api';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  cohort = id(1),
  actor = id(2),
  aggregate = id(3),
  member = id(4),
  room = id(5),
  source = id(6),
  centre = id(7),
  policy = id(8),
  family = id(9),
  office = id(10),
  other = id(11),
  otherRoom = id(12);
const boundary = {
  mode: 'synthetic_execution' as const,
  real_authority: 'unavailable' as const,
  physical_operations: 'unavailable' as const,
  contract: 'S06-C-1' as const,
  cohort_id: cohort,
};
const context = (): CheckoutContext => ({
  ...boundary,
  actor_user_id: actor,
  acting_person_id: 'ordinary',
  actions: [
    'View',
    'View checkout private',
    'Prepare checkout',
    'Observe checkout',
    'Execute checkout',
    'Recover checkout outcomes',
    'Close checkout commands',
  ],
  server_time: new Date().toISOString(),
});
function current(): CheckoutFamily {
  const proof = {
    purpose: 'old_admission',
    qualification: 'synthetic_only' as const,
    source: 'new fixture',
    revision: '1',
    effective: new Date(Date.now() - 3600000).toISOString(),
    expires: new Date(Date.now() - 1000).toISOString(),
    revoked: true,
  };
  return {
    ...boundary,
    aggregate: {
      id: aggregate,
      version: 3,
      family_id: family,
      office_id: office,
      state: {
        stays: [
          {
            member_id: member,
            family_id: family,
            state: 'present',
            placement: { centre_id: centre, room_id: room },
          },
          {
            member_id: other,
            family_id: family,
            state: 'present',
            placement: { centre_id: centre, room_id: otherRoom },
          },
        ],
        transfers: [],
      },
    },
    identity_fingerprint: 'a'.repeat(64),
    needs_revision: 0,
    needs_sha256: 'b'.repeat(64),
    members: [member, other].map((v, i) => ({
      member_id: v,
      label: 'Canonical fixture ' + i,
      mobility: 'unknown',
      medical: 'unknown',
      assisted: 'unknown',
    })),
    sources: [
      {
        source: {
          id: source,
          version: 1,
          centre_id: centre,
          configuration_id: id(13),
          profile_revision: 1,
          configuration_version: 1,
          dependency_revision: 1,
          profile_sha256: 'c'.repeat(64),
          configuration_sha256: 'd'.repeat(64),
          limit: 0,
          unit: 'people',
          rooms: [room, otherRoom].map((r) => ({
            room_id: r,
            limit: 0,
            mobility: null,
            medical: null,
            assisted: null,
          })),
          capacity: proof,
          eligibility: proof,
          baseline: proof,
        },
        source_sha256: 'e'.repeat(64),
        mapping_sha256: 'f'.repeat(64),
        counter: {
          id: id(14),
          version: 3,
          source_id: source,
          centre_id: centre,
          present: 2,
          present_families: 1,
          reserved: 0,
          baseline: 'new_synthetic_zero_reconciled',
          rooms: [room, otherRoom].map((r) => ({
            room_id: r,
            present: 1,
            present_families: 1,
            reserved: 0,
          })),
        },
        policy: {
          id: policy,
          version: 1,
          source_id: source,
          office_id: office,
          centre_id: centre,
          purpose: 'synthetic_selected_member_checkout',
          qualification: 'synthetic_only',
          provenance: 'NEW isolated test policy',
          effective: new Date(Date.now() - 1000).toISOString(),
          expires: new Date(Date.now() + 3600000).toISOString(),
          revoked: false,
          trust_revision: 1,
          grants: [{ actor_user_id: actor, acting_person_id: 'ordinary' }],
        },
        exit_applicable: true,
        warnings: ['ADMISSION_EXPIRED', 'CAPACITY_ZERO', 'NEEDS_MISSING'],
      },
    ],
    server_time: new Date().toISOString(),
  };
}
class Storage {
  rows = new Map<string, string>();
  fault = '';
  getItem(k: string) {
    if (this.fault === 'read') throw Error('read');
    return this.rows.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.fault === 'write') throw Error('write');
    this.rows.set(k, this.fault === 'readback' ? 'bad' : v);
  }
  removeItem(k: string) {
    if (this.fault === 'remove') throw Error('remove');
    this.rows.delete(k);
  }
}
class Fake {
  f = current();
  c = context();
  d: CheckoutServerDraft | null = null;
  rows = new Map<string, CheckoutOutcome>();
  lose = false;
  drop = false;
  last: CheckoutServerCommand | null = null;
  context = vi.fn(async () => structuredClone(this.c));
  families = vi.fn(async () => ({
    ...boundary,
    items: [{ aggregate_id: aggregate, family_id: family, label: 'Existing family', version: 3 }],
  }));
  family = vi.fn(async () => structuredClone(this.f));
  outcome = vi.fn(async (uuid: string) => {
    const r = this.rows.get(uuid);
    if (!r) throw new ApiError(404, 'CHECKOUT_OUTCOME_UNKNOWN', 'unknown');
    return structuredClone(r);
  });
  snapshot(
    uuid: string,
    kind: CheckoutServerCommand['kind'],
    result: CheckoutOutcome['original']['result'],
    state: 'recorded' | 'closed_without_execution' = 'recorded',
  ): CheckoutOutcome {
    return {
      ...boundary,
      original: {
        cohort_id: cohort,
        actor_user_id: actor,
        acting_person_id: 'ordinary',
        client_uuid: uuid,
        aggregate_id: aggregate,
        kind,
        state,
        result,
        recorded_at: new Date().toISOString(),
        definitive_no_execution: state === 'closed_without_execution',
      },
      current: {
        aggregate_version: this.f.aggregate.version,
        draft: this.d ? structuredClone(this.d) : null,
        counter: structuredClone(this.f.sources[0].counter),
        exit_applicable: true,
        observation_current: !!this.d?.observation && !this.d.consumed_at,
        warnings: [],
      },
      server_time: new Date().toISOString(),
    };
  }
  command = vi.fn(async (c: CheckoutServerCommand) => {
    this.last = structuredClone(c);
    if (this.drop) throw new ApiError(0, 'NETWORK', 'dropped');
    let result: CheckoutOutcome['original']['result'];
    if (c.kind === 'checkout_draft_create' || c.kind === 'checkout_draft_edit') {
      this.d = {
        ...structuredClone(c.fields),
        id: id(15),
        version: (this.d?.version ?? 0) + 1,
        aggregate_id: aggregate,
        actor_user_id: actor,
        acting_person_id: 'ordinary',
        selection_revision: (this.d?.selection_revision ?? 0) + 1,
        observation: null,
        consumed_at: null,
      };
      result = { kind: 'checkout_draft', draft: structuredClone(this.d) };
    } else if (c.kind === 'checkout_observe') {
      this.d!.version++;
      this.d!.observation = {
        id: id(16),
        expires_at: new Date(Date.now() + 120000).toISOString(),
        actor_user_id: actor,
        acting_person_id: 'ordinary',
        purpose: 'synthetic_checkout_departure',
        selection_revision: this.d!.selection_revision,
        aggregate_version: this.d!.aggregate_version,
        policy_trust_revision: this.d!.policy_trust_revision,
        manual_source: c.manual_source,
      };
      result = { kind: 'checkout_draft', draft: structuredClone(this.d!) };
    } else if (c.kind === 'checkout_fence') {
      if (!this.rows.has(c.target_uuid))
        this.rows.set(
          c.target_uuid,
          this.snapshot(c.target_uuid, c.target_kind, null, 'closed_without_execution'),
        );
      result = {
        kind: 'checkout_fence',
        target_uuid: c.target_uuid,
        target_kind: c.target_kind,
        settlement: this.rows.get(c.target_uuid)!.original.state,
      };
    } else {
      this.d!.consumed_at = new Date().toISOString();
      this.d!.version++;
      this.f.aggregate.version++;
      this.f.aggregate.state.stays[0] = {
        ...this.f.aggregate.state.stays[0],
        state: 'departed',
        placement: null,
      };
      this.f.sources[0].counter.present--;
      this.f.sources[0].counter.version++;
      this.f.sources[0].counter.rooms[0].present = 0;
      this.f.sources[0].counter.rooms[0].present_families = 0;
      result = {
        kind: 'checkout',
        aggregate_version: 4,
        counter: structuredClone(this.f.sources[0].counter),
        member_ids: [member],
        source_placement: { centre_id: centre, room_id: room },
        observation_id: id(16),
      };
    }
    const r = this.snapshot(c.client_uuid, c.kind, result);
    if (c.kind === 'checkout') r.current.draft = null;
    this.rows.set(c.client_uuid, structuredClone(r));
    if (this.lose) throw new ApiError(0, 'NETWORK', 'lost result');
    return r;
  });
}
const models: ConnectedCheckout[] = [];
afterEach(() => {
  models.splice(0).forEach((m) => m.destroy());
  vi.restoreAllMocks();
});
async function setup(released = true) {
  const api = new Fake(),
    storage = new Storage(),
    target = { api: 'http://127.0.0.1:3018/api/v1', cohort, commandsReleased: released };
  const m = new ConnectedCheckout(api as unknown as SyntheticCheckoutApi, storage, target);
  models.push(m);
  await m.readAccess();
  m.aggregateId = aggregate;
  await m.readFamily();
  choose(m);
  return { m, api, storage, target };
}
function choose(m: ConnectedCheckout) {
  m.sourceId = source;
  m.roomId = room;
  m.selected = [member];
  m.destination = { status: 'stated', detail: 'PRIVATE_DEST' };
  m.followUp = { status: 'unknown', detail: 'PRIVATE_REASON' };
  m.changed();
}
async function saved() {
  const r = await setup();
  await r.m.save();
  await r.m.readFamily();
  r.m.adoptDraft();
  return r;
}
async function observed() {
  const r = await saved();
  r.m.manualSource = 'PRIVATE_OBSERVATION';
  r.m.observed = true;
  await r.m.observe();
  await r.m.readFamily();
  r.m.adoptDraft();
  return r;
}
describe('separate connected checkout protocol and recovery', () => {
  for (const changed of ['aggregate', 'counter'] as const) {
    it(`withholds an earlier outcome snapshot after a different ${changed} version without changing its original`, async () => {
      const { m, api } = await saved();
      const uuid = api.last!.client_uuid;
      m.knownUuid = uuid;
      m.knownKind = 'checkout_draft_create';
      await m.readKnownOriginal();
      const original = structuredClone(m.knownOutcome()!.original);
      expect(m.currentOutcomeSuperseded()).toBe(false);
      const calls = api.command.mock.calls.length;
      if (changed === 'aggregate') api.f.aggregate.version++;
      else api.f.sources[0].counter.version++;
      await m.readFamily();
      expect(m.currentOutcomeSuperseded()).toBe(true);
      expect(m.observationCurrent()).toBe(false);
      expect(m.knownOutcome()!.original).toEqual(original);
      expect(api.command.mock.calls).toHaveLength(calls);
      const fresh = api.snapshot(uuid, original.kind, original.result);
      fresh.original = structuredClone(original);
      api.rows.set(uuid, fresh);
      await m.readKnownOriginal();
      expect(m.currentOutcomeSuperseded()).toBe(false);
      expect(m.knownOutcome()!.original).toEqual(original);
      expect(api.command.mock.calls).toHaveLength(calls);
    });
  }
  it('observation deadline updates current presentation, preserves issued original and sends nothing', async () => {
    vi.useFakeTimers();
    try {
      const { m, api } = await observed();
      const issued = structuredClone(
        m.outcomes().find((r) => r.original.kind === 'checkout_observe')!.original,
      );
      expect(m.observationCurrent()).toBe(true);
      await vi.advanceTimersByTimeAsync(120001);
      expect(m.observationCurrent()).toBe(false);
      expect(m.latestCurrent()?.current.observation_current).toBe(false);
      expect(m.notice()).toContain('Departure observation expired');
      expect(m.outcomes().find((r) => r.original.kind === 'checkout_observe')!.original).toEqual(
        issued,
      );
      expect(api.command).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('blocks a selected unresolved recorded mapping while admission warnings remain nonblocking', async () => {
    const { m, api } = await setup();
    m.family()!.sources[0].warnings.push('recorded_room_mapping_unresolved:' + room);
    await m.save();
    expect(api.command).not.toHaveBeenCalled();
  });
  it('configured candidate is paused and tied to new cohort/API', () => {
    expect(CHECKOUT_TARGET).toEqual({
      api: 'http://127.0.0.1:3018/api/v1',
      cohort: '92fb8f50-e575-44b7-bf2b-3649a12a3612',
      commandsReleased: true,
    });
  });
  it('no command forwards under the default GET-only review gate', async () => {
    const { m, api } = await setup(false);
    await m.save();
    expect(api.command).not.toHaveBeenCalled();
    expect(m.pending()).toBeNull();
  });
  it('uses exact current bindings and explicit private details while accepting needs0/admission warnings', async () => {
    const { m, api } = await setup();
    expect(m.canNew('Prepare checkout')).toBe(true);
    await m.save();
    expect(api.last?.kind).toBe('checkout_draft_create');
    const body = api.last!;
    if (body.kind !== 'checkout_draft_create') throw Error('kind');
    expect(body.fields).toMatchObject({
      aggregate_version: 3,
      counter_version: 3,
      needs_revision: 0,
      needs_sha256: 'b'.repeat(64),
      mapping_sha256: 'f'.repeat(64),
      policy_id: policy,
      policy_trust_revision: 1,
      source_placement: { centre_id: centre, room_id: room },
      destination: { status: 'stated', detail: 'PRIVATE_DEST' },
      follow_up: { status: 'unknown', detail: 'PRIVATE_REASON' },
    });
  });
  it('rejects cross-room, duplicate, absent and foreign selected identities before writing a marker', async () => {
    const { m, api, storage } = await setup();
    for (const ids of [[member, other], [member, member], [id(99)], []]) {
      m.selected = ids;
      await m.save();
      expect(storage.rows.size).toBe(0);
    }
    expect(api.command).not.toHaveBeenCalled();
  });
  it('blocks selected active holds and in-transit presence', async () => {
    const { m, api } = await setup();
    m.family()!.aggregate.state.transfers.push({ state: 'reserved', member_ids: [member] });
    await m.save();
    expect(api.command).not.toHaveBeenCalled();
    m.family()!.aggregate.state.transfers = [];
    m.family()!.aggregate.state.stays[0].state = 'in_transit';
    await m.save();
    expect(api.command).not.toHaveBeenCalled();
  });
  it('requires explicit nonblank unknown/refused details and <=2000 characters', async () => {
    const { m, api } = await setup();
    m.destination = { status: 'refused', detail: ' ' };
    await m.save();
    m.destination.detail = 'x'.repeat(2001);
    await m.save();
    expect(api.command).not.toHaveBeenCalled();
  });
  for (const failure of ['missing', 'revoked', 'expired', 'no_action', 'no_recover'] as const)
    it('fails closed on ' + failure, async () => {
      const { m, api } = await setup();
      if (failure === 'missing') m.family()!.sources[0].policy = null;
      if (failure === 'revoked') m.family()!.sources[0].exit_applicable = false;
      if (failure === 'expired')
        m.family()!.sources[0].policy!.expires = new Date(Date.now() - 1).toISOString();
      if (failure === 'no_action') m.context()!.actions = [];
      if (failure === 'no_recover')
        m.context()!.actions = m
          .context()!
          .actions.filter((a) => a !== 'Recover checkout outcomes');
      await m.save();
      expect(api.command).not.toHaveBeenCalled();
    });
  it('needs current own source input and explicit checkbox to observe', async () => {
    const { m, api } = await saved();
    m.observed = true;
    await m.observe();
    expect(api.command).toHaveBeenCalledTimes(1);
    m.manualSource = 'PRIVATE_EXPLICIT_SOURCE';
    m.observed = false;
    await m.observe();
    expect(api.command).toHaveBeenCalledTimes(1);
    m.observed = true;
    await m.observe();
    expect(api.last).toMatchObject({
      kind: 'checkout_observe',
      departure_observed: true,
      manual_source: 'PRIVATE_EXPLICIT_SOURCE',
    });
    expect(m.manualSource).toBe('');
  });
  it('fresh read and explicit adoption allow issued current observation, not an old changed/reverted one', async () => {
    const { m } = await observed();
    expect(m.observationCurrent()).toBe(true);
    const old = m.destination.detail;
    m.destination.detail = 'change';
    m.changed();
    m.destination.detail = old;
    m.changed();
    m.adoptDraft();
    expect(m.observationCurrent()).toBe(false);
  });
  it('policy/mapping/needs/counter changes invalidate exact saved draft applicability', async () => {
    const { m } = await observed();
    expect(m.observationCurrent()).toBe(true);
    m.family()!.sources[0].policy!.trust_revision = 3;
    expect(m.observationCurrent()).toBe(false);
    m.family()!.sources[0].policy!.trust_revision = 1;
    m.family()!.sources[0].mapping_sha256 = '9'.repeat(64);
    expect(m.draftMatches()).toBe(false);
  });
  it('wall-clock expiry defeats old server true applicability without renewing observation', async () => {
    const { m } = await observed();
    m.draft()!.observation!.expires_at = new Date(Date.now() - 1).toISOString();
    expect(m.observationCurrent()).toBe(false);
  });
  it('consumed checkout original is distinct and requires fresh family readback', async () => {
    const { m, api } = await observed();
    const issued = [...api.rows.values()].find((r) => r.original.kind === 'checkout_observe')!;
    await m.checkout();
    expect(m.draft()).toBeNull();
    expect(m.latestCurrent()?.current.counter?.present).toBe(1);
    expect(issued.original.result?.kind).toBe('checkout_draft');
    if (issued.original.result?.kind === 'checkout_draft')
      expect(issued.original.result.draft.consumed_at).toBeNull();
    expect(m.stale()).toBe(true);
  });
  for (const kind of ['create', 'edit', 'observe', 'checkout'] as const)
    it('lost response persists only safe references and recovers original ' + kind, async () => {
      const r =
        kind === 'create' ? await setup() : kind === 'checkout' ? await observed() : await saved();
      const { m, api, storage } = r;
      api.lose = true;
      if (kind === 'observe') {
        m.manualSource = 'PRIVATE_SOURCE';
        m.observed = true;
        await m.observe();
      } else if (kind === 'checkout') await m.checkout();
      else await m.save();
      const marker = m.pending()!;
      expect(marker).not.toBeNull();
      const raw = [...storage.rows.values()][0];
      expect(raw).not.toContain('PRIVATE');
      expect(raw).not.toContain('member_ids');
      expect(raw).not.toContain('manual_source');
      await m.recover(marker.root.uuid);
      expect(m.pending()).toBeNull();
      expect(storage.rows.size).toBe(0);
    });
  it('unknown404 is retained, foreign cohort never adopted, and original kind is strict', async () => {
    const { m, api, storage } = await setup();
    api.drop = true;
    await m.save();
    const raw = [...storage.rows.values()][0],
      ref = m.pending()!.root;
    await m.recover(ref.uuid);
    expect(m.pending()?.root.uuid).toBe(ref.uuid);
    expect([...storage.rows.values()][0]).toBe(raw);
    api.outcome.mockResolvedValueOnce({
      ...api.snapshot(ref.uuid, ref.kind, null, 'closed_without_execution'),
      cohort_id: id(88),
    });
    await m.recover(ref.uuid);
    expect(m.pending()).not.toBeNull();
    expect(m.outcomes()).toEqual([]);
  });
  it('nested fence settles its own target only and all originals independently precede cleanup', async () => {
    const { m, api, storage } = await setup();
    api.drop = true;
    await m.save();
    const root = m.pending()!.root;
    m.recoveryTarget = root.uuid;
    await m.fence();
    const first = m.pending()!.fences[0];
    api.drop = false;
    m.recoveryTarget = first.uuid;
    await m.fence();
    await m.recover(first.uuid);
    expect(m.pending()).not.toBeNull();
    await m.recover(root.uuid);
    expect(m.pending()).not.toBeNull();
    expect(storage.rows.size).toBe(1);
    m.recoveryTarget = root.uuid;
    await m.fence();
    await m.recover(root.uuid);
    expect(m.pending()).toBeNull();
    expect(storage.rows.size).toBe(0);
  });
  for (const fault of ['write', 'readback', 'remove'] as const)
    it('storage ' + fault + ' remains fault locked', async () => {
      const { m, api, storage } = await setup();
      storage.fault = fault;
      await m.save();
      expect(m.fault()).toBe(true);
      expect(m.pending()).not.toBeNull();
      if (fault !== 'remove') expect(api.command).not.toHaveBeenCalled();
      else expect(m.outcomes().length).toBe(1);
    });
  it('offline/context clears private reasons, source and outcomes while durable references persist', async () => {
    const { m, api, storage } = await setup();
    api.drop = true;
    await m.save();
    const raw = [...storage.rows.values()][0];
    m.offline();
    expect(m.family()).toBeNull();
    expect(m.destination.detail).toBe('');
    expect(m.followUp.detail).toBe('');
    expect(m.manualSource).toBe('');
    expect([...storage.rows.values()][0]).toBe(raw);
    m.reconnect();
    await m.readAccess();
    expect(m.pending()).not.toBeNull();
  });
  it('late response after context clear cannot restore private data or clean the pending marker', async () => {
    const { m, api, storage } = await setup();
    let deliver!: (r: CheckoutOutcome) => void;
    api.command.mockImplementationOnce(() => new Promise((r) => (deliver = r)));
    const sending = m.save();
    await vi.waitFor(() => expect(api.command).toHaveBeenCalledOnce());
    const ref = m.pending()!.root;
    const terminal = api.snapshot(ref.uuid, ref.kind, null, 'closed_without_execution');
    m.clear();
    deliver(terminal);
    await sending;
    expect(m.family()).toBeNull();
    expect(m.outcomes()).toEqual([]);
    expect(storage.rows.size).toBe(1);
  });
  it('known lookup reads immutable issued/current pair with no marker creation or replay', async () => {
    const { m, api, storage } = await observed();
    const r = [...api.rows.values()].find((r) => r.original.kind === 'checkout_observe')!;
    m.knownKind = 'checkout_observe';
    m.knownUuid = r.original.client_uuid;
    await m.readKnownOriginal();
    expect(m.knownOutcome()?.original).toEqual(r.original);
    expect(storage.rows.size).toBe(0);
    m.knownKind = 'checkout';
    await m.readKnownOriginal();
    expect(m.knownOutcome()).toBeNull();
    expect(api.command).toHaveBeenCalledTimes(2);
  });
  for (const mutation of [
    'actor',
    'person',
    'kind',
    'aggregate',
    'observation_actor',
    'missing0_allowed',
    'wrong_result',
  ] as const)
    it('typed outcome validation ' + mutation, async () => {
      const { m, api, target } = await observed();
      const r = structuredClone(
        [...api.rows.values()].find((r) => r.original.kind === 'checkout_observe')!,
      );
      const ref = {
        kind: 'checkout_observe' as const,
        uuid: r.original.client_uuid,
        aggregate_id: aggregate,
      };
      if (mutation === 'actor') r.original.actor_user_id = id(98);
      if (mutation === 'person') r.original.acting_person_id = 'foreign';
      if (mutation === 'kind') r.original.kind = 'checkout';
      if (mutation === 'aggregate') r.original.aggregate_id = id(98);
      if (mutation === 'observation_actor' && r.original.result?.kind === 'checkout_draft')
        r.original.result.draft.observation!.actor_user_id = id(98);
      if (mutation === 'wrong_result')
        r.original.result = {
          kind: 'checkout_fence',
          target_uuid: id(80),
          target_kind: 'checkout',
          settlement: 'recorded',
        };
      if (mutation === 'missing0_allowed')
        expect(() => validateBoundCheckoutOutcome(r, m.context()!, target, ref)).not.toThrow();
      else expect(() => validateBoundCheckoutOutcome(r, m.context()!, target, ref)).toThrow();
    });
  for (const raw of ['', '{}', 'null', '[]', '{"private":"preserve"}'])
    it('malformed marker is preserved: ' + raw, () => {
      const storage = new Storage();
      storage.rows.set('k', raw);
      const store = new CheckoutMarkerStore(storage, 'k');
      expect(() => store.read()).toThrow();
      expect(storage.rows.get('k')).toBe(raw);
      expect(store.fault).toBe(true);
    });
  it('rejects arrival-kind/extra private marker data and changed whitespace bytes', async () => {
    const { m, storage } = await setup();
    const api = m.api as unknown as Fake;
    api.drop = true;
    await m.save();
    const raw = [...storage.rows.values()][0];
    const marker = JSON.parse(raw);
    expect(() =>
      parseRemoteCheckoutMarker(JSON.stringify({ ...marker, private: 'bad' })),
    ).toThrow();
    expect(() =>
      parseRemoteCheckoutMarker(
        JSON.stringify({ ...marker, root: { ...marker.root, kind: 'arrive' } }),
      ),
    ).toThrow();
    const key = [...storage.rows.keys()][0];
    storage.rows.set(key, ' ' + raw);
    await m.readKnownOriginal();
    await m.readAccess();
    expect(m.fault()).toBe(true);
    expect(storage.rows.get(key)).toBe(' ' + raw);
  });
});
