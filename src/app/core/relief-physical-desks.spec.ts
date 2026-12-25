import { ApiError } from './api-client';
import { manilaDay } from './dates';
import { assessmentBodyHash } from './relief-intake-assessment';
import type { PhysicalFields, ReliefPhysicalApi } from './relief-physical-api';
import { PHYSICAL_CONTRACT } from './relief-physical-api';
import type * as T from './relief-physical-extension';
import {
  physicalClone as clone,
  physicalFixture,
  physicalFixtureActor as actor,
  physicalId as id,
  physicalStockFixture,
} from './relief-physical-fixtures';
import { ReliefPhysicalModel } from './relief-physical-model';

type Sent = T.B2Reserve | T.B2ReleaseBody | T.B2Receive;
const PROOF = 'SYNTHETIC counter logbook page 4';
/** What every step says it was checked against: the record as this desk read it. */
const expected = (c: T.B2Context) => ({
  expected_intake_version: c.intake.version,
  expected_operation_version: c.operation.version,
  expected_claim_id: c.current_claim.id,
  expected_claim_version: c.current_claim.version,
  expected_physical_version: c.physical.version,
  expected_decision_id: c.approved.decision.id,
  expected_decision_version: c.approved.decision.version,
  expected_binding: c.binding,
});
const seen = (c: T.B2Context) => ({ physical_confirmed: true as const, occurred_at: c.server_time, source: PROOF });

/**
 * The server on a distribution day: several desks hand out from one batch, which is read live and moved by every hold and
 * every release. As the real one, it takes a step only with the exact numbers of that moment, and refuses anything else
 * with the proof that nothing was saved. `day` is the day it goes by for an expiry: Manila's, or UTC's on an older one.
 */
function server(free: number, expires: string | null = null, day: (at: string) => string = manilaDay) {
  const now = physicalFixture(),
    lot = { version: 2, onHand: free, held: 0, aside: 0 },
    saved: T.B2Kind[] = [],
    originals = new Map<string, T.B2Original>(),
    kg = (n: number) => n + '.000',
    balance = (): T.B2Balance => ({
      on_hand: kg(lot.onHand),
      reserved: kg(lot.held),
      quarantined: kg(lot.aside),
      available: kg(lot.onHand - lot.held - lot.aside),
    }),
    expiry = { expiry_kind: expires ? ('known' as const) : ('not_applicable' as const), expires_on: expires },
    expired = () => !!expires && expires < day(now.server_time);
  now.approved.policy.actors.separate_issuer_receiver = false;
  const context = (): T.B2Context => {
    const c = clone(now);
    if (c.reservation) c.reservation.lot = { ...c.reservation.lot, ...expiry, lot_version: lot.version, balance: balance() };
    if (expired()) c.capabilities.release.allowed = false;
    // As on the server: what a step is checked against covers the hold's batch as it is at this moment.
    c.binding = 'SYNTHETIC binding ' + JSON.stringify([c.physical, c.reservation?.lot ?? null]);
    return c;
  };
  const stock = (): T.B2StockOptions => {
    const p = physicalStockFixture(now),
      free = lot.onHand - lot.held - lot.aside;
    p.binding = 'SYNTHETIC stock list ' + lot.version;
    p.items[0] = {
      ...p.items[0],
      ...expiry,
      lot_version: lot.version,
      recorded_available: kg(free),
      selection_binding: 'SYNTHETIC selection ' + lot.version,
      physical_operation:
        free < 1 || expired()
          ? { allowed: false, reasons: [{ code: 'PHYSICAL_STOCK_UNAVAILABLE', detail: expired() ? 'LOT_EXPIRED' : 'STOCK_INSUFFICIENT' }] }
          : { allowed: true, reasons: [] },
    };
    return p;
  };
  const refusal = async (kind: T.B2Kind, b: Sent, code: string) =>
    new ApiError(409, code, 'SYNTHETIC refusal', {
      rejection: {
        namespace: PHYSICAL_CONTRACT,
        kind,
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        actor_user_id: actor.user_id,
        acting_person_id: actor.person_id,
        target: { intake_id: now.intake.id, claim_id: now.current_claim.id },
        request_hash: await assessmentBodyHash(b),
        invocation: 'rejected_no_commit',
        original_uuid: 'not_resolved_by_this_proof',
        first_dispatch_only: true,
      },
    });
  async function save(kind: T.B2Kind, b: Sent): Promise<T.B2Outcome> {
    const c = context(),
      row = stock().items[0];
    if (
      b.expected_intake_version !== c.intake.version ||
      b.expected_operation_version !== c.operation.version ||
      b.expected_claim_version !== c.current_claim.version ||
      b.expected_physical_version !== c.physical.version ||
      b.expected_binding !== c.binding
    )
      throw await refusal(kind, b, 'PHYSICAL_CHANGED');
    if (kind === 'reserve') {
      const f = b as T.B2Reserve;
      if (!row.physical_operation.allowed) throw await refusal(kind, b, 'PHYSICAL_STOCK_UNAVAILABLE');
      if (f.expected_lot_version !== lot.version || f.selection_binding !== row.selection_binding)
        throw await refusal(kind, b, 'PHYSICAL_CHANGED');
    }
    if (kind === 'release' && (b as T.B2ReleaseBody).expected_lot_version !== lot.version) throw await refusal(kind, b, 'PHYSICAL_CHANGED');
    const was = { version: lot.version, balance: balance() };
    now.intake.version++;
    now.operation.version++;
    now.current_claim.version++;
    now.physical = { id: id(40), version: now.physical.version + 1 };
    if (kind === 'reserve') {
      lot.version++;
      lot.held++;
      now.intake.stage = 'reserved';
      now.current_claim.state = 'reserved';
      now.reservation = { ...physicalFixture('reserved').reservation!, created_source: (b as T.B2Reserve).source };
      now.capabilities.reserve.allowed = false;
      now.capabilities.release.allowed = true;
    } else if (kind === 'release') {
      const f = b as T.B2ReleaseBody;
      lot.version++;
      lot.held--;
      lot.onHand--;
      now.intake.stage = 'released';
      now.current_claim.state = 'released';
      now.reservation = {
        ...now.reservation!,
        version: 2,
        state: 'released',
        closed_at: now.server_time,
        close_reason: 'SYNTHETIC physical issue',
        closure: { kind: 'release', actor: clone(actor), source: f.source, reason: null, recorded_at: now.server_time },
      };
      now.release = { ...physicalFixture('released').release!, actor: clone(actor), source: f.source, occurred_at: f.occurred_at };
      now.capabilities.release.allowed = false;
      now.capabilities.cancel.allowed = false;
      now.capabilities.receive.allowed = true;
    } else {
      const f = b as T.B2Receive;
      now.intake.stage = 'received';
      now.current_claim.state = 'received';
      now.receipt = {
        id: id(44),
        version: 1,
        release_id: now.release!.id,
        delivery_id: null,
        recipient: clone(now.recipients[0]),
        actor: clone(actor),
        issued_quantity: f.issued_quantity,
        usable_received_quantity: f.usable_received_quantity,
        damaged_received_quantity: f.damaged_received_quantity,
        missing_quantity: f.missing_quantity,
        unit: clone(f.unit),
        occurred_at: f.occurred_at,
        recorded_at: now.server_time,
        source: f.source,
      };
      now.capabilities.receive.allowed = false;
    }
    saved.push(kind);
    const current = context(),
      original: T.B2Original = {
        namespace: PHYSICAL_CONTRACT,
        kind,
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        actor_user_id: actor.user_id,
        acting_person_id: actor.person_id,
        intake_id: c.intake.id,
        claim_id: c.current_claim.id,
        decision_id: c.approved.decision.id,
        before_intake_version: c.intake.version,
        intake_version: current.intake.version,
        before_operation_version: c.operation.version,
        operation_version: current.operation.version,
        before_claim_version: c.current_claim.version,
        claim_version: current.current_claim.version,
        before_physical_version: c.physical.version,
        physical_version: current.physical.version,
        reservation: clone(current.reservation),
        release: clone(current.release),
        delivery: null,
        receipt: clone(current.receipt),
        variance: null,
        cancellation: null,
        stock_effect:
          kind === 'receive'
            ? null
            : {
                movement_id: id(50 + saved.length),
                lot_id: id(10),
                lot_before_version: was.version,
                lot_after_version: lot.version,
                before: was.balance,
                after: balance(),
                unit: clone(c.approved.unit),
              },
        recorded_at: now.server_time,
        request_hash: await assessmentBodyHash(b),
      };
    originals.set(b.client_uuid, original);
    return { original, current };
  }
  return { now, lot, saved, originals, context, stock, save };
}

/**
 * One desk with a family in front of it: the request is open, and the batch is read and chosen. `s` is another desk's
 * server, for two desks with the same family.
 */
async function desk(free = 480, expires: string | null = null, s: ReturnType<typeof server> = server(free, expires)) {
  const rows = new Map<string, string>(),
    store = {
      getItem: (k: string) => rows.get(k) ?? null,
      setItem: (k: string, v: string) => void rows.set(k, v),
      removeItem: (k: string) => void rows.delete(k),
    };
  /**
   * What the other desks do just before this one's records are read, or while its step is on the way; the step whose answer
   * is `lost`, and the one that never reaches the server (`dropped`).
   */
  const meanwhile: { read: () => void; send: (kind: T.B2Kind) => unknown; lost: T.B2Kind | null; dropped: T.B2Kind | null } = {
    read: () => {},
    send: () => {},
    lost: null,
    dropped: null,
  };
  const api = {
    actor: vi.fn<ReliefPhysicalApi['actor']>(async () => ({
      contract: 'S07-ASSESSMENT-1',
      actor: clone(actor),
      assignments: [clone(s.now.applicable_assignment!)],
      capabilities: { view_queue: { allowed: true, reasons: [] }, start_assessment: { allowed: false, reasons: [] } },
      server_time: s.now.server_time,
    })),
    context: vi.fn<ReliefPhysicalApi['context']>(async () => {
      meanwhile.read();
      return s.context();
    }),
    stock: vi.fn<ReliefPhysicalApi['stock']>(async () => s.stock()),
    history: vi.fn<ReliefPhysicalApi['history']>(),
    command: vi.fn<ReliefPhysicalApi['command']>(),
    original: vi.fn<ReliefPhysicalApi['original']>(async (uuid) => {
      const saved = s.originals.get(uuid);
      if (!saved) throw new ApiError(404, 'PHYSICAL_COMMAND_UNRESOLVED', 'SYNTHETIC unknown step');
      return { original: clone(saved), current: s.context() };
    }),
  };
  api.command.mockImplementation(async (_, kind, body) => {
    if (meanwhile.dropped === kind) throw new TypeError('Failed to fetch');
    await meanwhile.send(kind);
    const outcome = await s.save(kind, body as unknown as Sent);
    if (meanwhile.lost === kind) throw new TypeError('Failed to fetch');
    return outcome;
  });
  const m = new ReliefPhysicalModel(api, store, 'desks-test');
  await m.initialize(actor.person_id, s.now.intake.id);
  await m.loadStock();
  const c = m.context()!,
    row = m.options()!.items[0];
  const recipient = { member_id: c.recipients[0].member_id, identity_fingerprint: c.recipients[0].identity_fingerprint };
  const hold: PhysicalFields<'reserve'> = {
    ...expected(c),
    lot_id: row.lot_id,
    expected_lot_version: row.lot_version,
    warehouse_id: row.warehouse.id,
    expected_warehouse_version: row.warehouse.version,
    expected_item_version: c.approved.unit.item_version,
    unit: clone(c.approved.unit),
    quantity: c.approved.quantity,
    selection_binding: row.selection_binding,
    source: PROOF,
  };
  return {
    ...s,
    m,
    hold,
    recipient,
    meanwhile,
    /** The steps this desk sent, in order, saved or not. */
    sent: () => api.command.mock.calls.map((call) => call[1]),
    body: (n: number) => api.command.mock.calls[n][2] as unknown as T.B2ReleaseBody,
    /** Another desk serves a family from the same batch: its hold, then its release. */
    neighbour: () => {
      s.lot.version += 2;
      s.lot.onHand--;
    },
    handOver: () => m.handOver(hold, { source: PROOF, recipient }),
  };
}
const DONE = { saved: ['reserve', 'release', 'receive'], stopped: null };

describe('A1 (25 Dec 2026): several desks hand out from one batch at the same time', () => {
  it('hands over in one press after a neighbour served a family between the review and the press', async () => {
    const x = await desk();
    x.neighbour();
    expect(await x.handOver()).toEqual(DONE);
    expect(x.m.error()).toBe('');
    // Each step goes once, with the number just read, and the batch gave this family's pack and the neighbour's.
    expect(x.sent()).toEqual(['reserve', 'release', 'receive']);
    expect([x.body(0).expected_lot_version, x.body(1).expected_lot_version]).toEqual([4, 5]);
    expect(x.lot).toEqual({ version: 6, onHand: 478, held: 0, aside: 0 });
  });

  it('finishes when a neighbour saves between holding, releasing and recording the receipt', async () => {
    const x = await desk();
    x.meanwhile.read = x.neighbour;
    expect(await x.handOver()).toEqual(DONE);
    expect(x.m.error()).toBe('');
    expect(x.m.context()?.receipt).not.toBeNull();
    expect(x.sent()).toEqual(['reserve', 'release', 'receive']);
    expect(x.saved).toEqual(['reserve', 'release', 'receive']);
    expect(x.lot.onHand).toBe(480 - 3 - 1);
  });

  it('sends a step again once, with the new number, when a neighbour saved while it was on its way', async () => {
    const x = await desk(),
      crossed = new Set<T.B2Kind>();
    x.meanwhile.send = (kind) => {
      if (crossed.has(kind)) return;
      crossed.add(kind);
      x.neighbour();
    };
    expect(await x.handOver()).toEqual(DONE);
    expect(x.sent()).toEqual(['reserve', 'reserve', 'release', 'release', 'receive', 'receive']);
    // Refused steps saved nothing: the family has one hold, one release and one receipt.
    expect(x.saved).toEqual(['reserve', 'release', 'receive']);
    expect(x.lot.onHand).toBe(480 - 3 - 1);
  });

  it('gets through three saves of other desks that cross one step, as on a slow line at a busy counter', async () => {
    const x = await desk();
    let crossed = 0;
    x.meanwhile.send = (kind) => {
      if (kind === 'release' && crossed++ < 3) x.neighbour();
    };
    expect(await x.handOver()).toEqual(DONE);
    expect(x.sent()).toEqual(['reserve', 'release', 'release', 'release', 'release', 'receive']);
    expect(x.saved).toEqual(['reserve', 'release', 'receive']);
    expect(x.lot.onHand).toBe(480 - 3 - 1);
  });

  it('never sends a step a fifth time: it stops, nothing is saved and nothing stays pending', async () => {
    const x = await desk();
    x.meanwhile.send = () => x.neighbour();
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(x.sent()).toEqual(['reserve', 'reserve', 'reserve', 'reserve']);
    expect(x.saved).toEqual([]);
    expect(x.m.pending()).toBeNull();
    expect(x.m.conflict()).toBe(true);
  });

  it('takes the separate release too, with the number just read, when the batch moved while its form was filled in', async () => {
    const x = await desk();
    expect(await x.m.command('reserve', x.hold)).toBe(true);
    const c = x.m.context()!,
      held = c.reservation!;
    x.neighbour();
    expect(
      await x.m.command('release', {
        ...expected(c),
        ...seen(c),
        expected_reservation: { id: held.id, version: held.version },
        expected_lot_version: held.lot.lot_version,
        unit: clone(held.lot.unit),
        quantity: held.quantity,
      }),
    ).toBe(true);
    expect(x.m.error()).toBe('');
    expect([held.lot.lot_version, x.body(1).expected_lot_version]).toEqual([3, 5]);
    expect(x.saved).toEqual(['reserve', 'release']);
  });

  it('stops in plain words when the batch ran out between the review and the press, and shows what is left', async () => {
    const x = await desk(1);
    x.neighbour();
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(x.sent()).toEqual([]);
    expect(x.m.error()).toBe(
      'Nothing was sent. There is not enough stock in this batch. Choose another batch to go on. Your entries are kept.',
    );
    expect(x.m.options()?.items[0].recorded_available).toBe('0.000');
    expect(x.m.locked()).toBe(false);
  });

  it('says the same when the batch ran out while the hold was on its way, and does not send it again', async () => {
    const x = await desk(1);
    x.meanwhile.send = () => x.neighbour();
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(x.sent()).toEqual(['reserve']);
    expect(x.saved).toEqual([]);
    expect(x.m.error()).toBe(
      'Nothing was sent. There is not enough stock in this batch. Choose another batch to go on. Your entries are kept.',
    );
    expect(x.m.options()?.items[0].recorded_available).toBe('0.000');
    expect([x.m.pending(), x.m.locked()]).toEqual([null, false]);
  });

  it('still releases and records the pack held for this family when a neighbour then took the last free one', async () => {
    const x = await desk(2);
    x.meanwhile.read = () => {
      if (x.saved.length === 1) x.neighbour();
    };
    expect(await x.handOver()).toEqual(DONE);
    expect(x.lot).toEqual({ version: 6, onHand: 0, held: 0, aside: 0 });
  });

  it('stops the release when stock of the held batch was taken off Free to give, and says so once', async () => {
    const x = await desk();
    x.meanwhile.read = () => {
      if (x.saved.length !== 1) return;
      x.lot.version++;
      x.lot.aside = 100;
    };
    expect(await x.handOver()).toEqual({ saved: ['reserve'], stopped: 'release' });
    expect(x.sent()).toEqual(['reserve']);
    expect(x.m.error()).toBe(
      'Hand over stopped. Saved: stock held. Not saved: released from the warehouse. Some of the batch held for this family was taken off Free to give. Check the batch before you release it. Carry on with the steps below; what is saved stays saved.',
    );
  });

  it('never says stock was taken off Free to give when it was put back', async () => {
    const x = await desk();
    x.lot.version++;
    x.lot.aside = 100;
    x.meanwhile.read = () => {
      if (x.saved.length !== 1) return;
      x.lot.version++;
      x.lot.aside = 0;
    };
    expect(await x.handOver()).toEqual({ saved: ['reserve'], stopped: 'release' });
    expect(x.m.error()).toContain('Not saved: released from the warehouse. Changed since you reviewed it: the physical records.');
    expect(x.m.error()).not.toContain('taken off');
  });

  it('never gives one family two packs: another desk served it between the review and the press', async () => {
    const x = await desk(),
      other = await desk(480, null, x);
    expect(await other.handOver()).toEqual(DONE);
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(x.sent()).toEqual([]);
    expect(x.m.error()).toContain('Nothing was sent. Changed since you reviewed it: the request');
    // What is on screen now is the family's receipt from the other desk.
    expect(x.m.context()?.receipt).not.toBeNull();
    expect(x.saved).toEqual(['reserve', 'release', 'receive']);
    expect(x.lot.onHand).toBe(479);
  });

  it('nor when the other desk served the same family while this one’s hold was on its way', async () => {
    const x = await desk(),
      other = await desk(480, null, x);
    let served: unknown = null;
    x.meanwhile.send = async () => {
      served ??= await other.handOver();
    };
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(served).toEqual(DONE);
    // Refused once with the proof that nothing was saved, read again, and not sent a second time.
    expect(x.sent()).toEqual(['reserve']);
    expect(x.m.pending()).toBeNull();
    expect(x.saved).toEqual(['reserve', 'release', 'receive']);
    expect(x.lot.onHand).toBe(479);
  });

  it('stops the release when the held batch expired meanwhile, in plain words', async () => {
    const x = await desk(480, manilaDay(physicalFixture().server_time));
    x.meanwhile.read = () => {
      if (x.saved.length === 1) x.now.server_time = new Date(Date.parse(x.now.server_time) + 86_400_000).toISOString();
    };
    expect(await x.handOver()).toEqual({ saved: ['reserve'], stopped: 'release' });
    expect(x.sent()).toEqual(['reserve']);
    expect(x.m.error()).toContain("The batch held for this family has expired, so it can't be released.");
  });

  // At 6:30 in the morning in Milagros it is still yesterday in UTC, the day the server on staging went by.
  it.each<[string, (at: string) => string]>([
    ['by the day in Manila', manilaDay],
    ['by the day in UTC, as an older one does', (at) => at.slice(0, 10)],
  ])('never holds or releases a batch the morning after its last day, on a server that goes %s', async (_, day) => {
    const last = manilaDay(physicalFixture().server_time),
      morningAfter = last + 'T22:30:00.000Z',
      x = await desk(480, last, server(480, last, day));
    // The list was read on the batch's last day; the press comes the next morning.
    x.meanwhile.read = () => void (x.now.server_time = morningAfter);
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(x.m.error()).toBe('Nothing was sent. This batch has expired. Choose another batch to go on. Your entries are kept.');
    // Held on its last day, and released the next morning.
    const y = await desk(480, last, server(480, last, day));
    y.meanwhile.read = () => {
      if (y.saved.length === 1) y.now.server_time = morningAfter;
    };
    expect(await y.handOver()).toEqual({ saved: ['reserve'], stopped: 'release' });
    expect(y.m.error()).toContain(
      "The batch held for this family has expired, so it can't be released. Don't hand it out. Cancel this relief, then make a new request for the family.",
    );
    expect(y.m.error()).not.toContain('Carry on');
    expect([...x.sent(), ...y.sent()]).toEqual(['reserve']);
  });

  it('gives nothing out twice after a lost answer: nothing more is sent until it is checked, and the receipt then goes', async () => {
    const x = await desk();
    x.meanwhile.lost = 'release';
    expect(await x.handOver()).toEqual({ saved: ['reserve'], stopped: 'release' });
    // The server saved the release; this desk can't know yet, so every other press sends nothing.
    expect(x.saved).toEqual(['reserve', 'release']);
    expect(x.m.pending()?.kind).toBe('release');
    // It may be saved: it is never called "Not saved", and the check comes before the steps below.
    expect(x.m.error()).toBe(
      'Hand over stopped. Saved: stock held. Not confirmed yet: released from the warehouse. Press Check if it was saved before doing anything else.',
    );
    x.neighbour();
    expect((await x.handOver()).saved).toEqual([]);
    expect(await x.m.command('release', x.body(1))).toBe(false);
    expect(x.sent()).toEqual(['reserve', 'release']);
    x.meanwhile.lost = null;
    await x.m.recover();
    expect(x.m.pending()).toBeNull();
    const c = x.m.context()!;
    expect(c.release).not.toBeNull();
    x.neighbour();
    const receipt: PhysicalFields<'receive'> = {
      ...expected(c),
      ...seen(c),
      expected_release: { id: c.release!.id, version: c.release!.version },
      expected_delivery: null,
      recipient: x.recipient,
      unit: clone(c.release!.unit),
      issued_quantity: c.release!.quantity,
      usable_received_quantity: c.release!.quantity,
      damaged_received_quantity: '0',
      missing_quantity: '0',
      citizen_reason: null,
    };
    expect(await x.m.command('receive', receipt)).toBe(true);
    expect(x.saved).toEqual(['reserve', 'release', 'receive']);
    expect(x.lot.onHand).toBe(480 - 2 - 1);
  });

  it('says the hold is not confirmed yet when its own answer was lost', async () => {
    const x = await desk();
    x.meanwhile.lost = 'reserve';
    expect(await x.handOver()).toEqual({ saved: [], stopped: 'reserve' });
    expect(x.m.error()).toBe('Hand over stopped. Not confirmed yet: stock held. Press Check if it was saved before doing anything else.');
    expect([x.m.pending()?.kind, x.m.locked()]).toEqual(['reserve', true]);
    expect(x.sent()).toEqual(['reserve']);
  });

  it.each([
    ['a minute ahead of', 60_000],
    ['a minute behind', -60_000],
  ])('hands over on a computer whose clock is %s the server’s: only the server says if a step is in time', async (_, off) => {
    const x = await desk(),
      server = Date.parse(x.now.server_time);
    // As both servers give it: a step is good until the end of their current minute.
    x.now.valid_until = new Date((Math.floor(server / 60_000) + 1) * 60_000).toISOString();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(server + off);
    try {
      expect(await x.handOver()).toEqual(DONE);
    } finally {
      clock.mockRestore();
    }
    expect(x.m.error()).toBe('');
    expect(x.sent()).toEqual(['reserve', 'release', 'receive']);
  });

  /** The release as the page sends it, from the record it shows. */
  const releaseFrom = (c: T.B2Context): PhysicalFields<'release'> => ({
    ...expected(c),
    ...seen(c),
    expected_reservation: { id: c.reservation!.id, version: c.reservation!.version },
    expected_lot_version: c.reservation!.lot.lot_version,
    unit: clone(c.reservation!.lot.unit),
    quantity: c.reservation!.quantity,
  });
  /** A desk whose release was lost on the way, checked, and let go. */
  async function letGo() {
    const x = await desk();
    x.meanwhile.dropped = 'release';
    expect(await x.handOver()).toEqual({ saved: ['reserve'], stopped: 'release' });
    x.meanwhile.dropped = null;
    expect(await x.m.recover()).toBe(false);
    expect(x.m.error()).toBe('It was not saved. You can do it again.');
    expect([x.saved, x.m.pending(), x.m.locked()]).toEqual([['reserve'], null, false]);
    return x;
  }

  it('lets go of a step that never reached the server, so the desk can go on', async () => {
    const x = await letGo();
    // Done again from the record as it is now, the family gets its one pack; the lost one is refused if it still comes in.
    expect(await x.m.command('release', releaseFrom(x.m.context()!))).toBe(true);
    await expect(x.save('release', x.body(1))).rejects.toMatchObject({ code: 'PHYSICAL_CHANGED' });
    expect(x.saved).toEqual(['reserve', 'release']);
    expect(x.lot.onHand).toBe(479);
  });

  it('gives nothing twice when the lost step comes in before the same one is done again', async () => {
    const x = await letGo();
    await x.save('release', x.body(1));
    expect(await x.m.command('release', releaseFrom(x.m.context()!))).toBe(false);
    expect(x.saved).toEqual(['reserve', 'release']);
    expect(x.lot.onHand).toBe(479);
    // The page read the record again and shows the release that is there.
    expect(x.m.pending()).toBeNull();
    expect(x.m.context()?.release).not.toBeNull();
  });
});
