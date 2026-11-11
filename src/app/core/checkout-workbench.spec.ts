import { describe, it, expect } from 'vitest';
import { CheckoutWorkbench, ExitStorage, parseCheckoutMarker } from './checkout-workbench';
import {
  CheckoutFixture,
  CheckoutKind,
  ExitCommand,
  EXIT_ACTOR,
  EXIT_AGGREGATE,
  EXIT_ROOMS,
  ExitScenario,
} from './checkout-fixture';
class Memory implements ExitStorage {
  data = new Map<string, string>();
  fault = '';
  removes = 0;
  getItem(k: string) {
    if (this.fault === 'read') throw Error('read');
    if (this.fault === 'readback' && this.data.has(k)) return 'bad';
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.fault === 'write') throw Error('write');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.removes++;
    if (this.fault === 'remove') throw Error('remove');
    this.data.delete(k);
  }
}
function ready(storage = new Memory()) {
  const m = new CheckoutWorkbench(storage);
  m.read();
  select(m, 0);
  return { m, storage };
}
function select(m: CheckoutWorkbench, index: number) {
  m.chooseRoom(EXIT_ROOMS[index].id);
  m.select(m.fixture.members[index].id, true);
  m.details.destination = 'PRIVATE_DESTINATION';
  m.details.followUp = 'PRIVATE_FOLLOWUP';
  m.changed();
}
function saved() {
  const f = ready();
  f.m.execute('checkout_draft_create');
  return f;
}
function observed() {
  const f = saved();
  f.m.observed = true;
  f.m.execute('checkout_observe');
  return f;
}
function command(f: CheckoutFixture, kind: CheckoutKind): ExitCommand {
  return {
    uuid: crypto.randomUUID(),
    kind,
    actor: EXIT_ACTOR,
    aggregate: EXIT_AGGREGATE,
    expectedAggregate: f.aggregateVersion,
    expectedCounter: f.counterVersion,
    draftId: f.draft?.id ?? null,
    expectedDraft: f.draft?.version ?? null,
  };
}
describe('S06-C local selected-room checkout and recovery', () => {
  for (const designation of [
    'exit_policy_revoked',
    'exit_policy_missing',
    'exit_policy_expired',
  ] as ExitScenario[])
    it(
      'model rejects exact delayed checkout after policy ' +
        designation +
        ' then restore, without a receipt or occupancy effect',
      () => {
        const { m } = observed(),
          f = m.fixture;
        const issued = m.original()!;
        const late = command(f, 'checkout');
        const before = f.view();
        f.configure(designation);
        expect(f.policyRevision).toBe(2);
        f.configure('ready');
        expect(f.policyRevision).toBe(3);
        expect(f.draft?.observation).toBeNull();
        expect(f.observationCurrent()).toBe(false);
        expect(() => f.apply(late)).toThrow('CHECKOUT_EXIT_POLICY_CHANGED');
        const after = f.view();
        expect(after.members).toEqual(before.members);
        expect(after.aggregateVersion).toBe(before.aggregateVersion);
        expect(after.counterVersion).toBe(before.counterVersion);
        expect(after.journal).toEqual(before.journal);
        expect(after.people).toBe(2);
        expect(after.families).toBe(1);
        expect(f.lookup({ uuid: late.uuid, kind: late.kind }, f.api, EXIT_ACTOR)).toBeNull();
        expect(f.lookup({ uuid: issued.uuid, kind: issued.kind }, f.api, EXIT_ACTOR)).toEqual(
          issued,
        );
        expect(issued.original.draft?.observation).not.toBeNull();
        expect(issued.original.policyRevision).toBe(1);
      },
    );
  it('workbench delayed revoke/restore stays unknown until fenced; explicit edit and new observation are required', () => {
    const { m, storage } = observed();
    const issued = m.original()!;
    m.delivery = 'delay';
    m.execute('checkout');
    const root = m.pending()!.root;
    const raw = [...storage.data.values()][0];
    m.configure('exit_policy_revoked');
    m.configure('ready');
    m.releaseDelayed();
    expect(m.notice()).toContain('CHECKOUT_EXIT_POLICY_CHANGED');
    expect(m.fixture.view().people).toBe(2);
    expect(m.fixture.view().journal).toEqual([]);
    expect([...storage.data.values()][0]).toBe(raw);
    m.recover(root);
    expect(m.original()).toBeNull();
    expect(m.pending()).not.toBeNull();
    expect(m.canFence(root)).toBe(true);
    m.delivery = 'deliver';
    m.fence(root);
    m.recover(root);
    expect(m.pending()).toBeNull();
    expect(m.fixture.view().people).toBe(2);
    m.adopt();
    m.observed = true;
    expect(m.canObserve()).toBe(false);
    expect(m.canCheckout()).toBe(false);
    m.execute('checkout_draft_edit');
    expect(m.current()?.draft?.policyRevision).toBe(3);
    m.observed = true;
    m.execute('checkout_observe');
    expect(m.canCheckout()).toBe(true);
    m.execute('checkout');
    expect(m.current()?.people).toBe(1);
    expect(m.current()?.families).toBe(1);
    expect(issued.original.draft?.consumed).toBe(false);
    expect(issued.original.policyRevision).toBe(1);
  });
  for (const warning of [
    'admission_expired',
    'admission_revoked',
    'capacity_zero',
    'room_archived',
    'support_unknown',
  ] as ExitScenario[])
    it(
      'admission-only warning ' +
        warning +
        ' preserves exit policy trust and does not block an exact held checkout',
      () => {
        const { m } = observed(),
          f = m.fixture;
        const late = command(f, 'checkout');
        f.configure(warning);
        expect(f.policyRevision).toBe(1);
        expect(f.observationCurrent()).toBe(true);
        f.apply(late);
        expect(f.view().people).toBe(1);
      },
    );
  it('independent exit-policy period expires normally while original recovery remains authorized', () => {
    const { m } = ready();
    m.delivery = 'lose_after_commit';
    m.execute('checkout_draft_create');
    const root = m.pending()!.root;
    m.fixture.clock = Date.parse('2026-10-17T01:00:00Z');
    m.recover(root);
    expect(m.original()?.outcome).toBe('recorded');
    expect(m.current()?.exitPolicy.available).toBe(false);
    expect(m.canAct()).toBe(false);
  });
  it('new execution also requires a current Recover grant', () => {
    const { m } = ready();
    m.configure('recover_revoked');
    expect(m.canAct()).toBe(false);
    expect(m.current()?.block).toBe('CURRENT_RECOVER_PERMISSION_DENIED');
  });
  it('partial then last checkout across separate rooms conserves distinct families and immutable original', () => {
    const { m } = observed();
    const original = m.original()!;
    expect(m.canCheckout()).toBe(true);
    m.execute('checkout');
    expect(m.current()?.people).toBe(1);
    expect(m.current()?.families).toBe(1);
    expect(m.current()?.rooms.map((r) => [r.people, r.families])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(original.original.draft?.consumed).toBe(false);
    expect(m.fixture.view().members[0].room).toBeNull();
    select(m, 1);
    m.execute('checkout_draft_create');
    m.observed = true;
    m.execute('checkout_observe');
    m.execute('checkout');
    expect(m.current()?.people).toBe(0);
    expect(m.current()?.families).toBe(0);
    expect(m.current()?.counterVersion).toBe(3);
    expect(m.current()?.journal.map((e) => e.delta)).toEqual([-1, -1]);
  });
  it('keeps another family counted in the source room', () => {
    const { m } = ready();
    m.fixture.addOtherFamilyForTest();
    m.read();
    m.execute('checkout_draft_create');
    m.observed = true;
    m.execute('checkout_observe');
    m.execute('checkout');
    expect(m.current()?.people).toBe(2);
    expect(m.current()?.families).toBe(2);
    expect(m.current()?.rooms[0].families).toBe(1);
  });
  for (const s of [
    'admission_expired',
    'admission_revoked',
    'room_archived',
    'capacity_zero',
    'support_unknown',
    'needs_missing',
  ] as ExitScenario[])
    it('warns without positive-admission gating: ' + s, () => {
      const { m } = ready();
      m.configure(s);
      select(m, 0);
      m.execute('checkout_draft_create');
      m.observed = true;
      m.execute('checkout_observe');
      expect(m.canCheckout()).toBe(true);
      m.execute('checkout');
      expect(m.current()?.people).toBe(1);
      expect(m.current()?.warnings.length).toBe(1);
    });
  for (const s of [
    'mapping_unknown',
    'baseline_drift',
    'active_hold',
    'in_transit',
    'exit_policy_missing',
    'exit_policy_expired',
    'exit_policy_revoked',
  ] as ExitScenario[])
    it('blocks new execution: ' + s, () => {
      const { m } = ready();
      m.configure(s);
      select(m, 0);
      expect(m.canAct()).toBe(false);
      m.execute('checkout_draft_create');
      expect(m.fixture.draft).toBeNull();
      expect(m.pending()).toBeNull();
    });
  it('requires explicit nonblank details even for unknown or refused status', () => {
    const { m } = ready();
    m.details.destinationStatus = 'unknown';
    m.details.destination = ' ';
    expect(m.validSelection()).toBe(false);
    m.details.destination = 'Operator explicitly could not establish destination';
    m.details.followUpStatus = 'refused';
    m.details.followUp = ' ';
    expect(m.validSelection()).toBe(false);
    m.details.followUp = 'Fixture person explicitly declined follow-up';
    expect(m.validSelection()).toBe(true);
  });
  it('never permits a selected member from another room, family or a repeated ID', () => {
    const { m } = ready();
    m.selected.push(m.fixture.members[1].id);
    expect(m.validSelection()).toBe(false);
    const f = m.fixture;
    const c = command(f, 'checkout_draft_create');
    c.selection = { ...m.selection(), members: [f.members[0].id, f.members[1].id] };
    expect(() => f.apply(c)).toThrow('EXACT_PRESENT_FAMILY_ROOM_REQUIRED');
    c.selection.members = [f.members[0].id, f.members[0].id];
    expect(() => f.apply(c)).toThrow('SELECT_1_TO_31');
  });
  it('rejects more than 31 selected identities', () => {
    const { m } = ready();
    m.selected = Array.from({ length: 32 }, () => crypto.randomUUID());
    expect(m.validSelection()).toBe(false);
  });
  it('invalidates observation after detail change and revert; adoption cannot restore it', () => {
    const { m } = observed();
    const old = m.details.destination;
    m.details.destination = 'changed';
    m.changed();
    m.details.destination = old;
    m.changed();
    m.adopt();
    expect(m.canCheckout()).toBe(false);
    m.observed = true;
    expect(m.canObserve()).toBe(false);
    m.execute('checkout_draft_edit');
    m.observed = true;
    m.execute('checkout_observe');
    expect(m.canCheckout()).toBe(true);
  });
  it('observation expires exactly at 120s and changing needs revision prevents reuse', () => {
    const { m } = observed();
    m.advance();
    expect(m.canCheckout()).toBe(false);
    m.observed = true;
    m.execute('checkout_observe');
    expect(m.canCheckout()).toBe(true);
    m.bumpNeeds();
    expect(m.canCheckout()).toBe(false);
  });
  it('rejects stale source/counter serialization without occupancy mutation', () => {
    const { m } = observed();
    const c = command(m.fixture, 'checkout');
    c.expectedCounter = 0;
    expect(() => m.fixture.apply(c)).toThrow('CURRENT_AGGREGATE_COUNTER');
    expect(m.fixture.view().people).toBe(2);
  });
  it('exact replay is immutable and changes no business state; changed digest conflicts', () => {
    const { m } = observed();
    const c = command(m.fixture, 'checkout');
    const r = m.fixture.apply(c);
    const after = m.fixture.view();
    expect(m.fixture.apply(c)).toEqual(r);
    expect(m.fixture.view()).toEqual(after);
    expect(() => m.fixture.apply({ ...c, expectedCounter: 99 })).toThrow('UUID_DIGEST_CONFLICT');
  });
  for (const kind of [
    'checkout_draft_create',
    'checkout_draft_edit',
    'checkout_observe',
    'checkout',
  ] as const)
    it('lost result recovers exact original for ' + kind, () => {
      const { m, storage } =
        kind === 'checkout_draft_create'
          ? ready()
          : kind === 'checkout_draft_edit' || kind === 'checkout_observe'
            ? saved()
            : observed();
      if (kind === 'checkout_observe') m.observed = true;
      m.delivery = 'lose_after_commit';
      m.execute(kind);
      const ref = m.pending()!.root;
      expect(m.original()).toBeNull();
      expect(m.canAct()).toBe(false);
      const raw = [...storage.data.values()][0];
      expect(raw).not.toContain('PRIVATE');
      expect(raw).not.toContain('destination');
      expect(raw).not.toContain('observation');
      m.recover(ref);
      expect(m.original()?.kind).toBe(kind);
      expect(m.pending()).toBeNull();
      expect(storage.data.size).toBe(0);
    });
  it('nested fence closes its target only; all independent original references required for cleanup', () => {
    const { m, storage } = ready();
    m.delivery = 'drop_before_forward';
    m.execute('checkout_draft_create');
    const root = m.pending()!.root;
    m.recover(root);
    expect(m.pending()).not.toBeNull();
    m.fence(root);
    const f1 = m.pending()!.fences[0];
    m.delivery = 'deliver';
    m.fence(f1);
    const f2 = m.pending()!.fences[1];
    m.recover(f1);
    expect(m.isKnown(f1.uuid)).toBe(true);
    expect(m.isKnown(f2.uuid)).toBe(true);
    expect(m.isKnown(root.uuid)).toBe(false);
    expect(storage.removes).toBe(0);
    m.recover(root);
    expect(m.pending()).not.toBeNull();
    m.fence(root);
    const f3 = m.pending()!.fences[2];
    expect(m.isKnown(f3.uuid)).toBe(true);
    expect(m.pending()).not.toBeNull();
    m.recover(root);
    expect(m.pending()).toBeNull();
    expect(storage.removes).toBe(1);
    expect(m.fixture.view().people).toBe(2);
  });
  it('late held original after closure is terminal and cannot produce a draft', () => {
    const { m } = ready();
    m.delivery = 'delay';
    m.execute('checkout_draft_create');
    const root = m.pending()!.root;
    m.delivery = 'deliver';
    m.fence(root);
    m.recover(root);
    expect(m.pending()).toBeNull();
    m.releaseDelayed();
    expect(m.notice()).toContain('CHECKOUT_TERMINAL');
    expect(m.fixture.draft).toBeNull();
  });
  it('full reload preserves references without inventing prior volatile outcomes or allowing fencing into a new fixture', () => {
    const { m, storage } = ready();
    m.delivery = 'lose_after_commit';
    m.execute('checkout_draft_create');
    const before = [...storage.data.values()][0];
    const next = new CheckoutWorkbench(storage);
    next.read();
    expect(next.fixture.api).not.toBe(m.fixture.api);
    next.recover(next.pending()!.root);
    expect(next.notice()).toContain('unknown');
    expect(next.canFence(next.pending()!.root)).toBe(false);
    expect([...storage.data.values()][0]).toBe(before);
    expect(next.canAct()).toBe(false);
  });
  for (const fault of ['write', 'readback', 'read'])
    it('fails closed on storage ' + fault, () => {
      const { m, storage } = ready();
      storage.fault = fault;
      m.execute('checkout_draft_create');
      expect(m.fault()).toBe(true);
      expect(m.fixture.draft).toBeNull();
      expect(m.canAct()).toBe(false);
    });
  it('cleanup remove failure keeps known outcome and blocks new commands', () => {
    const { m, storage } = ready();
    storage.fault = 'remove';
    m.execute('checkout_draft_create');
    expect(m.original()?.outcome).toBe('recorded');
    expect(m.pending()).not.toBeNull();
    expect(m.fault()).toBe(true);
  });
  for (const raw of ['', '{}', 'null', '[]', '{"private":"do not overwrite"}'])
    it('preserves malformed raw recovery bytes ' + raw, () => {
      const storage = new Memory();
      storage.data.set('milagros-s06c.prototype.recovery.v1:' + EXIT_ACTOR, raw);
      const m = new CheckoutWorkbench(storage);
      m.read();
      expect(m.fault()).toBe(true);
      expect([...storage.data.values()][0]).toBe(raw);
      expect(storage.removes).toBe(0);
    });
  it('rejects extra private marker fields and a foreign actor', () => {
    const { m, storage } = ready();
    m.delivery = 'drop_before_forward';
    m.execute('checkout_draft_create');
    const raw = [...storage.data.values()][0];
    const p = JSON.parse(raw);
    expect(() =>
      parseCheckoutMarker(JSON.stringify({ ...p, destination: 'PRIVATE' }), EXIT_ACTOR),
    ).toThrow();
    expect(() => parseCheckoutMarker(raw, crypto.randomUUID())).toThrow();
  });
  it('changed bytes before cleanup are preserved and fault lock even after receipt lookup', () => {
    const { m, storage } = ready();
    m.delivery = 'lose_after_commit';
    m.execute('checkout_draft_create');
    const root = m.pending()!.root;
    const key = [...storage.data.keys()][0];
    storage.data.set(key, 'changed');
    m.recover(root);
    expect(m.original()?.outcome).toBe('recorded');
    expect(m.fault()).toBe(true);
    expect(storage.data.get(key)).toBe('changed');
  });
  it('current Recover revocation blocks original reads; independent exit expiry does not', () => {
    const { m } = ready();
    m.delivery = 'lose_after_commit';
    m.execute('checkout_draft_create');
    const root = m.pending()!.root;
    m.fixture.configure('recover_revoked');
    m.recover(root);
    expect(m.original()).toBeNull();
    expect(m.pending()).not.toBeNull();
    m.fixture.configure('exit_policy_expired');
    m.recover(root);
    expect(m.original()?.outcome).toBe('recorded');
    expect(m.pending()).toBeNull();
    expect(m.canAct()).toBe(false);
  });
  it('offline and role changes clear private input, original and current view, retaining pending refs', () => {
    const { m } = ready();
    m.delivery = 'lose_after_commit';
    m.execute('checkout_draft_create');
    const pending = m.pending();
    m.offline();
    expect(m.details.destination).toBe('');
    expect(m.current()).toBeNull();
    expect(m.pending()).toEqual(pending);
    m.reconnect();
    m.context('limited');
    m.read();
    expect(m.current()).toBeNull();
    expect(m.pending()).toEqual(pending);
  });
  it('known lookup never adopts wrong kind and clears prior private original on unknown', () => {
    const { m } = observed();
    const r = m.original()!;
    m.knownUUID = r.uuid;
    m.knownKind = 'checkout_observe';
    m.lookupKnown();
    expect(m.original()).toEqual(r);
    m.knownKind = 'checkout';
    m.lookupKnown();
    expect(m.original()).toBeNull();
    expect(m.notice()).toContain('Reference not found');
  });
});
