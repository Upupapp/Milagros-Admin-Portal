import { ApiError } from './api-client';
import { NormalArrivalApi, NACurrent, NAGlobalContext, NAOptions, NASelection, NAOutcome, NADraftBody } from './normal-arrival-api';
import { NormalArrivalModel, arrivalRequestHash, canonicalArrivalJSON } from './normal-arrival-model';
const actor = { user_id: 'auth-user', person_id: 'person' },
  contract = 'S06-ARRIVAL-1' as const;
const source = {
  centre_id: 'centre',
  configuration_id: 'config',
  profile_revision: 1,
  configuration_version: 1,
  inventory_revision: 1,
  dependency_revision: 1,
  policy_revision: 1,
  declaration_id: 'declaration',
  declaration_version: 1,
  material_version: 1,
  decision_id: 'decision',
  source_hash: 'a'.repeat(64),
  opening_generation: 1,
  counter_id: 'counter',
  counter_version: 1,
  population_hash: 'b'.repeat(64),
};
const selection: NASelection = {
  aggregate_id: 'aggregate',
  aggregate_version: 1,
  family_id: 'family',
  family_barangay_id: 'barangay',
  identity_fingerprint: 'c'.repeat(64),
  needs_revision: 1,
  member_ids: ['member'],
  members: [{ member_id: 'member', label: 'Generated member' }],
  placement: { centre_id: 'centre', room_id: 'room' },
  centre_label: 'Center',
  room_label: 'Room',
  sources: [source],
};
function current(): NACurrent {
  return {
    contract,
    actor,
    aggregate: {
      id: 'aggregate',
      version: 1,
      created_at: 'now',
      updated_at: 'now',
      family_id: 'family',
      household_id: 'household',
      owner_account_id: 'account',
      owner_user_id: 'citizen',
      barangay_id: 'barangay',
      office_id: 'office',
      state: { stays: [], transfers: [] },
    },
    display: { family_name: 'Generated family', members: [{ member_id: 'member', name: 'Generated member', is_head: true }] },
    drafts: [],
    draft_conflicts: [],
    counters: [],
    authority: { available: false, reasons: ['ARRIVAL_OPTIONS_REQUIRED'] },
    capabilities: { arrival: true, transfer: false, checkout: false },
    server_time: new Date().toISOString(),
  };
}
function options(): NAOptions {
  return {
    contract,
    aggregate_id: 'aggregate',
    aggregate_version: 1,
    identity_fingerprint: selection.identity_fingerprint,
    needs_revision: 1,
    selected_needs: [{ member_id: 'member', mobility: 'none', medical: 'none', assisted: 'none' }],
    members: current().display.members,
    items: [
      {
        centre_id: 'centre',
        label: 'Center',
        available: true,
        reasons: [],
        person_limit: 10,
        counts: { present: 0, present_families: 0, reserved: 0, reserved_families: 0, rooms: [] },
        rooms: [
          {
            room_id: 'room',
            label: 'Room',
            ready: 'yes',
            accessible: 'yes',
            medical: 'yes',
            assisted: 'yes',
            available: true,
            reasons: [],
            person_limit: 10,
            present: 0,
            reserved: 0,
            present_families: 0,
            reserved_families: 0,
            selection,
            selection_hash: 'd'.repeat(64),
          },
        ],
      },
    ],
    next_cursor: 'more-centres',
    complete_page: true,
    server_time: 'now',
  };
}
function outcome(b: NADraftBody): NAOutcome {
  const c = current();
  c.drafts = [
    {
      id: 'draft',
      version: 1,
      created_at: 'now',
      updated_at: 'now',
      aggregate_id: 'aggregate',
      actor_user_id: actor.user_id,
      purpose: 'arrival',
      member_ids: b.selection.member_ids,
      placement: b.selection.placement,
      aggregate_version: 1,
      selection_revision: 1,
      confirmation: null,
      consumed_at: null,
      selection: b.selection,
      selection_hash: 'd'.repeat(64),
    },
  ];
  return {
    original: {
      namespace: contract,
      client_uuid: b.client_uuid,
      attempt_id: b.attempt_id,
      kind: 'draft',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      aggregate_id: 'aggregate',
      aggregate_version: 1,
      family_id: 'family',
      office_id: 'office',
      draft_id: 'draft',
      draft_version: 1,
      confirmation_id: null,
      selection: b.selection,
      selection_hash: 'd'.repeat(64),
      counter_results: [],
      recorded_at: 'now',
    },
    current: c,
  };
}
async function setup(serverNow?: () => number) {
  const data = new Map<string, string>(),
    storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
      removeItem: (k: string) => {
        data.delete(k);
      },
    },
    global: NAGlobalContext = {
      contract,
      actor,
      office_ids: ['office'],
      operations: { registry: true, draft: true, confirm: true, arrive: true, transfer: false, checkout: false },
      own_read_contract: 'S06-OWN-ARRIVAL-1',
      legacy_operational_family: 'update_required',
      source_checked: false,
      server_time: 'now',
    },
    api = {
      context: vi.fn().mockResolvedValue(global),
      current: vi.fn().mockImplementation(async () => current()),
      options: vi.fn().mockImplementation(async () => options()),
      draft: vi.fn().mockImplementation(async (_id: string, b: NADraftBody) => outcome(b)),
      confirm: vi.fn(),
      arrive: vi.fn(),
      receipt: vi.fn(),
    };
  const model = new NormalArrivalModel(api as unknown as NormalArrivalApi, storage, 'env', serverNow);
  await model.connect(actor, 'aggregate');
  return { api, model, storage, data };
}
async function choose(m: NormalArrivalModel) {
  m.chooseMember('member', true);
  await m.options();
  m.chooseRoom('centre', 'room');
}
describe('normal arrival frozen contract state', () => {
  it('retains pending when a live success substitutes an original selected room', async () => {
    const { model, api, data } = await setup();
    await choose(model);
    api.draft.mockImplementation(async (_id: string, b: NADraftBody) => {
      const o = structuredClone(outcome(b));
      o.original.selection!.placement.room_id = 'another-room';
      return o;
    });
    await model.save();
    expect(model.pending()).not.toBeNull();
    expect(model.receipt()).toBeNull();
    expect(data.size).toBe(1);
  });
  it.each(['counter', 'draft', 'conflicts'] as const)(
    'does not clear a marker for malformed %s in a returned current/original projection',
    async (bad) => {
      const { model, api, data } = await setup();
      await choose(model);
      api.draft.mockImplementation(async (_id: string, b: NADraftBody) => {
        const o = structuredClone(outcome(b));
        if (bad === 'counter')
          o.original.counter_results = [
            {
              centre_id: 'centre',
              opening_generation: 1,
              counter_version: 1,
              counts: { present: -1, present_families: 0, reserved: 0, reserved_families: 0, rooms: [] },
            },
          ];
        if (bad === 'draft') o.current.drafts[0].selection_hash = 'invalid';
        if (bad === 'conflicts') o.current.draft_conflicts = undefined as unknown as typeof o.current.draft_conflicts;
        return o;
      });
      await model.save();
      expect(model.pending()).not.toBeNull();
      expect(model.receipt()).toBeNull();
      expect(data.size).toBe(1);
    },
  );
  it('keeps absent canonical stays as no recorded stay and permits a valid room on a complete page with more pages', async () => {
    const { model, api } = await setup();
    expect(model.context()?.members[0].state).toBe('none');
    await choose(model);
    expect(model.context()?.next_cursor).toBe('more-centres');
    expect(model.canSave()).toBe(true);
    await model.save();
    expect(api.draft.mock.calls[0][1]).toMatchObject({ contract, attempt_id: expect.any(String), selection });
    expect(api.draft.mock.calls[0][1]).not.toHaveProperty('binding');
    expect(model.receipt()?.selection).toEqual(selection);
  });
  it('canonicalizes recursively in UTF16 key order while preserving array and text values', async () => {
    expect(canonicalArrivalJSON({ z: [{ b: 2, a: ' x ' }], a: 1 })).toBe('{"a":1,"z":[{"a":" x ","b":2}]}');
    expect(await arrivalRequestHash({ b: 2, a: 1 })).toBe(await arrivalRequestHash({ a: 1, b: 2 }));
    expect(await arrivalRequestHash({ a: ' x ' })).not.toBe(await arrivalRequestHash({ a: 'x' }));
  });
  it('clears only a matching fresh sole rejected invocation with exact request hash and attempt', async () => {
    const { model, api, data } = await setup();
    await choose(model);
    api.draft.mockImplementation(async (_id: string, b: NADraftBody) => {
      throw new ApiError(409, 'VERSION_CONFLICT', 'Changed', {
        rejection: {
          namespace: contract,
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          kind: 'draft',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          request_hash: await arrivalRequestHash(b),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await model.save();
    expect(model.pending()).toBeNull();
    expect(data.size).toBe(0);
    expect(model.conflict()).toBe(true);
    expect(api.draft).toHaveBeenCalledTimes(1);
  });
  it('FA-3 (25 Dec 2026): someone else’s turned-off account stops the rooms, never the family on screen', async () => {
    const { model, api } = await setup();
    const off = () => new ApiError(403, 'EVAC_ACCOUNT_BLOCKED', 'Current account is blocked');
    model.chooseMember('member', true);
    api.options.mockRejectedValueOnce(off());
    await model.options();
    expect(model.context()?.family_name).toBe('Generated family');
    expect(model.selected()).toEqual(['member']);
    expect(model.error()).toBe(
      'The rooms can’t be read right now: someone at one of the centers has a resident account that was turned off. Ask the Super Admin to reopen the pair settled as Same person in Duplicate accounts, or to check the household records.',
    );
    await model.options();
    expect(model.error()).toBe('');
    expect(model.context()?.centres).toHaveLength(1);
    // The family's own account, or the person's access: nothing of the family stays on screen.
    api.current.mockRejectedValueOnce(off());
    await model.options();
    expect(model.context()).toBeNull();
    expect(model.error()).toContain('A resident account in these family records is turned off or missing');
  });
  it('CI-1 (25 Dec 2026): a lost save is let go only once the server has nothing of it and the family was read again', async () => {
    const { model, api, storage, data } = await setup();
    await choose(model);
    api.draft.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Lost'));
    await model.save();
    const p = model.pending();
    const next = new NormalArrivalModel(api as unknown as NormalArrivalApi, storage, 'env');
    await next.connect(actor, 'aggregate');
    // No signal, another answer, a refusal: none of them says what was saved.
    for (const e of [
      new ApiError(0, 'NETWORK', 'Offline'),
      new ApiError(404, 'NOT_FOUND', 'Unknown'),
      new ApiError(403, 'MISSING_ACTION', 'Denied'),
    ]) {
      api.receipt.mockRejectedValueOnce(e);
      await next.recover();
      expect(next.pending()).toEqual(p);
      expect(data.size).toBe(1);
    }
    expect(next.context()).toBeNull();
    // The server has nothing of it, but the family can't be read yet.
    api.receipt.mockRejectedValue(new ApiError(404, 'ARRIVAL_COMMAND_UNRESOLVED', 'Unknown'));
    api.current.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Offline'));
    await next.recover();
    expect(next.pending()).toEqual(p);
    expect(data.size).toBe(1);
    await next.recover();
    expect(next.pending()).toBeNull();
    expect(data.size).toBe(0);
    expect(next.error()).toBe('');
    expect(next.locked()).toBe(false);
    // Nothing goes out by itself, and the desk can do it again.
    expect(api.draft).toHaveBeenCalledTimes(1);
    await choose(next);
    await next.save();
    expect(api.draft).toHaveBeenCalledTimes(2);
    expect(next.receipt()?.kind).toBe('draft');
  });
  it('CI-1: the check of another family’s lost save never lets it go', async () => {
    const { model, api, storage, data } = await setup();
    await choose(model);
    api.draft.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Lost'));
    await model.save();
    const next = new NormalArrivalModel(api as unknown as NormalArrivalApi, storage, 'env');
    await next.connect(actor, 'another-family');
    api.receipt.mockRejectedValue(new ApiError(404, 'ARRIVAL_COMMAND_UNRESOLVED', 'Unknown'));
    await next.recover();
    expect(next.pending()?.aggregate_id).toBe('aggregate');
    expect(data.size).toBe(1);
  });
  it('mismatched hash or attempt rejection proof cannot release pending', async () => {
    const { model, api } = await setup();
    await choose(model);
    api.draft.mockImplementation(async (_id: string, b: NADraftBody) => {
      throw new ApiError(403, 'MISSING_ACTION', 'Denied', {
        rejection: {
          namespace: contract,
          client_uuid: b.client_uuid,
          attempt_id: 'wrong',
          kind: 'draft',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          request_hash: await arrivalRequestHash(b),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await model.save();
    expect(model.pending()).not.toBeNull();
    expect(model.context()).toBeNull();
  });
  it('binds successful confirmation and arrival to exact returned draft/token/hash', async () => {
    const { model, api } = await setup();
    await choose(model);
    await model.save();
    const body = api.draft.mock.calls[0][1] as NADraftBody;
    api.confirm.mockImplementation(async (_id: string, b: { client_uuid: string; attempt_id: string }) => {
      const o = outcome(body);
      o.original = {
        ...o.original,
        kind: 'confirm',
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        confirmation_id: 'token',
        draft_version: 2,
      };
      o.current.drafts[0].version = 2;
      o.current.drafts[0].confirmation = { token_id: 'token', expires_at: new Date(Date.now() + 120000).toISOString() };
      return o;
    });
    await model.attest(' Actual observed source ');
    expect(api.confirm.mock.calls[0][1]).toMatchObject({
      manual_source: 'Actual observed source',
      selection_hash: 'd'.repeat(64),
      physical_confirmed: true,
    });
    api.arrive.mockImplementation(async (_id: string, b: { client_uuid: string; attempt_id: string }) => {
      const o = outcome(body);
      o.original = {
        ...o.original,
        kind: 'arrive',
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        confirmation_id: 'token',
        draft_version: 3,
      };
      o.current.drafts[0].version = 3;
      o.current.drafts[0].consumed_at = 'now';
      o.current.aggregate.state.stays = [{ member_id: 'member', family_id: 'family', state: 'present', placement: selection.placement }];
      return o;
    });
    await model.arrive();
    expect(api.arrive.mock.calls[0][1]).toMatchObject({
      confirmation_id: 'token',
      expected_draft_version: 2,
      selection_hash: 'd'.repeat(64),
    });
    expect(model.context()?.members[0].state).toBe('present');
    expect(model.receipt()?.kind).toBe('arrive');
  });
  it('counts the two minutes by the server’s clock: a computer five minutes fast still records the arrival (25 Dec 2026)', async () => {
    const { model, api } = await setup(() => Date.now() - 300_000);
    await choose(model);
    await model.save();
    const body = api.draft.mock.calls[0][1] as NADraftBody;
    api.confirm.mockImplementation(async (_id: string, b: { client_uuid: string; attempt_id: string }) => {
      const o = outcome(body);
      o.original = {
        ...o.original,
        kind: 'confirm',
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        confirmation_id: 'token',
        draft_version: 2,
      };
      o.current.drafts[0].version = 2;
      // Two minutes from now there, and already three minutes ago by this computer.
      o.current.drafts[0].confirmation = { token_id: 'token', expires_at: new Date(Date.now() - 180_000).toISOString() };
      return o;
    });
    await model.attest('Seen at the door');
    expect(model.confirmation()).not.toBeNull();
    api.arrive.mockRejectedValue(new Error('offline'));
    await model.arrive().catch(() => undefined);
    expect(api.arrive).toHaveBeenCalledTimes(1);
  });
  it('does not remove changed stored marker after receipt, and ignores late actor outcomes', async () => {
    const { model, api, data } = await setup();
    await choose(model);
    let finish!: (o: NAOutcome) => void;
    api.draft.mockImplementation(
      () =>
        new Promise<NAOutcome>((resolve) => {
          finish = resolve;
        }),
    );
    const saving = model.save();
    await vi.waitFor(() => expect(api.draft).toHaveBeenCalledTimes(1));
    const b = api.draft.mock.calls[0][1] as NADraftBody;
    model.destroy();
    finish(outcome(b));
    await saving;
    expect(model.receipt()).toBeNull();
    expect(model.pending()).toBeNull();
    expect(data.size).toBe(1);
  });
});

/** FA-1 (25 Dec 2026): someone checked out of a center and then taken off the family closed the family to every desk. */
describe('a family whose member left a center and was then taken off it', () => {
  type Stay = NACurrent['aggregate']['state']['stays'][number]['state'];
  type Move = NACurrent['aggregate']['state']['transfers'][number]['state'];
  /** Records that still name "gone", who isn't among the family's members any more. */
  const naming = (stay: Stay, move: Move): NACurrent => {
    const c = current();
    c.aggregate.state = {
      stays: [{ member_id: 'gone', family_id: 'family', state: stay, placement: stay === 'present' ? selection.placement : null }],
      transfers: [
        {
          id: 'move',
          family_id: 'family',
          member_ids: ['gone'],
          source: { centre_id: 'other-centre', room_id: 'other-room' },
          destination: selection.placement,
          state: move,
          receiver_user_id: null,
        },
      ],
    };
    return c;
  };
  it.each(['received', 'cancelled'] as const)('opens for the people who are in it now, past move %s', async (move) => {
    const { model, api } = await setup();
    api.current.mockImplementation(async () => naming('departed', move));
    await model.refresh();
    expect(model.error()).toBe('');
    expect(model.context()?.members.map((m) => [m.id, m.eligible])).toEqual([['member', true]]);
    await choose(model);
    expect(model.canSave()).toBe(true);
  });
  it.each([
    ['present', 'received'],
    ['in_transit', 'received'],
    ['departed', 'reserved'],
    ['departed', 'in_transit'],
  ] as const)('is still refused while that person is %s, or on a move that is %s', async (stay, move) => {
    const { model, api } = await setup();
    api.current.mockImplementation(async () => naming(stay, move));
    await model.refresh();
    expect(model.error()).not.toBe('');
  });
});

/** E2E round 9 (11 Dec 2026): "Compare latest arrival records" said "The reviewed records changed" when nothing had. */
describe('comparing the latest arrival records with the ones reviewed', () => {
  /** The same value with its keys in another order, as a later read may send them. */
  const reorder = <T extends object>(v: T): T => Object.fromEntries(Object.entries(v).reverse()) as T;
  it('E2E round 9 (11 Dec 2026): finds nothing changed when only the read time, the key order and the order of lists differ', async () => {
    const { model, api } = await setup();
    await choose(model);
    expect(model.unchanged()).toBe(false);
    api.current.mockImplementation(async () => {
      const c = current();
      c.server_time = '2026-12-11T09:00:00.000Z';
      c.authority.reasons = ['SAMPLE_REASON_B', 'ARRIVAL_OPTIONS_REQUIRED'];
      return reorder(c);
    });
    api.options.mockImplementation(async () => reorder({ ...options(), server_time: 'later' }));
    // The reviewed read had the reasons in the other order.
    const first = current();
    first.authority.reasons = ['ARRIVAL_OPTIONS_REQUIRED', 'SAMPLE_REASON_B'];
    model.current.set(first);
    await model.compare();
    expect(model.conflict()).toBe(false);
    expect(model.unchanged()).toBe(true);
    expect(model.latest()).toBeNull();
    expect(model.locked()).toBe(false);
    // Any later step clears the note.
    model.chooseRoom('centre', 'room');
    expect(model.unchanged()).toBe(false);
  });
  it('E2E round 9 (11 Dec 2026): says the records changed when a room, a person or a draft reads differently', async () => {
    const { model, api } = await setup();
    await choose(model);
    api.options.mockImplementation(async () => {
      const o = options();
      o.items[0].rooms[0].present = 1;
      return o;
    });
    await model.compare();
    expect(model.conflict()).toBe(true);
    expect(model.unchanged()).toBe(false);
    expect(model.latest()?.centres[0].rooms[0].counts.present).toBe(1);

    const other = await setup();
    await choose(other.model);
    other.api.current.mockImplementation(async () => {
      const c = current();
      c.display.members[0].name = 'Sample Resident 04';
      return c;
    });
    await other.model.compare();
    expect(other.model.conflict()).toBe(true);
    expect(other.model.unchanged()).toBe(false);
  });
  it('E2E round 9 (11 Dec 2026): keeps a conflict a write reported, even when the records read the same', async () => {
    const { model } = await setup();
    await choose(model);
    model.conflict.set(true);
    await model.compare();
    expect(model.conflict()).toBe(true);
    expect(model.unchanged()).toBe(false);
    expect(model.latest()).not.toBeNull();
  });
});
