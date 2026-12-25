// Generated local test data only. This adapter is never imported by production routes.
import { describe, it, expect, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { NormalTransferModel, TransferStorage } from './normal-transfer-model';
import { NormalTransferApi } from './normal-transfer-api';
import { ApiError } from './api-client';
import { transferMemberChoices, selectionMatchesOptions, counterText } from './normal-transfer-presentation';
import type * as T from './normal-transfer-types';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const clone = <V>(value: V): V => structuredClone(value);
const cap = (): T.Capability => ({ allowed: true, reasons: [] });
function fixture(ownerBinding?: () => string | null) {
  const now = new Date().toISOString(),
    actor = { user_id: id(80), person_id: 'generated-staff' },
    aggregate = id(90),
    family = id(91),
    members = [id(21), id(22)];
  const source: T.RecordedSource = {
    centre_id: id(1),
    room_id: id(3),
    centre_label: 'Generated source',
    room_label: 'Source room',
    label_source: 'recorded_snapshot',
    inventory_status: 'current',
    readonly: true,
  };
  const destination: T.Destination = {
    centre_id: id(5),
    room_id: id(6),
    centre_label: 'Generated destination',
    room_label: 'Destination room',
    label_source: 'current_lookup',
  };
  const binding = (centre: number): T.CounterBinding => ({
    centre_id: id(centre),
    counter_id: id(centre + 100),
    opening_generation: 1,
    counter_version: 1,
    population_hash: 'a'.repeat(64),
  });
  const result = (centre: number): T.CounterResult => ({
    centre_id: id(centre),
    opening_generation: 1,
    counter_version: 1,
    counts: {
      present: centre === 1 ? 2 : 0,
      present_families: centre === 1 ? 1 : 0,
      reserved: 0,
      reserved_families: 0,
      rooms: [
        {
          room_id: id(centre === 1 ? 3 : 6),
          present: centre === 1 ? 2 : 0,
          present_families: centre === 1 ? 1 : 0,
          reserved: 0,
          reserved_families: 0,
        },
      ],
    },
  });
  const view: T.CounterView = {
    counters: [result(1), result(5)],
    counter_reads: [1, 5].map((centre) => ({
      centre_id: id(centre),
      status: 'current',
      binding: binding(centre),
      result: result(centre),
      reasons: [],
      checked_at: now,
    })),
    counters_complete: true,
  };
  let current: T.Current = {
    contract: 'S06-TRANSFER-1',
    actor,
    aggregate: {
      id: aggregate,
      version: 1,
      created_at: now,
      updated_at: now,
      family_id: family,
      household_id: id(92),
      owner_account_id: id(93),
      owner_user_id: id(94),
      barangay_id: id(95),
      office_id: id(96),
      state: {
        stays: members.map((member_id) => ({
          member_id,
          family_id: family,
          placement: { centre_id: id(1), room_id: id(3) },
          state: 'present',
        })),
        transfers: [],
      },
    },
    display: {
      family_name: 'Generated family',
      members: members.map((member_id, i) => ({ member_id, name: `Generated person ${i + 1}`, is_head: i === 0 })),
    },
    transfers: [],
    drafts: [],
    draft_conflicts: [],
    authority: { status: 'available', reasons: [] },
    capabilities: { reserve: cap() },
    server_time: now,
    ...view,
  };
  const context: T.Context = {
    contract: 'S06-TRANSFER-1',
    actor,
    office_ids: [id(96)],
    receiving_centre_ids: [id(5)],
    receiving_centres: [{ id: id(5), label: 'Generated destination' }],
    capabilities: { view: cap(), reserve: cap(), depart: cap(), receive: cap(), cancel: cap() },
    server_time: now,
  };
  let selection: T.Selection;
  let last: T.Outcome | null = null;
  let lost = false;
  let posts = 0;
  let gets = 0;
  const store = new Map<string, string>();
  const storage: TransferStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
  function options(query: T.OptionsQuery): T.Options {
    const sources = current.counter_reads.flatMap((read) => (read.status === 'current' ? [clone(read.binding)] : [])),
      target = sources.find((b) => b.centre_id === id(5))!;
    const admission: T.AdmissionBinding = {
      ...target,
      configuration_id: id(60),
      profile_revision: 1,
      configuration_version: 1,
      inventory_revision: 1,
      dependency_revision: 1,
      policy_revision: 1,
      declaration_id: id(61),
      declaration_version: 1,
      material_version: 1,
      decision_id: id(62),
      source_hash: 'd'.repeat(64),
    };
    const base = {
      aggregate_id: aggregate,
      aggregate_version: current.aggregate.version,
      family_id: family,
      identity_fingerprint: 'b'.repeat(64),
      stay_fingerprint: 'c'.repeat(64),
      needs_revision: 0,
      member_ids: [members[0]],
      source: clone(source),
      destination: clone(destination),
      sources,
    };
    selection =
      query.phase === 'reserve'
        ? {
            ...base,
            phase: 'reserve',
            transfer_id: null,
            transfer_state: null,
            transfer_fingerprint: null,
            destination_authority: admission,
          }
        : query.phase === 'receive'
          ? {
              ...base,
              phase: 'receive',
              transfer_id: current.transfers[0].id,
              transfer_state: 'in_transit',
              transfer_fingerprint: 'e'.repeat(64),
              destination_authority: admission,
            }
          : {
              ...base,
              phase: query.phase,
              transfer_id: current.transfers[0].id,
              transfer_state: 'reserved',
              transfer_fingerprint: 'e'.repeat(64),
              destination_authority: null,
            };
    return {
      contract: 'S06-TRANSFER-1',
      aggregate_id: aggregate,
      aggregate_version: current.aggregate.version,
      phase: query.phase,
      member_ids: [members[0]],
      source: clone(source),
      authority: { status: 'available', reasons: [] },
      items:
        query.phase === 'reserve'
          ? [
              {
                centre_id: id(5),
                label: destination.centre_label,
                available: true,
                reasons: [],
                person_limit: 20,
                counts: clone(current.counters[1].counts),
                rooms: [
                  {
                    room_id: id(6),
                    label: destination.room_label,
                    available: true,
                    reasons: [],
                    ready: 'yes',
                    accessible: 'unknown',
                    medical: 'no',
                    assisted: 'unknown',
                    person_limit: 20,
                    present: 0,
                    reserved: 0,
                    present_families: 0,
                    reserved_families: 0,
                    selection: clone(selection),
                    selection_hash: 'f'.repeat(64),
                  },
                ],
              },
            ]
          : [],
      selection: query.phase === 'reserve' ? null : clone(selection),
      selection_hash: query.phase === 'reserve' ? null : 'f'.repeat(64),
      next_cursor: null,
      complete_page: true,
      server_time: now,
      counters: clone(current.counters),
      counter_reads: clone(current.counter_reads),
      counters_complete: true,
    };
  }
  async function mutate(kind: T.Kind, body: T.Key & Record<string, unknown>): Promise<T.Outcome> {
    posts++;
    let draft: T.Draft | null = null;
    const s = (body['selection'] as T.Selection) ?? current.drafts.find((d) => d.id === body['draft_id'])!.selection;
    const transferId = (body['transfer_id'] as string) ?? s.transfer_id!;
    if (kind === 'draft') {
      draft = {
        id: (body['draft_id'] as string) ?? id(70),
        version: Number(body['expected_draft_version']) + 1,
        aggregate_id: aggregate,
        actor_user_id: actor.user_id,
        purpose: s.phase === 'depart' ? 'departure' : 'receipt',
        aggregate_version: current.aggregate.version,
        selection_revision: 1,
        selection: clone(s),
        selection_hash: 'f'.repeat(64),
        confirmation: null,
        consumed_at: null,
      };
      current.drafts = [draft];
    } else if (kind === 'confirm' || kind === 'depart' || kind === 'receive') {
      draft = current.drafts.find((d) => d.id === body['draft_id'])!;
      draft.version++;
      if (kind === 'confirm') draft.confirmation = { token_id: id(71), expires_at: new Date(Date.now() + 120000).toISOString() };
      else draft.consumed_at = now;
    }
    const state: T.TransferState =
      kind === 'reserve'
        ? 'reserved'
        : kind === 'depart'
          ? 'in_transit'
          : kind === 'receive'
            ? 'received'
            : kind === 'cancel'
              ? 'cancelled'
              : current.transfers[0].state;
    const physical = ['reserve', 'depart', 'receive', 'cancel'].includes(kind);
    if (physical) {
      current.aggregate.version++;
      if (kind === 'reserve') {
        current.aggregate.state.transfers.push({
          id: transferId,
          family_id: family,
          member_ids: [members[0]],
          source: { centre_id: id(1), room_id: id(3) },
          destination: { centre_id: id(5), room_id: id(6) },
          state,
          receiver_user_id: null,
        });
        current.transfers.push({
          id: transferId,
          family_id: family,
          member_ids: [members[0]],
          source: clone(source),
          destination: clone(destination),
          state,
          capabilities: { depart: cap(), receive: cap(), cancel: cap() },
        });
      } else {
        current.aggregate.state.transfers[0].state = state;
        current.transfers[0].state = state;
      }
      if (kind === 'depart') {
        current.aggregate.state.stays[0].state = 'in_transit';
        current.aggregate.state.stays[0].placement = null;
      }
      if (kind === 'receive') {
        current.aggregate.state.stays[0].state = 'present';
        current.aggregate.state.stays[0].placement = { centre_id: id(5), room_id: id(6) };
      }
      for (const result of current.counters) {
        result.counter_version++;
        const isSource = result.centre_id === id(1),
          present = isSource ? (state === 'reserved' || state === 'cancelled' ? 2 : 1) : state === 'received' ? 1 : 0,
          reserved = !isSource && (state === 'reserved' || state === 'in_transit') ? 1 : 0;
        result.counts = {
          present,
          present_families: present ? 1 : 0,
          reserved,
          reserved_families: reserved ? 1 : 0,
          rooms: [
            { room_id: id(isSource ? 3 : 6), present, present_families: present ? 1 : 0, reserved, reserved_families: reserved ? 1 : 0 },
          ],
        };
      }
      for (const read of current.counter_reads)
        if (read.status === 'current') {
          read.binding.counter_version++;
          read.binding.population_hash = String(current.aggregate.version).repeat(64);
          read.result = clone(current.counters.find((c) => c.centre_id === read.centre_id)!);
        }
    }
    const outcome: T.Outcome = {
      original: {
        namespace: 'S06-TRANSFER-1',
        kind,
        client_uuid: body.client_uuid,
        attempt_id: body.attempt_id,
        actor_user_id: actor.user_id,
        acting_person_id: actor.person_id,
        aggregate_id: aggregate,
        aggregate_version: current.aggregate.version,
        family_id: family,
        office_id: id(96),
        transfer_id: transferId,
        transfer_state: state,
        draft_id: draft?.id ?? null,
        draft_version: draft?.version ?? 0,
        confirmation_id: draft?.confirmation?.token_id ?? null,
        selection: clone(s),
        selection_hash: 'f'.repeat(64),
        counter_results: physical ? clone(current.counters) : [],
        recorded_at: now,
      },
      current: clone(current),
    };
    last = clone(outcome);
    if (lost) throw new ApiError(502, 'BAD_GATEWAY', 'Unconfirmed');
    return outcome;
  }
  const api = {
    context: async () => clone(context),
    current: async () => clone(current),
    options: async (_id: string, query: T.OptionsQuery) => options(query),
    receipt: async () => {
      gets++;
      if (!last) throw new ApiError(404, 'NOT_FOUND', 'Unknown');
      return { ...clone(last), current: clone(current) };
    },
    ...Object.fromEntries(
      ['reserve', 'draft', 'confirm', 'depart', 'receive', 'cancel'].map((kind) => [
        kind,
        (body: T.Key & Record<string, unknown>) => mutate(kind as T.Kind, body),
      ]),
    ),
  } as unknown as NormalTransferApi;
  const model = new NormalTransferModel(api, storage, 'generated', ownerBinding);
  return {
    model,
    context,
    actor,
    aggregate,
    members,
    store,
    api,
    options,
    get current() {
      return current;
    },
    get posts() {
      return posts;
    },
    get gets() {
      return gets;
    },
    set lost(value: boolean) {
      lost = value;
    },
    async init() {
      await model.initialize(actor, aggregate);
    },
    async reviewReserve() {
      model.toggleMember(members[0], true);
      await model.reviewReservation();
      model.chooseDestination(id(5), id(6));
    },
    async reserved() {
      await this.init();
      await this.reviewReserve();
      await model.reserve();
    },
    async physical(phase: 'depart' | 'receive') {
      await model.reviewTransfer(current.transfers[0].id, phase);
      await model.save();
      await model.attest('Generated physical observation');
      await model.execute();
    },
  };
}
describe('normal transfer bounded workflow', () => {
  it.each(['destroy', 'actual owner', 'permission', 'selection', 'family version', 'pending marker'])(
    'does not dispatch reservation after %s changes during real token refresh',
    async (change) => {
      let owner: string | null = 'reviewed-actual';
      const f = fixture(() => owner);
      await f.init();
      await f.reviewReserve();
      TestBed.configureTestingModule({
        providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }],
      });
      const real = TestBed.inject(NormalTransferApi),
        client = TestBed.inject(ApiClient);
      let release!: (v: boolean) => void,
        calls = 0;
      client.token = () => 'original';
      client.tokenExpiring = () => true;
      client.refreshSession = () => new Promise<boolean>((r) => (release = r));
      f.api.reserve = (...args) => real.reserve(...args);
      vi.stubGlobal('fetch', async () => {
        calls++;
        return new Response('{}');
      });
      try {
        const pending = f.model.reserve();
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        if (change === 'destroy') f.model.destroy();
        if (change === 'actual owner') owner = 'different-actual';
        if (change === 'permission')
          f.model.context.update((c) => ({ ...c!, capabilities: { ...c!.capabilities, reserve: { allowed: false, reasons: [] } } }));
        if (change === 'selection') f.model.selected.set([]);
        if (change === 'family version') f.model.current.update((c) => ({ ...c!, aggregate: { ...c!.aggregate, version: 2 } }));
        if (change === 'pending marker') f.store.clear();
        release(true);
        await pending;
        expect(calls).toBe(0);
      } finally {
        vi.unstubAllGlobals();
        TestBed.resetTestingModule();
      }
    },
  );
  it('dispatches the unchanged reviewed reservation once after real proactive refresh', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const original = f.api.reserve.bind(f.api);
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
    const real = TestBed.inject(NormalTransferApi),
      client = TestBed.inject(ApiClient);
    let calls = 0;
    client.token = () => 'same';
    client.tokenExpiring = () => true;
    client.refreshSession = async () => true;
    f.api.reserve = (...args) => real.reserve(...args);
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      calls++;
      return new Response(JSON.stringify(await original(JSON.parse(init.body as string))));
    });
    try {
      await f.model.reserve();
      expect(calls).toBe(1);
      expect(f.model.error()).toBe('');
      expect(f.model.receipt()?.kind).toBe('reserve');
      expect(f.model.pending()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      TestBed.resetTestingModule();
    }
  });
  it.each(['depart', 'receive'] as const)(
    'keeps the reviewed %s physical dispatch bound through refresh and blocks expired confirmation',
    async (phase) => {
      for (const expired of [false, true]) {
        const f = fixture();
        await f.reserved();
        if (phase === 'receive') await f.physical('depart');
        await f.model.reviewTransfer(f.current.transfers[0].id, phase);
        await f.model.save();
        await f.model.attest('Generated physical observation');
        const original = f.api[phase].bind(f.api);
        TestBed.configureTestingModule({
          providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }],
        });
        const real = TestBed.inject(NormalTransferApi),
          client = TestBed.inject(ApiClient);
        let release!: (v: boolean) => void,
          calls = 0;
        client.token = () => 'same';
        client.tokenExpiring = () => true;
        client.refreshSession = () => new Promise<boolean>((r) => (release = r));
        f.api[phase] = (...args) => real[phase](...args);
        vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
          calls++;
          return new Response(JSON.stringify(await original(JSON.parse(init.body as string))));
        });
        try {
          const pending = f.model.execute();
          await vi.waitFor(() => expect(release).toBeTypeOf('function'));
          if (expired) vi.spyOn(Date, 'now').mockReturnValue(Date.parse(f.model.confirmation()!.expires_at) + 1);
          release(true);
          await pending;
          expect(calls).toBe(expired ? 0 : 1);
          if (!expired) {
            expect(f.model.error()).toBe('');
            expect(f.model.receipt()?.kind).toBe(phase);
          }
        } finally {
          vi.restoreAllMocks();
          vi.unstubAllGlobals();
          TestBed.resetTestingModule();
        }
      }
    },
  );
  it('reserves without moving, departs to null placement and receives the full subset while preserving others', async () => {
    const f = fixture();
    await f.reserved();
    expect(f.model.error()).toBe('');
    expect(f.current.aggregate.state.stays[0].placement?.centre_id).toBe(id(1));
    expect(f.current.counters[1].counts.reserved).toBe(1);
    await f.physical('depart');
    expect(f.model.error()).toBe('');
    expect(f.current.aggregate.state.stays[0].placement).toBeNull();
    expect(f.current.counters[0].counts.present).toBe(1);
    await f.physical('receive');
    expect(f.model.error()).toBe('');
    expect(f.current.aggregate.state.stays[0].placement?.centre_id).toBe(id(5));
    expect(f.current.aggregate.state.stays[1].placement?.centre_id).toBe(id(1));
    expect(f.current.counters[1].counts.reserved).toBe(0);
    expect(f.current.counters[1].counts.present).toBe(1);
    expect(f.store.size).toBe(0);
  });
  describe('FA-1 (25 Dec 2026): a member who left was then taken off the family', () => {
    const naming = (stay: 'departed' | 'present', move: 'received' | 'reserved') => {
      const f = fixture(),
        c = f.current,
        gone = { id: id(75), family_id: c.aggregate.family_id, member_ids: [id(23)], state: move },
        there = { centre_id: id(5), room_id: id(6) },
        here = { centre_id: id(1), room_id: id(3) };
      c.aggregate.state.stays.push({
        member_id: id(23),
        family_id: c.aggregate.family_id,
        placement: stay === 'present' ? here : null,
        state: stay,
      });
      c.aggregate.state.transfers.push({ ...gone, source: there, destination: here, receiver_user_id: null });
      c.transfers.push({
        ...gone,
        source: {
          ...there,
          centre_label: 'Generated destination',
          room_label: 'Destination room',
          label_source: 'recorded_snapshot',
          inventory_status: 'current',
          readonly: true,
        },
        destination: { ...here, centre_label: 'Generated source', room_label: 'Source room', label_source: 'recorded_snapshot' },
        capabilities: { depart: cap(), receive: cap(), cancel: cap() },
      });
      return f;
    };
    it('the family still opens and the others can be moved', async () => {
      const f = naming('departed', 'received');
      await f.reserved();
      expect(f.model.error()).toBe('');
      expect(f.model.receipt()?.kind).toBe('reserve');
    });
    it.each([
      ['present', 'received'],
      ['departed', 'reserved'],
    ] as const)('someone %s, or on a move that is %s, still has to be in the family', async (stay, move) => {
      const f = naming(stay, move);
      await f.init();
      expect(f.model.current()).toBeNull();
      expect(f.model.error()).not.toBe('');
    });
  });
  it('cancels before departure without changing source presence', async () => {
    const f = fixture();
    await f.reserved();
    await f.model.reviewTransfer(f.current.transfers[0].id, 'cancel');
    await f.model.cancel();
    expect(f.model.error()).toBe('');
    expect(f.current.transfers[0].state).toBe('cancelled');
    expect(f.current.counters[0].counts.present).toBe(2);
    expect(f.current.counters[1].counts.reserved).toBe(0);
  });
  it('requires explicit receiving assignment even with receiving capability', async () => {
    const f = fixture();
    await f.reserved();
    await f.physical('depart');
    f.model.context.update((c) => ({ ...c!, receiving_centre_ids: [], receiving_centres: [] }));
    await f.model.reviewTransfer(f.current.transfers[0].id, 'receive');
    expect(f.model.canSave()).toBe(false);
  });
  it('retains uncertainty and only GET recovers original; it never automatically repeats POST', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    f.lost = true;
    await f.model.reserve();
    expect(f.model.pending()?.kind).toBe('reserve');
    expect(f.model.canReserve()).toBe(false);
    expect(f.posts).toBe(1);
    await f.model.recover();
    expect(f.posts).toBe(1);
    expect(f.gets).toBe(1);
    expect(f.model.pending()).toBeNull();
    expect(f.model.receipt()?.kind).toBe('reserve');
  });
  it('keeps a saved UUID on GET404 and never enables repost', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    f.lost = true;
    await f.model.reserve();
    (f.api as unknown as { receipt: () => Promise<never> }).receipt = async () => {
      throw new ApiError(404, 'NOT_FOUND', 'Unknown');
    };
    await f.model.recover();
    expect(f.store.size).toBe(1);
    expect(f.model.locked()).toBe(true);
    expect(f.posts).toBe(1);
  });
  it('CI-1 (25 Dec 2026): a step the server never got is let go once the family was read again', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const api = f.api as unknown as Record<'reserve' | 'receipt' | 'current', () => Promise<unknown>>,
      { reserve, current } = api;
    api.reserve = async () => {
      throw new ApiError(0, 'NETWORK', 'Lost');
    };
    await f.model.reserve();
    expect(f.model.pending()?.kind).toBe('reserve');
    api.receipt = async () => {
      throw new ApiError(404, 'TRANSFER_COMMAND_UNRESOLVED', 'Unknown');
    };
    // The family can't be read yet: the mark stays.
    api.current = async () => {
      throw new ApiError(0, 'NETWORK', 'Offline');
    };
    await f.model.recover();
    expect(f.model.pending()?.kind).toBe('reserve');
    expect(f.store.size).toBe(1);
    api.current = current;
    await f.model.recover();
    expect(f.model.pending()).toBeNull();
    expect(f.store.size).toBe(0);
    expect(f.model.error()).toBe('');
    expect(f.model.locked()).toBe(false);
    expect(f.model.selected()).toEqual([]);
    expect(f.posts).toBe(0);
    // Done again, once.
    api.reserve = reserve;
    await f.reviewReserve();
    await f.model.reserve();
    expect(f.model.receipt()?.kind).toBe('reserve');
    expect(f.posts).toBe(1);
  });
  it('blocks dispatch when recovery storage cannot be written', async () => {
    const f = fixture();
    const model = new NormalTransferModel(
      f.api,
      {
        getItem: () => null,
        setItem: () => {
          throw Error('storage blocked');
        },
        removeItem: () => {},
      },
      'generated',
    );
    await model.initialize(f.actor, f.aggregate);
    model.toggleMember(f.members[0], true);
    await model.reviewReservation();
    model.chooseDestination(id(5), id(6));
    await model.reserve();
    expect(model.storageError()).toBe(true);
    expect(f.posts).toBe(0);
  });
  it('refuses expired physical confirmation', async () => {
    const f = fixture();
    await f.reserved();
    await f.model.reviewTransfer(f.current.transfers[0].id, 'depart');
    await f.model.save();
    await f.model.attest('Observed departure');
    f.model.confirmation.set({ token_id: id(71), expires_at: '2000-01-01T00:00:00Z' });
    const before = f.posts;
    await f.model.execute();
    expect(f.posts).toBe(before);
  });
  it('requires fresh attestation after saving an edited physical draft', async () => {
    const f = fixture();
    await f.reserved();
    await f.model.reviewTransfer(f.current.transfers[0].id, 'depart');
    await f.model.save();
    await f.model.attest('Observed departure');
    expect(f.model.canExecute()).toBe(true);
    await f.model.save();
    expect(f.model.confirmation()).toBeNull();
    expect(f.model.canExecute()).toBe(false);
  });
  it('does not select a member already locked by an active transfer', async () => {
    const f = fixture();
    await f.reserved();
    expect(transferMemberChoices(f.current, [])[0].eligible).toBe(false);
  });
  it('rejects missing zero-delta source bindings and same-centre destinations', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const s = clone(f.model.selection()!),
      o = clone(f.model.options()!);
    s.sources = s.sources.slice(1);
    expect(selectionMatchesOptions(o, s, 'reserve', f.current)).toBe(false);
    const wrong = clone(f.model.selection()!);
    wrong.destination.centre_id = id(1);
    expect(selectionMatchesOptions(o, wrong, 'reserve', f.current)).toBe(false);
  });
  it('rejects stale rolling counter versions', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const s = clone(f.model.selection()!);
    s.sources[0].counter_version++;
    expect(selectionMatchesOptions(f.model.options()!, s, 'reserve', f.current)).toBe(false);
  });
  it('distinguishes unknown from measured zero', () => {
    expect(counterText(null)).toBe('Unknown');
    expect(counterText(0)).toBe('0');
  });
  it('accepts an options-bound new destination absent from current family references', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const current = clone(f.current);
    current.counters = current.counters.filter((counter) => counter.centre_id === id(1));
    current.counter_reads = current.counter_reads.filter((read) => read.centre_id === id(1));
    expect(selectionMatchesOptions(f.model.options()!, f.model.selection()!, 'reserve', current)).toBe(true);
  });
  it('uses the scoped candidate admission binding when reserve options only expose existing-family CounterView', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const current = clone(f.current),
      options = clone(f.model.options()!),
      selection = clone(f.model.selection()!);
    for (const view of [current, options]) {
      view.counters = view.counters.filter((c) => c.centre_id === id(1));
      view.counter_reads = view.counter_reads.filter((c) => c.centre_id === id(1));
    }
    expect(selectionMatchesOptions(options, selection, 'reserve', current)).toBe(true);
    options.items[0].rooms[0].reserved = 1;
    expect(selectionMatchesOptions(options, selection, 'reserve', current)).toBe(false);
  });
  it('does not require reservation management authority for an explicitly assigned receive-only physical stage', async () => {
    const f = fixture();
    await f.reserved();
    await f.physical('depart');
    f.current.capabilities.reserve = {
      allowed: false,
      reasons: [{ code: 'PERMISSION_REQUIRED', source: 'actor', detail: 'Manage evacuation required for reservations' }],
    };
    f.current.authority = { status: 'unavailable', reasons: f.current.capabilities.reserve.reasons };
    await f.model.reviewTransfer(f.current.transfers[0].id, 'receive');
    expect(f.model.canSave()).toBe(true);
  });
  it('recovers an immutable reservation result even when the current transfer has since been received', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    f.lost = true;
    await f.model.reserve();
    f.current.aggregate.version += 2;
    f.current.transfers[0].state = 'received';
    f.current.aggregate.state.transfers[0].state = 'received';
    f.current.aggregate.state.stays[0].placement = { centre_id: id(5), room_id: id(6) };
    await f.model.recover();
    expect(f.model.error()).toBe('');
    expect(f.model.receipt()?.transfer_state).toBe('reserved');
    expect(f.model.current()?.transfers[0].state).toBe('received');
    expect(f.posts).toBe(1);
    expect(f.store.size).toBe(0);
  });
  it('preserves malformed recovery storage rather than overwriting it', async () => {
    const f = fixture();
    let writes = 0;
    const model = new NormalTransferModel(
      f.api,
      {
        getItem: () => '{bad-json',
        setItem: () => {
          writes++;
        },
        removeItem: () => {
          writes++;
        },
      },
      'generated',
    );
    await model.initialize(f.actor, f.aggregate);
    expect(model.storageError()).toBe(true);
    expect(writes).toBe(0);
    expect(model.canReserve()).toBe(false);
  });
  it('treats an unproven 409 as uncertain and keeps the original reference', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    f.api.reserve = async () => {
      throw new ApiError(409, 'VERSION_CONFLICT', 'Conflict without command proof');
    };
    await f.model.reserve();
    expect(f.model.pending()?.kind).toBe('reserve');
    expect(f.model.conflict()).toBe(false);
    expect(f.store.size).toBe(1);
  });
  it('only matching first-dispatch rejection proof unlocks deliberate comparison', async () => {
    const f = fixture();
    await f.init();
    await f.reviewReserve();
    const { checkoutRequestHash } = await import('./normal-checkout-model');
    f.api.reserve = async (body) => {
      throw new ApiError(409, 'VERSION_CONFLICT', 'Compare current records', {
        rejection: {
          namespace: 'S06-TRANSFER-1',
          client_uuid: body.client_uuid,
          attempt_id: body.attempt_id,
          kind: 'reserve',
          actor_user_id: f.actor.user_id,
          acting_person_id: f.actor.person_id,
          request_hash: await checkoutRequestHash(body),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    };
    await f.model.reserve();
    expect(f.model.pending()).toBeNull();
    expect(f.model.conflict()).toBe(true);
    expect(f.model.canReserve()).toBe(false);
    await f.model.compare();
    f.model.adopt();
    expect(f.model.selected()).toEqual([]);
    expect(f.model.selection()).toBeNull();
    expect(f.posts).toBe(0);
  });
});
