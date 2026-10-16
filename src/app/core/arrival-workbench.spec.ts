import { describe, it, expect } from 'vitest';
import { ArrivalWorkbench, ReferenceStorage, parseArrivalRef } from './arrival-workbench';
import { ArrivalFixture, FixtureCommand, RecoveryRef } from './arrival-fixture';
class MemoryStorage implements ReferenceStorage {
  data = new Map<string, string>();
  fault: '' | 'write' | 'readback' | 'remove' | 'read' = '';
  removeCalls = 0;
  getItem(k: string) {
    if (this.fault === 'read') throw Error('unreadable');
    return this.fault === 'readback' && this.data.has(k) ? 'corrupt' : (this.data.get(k) ?? null);
  }
  setItem(k: string, v: string) {
    if (this.fault === 'write') throw Error('blocked');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.removeCalls++;
    if (this.fault === 'remove') throw Error('blocked');
    this.data.delete(k);
  }
}
function make() {
  const storage = new MemoryStorage(),
    m = new ArrivalWorkbench(storage);
  m.read();
  m.select(m.server.members[0].id, true);
  m.setRoom(m.server.rooms[0].id);
  return { m, storage };
}
async function prepared() {
  const f = make();
  await f.m.saveDraft();
  return f;
}
async function confirmed() {
  const f = await prepared();
  f.m.manualSource = 'PRIVATE_CANARY_OBSERVATION';
  f.m.observed = true;
  await f.m.confirm();
  return f;
}
describe('NEW local arrival and definitive outcome fixture', () => {
  for (const mode of ['different_uuid', 'empty', 'read_throws'] as const)
    it(
      'known receipt preserves ' +
        mode +
        ' stored reference and locked original without erasing or re-executing',
      async () => {
        const { m, storage } = make();
        m.transport = 'lose_after_commit';
        await m.saveDraft();
        const expected = m.pending()!,
          key = [...storage.data.keys()][0],
          originalRaw = storage.data.get(key)!;
        const raw =
          mode === 'different_uuid'
            ? JSON.stringify({ ...expected, uuid: crypto.randomUUID() })
            : mode === 'empty'
              ? ''
              : originalRaw;
        storage.data.set(key, raw);
        if (mode === 'read_throws') storage.fault = 'read';
        const calls = m.server.calls;
        m.recover();
        expect(m.original()?.uuid).toBe(expected.uuid);
        expect(m.original()?.outcome).toBe('committed');
        expect(m.pending()).toEqual(expected);
        expect(m.storageFault()).toBe(true);
        expect(storage.data.get(key)).toBe(raw);
        expect(storage.removeCalls).toBe(0);
        m.context('limited');
        m.context('operator');
        m.read();
        expect(m.pending()).toEqual(expected);
        expect(m.canAct()).toBe(false);
        await m.saveDraft();
        expect(m.server.calls).toBe(calls);
        expect(storage.data.get(key)).toBe(raw);
      },
    );
  it('empty raw on initial restore is malformed existing data, never absence', () => {
    const storage = new MemoryStorage(),
      key = 'milagros-s06a.recovery.v1:00000000-0000-4000-8000-00000000a001';
    storage.data.set(key, '');
    const m = new ArrivalWorkbench(storage);
    m.read();
    expect(m.storageFault()).toBe(true);
    expect(m.canAct()).toBe(false);
    expect(storage.data.get(key)).toBe('');
    expect(storage.removeCalls).toBe(0);
  });
  it('empty raw introduced before remember is preserved; no command or replacement reference written', async () => {
    const { m, storage } = make(),
      key = 'milagros-s06a.recovery.v1:' + m.actor();
    storage.data.set(key, '');
    await m.saveDraft();
    expect(m.server.calls).toBe(0);
    expect(m.storageFault()).toBe(true);
    expect(storage.data.get(key)).toBe('');
    expect(storage.removeCalls).toBe(0);
    expect(m.pending()).not.toBeNull();
  });
  it('missing raw during cleanup doesnoteraseorunlock the still-known pending operation', async () => {
    const { m, storage } = make();
    m.transport = 'lose_after_commit';
    await m.saveDraft();
    const ref = m.pending()!;
    storage.data.clear();
    m.recover();
    expect(m.pending()).toEqual(ref);
    expect(m.storageFault()).toBe(true);
    expect(storage.removeCalls).toBe(0);
    expect(m.original()?.uuid).toBe(ref.uuid);
  });
  it('checks reference readback before a material fence too; fault never forwards it', async () => {
    const { m, storage } = make();
    m.transport = 'drop_before_forward';
    await m.saveDraft();
    const ref = m.pending();
    storage.fault = 'readback';
    await m.fence();
    expect(m.server.fences).toBe(0);
    expect(m.pending()).toEqual(ref);
    expect(m.storageFault()).toBe(true);
    expect(m.current()).toBeNull();
  });
  it('a denied actor cannot release or learn a queued other-actor outcome', async () => {
    const { m } = make();
    m.transport = 'delay';
    await m.saveDraft();
    m.context('limited');
    const calls = m.server.calls;
    await m.releaseDelayed();
    expect(m.server.calls).toBe(calls);
    expect(m.original()).toBeNull();
    expect(m.current()).toBeNull();
  });
  it('selected subset arrival commits only selected person; unselected needs unchanged, familycount notpersoncount', async () => {
    const { m } = await confirmed();
    await m.arrive();
    expect(m.current()?.present_persons).toBe(1);
    expect(m.current()?.present_families).toBe(1);
    expect(m.current()?.present.map((p) => p.member_id)).toEqual([m.server.members[0].id]);
    expect(m.current()?.draft?.consumed).toBe(true);
    expect(m.current()?.confirmation_current).toBe(false);
  });
  it('mixed selected support uses actual room and counts2persons/1family', async () => {
    const { m } = make();
    m.select(m.server.members[1].id, true);
    m.setRoom(m.server.rooms[1].id);
    await m.saveDraft();
    m.manualSource = 'synthetic';
    m.observed = true;
    await m.confirm();
    await m.arrive();
    expect(m.current()?.present_persons).toBe(2);
    expect(m.current()?.present_families).toBe(1);
  });
  for (const scenario of [
    'baseline_unknown',
    'needs_zero',
    'room_zero',
    'linked_active',
    'room_archived',
    'source_expired',
  ] as const)
    it(
      'blocks ' + scenario + ' without presence or draft; rejection does not abandon pendingUUID',
      async () => {
        const { m } = make();
        m.configure(scenario);
        m.read();
        await m.saveDraft();
        expect(m.server.view(m.actor()).present_persons).toBe(0);
        expect(m.server.view(m.actor()).draft).toBeNull();
        expect(m.pending()).not.toBeNull();
        m.transport = 'deliver';
        await m.fence();
        expect(m.original()?.outcome).toBe('closed_without_execution');
        expect(m.pending()).toBeNull();
      },
    );
  it('blocks selected unknown need while unselected unknown does not block', async () => {
    const { m } = make();
    m.select(m.server.members[2].id, true);
    await m.saveDraft();
    expect(m.notice()).toContain('SELECTED_NEED_UNKNOWN');
    expect(m.server.view(m.actor()).present_persons).toBe(0);
  });
  it('checks current room support separately from shared capacity', async () => {
    const { m } = make();
    m.select(m.server.members[1].id, true);
    await m.saveDraft();
    expect(m.notice()).toContain('SELECTED_ROOM_SUPPORT_UNAVAILABLE');
  });
  it('checks sharedlimit even when selected room fits', async () => {
    const { m } = make();
    m.configure('shared_low');
    m.read();
    m.select(m.server.members[1].id, true);
    m.setRoom(m.server.rooms[1].id);
    await m.saveDraft();
    expect(m.notice()).toContain('CURRENT_SHARED_LIMIT_EXCEEDED');
  });
  it('enforces31 unique selections and missing mappings before command', async () => {
    const { m } = make();
    for (const p of m.server.members) m.select(p.id, true);
    expect(m.selected).toHaveLength(31);
    m.setRoom('');
    await m.saveDraft();
    expect(m.server.calls).toBe(0);
  });
  for (const kind of ['draft_create', 'draft_edit', 'confirmation', 'arrival'] as const)
    it('recovers genuine committed lost response for ' + kind + ' without replay', async () => {
      const f =
          kind === 'draft_create'
            ? make()
            : kind === 'arrival'
              ? await confirmed()
              : await prepared(),
        m = f.m;
      if (kind === 'draft_edit') m.setRoom(m.server.rooms[1].id);
      if (kind === 'confirmation') {
        m.manualSource = 'PRIVATE_CANARY';
        m.observed = true;
      }
      m.transport = 'lose_after_commit';
      if (kind.startsWith('draft')) await m.saveDraft();
      else if (kind === 'confirmation') await m.confirm();
      else await m.arrive();
      const calls = m.server.calls,
        ref = m.pending();
      expect(ref?.kind).toBe(kind);
      expect(m.pending()).not.toBeNull();
      m.recover();
      expect(m.original()?.outcome).toBe('committed');
      expect(m.original()?.uuid).toBe(ref?.uuid);
      expect(m.pending()).toBeNull();
      expect(m.server.calls).toBe(calls);
    });
  it('dropbeforeforward GET404 remainsunknown until explicitfence, no guessedreceipt/newUUID', async () => {
    const { m } = make();
    m.transport = 'drop_before_forward';
    await m.saveDraft();
    const ref = m.pending();
    expect(m.server.calls).toBe(0);
    m.recover();
    expect(m.pending()).toEqual(ref);
    expect(m.original()).toBeNull();
    expect(m.notice()).toContain('404_UNKNOWN');
    m.transport = 'deliver';
    await m.fence();
    expect(m.original()?.outcome).toBe('closed_without_execution');
    expect(m.server.calls).toBe(0);
    expect(m.server.view(m.actor()).draft).toBeNull();
  });
  it('fencewins rejects delayedexecute and repeatedfence never adds events', async () => {
    const { m } = make();
    m.transport = 'delay';
    await m.saveDraft();
    const ref = m.pending()!;
    m.transport = 'deliver';
    await m.fence();
    const before = m.server.view(m.actor()).events.length;
    await m.releaseDelayed();
    expect(m.server.view(m.actor()).draft).toBeNull();
    expect(m.server.view(m.actor()).events).toHaveLength(before);
    const receipt = m.server.recover(ref);
    expect(receipt.outcome).toBe('closed_without_execution');
    await m.server.fence(ref, null);
    expect(m.server.view(m.actor()).events).toHaveLength(before);
  });
  it('executewins returns immutable original to fence without reversingstate', async () => {
    const { m } = make();
    m.transport = 'delay';
    await m.saveDraft();
    await m.releaseDelayed();
    m.transport = 'deliver';
    await m.fence();
    expect(m.original()?.outcome).toBe('committed');
    expect(m.current()?.draft).not.toBeNull();
  });
  it('lostfenceresponse stayspending and originalUUID GET resolvesit', async () => {
    const { m } = make();
    m.transport = 'drop_before_forward';
    await m.saveDraft();
    m.transport = 'lose_after_commit';
    await m.fence();
    expect(m.pending()).not.toBeNull();
    m.recover();
    expect(m.original()?.outcome).toBe('closed_without_execution');
  });
  it('minimalreference contains only actor/api/kind/UUID, no privatepayload', async () => {
    const { m, storage } = await prepared();
    m.manualSource = 'PRIVATE_CANARY';
    m.observed = true;
    m.transport = 'lose_after_commit';
    await m.confirm();
    const raw = [...storage.data.values()][0];
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['actor', 'api', 'kind', 'uuid']);
    expect(raw).not.toContain('PRIVATE_CANARY');
    expect(raw).not.toContain(m.server.members[0].id);
    expect(raw).not.toContain(m.server.rooms[0].id);
  });
  it('fullreload newfixture restoresactor reference but cannot inventreceipt/fence/clearit', async () => {
    const { m, storage } = make();
    m.transport = 'lose_after_commit';
    await m.saveDraft();
    const ref = m.pending();
    const reloaded = new ArrivalWorkbench(storage);
    expect(reloaded.pending()).toEqual(ref);
    reloaded.read();
    reloaded.recover();
    expect(reloaded.notice()).toContain('VOLATILE_FIXTURE_RESET');
    await reloaded.fence();
    expect(reloaded.pending()).toEqual(ref);
    expect(reloaded.canAct()).toBe(false);
    expect(reloaded.original()).toBeNull();
    expect(reloaded.server.calls).toBe(0);
  });
  for (const fault of ['write', 'readback'] as const)
    it(
      'storage ' + fault + ' fault stops before forwarding and contextswitch cannot escape',
      async () => {
        const { m, storage } = make();
        storage.fault = fault;
        await m.saveDraft();
        expect(m.server.calls).toBe(0);
        expect(m.storageFault()).toBe(true);
        const ref = m.pending();
        m.context('limited');
        m.context('operator');
        m.read();
        expect(m.canAct()).toBe(false);
        expect(m.pending()).toEqual(ref);
      },
    );
  it('removefailure preservesknownreceipt+pendingreference, no replacement command', async () => {
    const { m, storage } = make();
    storage.fault = 'remove';
    await m.saveDraft();
    expect(m.original()?.outcome).toBe('committed');
    expect(m.pending()).not.toBeNull();
    expect(m.storageFault()).toBe(true);
    const calls = m.server.calls;
    await m.saveDraft();
    expect(m.server.calls).toBe(calls);
  });
  it('rejects foreign actor/extra/privatepayload storage references', () => {
    const s = new ArrivalFixture();
    const ref = { actor: s.operator, api: s.api, kind: 'arrival', uuid: crypto.randomUUID() };
    expect(() =>
      parseArrivalRef(JSON.stringify({ ...ref, manual_source: 'private' }), s.operator),
    ).toThrow();
    expect(() => parseArrivalRef(JSON.stringify(ref), s.limited)).toThrow();
  });
  it('expired confirmed receipt never renews confirmation or authorizesarrival', async () => {
    const { m } = await prepared();
    m.manualSource = 'synthetic';
    m.observed = true;
    m.transport = 'lose_after_commit';
    await m.confirm();
    m.advance(120000);
    m.recover();
    expect(m.original()?.kind).toBe('confirmation');
    expect(m.current()?.confirmation_current).toBe(false);
    const calls = m.server.calls;
    await m.arrive();
    expect(m.server.calls).toBe(calls);
    expect(m.current()?.present_persons).toBe(0);
  });
  it('savededit/revert invalidates oldconfirmation and increments selectionrevision', async () => {
    const { m } = await confirmed();
    const original = m.original();
    m.setRoom(m.server.rooms[1].id);
    await m.saveDraft();
    m.setRoom(m.server.rooms[0].id);
    await m.saveDraft();
    expect(m.current()?.draft?.selection_revision).toBe(3);
    expect(m.current()?.draft?.confirmation).toBeNull();
    expect(original?.original.draft?.confirmation).not.toBeNull();
    expect(Object.isFrozen(original?.original)).toBe(true);
  });
  it('unsavededit/revert cannot silently revive review forarrival', async () => {
    const { m } = await confirmed();
    m.setRoom(m.server.rooms[1].id);
    m.setRoom(m.server.rooms[0].id);
    const calls = m.server.calls;
    await m.arrive();
    expect(m.confirmationReviewBlocked()).toBe(true);
    expect(m.server.calls).toBe(calls);
  });
  it('dependency change/revert never revives olddraftmanifest', async () => {
    const { m } = await confirmed();
    m.configure('room_zero');
    m.configure('ready');
    m.read();
    m.manualSource = 'synthetic';
    m.observed = true;
    await m.confirm();
    expect(m.notice()).toContain('DRAFT_MANIFEST_CHANGED');
    expect(m.server.view(m.actor()).present_persons).toBe(0);
  });
  it('sourceexpiry allowsnarrowownoutcome read without allowingnewapply', async () => {
    const { m } = make();
    m.transport = 'lose_after_commit';
    await m.saveDraft();
    m.advance(3600000);
    m.recover();
    expect(m.original()?.outcome).toBe('committed');
    expect(m.current()?.qualified).toBe(false);
    m.adoptDraft();
    m.manualSource = 'synthetic';
    m.observed = true;
    await m.confirm();
    expect(m.notice()).toContain('QUALIFICATION_UNAVAILABLE');
  });
  it('offline clears privateforms/outcome and reconnect performsnoautomaticread/replay', async () => {
    const { m } = await confirmed();
    m.offline();
    expect(m.current()).toBeNull();
    expect(m.original()).toBeNull();
    expect(m.selected).toEqual([]);
    expect(m.manualSource).toBe('');
    const calls = m.server.calls,
      reads = m.server.reads;
    m.reconnect();
    expect(m.server.calls).toBe(calls);
    expect(m.server.reads).toBe(reads);
  });
  it('late response afteractorcontextswitch cannot repopulateprivatepanel', async () => {
    const { m } = make();
    const sending = m.saveDraft();
    m.context('limited');
    await sending;
    expect(m.current()).toBeNull();
    expect(m.original()).toBeNull();
    expect(m.selected).toEqual([]);
    m.context('operator');
    expect(m.pending()).not.toBeNull();
  });
  it('currentrevocation/view-as deniesoutcome and doesnotclearreference', async () => {
    const { m } = make();
    m.transport = 'lose_after_commit';
    await m.saveDraft();
    const ref = m.pending();
    m.context('operator', true);
    m.recover();
    expect(m.pending()).toEqual(ref);
    expect(m.original()).toBeNull();
    m.context('operator', false, true);
    m.recover();
    expect(m.original()).toBeNull();
  });
  it('concurrent sameUUID arrivals applyonce; changedbinding conflicts', async () => {
    const { m } = await confirmed();
    const v = m.current()!,
      d = v.draft!;
    const c: FixtureCommand = {
      kind: 'arrival',
      uuid: crypto.randomUUID(),
      actor: m.actor(),
      draft_id: d.id,
      expected_aggregate: v.aggregate_version,
      expected_draft: d.version,
    };
    const [a, b] = await Promise.all([m.server.execute(c), m.server.execute(c)]);
    expect(a).toEqual(b);
    expect(m.server.view(m.actor()).present_persons).toBe(1);
    await expect(m.server.execute({ ...c, kind: 'confirmation' })).rejects.toThrow(
      'UUID_BOUND_TO_DIFFERENT_OPERATION',
    );
  });
});
