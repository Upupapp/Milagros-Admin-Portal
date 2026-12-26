import { describe, it, expect, vi } from 'vitest';
import { checkoutDeparture, checkoutRequestHash, validCheckoutCounters, NormalCheckoutModel, NCStorage } from './normal-checkout-model';
import { NCCounters, NormalCheckoutApi } from './normal-checkout-api';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const counts = {
  present: 3,
  present_families: 1,
  reserved: 0,
  reserved_families: 0,
  rooms: [{ room_id: uuid(3), present: 3, present_families: 1, reserved: 0, reserved_families: 0 }],
};
function counters(): NCCounters {
  const binding = { centre_id: uuid(1), counter_id: uuid(2), opening_generation: 1, counter_version: 4, population_hash: 'a'.repeat(64) },
    result = { centre_id: uuid(1), opening_generation: 1, counter_version: 4, counts };
  return {
    counters: [result],
    counter_reads: [{ centre_id: uuid(1), status: 'current', binding, result, reasons: [], checked_at: '2026-10-18T01:00:00Z' }],
    counters_complete: true,
  };
}
describe('checkout deliberate private notes', () => {
  it('requires an explicit choice for each field', () => {
    expect(
      checkoutDeparture({
        reported_destination: { status: null, detail: '' },
        follow_up_note: { status: 'not_known_or_not_provided', detail: '' },
      }),
    ).toBeNull();
  });
  it('uses Unicode code points, trims recorded details and sends unknown as null', () => {
    const value = checkoutDeparture({
      reported_destination: { status: 'recorded', detail: ' ' + '😀'.repeat(2000) + ' ' },
      follow_up_note: { status: 'not_known_or_not_provided', detail: 'discard me' },
    });
    expect(value?.reported_destination.detail).toBe('😀'.repeat(2000));
    expect(value?.follow_up_note.detail).toBeNull();
    expect(
      checkoutDeparture({
        reported_destination: { status: 'recorded', detail: '😀'.repeat(2001) },
        follow_up_note: { status: 'not_known_or_not_provided', detail: '' },
      }),
    ).toBeNull();
  });
  it('hashes sorted object keys while preserving arrays and note whitespace', async () => {
    expect(await checkoutRequestHash({ b: 2, a: 1 })).toBe(await checkoutRequestHash({ a: 1, b: 2 }));
    expect(await checkoutRequestHash({ a: ['x', 'y'] })).not.toBe(await checkoutRequestHash({ a: ['y', 'x'] }));
    expect(await checkoutRequestHash({ detail: ' x ' })).not.toBe(await checkoutRequestHash({ detail: 'x' }));
  });
});
describe('checkout normative V3 counter provenance', () => {
  it('accepts exact current read/result tuples', () => expect(validCheckoutCounters(counters())).toBe(true));
  it("accepts the read's centre name, or null, and nothing else extra (E2E 10 Dec 2026: every checkout failed)", () => {
    const named = counters();
    named.counter_reads[0].centre_label = 'Sample Evacuation Centre';
    expect(validCheckoutCounters(named)).toBe(true);
    named.counter_reads[0].centre_label = null;
    expect(validCheckoutCounters(named)).toBe(true);
    named.counter_reads[0].centre_label = '';
    expect(validCheckoutCounters(named)).toBe(false);
    const extra = counters();
    (extra.counter_reads[0] as unknown as Record<string, unknown>)['unexpected'] = 1;
    expect(validCheckoutCounters(extra)).toBe(false);
  });
  it('rejects a plausible zero placeholder for an unavailable counter', () => {
    const c = counters();
    c.counter_reads = [
      {
        centre_id: uuid(1),
        status: 'unavailable',
        binding: null,
        result: null,
        reasons: [{ code: 'DEPENDENCY_UNAVAILABLE', source: 'dependency', detail: 'Reconcile this source.' }],
        checked_at: '2026-10-18T01:00:00Z',
      },
    ];
    c.counters_complete = false;
    expect(validCheckoutCounters(c)).toBe(false);
    c.counters = [];
    expect(validCheckoutCounters(c)).toBe(true);
  });
  it('rejects generation and rolling-version mismatches', () => {
    const c = counters();
    if (c.counter_reads[0].status === 'current') c.counter_reads[0].binding.counter_version++;
    expect(validCheckoutCounters(c)).toBe(false);
  });
  it('rejects omitted successful reads and false completeness', () => {
    const c = counters();
    c.counters = [];
    expect(validCheckoutCounters(c)).toBe(false);
    const d = counters();
    d.counters_complete = false;
    expect(validCheckoutCounters(d)).toBe(false);
  });
});
describe('checkout minimal durable pending privacy', () => {
  it('blocks malformed storage rather than replacing an uncertain reference', async () => {
    const stored = '{"namespace":"S06-ARRIVAL-1"}';
    let writes = 0;
    const storage: NCStorage = {
      getItem: () => stored,
      setItem: () => {
        writes++;
      },
      removeItem: () => {
        writes++;
      },
    };
    const api = {
      context: async () => {
        throw Error('unavailable');
      },
    } as unknown as NormalCheckoutApi;
    const model = new NormalCheckoutModel(api, storage, 'generated');
    await model.initialize({ user_id: uuid(8), person_id: 'editor1' }, uuid(9));
    expect(model.storageError()).toBe(true);
    expect(model.canSave()).toBe(false);
    expect(writes).toBe(0);
    model.destroy();
  });
});

describe('checkout uncertain command recovery', () => {
  it('keeps an actor-owned minimal marker on an original GET404 and never sends a POST', async () => {
    const actor = { user_id: uuid(8), person_id: 'editor1' },
      pending = {
        namespace: 'S06-CHECKOUT-1',
        environment: 'generated',
        actor,
        aggregate_id: uuid(9),
        kind: 'checkout',
        uuid: uuid(10),
        attempt_id: uuid(11),
      };
    let raw: string | null = JSON.stringify(pending),
      posts = 0,
      reads = 0;
    const storage: NCStorage = {
      getItem: () => raw,
      setItem: (_k, v) => {
        raw = v;
      },
      removeItem: () => {
        raw = null;
      },
    };
    const api = {
      context: async () => {
        throw Error('unavailable');
      },
      receipt: async () => {
        reads++;
        const { ApiError } = await import('./api-client');
        throw new ApiError(404, 'NOT_FOUND', 'Not resolved');
      },
      checkout: async () => {
        posts++;
      },
    } as unknown as NormalCheckoutApi;
    const model = new NormalCheckoutModel(api, storage, 'generated');
    await model.initialize(actor, uuid(9));
    await model.recover();
    expect(reads).toBe(1);
    expect(posts).toBe(0);
    expect(raw).toBe(JSON.stringify(pending));
    expect(model.pending()?.uuid).toBe(uuid(10));
    expect(model.error()).toBe('We still can’t tell if it was saved. Check again in a moment, and don’t record it again.');
    expect(Object.keys(JSON.parse(raw!)).sort()).toEqual([
      'actor',
      'aggregate_id',
      'attempt_id',
      'environment',
      'kind',
      'namespace',
      'uuid',
    ]);
    model.destroy();
  });
  it('does not query a pending command from a different family route', async () => {
    const actor = { user_id: uuid(8), person_id: 'editor1' },
      pending = {
        namespace: 'S06-CHECKOUT-1',
        environment: 'generated',
        actor,
        aggregate_id: uuid(99),
        kind: 'draft',
        uuid: uuid(10),
        attempt_id: uuid(11),
      };
    let reads = 0;
    const storage: NCStorage = {
      getItem: () => JSON.stringify(pending),
      setItem: () => {
        throw Error('unexpected');
      },
      removeItem: () => {
        throw Error('unexpected');
      },
    };
    const api = {
      context: async () => {
        throw Error('unavailable');
      },
      receipt: async () => {
        reads++;
      },
    } as unknown as NormalCheckoutApi;
    const model = new NormalCheckoutModel(api, storage, 'generated');
    await model.initialize(actor, uuid(9));
    await model.recover();
    expect(reads).toBe(0);
    expect(model.pending()?.aggregate_id).toBe(uuid(99));
    model.destroy();
  });
});

// GENERATED staff-only fixture; no cohort, network, resident or credential data.
import { ApiError } from './api-client';
import {
  NCActor,
  NCContext,
  NCCurrent,
  NCOptions,
  NCSelection,
  NCDraft,
  NCOutcome,
  NCSaveBody,
  NCConfirmBody,
  NCExecuteBody,
} from './normal-checkout-api';
const clone = <T>(v: T): T => structuredClone(v);
function checkoutFixture() {
  const actor: NCActor = { user_id: uuid(80), person_id: 'editor1' },
    aggregateId = uuid(90),
    members = [uuid(21), uuid(22)],
    now = new Date().toISOString();
  const initial: NCCurrent = {
    contract: 'S06-CHECKOUT-1',
    actor,
    aggregate: {
      id: aggregateId,
      version: 1,
      created_at: now,
      updated_at: now,
      family_id: uuid(91),
      household_id: uuid(92),
      owner_account_id: uuid(93),
      owner_user_id: uuid(94),
      barangay_id: uuid(95),
      office_id: uuid(96),
      state: {
        stays: members.map((member_id) => ({
          member_id,
          family_id: uuid(91),
          placement: { centre_id: uuid(1), room_id: uuid(3) },
          state: 'present',
        })),
        transfers: [],
      },
    },
    display: {
      family_name: 'GENERATED Checkout household',
      members: members.map((member_id, i) => ({ member_id, name: `GENERATED person ${i + 1}`, is_head: i === 0 })),
    },
    drafts: [],
    draft_conflicts: [],
    authority: { status: 'available', reasons: [] },
    capabilities: { checkout: true, transfer: false },
    server_time: now,
    ...counters(),
  };
  initial.counters[0].counts.present = 2;
  initial.counters[0].counts.rooms[0].present = 2;
  const context: NCContext = {
    contract: 'S06-CHECKOUT-1',
    actor,
    office_ids: [uuid(96)],
    operations: { draft: true, confirm: true, checkout: true, transfer: false },
    source_checked: false,
    own_read_contract: 'S06-OWN-STAY-2',
    server_time: now,
  };
  let current = clone(initial),
    last: NCOutcome | null = null;
  const calls = { save: [] as NCSaveBody[], confirm: [] as NCConfirmBody[], checkout: [] as NCExecuteBody[], receipt: [] as string[] };
  let fault: ((body: NCSaveBody) => Promise<never>) | null = null,
    mutate: ((o: NCOutcome) => void) | null = null,
    lost = false;
  const store = new Map<string, string>();
  const storage: NCStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
  const options = (selected: string[]): NCOptions => {
    const source = {
      centre_id: uuid(1),
      room_id: uuid(3),
      centre_label: 'GENERATED center',
      room_label: 'GENERATED room',
      label_source: 'recorded_snapshot' as const,
      inventory_status: 'archived' as const,
      readonly: true as const,
    };
    const selection: NCSelection = {
      aggregate_id: aggregateId,
      aggregate_version: current.aggregate.version,
      family_id: current.aggregate.family_id,
      identity_fingerprint: 'a'.repeat(64),
      stay_fingerprint: 'b'.repeat(64),
      member_ids: [...selected].sort(),
      source,
      sources: current.counter_reads.flatMap((r) => (r.status === 'current' ? [clone(r.binding)] : [])),
    };
    return {
      contract: 'S06-CHECKOUT-1',
      aggregate_id: aggregateId,
      aggregate_version: current.aggregate.version,
      member_ids: [...selected].sort(),
      source,
      authority: { status: 'available', reasons: [] },
      selection,
      complete: true,
      server_time: current.server_time,
      counters: clone(current.counters),
      counter_reads: clone(current.counter_reads),
      counters_complete: true,
    };
  };
  async function outcome(kind: 'draft' | 'confirm' | 'checkout', body: NCSaveBody | NCConfirmBody | NCExecuteBody) {
    let d: NCDraft;
    if (kind === 'draft') {
      const b = body as NCSaveBody;
      d = {
        id: b.draft_id ?? uuid(100),
        version: b.expected_draft_version + 1,
        aggregate_id: aggregateId,
        actor_user_id: actor.user_id,
        purpose: 'checkout',
        aggregate_version: b.expected_version,
        selection_revision: (current.drafts.find((x) => x.id === b.draft_id)?.selection_revision ?? 0) + 1,
        selection: clone(b.selection),
        departure: clone(b.departure),
        selection_hash: await checkoutRequestHash({ namespace: 'S06-CHECKOUT-1', selection: b.selection, departure: b.departure }),
        confirmation: null,
        consumed_at: null,
      };
    } else {
      d = clone(current.drafts.find((x) => x.id === (body as NCConfirmBody).draft_id)!);
      d.version++;
      if (kind === 'confirm')
        d.confirmation = { token_id: uuid(101), expires_at: new Date(Date.parse(current.server_time) + 120000).toISOString() };
      else {
        d.consumed_at = current.server_time;
        current.aggregate.version++;
        for (const s of current.aggregate.state.stays)
          if (d.selection.member_ids.includes(s.member_id)) {
            s.state = 'departed';
            s.placement = null;
          }
        const remaining = current.aggregate.state.stays.filter((s) => s.state === 'present').length;
        const result = current.counters[0];
        result.counter_version++;
        result.counts.present = remaining;
        result.counts.present_families = remaining ? 1 : 0;
        result.counts.rooms[0].present = remaining;
        result.counts.rooms[0].present_families = remaining ? 1 : 0;
        const read = current.counter_reads[0];
        if (read.status === 'current') {
          read.binding.counter_version++;
          read.binding.population_hash = 'c'.repeat(64);
          read.result = clone(result);
        }
      }
    }
    current.drafts = [d];
    const o: NCOutcome = {
      original: {
        namespace: 'S06-CHECKOUT-1',
        client_uuid: body.client_uuid,
        attempt_id: body.attempt_id,
        kind,
        actor_user_id: actor.user_id,
        acting_person_id: actor.person_id,
        aggregate_id: aggregateId,
        aggregate_version: current.aggregate.version,
        family_id: current.aggregate.family_id,
        office_id: current.aggregate.office_id,
        draft_id: d.id,
        draft_version: d.version,
        confirmation_id: kind === 'draft' ? null : d.confirmation!.token_id,
        selection: clone(d.selection),
        departure: clone(d.departure),
        selection_hash: d.selection_hash,
        counter_results: kind === 'checkout' ? clone(current.counters) : [],
        recorded_at: current.server_time,
      },
      current: clone(current),
    };
    last = clone(o);
    mutate?.(o);
    return o;
  }
  const api = {
    context: async () => clone(context),
    current: async () => clone(current),
    options: async (_id: string, ids: string[]) => options(ids),
    save: async (b: NCSaveBody) => {
      calls.save.push(clone(b));
      if (fault) return fault(b);
      const o = await outcome('draft', b);
      if (lost) throw new ApiError(502, 'GENERATED_LOST', 'GENERATED response withheld');
      return o;
    },
    confirm: async (b: NCConfirmBody) => {
      calls.confirm.push(clone(b));
      return outcome('confirm', b);
    },
    checkout: async (b: NCExecuteBody) => {
      calls.checkout.push(clone(b));
      return outcome('checkout', b);
    },
    receipt: async (id: string) => {
      calls.receipt.push(id);
      if (!last) throw new ApiError(404, 'NOT_FOUND', 'Unknown');
      return clone(last);
    },
  } as unknown as NormalCheckoutApi;
  const model = (serverNow?: () => number) => new NormalCheckoutModel(api, storage, 'generated-checkout-flow', serverNow);
  return {
    actor,
    aggregateId,
    members,
    initial,
    context,
    api,
    storage,
    store,
    calls,
    model,
    options,
    setFault: (f: typeof fault) => {
      fault = f;
    },
    setMutation: (f: typeof mutate) => {
      mutate = f;
    },
    loseResponse: () => {
      lost = true;
    },
    current: () => clone(current),
    original: () => clone(last!),
    editCurrent: (edit: (c: NCCurrent) => void) => edit(current),
  };
}
async function ready(f: ReturnType<typeof checkoutFixture>, selected = f.members.slice(0, 1), serverNow?: () => number) {
  const m = f.model(serverNow);
  await m.initialize(f.actor, f.aggregateId);
  for (const id of selected) m.toggleMember(id, true);
  m.setNote('reported_destination', 'recorded', 'GENERATED stated destination');
  m.setNote('follow_up_note', 'not_known_or_not_provided');
  await m.reviewOptions();
  expect(m.canSave()).toBe(true);
  return m;
}

/** Flow 06 final run (11 Dec 2026): a walk-in family has no app sign-in, so the server sends owner_user_id null. */
describe('checkout of a walk-in family', () => {
  it('passes the current-record check with owner_user_id null and checks out', async () => {
    const f = checkoutFixture();
    f.editCurrent((c) => {
      c.aggregate.owner_user_id = null;
    });
    const m = await ready(f);
    expect(m.error()).toBe('');
    expect(m.current()?.aggregate.owner_user_id).toBeNull();
    await m.save();
    await m.attest('GENERATED manual physical departure verification');
    await m.checkout();
    expect(m.error()).toBe('');
    expect(m.receipt()?.kind).toBe('checkout');
    m.destroy();
  });
  it('still refuses an owner_user_id that is neither null nor an ID', async () => {
    const f = checkoutFixture();
    f.editCurrent((c) => {
      (c.aggregate as { owner_user_id: unknown }).owner_user_id = '';
    });
    const m = f.model();
    await m.initialize(f.actor, f.aggregateId);
    expect(m.current()).toBeNull();
    expect(m.error()).not.toBe('');
    m.destroy();
  });
});

/** FA-1 (25 Dec 2026): someone checked out and then taken off the family closed the family to every desk. */
describe('checkout of a family whose member left and was then taken off it', () => {
  const naming = (state: 'departed' | 'present') => {
    const f = checkoutFixture(),
      here = { centre_id: uuid(1), room_id: uuid(3) };
    f.editCurrent((c) => {
      c.aggregate.state.stays.push({ member_id: uuid(23), family_id: uuid(91), state, placement: state === 'present' ? here : null });
      c.aggregate.state.transfers.push({
        id: uuid(70),
        family_id: uuid(91),
        member_ids: [uuid(23)],
        source: { centre_id: uuid(5), room_id: uuid(6) },
        destination: here,
        state: 'received',
        receiver_user_id: null,
      });
    });
    return f;
  };
  it('checks out the people who are still in it', async () => {
    const m = await ready(naming('departed'));
    expect(m.error()).toBe('');
    await m.save();
    await m.attest('GENERATED manual physical departure verification');
    await m.checkout();
    expect(m.error()).toBe('');
    expect(m.receipt()?.kind).toBe('checkout');
    m.destroy();
  });
  it('still refuses someone inside who is not in the family', async () => {
    const f = naming('present'),
      m = f.model();
    await m.initialize(f.actor, f.aggregateId);
    expect(m.current()).toBeNull();
    expect(m.error()).not.toBe('');
    m.destroy();
  });
});

describe('Edge case N14 (25 Dec 2026): a checkout link that leads to no family', () => {
  it('an id that can’t be a family is missing, with no error line', async () => {
    const f = checkoutFixture(),
      m = f.model();
    await m.initialize(f.actor, 'abc');
    expect(m.missing()).toBe(true);
    expect(m.error()).toBe('');
    await m.initialize(f.actor, f.aggregateId);
    expect(m.missing()).toBe(false);
    expect(m.current()).not.toBeNull();
    m.destroy();
  });
  it('a family that is gone is missing; a lost connection is not', async () => {
    const f = checkoutFixture(),
      m = f.model();
    vi.spyOn(f.api, 'current').mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    await m.initialize(f.actor, f.aggregateId);
    expect(m.missing()).toBe(true);
    expect(m.error()).toBe('');
    vi.spyOn(f.api, 'current').mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await m.initialize(f.actor, f.aggregateId);
    expect(m.missing()).toBe(false);
    expect(m.error()).not.toBe('');
    m.destroy();
  });
});

describe('Edge case N25 (25 Dec 2026): a refused read', () => {
  it('lets the page hold who was ticked before it clears the records', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    let held: string[] = [];
    m.beforeClear = () => (held = m.selected());
    vi.spyOn(f.api, 'options').mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'x'));
    await m.reviewOptions();
    expect(held).toEqual(f.members.slice(0, 1));
    expect(m.selected()).toEqual([]);
    expect(m.current()).toBeNull();
    m.destroy();
  });
});

describe('checkout exact staff journey', () => {
  it.each([1, 2])('records %i selected people with correct partial or last-member family count', async (n) => {
    const f = checkoutFixture(),
      m = await ready(f, f.members.slice(0, n));
    expect(m.options()?.source?.inventory_status).toBe('archived');
    await m.save();
    expect(m.pending()).toBeNull();
    expect(m.canAttest()).toBe(true);
    await m.attest('GENERATED manual physical departure verification');
    expect(m.canCheckout()).toBe(true);
    await m.checkout();
    expect(m.error()).toBe('');
    expect(f.calls.save).toHaveLength(1);
    expect(f.calls.confirm).toHaveLength(1);
    expect(f.calls.checkout).toHaveLength(1);
    expect(m.receipt()?.kind).toBe('checkout');
    expect(m.receipt()?.counter_results[0].counts.present).toBe(2 - n);
    expect(m.receipt()?.counter_results[0].counts.present_families).toBe(n === 2 ? 0 : 1);
    expect(m.receipt()?.counter_results[0].opening_generation).toBe(1);
    expect(m.current()?.aggregate.state.stays.filter((s) => s.state === 'present')).toHaveLength(2 - n);
    expect(m.draft()?.consumed_at).not.toBeNull();
    expect(m.canSave()).toBe(false);
    expect(m.canCheckout()).toBe(false);
    m.destroy();
  });
  it('counts the two minutes by the server’s clock: a computer five minutes fast can still check out (25 Dec 2026)', async () => {
    const f = checkoutFixture(),
      fast = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(f.current().server_time) + 300_000);
    try {
      const m = await ready(f, undefined, () => Date.now() - 300_000);
      await m.save();
      await m.attest('GENERATED physical check');
      expect(Date.parse(m.confirmation()!.expires_at)).toBeLessThan(Date.now());
      expect(m.canCheckout()).toBe(true);
      await m.checkout();
      expect(f.calls.checkout).toHaveLength(1);
      m.destroy();
    } finally {
      fast.mockRestore();
    }
  });
  it('invalidates exact physical confirmation when notes or members change', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    await m.save();
    await m.attest('GENERATED physical check');
    expect(m.canCheckout()).toBe(true);
    m.setNote('follow_up_note', 'recorded', 'GENERATED follow up changed');
    expect(m.confirmation()).toBeNull();
    expect(m.canAttest()).toBe(false);
    await m.checkout();
    expect(f.calls.checkout).toHaveLength(0);
    m.setNote('follow_up_note', 'not_known_or_not_provided');
    await m.attest('GENERATED checked again');
    expect(m.canCheckout()).toBe(true);
    m.toggleMember(f.members[1], true);
    expect(m.options()).toBeNull();
    expect(m.confirmation()).toBeNull();
    expect(m.canSave()).toBe(false);
    await m.checkout();
    expect(f.calls.checkout).toHaveLength(0);
    m.destroy();
  });
  it('retains a lost dispatched command across initialization and resolves by original UUID GET only', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.loseResponse();
    await m.save();
    const p = clone(m.pending()!);
    expect(p.kind).toBe('draft');
    expect(f.store.size).toBe(1);
    expect(JSON.stringify(p)).not.toContain('destination');
    m.destroy();
    const next = f.model();
    await next.initialize(f.actor, f.aggregateId);
    expect(next.pending()?.uuid).toBe(p.uuid);
    await next.save();
    expect(f.calls.save).toHaveLength(1);
    await next.recover();
    expect(f.calls.receipt).toEqual([p.uuid]);
    expect(f.calls.save).toHaveLength(1);
    expect(next.pending()).toBeNull();
    expect(next.receipt()?.client_uuid).toBe(p.uuid);
    expect(f.store.size).toBe(0);
    next.destroy();
  });
  it.each(['source', 'counter'] as const)('refuses to clear a marker for a malformed original %s', async (field) => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.setMutation((o) => {
      if (field === 'source') o.original.selection.source.room_id = uuid(999);
      else o.original.counter_results = [clone(o.current.counters[0])];
    });
    await m.save();
    expect(m.pending()).not.toBeNull();
    expect(m.receipt()).toBeNull();
    expect(f.store.size).toBe(1);
    expect(m.canAttest()).toBe(false);
    m.destroy();
  });
});

describe('checkout first-dispatch rejection proof', () => {
  it('clears only its fresh matching proof and requires deliberate compare/adopt', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.setFault(async (body) => {
      throw new ApiError(409, 'STALE', 'GENERATED stale', {
        rejection: {
          namespace: 'S06-CHECKOUT-1',
          client_uuid: body.client_uuid,
          attempt_id: body.attempt_id,
          kind: 'draft',
          actor_user_id: f.actor.user_id,
          acting_person_id: f.actor.person_id,
          request_hash: await checkoutRequestHash(body),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await m.save();
    expect(m.error()).toBe('The departure was not recorded.');
    expect(m.pending()).toBeNull();
    expect(f.store.size).toBe(0);
    expect(m.conflict()).toBe(true);
    expect(m.canSave()).toBe(false);
    await m.renew();
    expect(m.conflict()).toBe(false);
    expect(m.error()).toBe('');
    expect(m.selected()).toEqual(f.members.slice(0, 1));
    expect(m.canSave()).toBe(true);
    expect(f.calls.save).toHaveLength(1);
    m.destroy();
  });
  it.each(['wrong_actor', 'wrong_attempt', 'wrong_hash', 'missing', 401, 404] as const)('retains uncertain marker for %s', async (kind) => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.setFault(async (body) => {
      const rejection = {
        namespace: 'S06-CHECKOUT-1',
        client_uuid: body.client_uuid,
        attempt_id: kind === 'wrong_attempt' ? uuid(999) : body.attempt_id,
        kind: 'draft',
        actor_user_id: kind === 'wrong_actor' ? uuid(998) : f.actor.user_id,
        acting_person_id: f.actor.person_id,
        request_hash: kind === 'wrong_hash' ? '0'.repeat(64) : await checkoutRequestHash(body),
        invocation: 'rejected_no_commit',
        original_uuid: 'not_resolved_by_this_proof',
        first_dispatch_only: true,
      };
      throw new ApiError(
        typeof kind === 'number' ? kind : 409,
        'GENERATED_REJECTION',
        'GENERATED',
        kind === 'missing' || kind === 404 ? {} : { rejection },
      );
    });
    await m.save();
    expect(m.pending()).not.toBeNull();
    expect(f.store.size).toBe(1);
    expect(m.canSave()).toBe(false);
    expect(f.calls.save).toHaveLength(1);
    if (kind === 401) {
      expect(m.current()).toBeNull();
      expect(m.departure().reported_destination.status).toBeNull();
    }
    m.destroy();
  });
  it('does not restore protected data from a response after actor teardown', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    let release!: () => void;
    let arrived!: () => void;
    const dispatched = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const saved = f.api.save.bind(f.api);
    f.api.save = async (body) => {
      const result = await saved(body);
      return new Promise<NCOutcome>((resolve) => {
        release = () => resolve(result);
        arrived();
      });
    };
    const pendingSave = m.save();
    await dispatched;
    expect(release).toBeDefined();
    m.destroy();
    release();
    await pendingSave;
    expect(m.current()).toBeNull();
    expect(m.receipt()).toBeNull();
    expect(m.selected()).toEqual([]);
    expect(f.store.size).toBe(1);
  });
});

describe('checkout review and receipt isolation', () => {
  it('rejects empty complete counters when canonical recorded stays exist', async () => {
    const f = checkoutFixture();
    f.editCurrent((c) => {
      c.counters = [];
      c.counter_reads = [];
      c.counters_complete = true;
    });
    const m = f.model();
    await m.initialize(f.actor, f.aggregateId);
    expect(m.current()).toBeNull();
    expect(m.canSave()).toBe(false);
    m.destroy();
  });
  it('rejects an omitted other affected center even when source-room counters look valid', async () => {
    const f = checkoutFixture();
    f.editCurrent((c) => {
      c.aggregate.state.stays[1].placement = { centre_id: uuid(40), room_id: uuid(41) };
    });
    const m = f.model();
    await m.initialize(f.actor, f.aggregateId);
    expect(m.current()).toBeNull();
    m.destroy();
  });
  it('requires all active-transfer source and destination counter reads', async () => {
    const f = checkoutFixture();
    f.editCurrent((c) => {
      c.aggregate.state.transfers = [
        {
          id: uuid(50),
          family_id: c.aggregate.family_id,
          member_ids: [f.members[1]],
          source: { centre_id: uuid(1), room_id: uuid(3) },
          destination: { centre_id: uuid(40), room_id: uuid(41) },
          state: 'reserved',
          receiver_user_id: null,
        },
      ];
    });
    const m = f.model();
    await m.initialize(f.actor, f.aggregateId);
    expect(m.current()).toBeNull();
    m.destroy();
  });
  it.each(['version', 'token', 'notes'] as const)(
    'rejects first-response current draft %s disagreement before clearing the pending reference',
    async (field) => {
      const f = checkoutFixture(),
        m = await ready(f);
      await m.save();
      f.setMutation((o) => {
        const d = o.current.drafts[0];
        if (field === 'version') d.version++;
        else if (field === 'token') d.confirmation = { token_id: uuid(999), expires_at: d.confirmation!.expires_at };
        else d.departure.follow_up_note = { status: 'recorded', detail: 'GENERATED changed notes' };
      });
      await m.attest('GENERATED departure verification');
      expect(m.pending()?.kind).toBe('confirm');
      expect(m.confirmation()).toBeNull();
      expect(f.store.size).toBe(1);
      expect(f.calls.checkout).toHaveLength(0);
      m.destroy();
    },
  );
  it('keeps a recovered immutable original separate from a later current draft and never borrows its token', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.loseResponse();
    await m.save();
    const original = f.original();
    m.destroy();
    const receipt = f.api.receipt.bind(f.api);
    f.api.receipt = async (id) => {
      const o = await receipt(id);
      o.current.drafts[0].version++;
      o.current.drafts[0].confirmation = {
        token_id: uuid(999),
        expires_at: new Date(Date.parse(o.current.server_time) + 120000).toISOString(),
      };
      return o;
    };
    const next = f.model();
    await next.initialize(f.actor, f.aggregateId);
    await next.recover();
    expect(next.pending()).toBeNull();
    expect(next.receipt()?.draft_version).toBe(original.original.draft_version);
    expect(next.current()?.drafts[0].version).toBe(original.original.draft_version + 1);
    expect(next.draft()).toBeNull();
    expect(next.confirmation()).toBeNull();
    expect(next.canCheckout()).toBe(false);
    expect(f.calls.save).toHaveLength(1);
    next.destroy();
  });
  it('shows validated nested reason details without treating those reasons as a rejection proof', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.setFault(async () => {
      throw new ApiError(409, 'GENERATED_STALE', 'unsafe raw exception text', {
        reason: { reasons: [{ code: 'SOURCE_STAY_CHANGED', source: 'stay', detail: 'Compare the current recorded source stay.' }] },
      });
    });
    await m.save();
    expect(m.error()).toContain('Compare the current recorded source stay.');
    expect(m.error()).not.toContain('unsafe raw exception');
    expect(m.pending()).not.toBeNull();
    m.destroy();
  });
});

describe('checkout last-member current read contract', () => {
  it('accepts frozen post-checkout source counters even if independently current has no affected refs or capability', async () => {
    const f = checkoutFixture(),
      m = await ready(f, f.members);
    await m.save();
    await m.attest('GENERATED last people physically departed');
    f.setMutation((o) => {
      if (o.original.kind === 'checkout') {
        o.current.counters = [];
        o.current.counter_reads = [];
        o.current.counters_complete = true;
        o.current.capabilities.checkout = false;
        o.current.authority = {
          status: 'unavailable',
          reasons: [{ code: 'MEMBER_NOT_PRESENT', source: 'stay', detail: 'No selected members remain recorded present.' }],
        };
      }
    });
    await m.checkout();
    expect(m.pending()).toBeNull();
    expect(m.receipt()?.counter_results[0].counts.present).toBe(0);
    expect(m.receipt()?.counter_results[0].counts.present_families).toBe(0);
    expect(m.current()?.counter_reads).toEqual([]);
    expect(m.canCheckout()).toBe(false);
    m.destroy();
  });
});

describe('checkout validated recovery and fresh selection error lifecycle', () => {
  it('clears a lost502 warning only after same-session validated original GET recovery', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.loseResponse();
    await m.save();
    expect(m.error()).not.toBe('');
    const uuid = m.pending()!.uuid;
    await m.refresh();
    expect(m.pending()?.uuid).toBe(uuid);
    expect(m.error()).not.toBe('');
    expect(f.calls.save).toHaveLength(1);
    await m.recover();
    expect(m.error()).toBe('');
    expect(m.pending()).toBeNull();
    expect(m.receipt()?.client_uuid).toBe(uuid);
    expect(f.calls.save).toHaveLength(1);
    m.destroy();
  });
  it('keeps a malformed recovered original unresolved and clears warning only on a later valid GET', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.loseResponse();
    await m.save();
    const uuid = m.pending()!.uuid;
    m.destroy();
    const originalReceipt = f.api.receipt.bind(f.api);
    let malformed = true;
    f.api.receipt = async (id) => {
      const o = await originalReceipt(id);
      if (malformed) o.original.selection.source.room_id = uuidForErrorTest();
      return o;
    };
    const next = f.model();
    await next.initialize(f.actor, f.aggregateId);
    await next.recover();
    expect(next.pending()?.uuid).toBe(uuid);
    expect(next.error()).not.toBe('');
    expect(next.receipt()).toBeNull();
    malformed = false;
    await next.recover();
    expect(next.error()).toBe('');
    expect(next.pending()).toBeNull();
    expect(next.receipt()?.client_uuid).toBe(uuid);
    expect(f.calls.save).toHaveLength(1);
    expect(f.calls.receipt).toHaveLength(2);
    next.destroy();
  });
  it('fresh GET-only prepare-another resets consumed selection/private notes/attestation but preserves immutable original', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    await m.save();
    await m.attest('GENERATED physical departure');
    await m.checkout();
    const original = clone(m.receipt());
    expect(m.draft()?.consumed_at).not.toBeNull();
    const effects = { save: f.calls.save.length, confirm: f.calls.confirm.length, checkout: f.calls.checkout.length };
    await m.refresh();
    expect(m.error()).toBe('');
    expect(m.receipt()).toEqual(original);
    expect(m.outcomes()).toHaveLength(3);
    expect(m.selected()).toEqual([]);
    expect(m.options()).toBeNull();
    expect(m.draft()).toBeNull();
    expect(m.confirmation()).toBeNull();
    expect(m.departure()).toEqual({ reported_destination: { status: null, detail: '' }, follow_up_note: { status: null, detail: '' } });
    expect(m.canCheckout()).toBe(false);
    expect({ save: f.calls.save.length, confirm: f.calls.confirm.length, checkout: f.calls.checkout.length }).toEqual(effects);
    expect(m.current()?.aggregate.state.stays.filter((s) => s.state === 'present')).toHaveLength(1);
    m.destroy();
  });
  it('clears an old read error only after a fully valid fresh read, retaining immutable receipts', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    await m.save();
    const original = clone(m.receipt()),
      read = f.api.current.bind(f.api);
    f.api.current = async () => {
      throw new ApiError(503, 'GENERATED_UNAVAILABLE', 'not for UI');
    };
    await m.refresh();
    expect(m.error()).not.toBe('');
    expect(m.receipt()).toEqual(original);
    f.api.current = read;
    await m.refresh();
    expect(m.error()).toBe('');
    expect(m.receipt()).toEqual(original);
    expect(m.selected()).toEqual([]);
    m.destroy();
  });
});
function uuidForErrorTest() {
  return '00000000-0000-4000-8000-000000009999';
}

describe('C1 (25 Dec 2026): what staff read when something did not finish', () => {
  it('a lost save, a check that can’t tell yet and a failed read each say what happened and what to do next', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.loseResponse();
    await m.save();
    expect(m.error()).toBe('No clear answer came back.');
    vi.spyOn(f.api, 'receipt').mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await m.recover();
    expect(m.pending()).not.toBeNull();
    expect(m.error()).toBe('We still can’t tell if it was saved. Check again in a moment, and don’t record it again.');
    await m.recover();
    expect(m.pending()).toBeNull();
    expect(m.error()).toBe('');
    // Nothing was being saved: only the newest records could not be read.
    vi.spyOn(f.api, 'current').mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await m.reviewOptions();
    expect(m.error()).toBe('The newest records couldn’t be read. Check your connection, then try again.');
    m.destroy();
  });
  it('a check that is refused says who to ask, not to check again (25 Dec 2026)', async () => {
    const f = checkoutFixture(),
      m = await ready(f);
    f.loseResponse();
    await m.save();
    vi.spyOn(f.api, 'receipt').mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'server words'));
    await m.recover();
    expect(m.pending()).not.toBeNull();
    expect(m.error()).toBe(
      'We still can’t tell if it was saved. You don’t have access to this family’s record now. Ask the Super Admin if you should.',
    );
    m.destroy();
  });
  it('a family that never opened says so, and someone without access reads who to ask', async () => {
    const f = checkoutFixture(),
      m = f.model();
    vi.spyOn(f.api, 'current').mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await m.initialize(f.actor, f.aggregateId);
    expect(m.error()).toBe('This family’s records couldn’t be read. Check your connection, then reload this page.');
    vi.spyOn(f.api, 'current').mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'server words'));
    await m.initialize(f.actor, f.aggregateId);
    expect(m.error()).toBe('You don’t have access to this family’s record now. Ask the Super Admin if you should.');
    m.destroy();
  });
});

describe('CI-1 (25 Dec 2026): a save the server never got', () => {
  const unresolved = () => new ApiError(404, 'CHECKOUT_COMMAND_UNRESOLVED', 'server words');
  /** The request is lost on its way: the server has nothing of it. */
  async function lostOnTheWay() {
    const f = checkoutFixture(),
      m = await ready(f);
    f.setFault(async () => {
      throw new ApiError(0, 'NETWORK', 'lost');
    });
    await m.save();
    expect(m.pending()?.kind).toBe('draft');
    f.setFault(null);
    vi.spyOn(f.api, 'receipt').mockRejectedValue(unresolved());
    return { f, m };
  }
  it('is let go once the family was read again: who was chosen and the notes stay, and it can be done again', async () => {
    const { f, m } = await lostOnTheWay();
    // The family can't be read yet: nothing changes, and the page says why.
    vi.spyOn(f.api, 'current').mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await m.recover();
    expect(m.pending()).not.toBeNull();
    expect(f.store.size).toBe(1);
    expect(m.error()).toBe('The newest records couldn’t be read. Check your connection, then try again.');
    await m.recover();
    expect(m.pending()).toBeNull();
    expect(f.store.size).toBe(0);
    expect(m.error()).toBe('');
    expect(m.locked()).toBe(false);
    expect(m.selected()).toEqual(f.members.slice(0, 1));
    expect(m.departure().reported_destination.detail).toBe('GENERATED stated destination');
    expect(f.calls.save).toHaveLength(1);
    await m.save();
    expect(f.calls.save).toHaveLength(2);
    expect(m.receipt()?.kind).toBe('draft');
    m.destroy();
  });
  it('is let go on a page that could not read the family before', async () => {
    const { f, m } = await lostOnTheWay();
    m.destroy();
    const next = f.model();
    vi.spyOn(f.api, 'context').mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await next.initialize(f.actor, f.aggregateId);
    expect(next.current()).toBeNull();
    await next.recover();
    expect(next.pending()).toBeNull();
    expect(next.current()?.aggregate.id).toBe(f.aggregateId);
    expect(next.context()).not.toBeNull();
    expect(f.store.size).toBe(0);
    next.destroy();
  });
});

describe('the newest records after a refused departure (Kim, 17 Dec 2026)', () => {
  it('drops people who already left, keeps the others chosen, and unlocks', async () => {
    const f = checkoutFixture(),
      [first, second] = f.members,
      m = await ready(f, [first, second]);
    m.conflict.set(true);
    f.editCurrent((c) => {
      c.aggregate.version++;
      c.aggregate.state.stays = c.aggregate.state.stays.map((s) =>
        s.member_id === first ? { ...s, state: 'departed' as const, placement: null } : s,
      );
    });
    await m.renew();
    expect(m.error()).toBe('');
    expect(m.selected()).toEqual([second]);
    expect(m.options()?.member_ids).toEqual([second]);
    expect(m.locked()).toBe(false);
    expect(m.canSave()).toBe(true);
    expect(m.departure().reported_destination.detail).toBe('GENERATED stated destination');
    expect(f.calls.save).toHaveLength(0);
    m.destroy();
  });
  it('stays locked when they cannot be read, and works when tried again', async () => {
    const f = checkoutFixture(),
      m = await ready(f),
      read = f.api.current.bind(f.api);
    m.conflict.set(true);
    f.api.current = async () => {
      throw new ApiError(503, 'GENERATED_UNAVAILABLE', 'unavailable');
    };
    await m.renew();
    expect(m.conflict()).toBe(true);
    expect(m.canSave()).toBe(false);
    f.api.current = read;
    await m.renew();
    expect(m.conflict()).toBe(false);
    expect(m.canSave()).toBe(true);
    m.destroy();
  });
});

describe('checkout validated current clears old validated-read warning', () => {
  it('keeps the warning until the records are read and checked again', async () => {
    const f = checkoutFixture(),
      m = await ready(f),
      read = f.api.current.bind(f.api);
    f.api.current = async () => {
      throw new ApiError(503, 'GENERATED_UNAVAILABLE', 'unavailable');
    };
    await m.refresh();
    expect(m.error()).not.toBe('');
    f.api.current = read;
    await m.renew();
    expect(m.error()).toBe('');
    expect(m.confirmation()).toBeNull();
    expect(f.calls.save).toHaveLength(0);
    m.destroy();
  });
});
