import { describe, it, expect, vi } from 'vitest';
import { ConnectedArrival } from './connected-arrival';
import {
  SyntheticArrivalApi,
  ArrivalFamily,
  ArrivalServerCommand,
  ArrivalOutcome,
  ArrivalServerDraft,
  ArrivalContext,
} from './synthetic-arrival-api';
import { ApiError } from './api-client';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  cohort = id(1),
  user = id(2),
  aggregate = id(3),
  source = id(4),
  room = id(5),
  member = id(6),
  draftid = id(7);
const boundary = {
  mode: 'synthetic_execution' as const,
  real_authority: 'unavailable' as const,
  physical_operations: 'unavailable' as const,
  contract: 'S06-A-1' as const,
  cohort_id: cohort,
};
const context = (): ArrivalContext => ({
  ...boundary,
  actor_user_id: user,
  acting_person_id: 'operator',
  actions: [
    'View',
    'View arrival private',
    'Prepare arrival',
    'Confirm arrival',
    'Execute arrival',
    'Recover arrival outcomes',
    'Close arrival commands',
  ],
  server_time: new Date().toISOString(),
});
const family = (): ArrivalFamily => ({
  ...boundary,
  aggregate: {
    id: aggregate,
    version: 1,
    family_id: id(20),
    office_id: id(21),
    state: { stays: [], transfers: [] },
  },
  identity_fingerprint: 'b'.repeat(64),
  needs_revision: 2,
  members: [
    {
      member_id: member,
      label: 'Synthetic member',
      mobility: 'none',
      medical: 'none',
      assisted: 'none',
    },
  ],
  sources: [
    {
      source: {
        id: source,
        version: 1,
        centre_id: id(8),
        configuration_id: id(9),
        profile_revision: 1,
        configuration_version: 2,
        dependency_revision: 2,
        profile_sha256: 'c'.repeat(64),
        configuration_sha256: 'd'.repeat(64),
        limit: 12,
        unit: 'people',
        rooms: [{ room_id: room, limit: 6, mobility: false, medical: false, assisted: false }],
        capacity: {
          purpose: 'synthetic_arrival_capacity',
          qualification: 'synthetic_only',
          source: 'NEW',
          revision: '1',
          effective: new Date().toISOString(),
          expires: new Date(Date.now() + 86400000).toISOString(),
          revoked: false,
        },
        eligibility: {
          purpose: 'synthetic_arrival_eligibility',
          qualification: 'synthetic_only',
          source: 'NEW',
          revision: '1',
          effective: new Date().toISOString(),
          expires: new Date(Date.now() + 86400000).toISOString(),
          revoked: false,
        },
        baseline: {
          purpose: 'synthetic_arrival_baseline',
          qualification: 'synthetic_only',
          source: 'NEW',
          revision: '1',
          effective: new Date().toISOString(),
          expires: new Date(Date.now() + 86400000).toISOString(),
          revoked: false,
        },
      },
      source_sha256: 'a'.repeat(64),
      counter: {
        id: id(10),
        version: 1,
        source_id: source,
        centre_id: id(8),
        present: 0,
        present_families: 0,
        reserved: 0,
        rooms: [{ room_id: room, present: 0, present_families: 0, reserved: 0 }],
        baseline: 'new_synthetic_zero_reconciled',
      },
      qualified: true,
    },
  ],
  events: [],
  server_time: new Date().toISOString(),
});
class Store {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}
function setup(released = true) {
  const storage = new Store(),
    ctx = context(),
    f = family(),
    ledger = new Map<string, ArrivalOutcome>();
  const outcome = (b: ArrivalServerCommand, closed = false): ArrivalOutcome => {
    let draft: ArrivalServerDraft | null = null;
    if (b.kind === 'draft_create' || b.kind === 'draft_edit')
      draft = {
        ...b.fields,
        id: draftid,
        version: 1,
        aggregate_id: aggregate,
        actor_user_id: user,
        selection_revision: 1,
        needs_sha256: 'e'.repeat(64),
        confirmation: null,
        consumed_at: null,
      };
    return {
      ...boundary,
      original: {
        cohort_id: cohort,
        actor_user_id: user,
        acting_person_id: 'operator',
        client_uuid: b.client_uuid,
        aggregate_id: aggregate,
        kind: b.kind,
        state: closed ? 'closed_without_execution' : 'recorded',
        result: closed
          ? null
          : b.kind === 'fence'
            ? {
                kind: 'fence',
                target_uuid: b.target_uuid,
                target_kind: b.target_kind,
                settlement: 'closed_without_execution',
              }
            : draft
              ? { kind: 'draft', draft }
              : {
                  kind: 'arrival',
                  aggregate_version: 2,
                  counter: f.sources[0].counter,
                  member_ids: [member],
                  placement: { centre_id: id(8), room_id: room },
                  confirmation_id: id(22),
                },
        recorded_at: new Date().toISOString(),
        definitive_no_execution: closed,
      },
      current: {
        aggregate_version: 1,
        draft,
        counter: f.sources[0].counter,
        source_current: true,
        confirmation_current: false,
      },
      server_time: new Date().toISOString(),
    };
  };
  const api = {
    context: vi.fn().mockImplementation(async () => structuredClone(ctx)),
    families: vi.fn().mockResolvedValue({
      ...boundary,
      items: [{ aggregate_id: aggregate, family_id: id(20), label: 'Synthetic', version: 1 }],
    }),
    family: vi.fn().mockImplementation(async () => structuredClone(f)),
    outcome: vi.fn().mockImplementation(async (uuid: string) => {
      const r = ledger.get(uuid);
      if (!r) throw new ApiError(404, 'ARRIVAL_OUTCOME_UNKNOWN', 'unknown');
      return structuredClone(r);
    }),
    command: vi.fn().mockImplementation(async (b: ArrivalServerCommand) => {
      const r = outcome(b);
      ledger.set(b.client_uuid, r);
      return structuredClone(r);
    }),
  };
  const m = new ConnectedArrival(api as unknown as SyntheticArrivalApi, storage, {
    api: 'http://127.0.0.1:3017/api/v1',
    cohort,
    commandsReleased: released,
  });
  return { m, api, storage, ctx, f, ledger, outcome };
}
async function ready(released = true) {
  const t = setup(released);
  await t.m.readAccess();
  t.m.aggregateId = aggregate;
  await t.m.readFamily();
  t.m.sourceId = source;
  t.m.roomId = room;
  t.m.select(member, true);
  return t;
}
describe('connected arrival read-only gate, reference graph and private adoption', () => {
  it('a fresh changed canonical fingerprint cannot silently reuse the old saved draft', async () => {
    const t = await ready();
    await t.m.save();
    t.f.identity_fingerprint = 'f'.repeat(64);
    await t.m.readFamily();
    t.m.adoptDraft();
    expect(t.m.draftMatches()).toBe(false);
    t.m.destroy();
  });
  it('known unavailable qualification or needs0 blocks new apply without blocking own recovery action', async () => {
    const t = await ready();
    t.f.sources[0].qualified = false;
    await t.m.readFamily();
    t.m.sourceId = source;
    expect(t.m.canNew('Prepare arrival')).toBe(false);
    expect(t.m.action('Recover arrival outcomes')).toBe(true);
    t.f.sources[0].qualified = true;
    t.f.needs_revision = 0;
    await t.m.readFamily();
    t.m.sourceId = source;
    expect(t.m.canNew('Confirm arrival')).toBe(false);
    t.m.destroy();
  });
  it('uses the latest current applicability, not the first historical draft result, through confirm and arrival', async () => {
    const t = await ready();
    await t.m.save();
    const issued = t.m.draft()!;
    await t.m.readFamily();
    t.m.adoptDraft();
    t.m.manualSource = 'PRIVATE observation';
    t.m.observed = true;
    t.api.command.mockImplementation(async (b: ArrivalServerCommand) => {
      const o = t.outcome(b);
      if (b.kind === 'confirm') {
        const d = {
          ...issued,
          version: 2,
          confirmation: {
            id: id(22),
            expires_at: new Date(Date.now() + 120000).toISOString(),
            selection_revision: 1,
            aggregate_version: 1,
            manual_source: 'PRIVATE observation',
          },
        };
        o.original.result = { kind: 'draft', draft: d };
        o.current.draft = d;
        o.current.confirmation_current = true;
      }
      if (b.kind === 'arrive') o.current.aggregate_version = 2;
      return o;
    });
    await t.m.confirm();
    await t.m.readFamily();
    t.m.adoptDraft();
    expect(t.m.outcomes()[0].current.confirmation_current).toBe(false);
    expect(t.m.confirmationCurrent()).toBe(true);
    await t.m.arrive();
    expect(t.api.command.mock.calls.map((c) => c[0].kind)).toEqual([
      'draft_create',
      'confirm',
      'arrive',
    ]);
    expect(t.m.pending()).toBeNull();
    expect(t.m.draft()).toBeNull();
    t.m.destroy();
  });
  it('permission refusal before marker access is not reported as a storage fault', async () => {
    const t = setup(false);
    t.api.context.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'denied'));
    await t.m.readAccess();
    expect(t.m.context()).toBeNull();
    expect(t.m.family()).toBeNull();
    expect(t.m.fault()).toBe(false);
    expect(t.m.pending()).toBeNull();
    t.m.destroy();
  });
  it('repeated family reads replace the expiry timer and destruction clears it', async () => {
    vi.useFakeTimers();
    const t = setup(false);
    try {
      await t.m.readAccess();
      t.m.aggregateId = aggregate;
      await t.m.readFamily();
      expect(vi.getTimerCount()).toBe(1);
      await t.m.readFamily();
      expect(vi.getTimerCount()).toBe(1);
      t.m.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      t.m.destroy();
      vi.useRealTimers();
    }
  });
  it('initial GET-only gate never creates marker or forwards commands despite operator grants', async () => {
    const { m, api, storage } = await ready(false);
    await m.save();
    expect(api.command).not.toHaveBeenCalled();
    expect(storage.data.size).toBe(0);
    m.destroy();
  });
  it('uses exact canonical fields/hash/versions with no caller counts/actor/needs flags', async () => {
    const { m, api } = await ready();
    await m.save();
    expect(api.command.mock.calls[0][0].fields).toEqual({
      aggregate_version: 1,
      source_id: source,
      source_version: 1,
      source_sha256: 'a'.repeat(64),
      counter_version: 1,
      identity_fingerprint: 'b'.repeat(64),
      needs_revision: 2,
      member_ids: [member],
      placement: { centre_id: id(8), room_id: room },
    });
    expect(m.pending()).toBeNull();
    m.destroy();
  });
  it('lost delivery retains strict minimal actor/cohort/API/kind/aggregate reference without privatepayload', async () => {
    const { m, api, storage } = await ready();
    api.command.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await m.save();
    const raw = [...storage.data.values()][0];
    expect(raw).not.toContain(member);
    expect(raw).not.toContain(room);
    expect(raw).not.toContain('member_ids');
    expect(JSON.parse(raw).root.aggregate_id).toBe(aggregate);
    expect(m.pending()).not.toBeNull();
    m.destroy();
  });
  it('full remount restores pending marker but404 never clears it or invents nonexecution', async () => {
    const t = await ready();
    t.api.command.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await t.m.save();
    const ref = t.m.pending();
    const next = new ConnectedArrival(t.api as unknown as SyntheticArrivalApi, t.storage, {
      api: 'http://127.0.0.1:3017/api/v1',
      cohort,
      commandsReleased: true,
    });
    await next.readAccess();
    expect(next.pending()).toEqual(ref);
    await next.recover(ref!.root.uuid);
    expect(next.pending()).toEqual(ref);
    expect(next.outcomes()).toHaveLength(0);
    t.m.destroy();
    next.destroy();
  });
  it('fence own outcome doesnot settle root, and terminal fence still leaves root pending', async () => {
    const t = await ready();
    t.api.command.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await t.m.save();
    const root = t.m.pending()!.root;
    t.m.recoveryTarget = root.uuid;
    await t.m.fence();
    const refs = t.m.pending()!;
    expect(refs.fences).toHaveLength(1);
    expect(t.m.resolvedUuid(root.uuid)).toBe(false);
    expect(t.m.pending()).not.toBeNull();
    const fence = refs.fences[0];
    const fenceBody = t.api.command.mock.calls[1][0] as ArrivalServerCommand;
    t.ledger.set(fence.uuid, t.outcome(fenceBody, true));
    await t.m.recover(fence.uuid);
    expect(t.m.pending()?.root).toEqual(root);
    expect(t.m.resolvedUuid(root.uuid)).toBe(false);
    expect(t.m.pending()?.fences).toHaveLength(1);
    t.m.destroy();
  });
  it('nested fence references retain original root and every earlier fence', async () => {
    const t = await ready();
    t.api.command.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await t.m.save();
    await t.m.fence();
    const f = t.m.pending()!.fences[0];
    t.m.recoveryTarget = f.uuid;
    await t.m.fence();
    const marker = t.m.pending()!;
    expect(marker.root.kind).toBe('draft_create');
    expect(marker.fences).toHaveLength(2);
    expect(marker.fences[1].target_uuid).toBe(f.uuid);
    expect(marker.fences[1].target_kind).toBe('fence');
    t.m.destroy();
  });
  it('cleanup waits until root AND all fence UUIDs are independently known', async () => {
    const t = await ready();
    t.api.command.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await t.m.save();
    const rootBody = t.api.command.mock.calls[0][0] as ArrivalServerCommand;
    await t.m.fence();
    expect(t.m.pending()).not.toBeNull();
    t.ledger.set(rootBody.client_uuid, t.outcome(rootBody, true));
    await t.m.recover(rootBody.client_uuid);
    expect(t.m.pending()).toBeNull();
    expect(t.storage.data.size).toBe(0);
    t.m.destroy();
  });
  it('changed raw on knownreceipt cleanup preserved and no new operation unlocked', async () => {
    const t = await ready();
    t.api.command.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await t.m.save();
    const body = t.api.command.mock.calls[0][0] as ArrivalServerCommand;
    t.ledger.set(body.client_uuid, t.outcome(body));
    const key = [...t.storage.data.keys()][0],
      raw = '';
    t.storage.data.set(key, raw);
    await t.m.recover(body.client_uuid);
    expect(t.m.outcomes()).toHaveLength(1);
    expect(t.m.pending()).not.toBeNull();
    expect(t.m.fault()).toBe(true);
    expect(t.storage.data.get(key)).toBe(raw);
    await t.m.save();
    expect(t.api.command).toHaveBeenCalledTimes(1);
    t.m.destroy();
  });
  it('newcohort cannot adopt or rewrite marker from old durable cohort', async () => {
    const t = await ready();
    t.api.command.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await t.m.save();
    const raw = [...t.storage.data.values()][0];
    t.ctx.cohort_id = id(99);
    await t.m.readAccess();
    expect(t.m.context()).toBeNull();
    expect(t.m.pending()).not.toBeNull();
    expect([...t.storage.data.values()][0]).toBe(raw);
    t.m.destroy();
  });
  it('read-only Recover role cannot close or prepare', async () => {
    const t = await ready();
    t.ctx.actions = ['View', 'View arrival private', 'Recover arrival outcomes'];
    await t.m.readAccess();
    t.m.aggregateId = aggregate;
    await t.m.readFamily();
    expect(t.m.canNew('Prepare arrival')).toBe(false);
    expect(t.m.canFence()).toBe(false);
    expect(t.api.command).not.toHaveBeenCalled();
    t.m.destroy();
  });
  it('wrong originalactor/cohort/kind response neveradopted or cleans reference', async () => {
    const t = await ready();
    t.api.command.mockImplementation(async (b: ArrivalServerCommand) => ({
      ...t.outcome(b),
      original: { ...t.outcome(b).original, actor_user_id: id(99) },
    }));
    await t.m.save();
    expect(t.m.outcomes()).toHaveLength(0);
    expect(t.m.pending()).not.toBeNull();
    t.m.destroy();
  });
  it('offline/contextloss clears protectedpanels and late outcome cannot repopulate', async () => {
    const t = await ready();
    let done!: (v: ArrivalOutcome) => void;
    t.api.command.mockImplementation(
      (b: ArrivalServerCommand) =>
        new Promise<ArrivalOutcome>((r) => {
          done = r;
        }),
    );
    const sending = t.m.save();
    await Promise.resolve();
    const b = t.api.command.mock.calls[0][0] as ArrivalServerCommand;
    t.m.offline();
    done(t.outcome(b));
    await sending;
    expect(t.m.family()).toBeNull();
    expect(t.m.outcomes()).toEqual([]);
    expect(t.m.manualSource).toBe('');
    expect(t.storage.data.size).toBe(1);
    t.m.reconnect();
    expect(t.api.command).toHaveBeenCalledTimes(1);
    t.m.destroy();
  });
});

describe('known original lookup independent of pending cleanup', () => {
  async function known() {
    const t = await ready();
    await t.m.save();
    const uuid = [...t.ledger.keys()][0];
    await t.m.readAccess();
    t.m.aggregateId = aggregate;
    await t.m.readFamily();
    t.m.knownUuid = uuid;
    t.m.knownKind = 'draft_create';
    return { ...t, uuid };
  }
  it('normally restores a known current draft after access clearing without marker writes or graph adoption', async () => {
    const t = await known();
    const before = [...t.storage.data.entries()];
    expect(t.m.pending()).toBe(null);
    expect(t.m.draft()).toBe(null);
    await t.m.readKnownOriginal();
    expect(t.m.knownOutcome()?.original.client_uuid).toBe(t.uuid);
    expect(t.m.draft()?.id).toBe(draftid);
    expect(t.m.pending()).toBe(null);
    expect(t.m.references()).toEqual([]);
    expect(t.m.outcomes()).toEqual([]);
    expect([...t.storage.data.entries()]).toEqual(before);
    expect(t.m.stale()).toBe(true);
    expect(t.m.observed).toBe(false);
    t.m.destroy();
  });
  it.each(['actor', 'person', 'cohort', 'uuid', 'kind', 'aggregate', 'typed', 'current'])(
    'clears prior known result and rejects wrong %s before display',
    async (mismatch) => {
      const t = await known();
      await t.m.readKnownOriginal();
      expect(t.m.knownOutcome()).not.toBe(null);
      const original = structuredClone(t.ledger.get(t.uuid)!);
      if (mismatch === 'actor') original.original.actor_user_id = id(999);
      if (mismatch === 'person') original.original.acting_person_id = 'other';
      if (mismatch === 'cohort') original.cohort_id = id(999);
      if (mismatch === 'uuid') original.original.client_uuid = id(999);
      if (mismatch === 'kind') original.original.kind = 'confirm';
      if (mismatch === 'aggregate') original.original.aggregate_id = id(999);
      if (mismatch === 'typed') original.original.result = null;
      if (mismatch === 'current') original.current.draft!.member_ids = [];
      t.api.outcome.mockResolvedValue(original);
      await t.m.readKnownOriginal();
      expect(t.m.knownOutcome()).toBe(null);
      expect(t.m.draft()).toBe(null);
      expect(t.m.pending()).toBe(null);
      expect(t.m.notice()).toMatch(/MISMATCH|WRONG_TYPED|MALFORMED/);
      t.m.destroy();
    },
  );
  it('404 and malformed UUID clear previous private results without inferring nonexecution or writing references', async () => {
    const t = await known();
    await t.m.readKnownOriginal();
    t.ledger.delete(t.uuid);
    await t.m.readKnownOriginal();
    expect(t.m.knownOutcome()).toBe(null);
    expect(t.m.draft()).toBe(null);
    expect(t.m.notice()).toContain('unknown');
    expect(t.m.notice()).not.toContain('ARRIVAL_OUTCOME_UNKNOWN');
    t.m.knownUuid = 'malformed';
    const n = t.api.outcome.mock.calls.length;
    await t.m.readKnownOriginal();
    expect(t.api.outcome).toHaveBeenCalledTimes(n);
    expect(t.m.pending()).toBe(null);
    expect(t.storage.data.size).toBe(0);
    t.m.destroy();
  });
  it('pending graph or storage fault prevents known lookup, preserving existing raw marker', async () => {
    const t = await known();
    t.api.command.mockRejectedValue(new Error('lost before forwarding'));
    t.m.sourceId = source;
    t.m.roomId = room;
    t.m.select(member, true);
    await t.m.save();
    const raw = [...t.storage.data.entries()];
    const n = t.api.outcome.mock.calls.length;
    await t.m.readKnownOriginal();
    expect(t.api.outcome).toHaveBeenCalledTimes(n);
    expect([...t.storage.data.entries()]).toEqual(raw);
    expect(t.m.pending()).not.toBe(null);
    t.m.fault.set(true);
    expect(t.m.canReadKnown()).toBe(false);
    t.m.destroy();
  });
  it('known lookup still works when current qualification unavailable, but is not fresh confirmation', async () => {
    const t = await known();
    const o = t.ledger.get(t.uuid)!;
    o.current.source_current = false;
    await t.m.readKnownOriginal();
    expect(t.m.knownOutcome()?.current.source_current).toBe(false);
    expect(t.m.confirmationCurrent()).toBe(false);
    t.m.destroy();
  });
  it('offline/context clearing removes all known private inputs and late response cannot reappear', async () => {
    const t = await known();
    let finish!: (o: ArrivalOutcome) => void;
    const original = t.ledger.get(t.uuid)!;
    t.api.outcome.mockImplementation(
      () =>
        new Promise<ArrivalOutcome>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = t.m.readKnownOriginal();
    t.m.offline();
    finish(original);
    await pending;
    expect(t.m.knownOutcome()).toBe(null);
    expect(t.m.knownUuid).toBe('');
    expect(t.m.context()).toBe(null);
    t.m.destroy();
  });
  it('storage read failure latches fault before any known lookup network and clears private result', async () => {
    const t = await known();
    await t.m.readKnownOriginal();
    const count = t.api.outcome.mock.calls.length;
    t.storage.getItem = () => {
      throw Error('storage inaccessible');
    };
    await t.m.readKnownOriginal();
    expect(t.m.knownOutcome()).toBe(null);
    expect(t.m.fault()).toBe(true);
    expect(t.m.canReadKnown()).toBe(false);
    expect(t.api.outcome).toHaveBeenCalledTimes(count);
    t.m.destroy();
  });
  it('malformed raw marker appearing during GET blocks display without erasure or private adoption', async () => {
    const t = await known();
    const original = t.ledger.get(t.uuid)!;
    const key =
      'milagros-s06a.remote.v1:' +
      encodeURIComponent('http://127.0.0.1:3017/api/v1') +
      ':' +
      user +
      ':operator';
    t.api.outcome.mockImplementation(async () => {
      t.storage.data.set(key, '');
      return original;
    });
    await t.m.readKnownOriginal();
    expect(t.m.knownOutcome()).toBe(null);
    expect(t.m.draft()).toBe(null);
    expect(t.m.fault()).toBe(true);
    expect(t.storage.data.get(key)).toBe('');
    expect(t.m.canReadKnown()).toBe(false);
    t.m.destroy();
  });
});
