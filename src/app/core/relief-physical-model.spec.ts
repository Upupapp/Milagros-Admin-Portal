import { ReliefPhysicalModel, handOverBlockers, physicalBasisChanges } from './relief-physical-model';
import type { ReliefPhysicalApi, PhysicalFields } from './relief-physical-api';
import { PHYSICAL_CONTRACT } from './relief-physical-api';
import { assessmentBodyHash } from './relief-intake-assessment';
import { reliefBPendingKey } from './relief-b-pending';
import { ApiError } from './api-client';
import {
  physicalClone as clone,
  physicalFixture,
  physicalFixtureActor as actor,
  physicalId as id,
  physicalStockFixture,
} from './relief-physical-fixtures';
import type * as T from './relief-physical-extension';

function fields(c = physicalFixture(), stock = physicalStockFixture(c)): PhysicalFields<'reserve'> {
  const r = stock.items[0];
  return {
    expected_intake_version: c.intake.version,
    expected_operation_version: c.operation.version,
    expected_claim_id: c.current_claim.id,
    expected_claim_version: c.current_claim.version,
    expected_physical_version: c.physical.version,
    expected_decision_id: c.approved.decision.id,
    expected_decision_version: c.approved.decision.version,
    expected_binding: c.binding,
    lot_id: r.lot_id,
    expected_lot_version: r.lot_version,
    warehouse_id: r.warehouse.id,
    expected_warehouse_version: r.warehouse.version,
    expected_item_version: c.approved.unit.item_version,
    unit: clone(c.approved.unit),
    quantity: c.approved.quantity,
    selection_binding: r.selection_binding,
    source: 'SYNTHETIC private reservation source',
  };
}
async function reserveOutcome(c: T.B2Context, b: T.B2Reserve): Promise<T.B2Outcome> {
  const current = clone(c),
    stock = physicalStockFixture(c).items[0],
    before = { on_hand: '5.000', reserved: '0.000', quarantined: '0.000', available: '5.000' },
    after = { on_hand: '5.000', reserved: '1.000', quarantined: '0.000', available: '4.000' };
  current.intake.stage = 'reserved';
  current.intake.version++;
  current.operation.version++;
  current.current_claim.version++;
  current.current_claim.state = 'reserved';
  current.physical = { id: id(40), version: 1 };
  current.binding += ' reserved';
  current.capabilities.reserve.allowed = false;
  current.capabilities.release.allowed = true;
  current.reservation = {
    id: id(41),
    version: 1,
    claim_id: c.current_claim.id,
    lot: {
      lot_id: b.lot_id,
      lot_version: b.expected_lot_version + 1,
      lot_label: stock.lot_label,
      warehouse: clone(stock.warehouse),
      item_id: c.approved.item_id,
      unit: clone(b.unit),
      expiry_kind: 'not_applicable',
      expires_on: null,
      opening: 'declared',
      balance: clone(after),
    },
    quantity: b.quantity,
    state: 'active',
    created_at: c.server_time,
    expires_at: null,
    due: false,
    closed_at: null,
    close_reason: null,
    created_source: b.source,
    created_by: clone(c.actor),
    closure: null,
  };
  return {
    original: {
      namespace: PHYSICAL_CONTRACT,
      kind: 'reserve',
      client_uuid: b.client_uuid,
      attempt_id: b.attempt_id,
      actor_user_id: c.actor.user_id,
      acting_person_id: c.actor.person_id,
      intake_id: c.intake.id,
      claim_id: c.current_claim.id,
      decision_id: c.approved.decision.id,
      before_intake_version: c.intake.version,
      intake_version: current.intake.version,
      before_operation_version: c.operation.version,
      operation_version: current.operation.version,
      before_claim_version: c.current_claim.version,
      claim_version: current.current_claim.version,
      before_physical_version: 0,
      physical_version: 1,
      reservation: clone(current.reservation),
      release: null,
      delivery: null,
      receipt: null,
      variance: null,
      cancellation: null,
      stock_effect: {
        movement_id: id(50),
        lot_id: b.lot_id,
        lot_before_version: b.expected_lot_version,
        lot_after_version: b.expected_lot_version + 1,
        before,
        after,
        unit: clone(b.unit),
      },
      recorded_at: c.server_time,
      request_hash: await assessmentBodyHash(b),
    },
    current,
  };
}
function fixture(c = physicalFixture()) {
  const rows = new Map<string, string>(),
    store = {
      getItem: (k: string) => rows.get(k) ?? null,
      setItem: (k: string, v: string) => {
        rows.set(k, v);
      },
      removeItem: (k: string) => {
        rows.delete(k);
      },
    };
  const api = {
    actor: vi.fn<ReliefPhysicalApi['actor']>(async () => ({
      contract: 'S07-ASSESSMENT-1',
      actor: clone(c.actor),
      assignments: c.applicable_assignment ? [clone(c.applicable_assignment)] : [],
      capabilities: { view_queue: { allowed: true, reasons: [] }, start_assessment: { allowed: false, reasons: [] } },
      server_time: c.server_time,
    })),
    context: vi.fn<ReliefPhysicalApi['context']>(async () => clone(c)),
    stock: vi.fn<ReliefPhysicalApi['stock']>(async () => physicalStockFixture(c)),
    history: vi.fn<ReliefPhysicalApi['history']>(),
    command: vi.fn<ReliefPhysicalApi['command']>(),
    original: vi.fn<ReliefPhysicalApi['original']>(),
  };
  return { rows, store, api, m: new ReliefPhysicalModel(api, store, 'physical-test') };
}
describe('normal physical transport and recovery boundaries', () => {
  it('fingerprints an uncertain QR-assisted release without persisting its raw reference or retrying', async () => {
    const c = physicalFixture('reserved'),
      f = fixture(c),
      reference = 'MLG-RD1.00000000-0000-4000-8000-000000000099';
    const b: PhysicalFields<'release'> = {
      expected_intake_version: c.intake.version,
      expected_operation_version: c.operation.version,
      expected_claim_id: c.current_claim.id,
      expected_claim_version: c.current_claim.version,
      expected_physical_version: c.physical.version,
      expected_decision_id: c.approved.decision.id,
      expected_decision_version: c.approved.decision.version,
      expected_binding: c.binding,
      expected_reservation: { id: c.reservation!.id, version: c.reservation!.version },
      expected_lot_version: c.reservation!.lot.lot_version,
      unit: c.approved.unit,
      quantity: c.reservation!.quantity,
      physical_confirmed: true,
      occurred_at: new Date(Date.now() - 1000).toISOString(),
      source: 'Synthetic observed handover',
      distribution_reference: { reference, reference_version: 1 },
    };
    f.api.command.mockRejectedValue(new ApiError(409, 'RELIEF_QR_REVOKED', 'private server detail'));
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.command('release', b);
    expect(f.api.command).toHaveBeenCalledTimes(1);
    expect((f.api.command.mock.calls[0][2] as PhysicalFields<'release'>).distribution_reference).toEqual(b.distribution_reference);
    expect(f.m.pending()).not.toBeNull();
    expect([...f.rows.values()].join('')).not.toContain(reference);
    expect(f.m.error()).toContain('This code was replaced');
    expect(f.m.error()).not.toContain('RELIEF_QR_');
    await f.m.command('release', b);
    expect(f.api.command).toHaveBeenCalledTimes(1);
  });
  it('keeps recovery pending when a fresh current snapshot disagrees with its original event', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    f.api.command.mockImplementation(async (_, kind, b) => {
      expect(kind).toBe('reserve');
      const result = await reserveOutcome(c, b as T.B2Reserve);
      result.current.reservation!.created_source = 'SYNTHETIC conflicting current evidence';
      return result;
    });
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    expect(await f.m.command('reserve', fields(c))).toBe(false);
    expect(f.m.pending()).not.toBeNull();
    expect(f.m.context()?.intake.stage).toBe('approved');
    expect(f.api.command).toHaveBeenCalledTimes(1);
  });
  it('reserves only the complete reviewed quantity and verifies the real stock movement without changing the approval snapshot', async () => {
    const c = physicalFixture(),
      { m, api } = fixture(c);
    api.command.mockImplementation(async (_, kind, b) => {
      expect(kind).toBe('reserve');
      return reserveOutcome(c, b as T.B2Reserve);
    });
    await m.initialize(actor.person_id, c.intake.id);
    await m.loadStock();
    expect(await m.command('reserve', fields(c))).toBe(true);
    expect(m.context()?.current_claim.state).toBe('reserved');
    expect(m.context()?.manual_decision.claim?.state).toBe('approved');
    expect(m.context()?.current_claim.recorded_at).toBe(c.current_claim.recorded_at);
    expect(m.original()?.stock_effect?.after.reserved).toBe('1.000');
    expect(m.pending()).toBeNull();
    expect(c.current_claim.state).toBe('approved');
    expect(api.command).toHaveBeenCalledTimes(1);
  });
  it('26 Dec 2026: reads the history while another request’s step waits to be checked, not while its own does', async () => {
    const c = physicalFixture(),
      { m, api } = fixture(c);
    api.history.mockResolvedValue({ items: [], next_cursor: null, complete_page: true, server_time: c.server_time } as never);
    await m.initialize(actor.person_id, c.intake.id);
    m.pending.set({ intake_id: c.intake.id } as never);
    await m.loadHistory();
    expect(api.history).not.toHaveBeenCalled();
    m.pending.set({ intake_id: id(98) } as never);
    await m.loadHistory();
    expect(m.history()?.items).toEqual([]);
  });
  it('says a step is sending, not unconfirmed, while its answer is on the way (Typhoon Ada run, 21 Dec 2026)', async () => {
    const c = physicalFixture(),
      { m, api } = fixture(c);
    let answer!: () => void;
    const seen: boolean[] = [];
    api.command.mockImplementation(async (_, _kind, b) => {
      seen.push(m.sending(), !!m.pending());
      await new Promise<void>((resolve) => (answer = resolve));
      return reserveOutcome(c, b as T.B2Reserve);
    });
    await m.initialize(actor.person_id, c.intake.id);
    await m.loadStock();
    expect(m.sending()).toBe(false);
    const done = m.command('reserve', fields(c));
    await vi.waitFor(() => expect(seen).toEqual([true, true]));
    answer();
    expect(await done).toBe(true);
    expect(m.sending()).toBe(false);
    expect(m.pending()).toBeNull();
  });

  it('stops sending when the answer is lost, and keeps the step to check', async () => {
    const c = physicalFixture(),
      { m, api } = fixture(c);
    api.command.mockRejectedValue(new TypeError('Failed to fetch'));
    await m.initialize(actor.person_id, c.intake.id);
    await m.loadStock();
    expect(await m.command('reserve', fields(c))).toBe(false);
    expect(m.sending()).toBe(false);
    expect(m.pending()).not.toBeNull();
  });

  it('rejects insufficient, unknown or stale stock before any POST', async () => {
    for (const available of [null, '0.999']) {
      const c = physicalFixture(),
        f = fixture(c),
        p = physicalStockFixture(c);
      p.items[0].recorded_available = available;
      f.api.stock.mockResolvedValue(p);
      await f.m.initialize(actor.person_id, c.intake.id);
      await f.m.loadStock();
      expect(await f.m.command('reserve', fields(c, p))).toBe(false);
      expect(f.api.command).not.toHaveBeenCalled();
    }
    const c = physicalFixture(),
      f = fixture(c);
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    const b = fields(c);
    b.expected_claim_version++;
    expect(await f.m.command('reserve', b)).toBe(false);
    expect(f.api.command).not.toHaveBeenCalled();
  });
  it('retains only references/fingerprint after an uncertain POST and recovers the exact original after later release on reload', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    let saved: T.B2Outcome;
    f.api.command.mockImplementation(async (_, kind, b) => {
      expect(kind).toBe('reserve');
      saved = await reserveOutcome(c, b as T.B2Reserve);
      throw new ApiError(502, 'UNCONFIRMED', 'Response unconfirmed');
    });
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    expect(await f.m.command('reserve', fields(c))).toBe(false);
    const raw = [...f.rows.values()].join('');
    expect(raw).not.toContain('private reservation source');
    expect(raw).not.toContain('SYNTHETIC family');
    expect(raw).toContain('request_hash');
    const later = physicalFixture('released');
    f.api.context.mockResolvedValue(later);
    f.api.original.mockResolvedValue({ original: saved!.original, current: later });
    const reload = new ReliefPhysicalModel(f.api, f.store, 'physical-test');
    await reload.initialize(actor.person_id, c.intake.id);
    await reload.recover();
    expect(reload.pending()).toBeNull();
    expect(reload.context()?.intake.stage).toBe('released');
    expect(reload.original()?.reservation?.lot.lot_version).toBe(3);
    expect(reload.context()?.reservation?.lot.lot_version).toBe(4);
    expect(f.api.command).toHaveBeenCalledTimes(1);
  });
  /**
   * Changed on 25 Dec 2026. A step the server doesn't know used to stay unconfirmed for good, so one that never reached the
   * server locked the desk for every next family. That one answer, and only with the request read again, lets it go: a step
   * is saved on the versions it was made from, so a late one and the one done again can't both be saved.
   */
  it('lets go of a step the server doesn’t know once the request is read again; a denial, no answer or a failed read keeps it', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    f.api.command.mockImplementation(async (_, kind, b) => {
      expect(kind).toBe('reserve');
      const result = await reserveOutcome(c, b as T.B2Reserve);
      result.original.request_hash = 'f'.repeat(64);
      return result;
    });
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    expect(await f.m.command('reserve', fields(c))).toBe(false);
    const kept = () => [f.m.pending()?.kind ?? null, f.rows.size, f.m.locked()],
      unknown = new ApiError(404, 'PHYSICAL_COMMAND_UNRESOLVED', 'Unknown original');
    for (const error of [
      new ApiError(0, 'NETWORK', 'Network error'),
      new ApiError(502, 'UNCONFIRMED', 'Response unconfirmed'),
      new ApiError(404, 'NOT_FOUND', 'Another 404'),
      new ApiError(401, 'UNAUTHENTICATED', 'Signed out'),
      new ApiError(403, 'DENIED', 'Denied'),
    ]) {
      f.api.original.mockRejectedValueOnce(error);
      expect(await f.m.recover()).toBe(false);
      expect(kept()).toEqual(['reserve', 1, true]);
    }
    expect(f.m.context()).toBeNull();
    expect(f.m.options()).toBeNull();
    // The server doesn't know the step, but the request can't be read again: nothing is let go yet.
    f.api.original.mockRejectedValue(unknown);
    f.api.context.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await f.m.recover()).toBe(false);
    expect(kept()).toEqual(['reserve', 1, true]);
    expect(f.m.error()).not.toContain('not saved');
    expect(await f.m.recover()).toBe(false);
    expect(kept()).toEqual([null, 0, false]);
    expect(f.m.error()).toBe('It was not saved. You can do it again.');
    expect(f.m.context()?.intake.stage).toBe('approved');
    expect(f.api.command).toHaveBeenCalledTimes(1);
  });
  it('finds a step that came in between the server’s "unknown" and the request read again (25 Dec 2026)', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    let late: T.B2Outcome;
    f.api.command.mockImplementation(async (_, __, b) => {
      late = await reserveOutcome(c, b as T.B2Reserve);
      throw new TypeError('Failed to fetch');
    });
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    expect(await f.m.command('reserve', fields(c))).toBe(false);
    f.api.original.mockRejectedValueOnce(new ApiError(404, 'PHYSICAL_COMMAND_UNRESOLVED', 'Unknown original'));
    f.api.original.mockImplementation(async () => clone(late));
    f.api.context.mockImplementation(async () => clone(late.current));
    expect(await f.m.recover()).toBe(true);
    expect([f.m.pending(), f.rows.size, f.m.locked(), f.m.error()]).toEqual([null, 0, false, '']);
    expect(f.m.context()?.intake.stage).toBe('reserved');
  });
  it('clears a rejected invocation only on the exact first-dispatch actor/target/body proof', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    f.api.command.mockImplementation(async (_, kind, b) => {
      throw new ApiError(422, 'REJECTED', 'Definite rejected invocation', {
        rejection: {
          namespace: PHYSICAL_CONTRACT,
          kind,
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          target: { intake_id: c.intake.id, claim_id: c.current_claim.id },
          request_hash: await assessmentBodyHash(b),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    expect(await f.m.command('reserve', fields(c))).toBe(false);
    expect(f.m.pending()).toBeNull();
    expect(f.rows.size).toBe(0);
    expect(f.m.context()?.current_claim.state).toBe('approved');
  });
  it('keeps pending identity on a forged actor rejection proof', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    f.api.command.mockImplementation(async (_, kind, b) => {
      throw new ApiError(422, 'REJECTED', 'Unverified rejection', {
        rejection: {
          namespace: PHYSICAL_CONTRACT,
          kind,
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          actor_user_id: id(99),
          acting_person_id: actor.person_id,
          target: { intake_id: c.intake.id, claim_id: c.current_claim.id },
          request_hash: await assessmentBodyHash(b),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    await f.m.command('reserve', fields(c));
    expect(f.m.pending()).not.toBeNull();
    expect(f.rows.size).toBe(1);
  });
  /** A list of batches as the server sends it: one batch a page, all of one generation. */
  const generation = (c: ReturnType<typeof physicalFixture>, name: string, lots: number[]) =>
    lots.map((n, i) => {
      const p = physicalStockFixture(c);
      p.binding = 'SYNTHETIC generation ' + name;
      p.items[0].lot_id = id(n);
      p.next_cursor = i < lots.length - 1 ? `SYNTHETIC cursor ${name} ${i}` : null;
      return p;
    });
  const moved = () => new ApiError(409, 'PHYSICAL_CURSOR_CHANGED', 'SYNTHETIC');
  it('does not merge pages from changed inventory generations: the list is read once more from its first page', async () => {
    const c = physicalFixture(),
      f = fixture(c),
      [first] = generation(c, 'A', [60, 61]),
      [, stray] = generation(c, 'B', [60, 61]),
      again = generation(c, 'C', [60, 61, 62]);
    f.api.stock
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(stray)
      .mockResolvedValueOnce(again[0])
      .mockResolvedValueOnce(again[1])
      .mockResolvedValueOnce(again[2]);
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    await f.m.loadStock(true);
    // As far as the old list was, and one page on: never a mix, never shorter than before.
    expect(f.m.options()?.items.map((r) => r.lot_id)).toEqual([id(60), id(61)]);
    expect(f.m.options()?.binding).toBe(again[0].binding);
    await f.m.loadStock(true);
    expect(f.m.options()?.items.map((r) => r.lot_id)).toEqual([id(60), id(61), id(62)]);
    expect([f.m.conflict(), f.m.moreStopped(), f.m.error()]).toEqual([false, false, '']);
    expect(f.api.command).not.toHaveBeenCalled();
  });
  it('28 Dec 2026: a new minute or another desk while the further batches load starts over once, then keeps what is listed', async () => {
    const c = physicalFixture(),
      f = fixture(c),
      a = generation(c, 'A', [60, 61]),
      b = generation(c, 'B', [60, 61, 62]);
    f.api.stock
      .mockResolvedValueOnce(a[0])
      .mockRejectedValueOnce(moved())
      .mockResolvedValueOnce(b[0])
      .mockResolvedValueOnce(b[1])
      .mockRejectedValueOnce(moved());
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    await f.m.loadStock(true);
    expect(f.m.options()?.items).toHaveLength(2);
    expect([f.m.moreStopped(), f.m.locked()]).toEqual([false, false]);
    // Refused a second time: nobody pressed anything, so nothing locks and the batches stay.
    await f.m.loadStock(true);
    expect(f.api.stock).toHaveBeenCalledTimes(5);
    expect(f.m.options()?.items).toHaveLength(2);
    expect([f.m.moreStopped(), f.m.conflict(), f.m.locked(), f.m.error()]).toEqual([true, false, false, '']);
    // A press reads them again, from the first page if it has to.
    const d = generation(c, 'D', [60, 61, 62]);
    f.api.stock.mockRejectedValueOnce(moved()).mockResolvedValueOnce(d[0]).mockResolvedValueOnce(d[1]).mockResolvedValueOnce(d[2]);
    await f.m.loadStock(true);
    expect(f.m.options()?.items).toHaveLength(3);
    expect([f.m.moreStopped(), f.m.conflict()]).toEqual([false, false]);
  });
  it('28 Dec 2026: the first page stays when the list can’t be read again either; without the right any more, it goes', async () => {
    const c = physicalFixture(),
      f = fixture(c),
      a = generation(c, 'A', [60, 61]);
    f.api.stock
      .mockResolvedValueOnce(a[0])
      .mockRejectedValueOnce(moved())
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'SYNTHETIC'));
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    await f.m.loadStock(true);
    expect(f.m.options()?.binding).toBe(a[0].binding);
    expect([f.m.moreStopped(), f.m.conflict(), f.m.locked()]).toEqual([true, false, false]);
    f.api.stock.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'SYNTHETIC'));
    await f.m.loadStock(true);
    expect([f.m.options(), f.m.context(), f.m.conflict()]).toEqual([null, null, true]);
  });
  it('28 Dec 2026: the next page of batches keeps why the last step was not sent; reading the list anew clears it', async () => {
    const c = physicalFixture(),
      f = fixture(c),
      first = physicalStockFixture(c),
      second = physicalStockFixture(c);
    first.next_cursor = 'SYNTHETIC scoped cursor';
    second.items[0].lot_id = id(70);
    f.api.stock.mockResolvedValueOnce(first).mockResolvedValueOnce(second).mockResolvedValueOnce(first);
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    f.m.error.set('Nothing was sent. SYNTHETIC reason');
    await f.m.loadStock(true);
    expect(f.m.options()?.items).toHaveLength(2);
    expect(f.m.error()).toBe('Nothing was sent. SYNTHETIC reason');
    await f.m.loadStock();
    expect(f.m.error()).toBe('');
  });
  it('blocks physical actions behind the same request unconfirmed manual decision', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    f.rows.set(
      reliefBPendingKey('decision', 'physical-test', actor),
      JSON.stringify({
        namespace: 'S07-RELIEF-DECISION-1',
        environment: 'physical-test',
        actor,
        kind: 'approve',
        intake_id: c.intake.id,
        uuid: id(80),
        attempt_id: id(81),
      }),
    );
    await f.m.initialize(actor.person_id, c.intake.id);
    expect(f.m.blockingEarlier()).toBe(true);
    expect(await f.m.command('reserve', fields(c))).toBe(false);
    expect(f.api.command).not.toHaveBeenCalled();
  });
});
describe('Final-QA F-3b: human-paced physical records', () => {
  // The server renews the physical binding and each stock selection binding about once a minute; nothing else changes.
  const renewed = (c: T.B2Context, n: number) => {
    const r = clone(c);
    r.binding = 'SYNTHETIC physical binding ' + n;
    r.valid_until = new Date(Date.now() + 60000 * (n + 1)).toISOString();
    r.server_time = new Date(Date.now() + n).toISOString();
    return r;
  };
  const renewedStock = (c: T.B2Context, n: number) => {
    const p = physicalStockFixture(c);
    p.binding += ' ' + n;
    p.valid_until = c.valid_until;
    p.items.forEach((r) => (r.selection_binding += ' renewed ' + n));
    return p;
  };
  const proofOf = async (c: T.B2Context, kind: string, b: { client_uuid: string; attempt_id: string }, code = 'PHYSICAL_CHANGED') =>
    new ApiError(409, code, 'Refresh exact current source, versions and command binding', {
      rejection: {
        namespace: PHYSICAL_CONTRACT,
        kind,
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        actor_user_id: actor.user_id,
        acting_person_id: actor.person_id,
        target: { intake_id: c.intake.id, claim_id: c.current_claim.id },
        request_hash: await assessmentBodyHash(b),
        invocation: 'rejected_no_commit',
        original_uuid: 'not_resolved_by_this_proof',
        first_dispatch_only: true,
      },
    });
  const release = (c: T.B2Context, reference?: string): PhysicalFields<'release'> => ({
    expected_intake_version: c.intake.version,
    expected_operation_version: c.operation.version,
    expected_claim_id: c.current_claim.id,
    expected_claim_version: c.current_claim.version,
    expected_physical_version: c.physical.version,
    expected_decision_id: c.approved.decision.id,
    expected_decision_version: c.approved.decision.version,
    expected_binding: c.binding,
    expected_reservation: { id: c.reservation!.id, version: c.reservation!.version },
    expected_lot_version: c.reservation!.lot.lot_version,
    unit: c.approved.unit,
    quantity: c.reservation!.quantity,
    physical_confirmed: true,
    occurred_at: new Date(Date.now() - 1000).toISOString(),
    source: 'Synthetic observed handover',
    ...(reference ? { distribution_reference: { reference, reference_version: 1 } } : {}),
  });
  it('reserves after the reviewed window has passed, with the renewed physical and selection bindings', async () => {
    const c = physicalFixture();
    c.valid_until = new Date(Date.now() + 30000).toISOString();
    const f = fixture(c);
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    const reviewed = fields(c);
    const now = renewed(c, 2),
      stock = renewedStock(now, 2);
    f.api.context.mockResolvedValue(now);
    f.api.stock.mockResolvedValue(stock);
    f.api.command.mockImplementation(async (_, kind, b) => reserveOutcome(now, b as T.B2Reserve));
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(c.valid_until) + 60000);
    try {
      const ok = await f.m.command('reserve', reviewed);
      expect(f.m.error()).toBe('');
      expect(ok).toBe(true);
    } finally {
      later.mockRestore();
    }
    expect(f.api.command).toHaveBeenCalledTimes(1);
    const sent = f.api.command.mock.calls[0][2] as T.B2Reserve;
    expect(sent.expected_binding).toBe(now.binding);
    expect(sent.selection_binding).toBe(stock.items[0].selection_binding);
    expect(sent.source).toBe(reviewed.source);
    expect(f.m.error()).toBe('');
    expect(f.m.pending()).toBeNull();
    expect(f.m.context()?.current_claim.state).toBe('reserved');
  });
  it('sends a QR-linked release again with a new command and the same reference, only on the no-commit proof', async () => {
    const c = physicalFixture('reserved'),
      f = fixture(c),
      reference = 'MLG-RD1.00000000-0000-4000-8000-000000000099';
    await f.m.initialize(actor.person_id, c.intake.id);
    f.api.context.mockResolvedValueOnce(renewed(c, 2)).mockResolvedValueOnce(renewed(c, 3));
    f.api.command
      .mockImplementationOnce(async (_, kind, b) => {
        throw await proofOf(c, kind, b);
      })
      .mockImplementationOnce(async () => {
        throw new ApiError(502, 'UNCONFIRMED', 'Unconfirmed');
      });
    expect(await f.m.command('release', release(c, reference))).toBe(false);
    expect(f.api.command).toHaveBeenCalledTimes(2);
    const [first, second] = f.api.command.mock.calls.map((call) => call[2] as PhysicalFields<'release'> & { client_uuid: string });
    expect(first.client_uuid).not.toBe(second.client_uuid);
    expect(second.expected_binding).toBe('SYNTHETIC physical binding 3');
    expect(second.distribution_reference).toEqual({ reference, reference_version: 1 });
    // The second outcome is unknown: it stays pending, and nothing sends a third release.
    expect(f.m.pending()?.uuid).toBe(second.client_uuid);
    expect(await f.m.command('release', release(c, reference))).toBe(false);
    expect(f.api.command).toHaveBeenCalledTimes(2);
  });
  it('does not retry without end: a fourth renewal in flight is shown and nothing stays pending', async () => {
    const c = physicalFixture('released'),
      f = fixture(c);
    await f.m.initialize(actor.person_id, c.intake.id);
    f.api.context.mockResolvedValue(renewed(c, 2));
    f.api.command.mockImplementation(async (_, kind, b) => {
      throw await proofOf(c, kind, b);
    });
    const b: PhysicalFields<'deliver'> = {
      expected_intake_version: c.intake.version,
      expected_operation_version: c.operation.version,
      expected_claim_id: c.current_claim.id,
      expected_claim_version: c.current_claim.version,
      expected_physical_version: c.physical.version,
      expected_decision_id: c.approved.decision.id,
      expected_decision_version: c.approved.decision.version,
      expected_binding: c.binding,
      expected_release: { id: c.release!.id, version: c.release!.version },
      unit: c.approved.unit,
      quantity: c.release!.quantity,
      physical_confirmed: true,
      occurred_at: new Date(Date.now() - 1000).toISOString(),
      source: 'Synthetic delivery',
    };
    expect(await f.m.command('deliver', b)).toBe(false);
    expect(f.api.command).toHaveBeenCalledTimes(4);
    expect(f.m.pending()).toBeNull();
    expect(f.m.conflict()).toBe(true);
  });
  it('sends nothing when the release was already recorded, so a scanned QR cannot release twice', async () => {
    const c = physicalFixture('reserved'),
      done = physicalFixture('released'),
      f = fixture(c);
    await f.m.initialize(actor.person_id, c.intake.id);
    f.api.context.mockResolvedValue(done);
    expect(await f.m.command('release', release(c, 'MLG-RD1.00000000-0000-4000-8000-000000000099'))).toBe(false);
    expect(f.api.command).not.toHaveBeenCalled();
    expect(f.m.context()?.release).not.toBeNull();
    expect(f.m.error()).toContain('Nothing was sent. Changed since you reviewed it:');
    expect(f.m.error()).toContain('the physical records');
    expect(f.m.pending()).toBeNull();
  });
  it('sends nothing and names the batch when the chosen batch became a different one', async () => {
    const c = physicalFixture(),
      f = fixture(c);
    await f.m.initialize(actor.person_id, c.intake.id);
    await f.m.loadStock();
    const reviewed = fields(c),
      moved = renewedStock(c, 2);
    // A1 (25 Dec 2026): its version and free amount alone stop nothing (relief-physical-desks.spec.ts); its expiry does.
    moved.items[0].lot_version++;
    moved.items[0].expiry_kind = 'known';
    moved.items[0].expires_on = '2099-01-31';
    f.api.stock.mockResolvedValue(moved);
    expect(await f.m.command('reserve', reviewed)).toBe(false);
    expect(f.api.command).not.toHaveBeenCalled();
    expect(f.m.error()).toBe(
      'Nothing was sent. Changed since you reviewed it: the selected stock batch. Your entries are kept; review the current records, then record again.',
    );
    expect(f.m.options()?.items[0].lot_version).toBe(moved.items[0].lot_version);
  });
  it('cancels, or frees an ended hold, with the batch number just read when another desk moved the batch (A1)', async () => {
    for (const mode of ['reserved', 'due'] as const) {
      const c = physicalFixture(mode),
        f = fixture(c);
      await f.m.initialize(actor.person_id, c.intake.id);
      const moved = renewed(c, 2);
      moved.reservation!.lot.lot_version += 2;
      f.api.context.mockResolvedValue(moved);
      f.api.command.mockRejectedValue(new ApiError(502, 'UNCONFIRMED', 'Unconfirmed'));
      const { unit: _unit, quantity: _quantity, physical_confirmed: _seen, occurred_at: _at, source, ...base } = release(c);
      if (mode === 'reserved')
        await f.m.command('cancel', { ...base, reason: 'SYNTHETIC reason', citizen_reason: 'SYNTHETIC safe reason' });
      else await f.m.command('expire', { ...base, source });
      expect(f.api.command).toHaveBeenCalledTimes(1);
      expect((f.api.command.mock.calls[0][2] as T.B2Cancel).expected_lot_version).toBe(c.reservation!.lot.lot_version + 2);
    }
  });
  it('treats a renewed binding, validity window or read time as no change', () => {
    const c = physicalFixture('reserved');
    expect(physicalBasisChanges(c, renewed(c, 4))).toEqual([]);
    const other = renewed(c, 4);
    other.physical.version++;
    expect(physicalBasisChanges(c, other)).toEqual(['the physical records']);
  });
  it('treats the batch moved by another desk as no change, and stock taken off Free to give as one until the release (A1)', () => {
    const moved = (mode: 'reserved' | 'released', quarantined = '0.000') => {
      const c = renewed(physicalFixture(mode), 5),
        lot = c.reservation!.lot;
      lot.lot_version += 2;
      lot.balance = { on_hand: '3.000', reserved: '1.000', quarantined, available: '2.000' };
      return c;
    };
    expect(physicalBasisChanges(physicalFixture('reserved'), moved('reserved'))).toEqual([]);
    expect(physicalBasisChanges(physicalFixture('released'), moved('released'))).toEqual([]);
    expect(physicalBasisChanges(physicalFixture('reserved'), moved('reserved', '1.000'))).toEqual(['the physical records']);
    expect(physicalBasisChanges(physicalFixture('released'), moved('released', '1.000'))).toEqual([]);
    const other = moved('reserved');
    other.reservation!.lot.expires_on = '2099-01-31';
    expect(physicalBasisChanges(physicalFixture('reserved'), other)).toEqual(['the physical records']);
  });
});

describe('Improvements (14 Dec 2026): Hand over now at the counter', () => {
  const counter = (mode: Parameters<typeof physicalFixture>[0] = 'approved') => {
    const c = physicalFixture(mode);
    c.approved.policy.actors.separate_issuer_receiver = false;
    return c;
  };
  const at = (c: T.B2Context) => ({
    source: 'SYNTHETIC counter logbook page 4',
    recipient: { member_id: c.recipients[0].member_id, identity_fingerprint: c.recipients[0].identity_fingerprint },
  });

  it('is offered only for a family at the counter, before any step, where the program allows it', () => {
    expect(handOverBlockers(counter())).toEqual([]);
    expect(handOverBlockers(physicalFixture())).toEqual([
      'This program needs a different staff member to record the receipt, so use the steps below.',
    ]);
    expect(handOverBlockers(counter('reserved'))).toContain('A hand-out step is already saved.');
    const delivery = counter();
    delivery.approved.policy.delivery.distinct_record_required = true;
    expect(handOverBlockers(delivery)).toEqual(['This program needs a separate delivery record, so use the steps below.']);
    const closed = counter();
    closed.capabilities.reserve.allowed = false;
    expect(handOverBlockers(closed)).toEqual(['Holding stock is not open to you for this request.']);
  });

  it('stops before anything is held when this person can’t release it too, and says who can (25 Dec 2026)', async () => {
    const mine = counter();
    mine.manual_decision.actor = clone(mine.actor);
    expect(handOverBlockers(mine)).toEqual([
      'You approved this relief, and this program needs a different person to hand it out. Ask another staff member to open this request and press Hand over now.',
    ]);
    const { m } = fixture(mine);
    await m.initialize(actor.person_id, mine.intake.id);
    expect(m.error()).toBe('');
    const command = vi.spyOn(m, 'command');
    expect(await m.handOver(fields(mine), at(mine))).toEqual({ saved: [], stopped: 'reserve' });
    expect(command).not.toHaveBeenCalled();
    // A program that lets the approver hand it out stops nobody.
    mine.approved.policy.actors.separate_approver_issuer = false;
    expect(handOverBlockers(mine)).toEqual([]);
    // Someone who may approve relief, but not give it out.
    const office = counter(),
      closed = { allowed: false, reasons: [{ code: 'MISSING_ACTION', detail: 'SYNTHETIC' }] };
    office.capabilities.release = closed;
    expect(handOverBlockers(office)).toEqual([
      'Handing out needs the Release relief permission. Ask a colleague who has it, or the Super Admin.',
    ]);
    office.capabilities.receive = closed;
    expect(handOverBlockers(office)).toEqual([
      'Handing out needs the Release relief and Receive relief permissions. Ask a colleague who has them, or the Super Admin.',
    ]);
  });

  it('saves reserve, release and the full receipt in order, each from the record the step before it saved', async () => {
    const c = counter(),
      { m } = fixture(c),
      next = { reserve: counter('reserved'), release: counter('released'), receive: counter('received') };
    await m.initialize(actor.person_id, c.intake.id);
    const sent: [string, Record<string, unknown>][] = [];
    const lockedDuring: boolean[] = [];
    vi.spyOn(m, 'command').mockImplementation(async (kind, f) => {
      sent.push([kind, f as unknown as Record<string, unknown>]);
      lockedDuring.push(m.handingOver());
      m.context.set(clone(next[kind as keyof typeof next]));
      return true;
    });
    const reference = { reference: 'MLG-RLF-SYNTH', reference_version: 1 };
    const result = await m.handOver(fields(c), { ...at(c), reference });
    expect(result).toEqual({ saved: ['reserve', 'release', 'receive'], stopped: null });
    expect(sent.map(([k]) => k)).toEqual(['reserve', 'release', 'receive']);
    // Each step lets go of the hand-over lock while it is sent (command keeps busy itself).
    expect(lockedDuring).toEqual([false, false, false]);
    const reserved = next.reserve.reservation!,
      released = next.release.release!;
    const release = sent[1][1],
      receive = sent[2][1];
    expect(release['expected_reservation']).toEqual({ id: reserved.id, version: reserved.version });
    expect(release['expected_physical_version']).toBe(next.reserve.physical.version);
    expect(release['quantity']).toBe(reserved.quantity);
    expect(release['physical_confirmed']).toBe(true);
    // Local demo (14 Dec 2026): the server refuses a release timed before its reservation, in the future, or with
    // milliseconds. Each step takes the server's time from the step before it, to the whole second.
    const second = (t: string) => new Date(Math.floor(Date.parse(t) / 1000) * 1000).toISOString();
    expect(release['occurred_at']).toBe(second(next.reserve.server_time));
    expect(receive['occurred_at']).toBe(second(next.release.server_time));
    expect(release['distribution_reference']).toEqual(reference);
    expect(receive['expected_release']).toEqual({ id: released.id, version: released.version });
    expect(receive['recipient']).toEqual(at(c).recipient);
    expect([
      receive['issued_quantity'],
      receive['usable_received_quantity'],
      receive['damaged_received_quantity'],
      receive['missing_quantity'],
    ]).toEqual([released.quantity, released.quantity, '0', '0']);
    expect(receive['distribution_reference']).toEqual(reference);
    expect(m.handingOver()).toBe(false);
  });

  it('stops at the first step that is not saved and says what was saved', async () => {
    const c = counter(),
      { m } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    const kinds: string[] = [];
    vi.spyOn(m, 'command').mockImplementation(async (kind) => {
      kinds.push(kind);
      if (kind === 'release') {
        m.error.set('The program may need a different staff member to release it.');
        return false;
      }
      m.context.set(clone(counter('reserved')));
      return true;
    });
    const result = await m.handOver(fields(c), at(c));
    expect(result).toEqual({ saved: ['reserve'], stopped: 'release' });
    expect(kinds).toEqual(['reserve', 'release']);
    expect(m.error()).toBe(
      'Hand over stopped. Saved: stock held. Not saved: released from the warehouse. The program may need a different staff member to release it. Carry on with the steps below; what is saved stays saved.',
    );
    expect(m.handingOver()).toBe(false);
  });

  it('sends nothing where the program needs the separate steps', async () => {
    const c = physicalFixture(),
      { m } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    const command = vi.spyOn(m, 'command');
    expect(await m.handOver(fields(c), at(c))).toEqual({ saved: [], stopped: 'reserve' });
    expect(command).not.toHaveBeenCalled();
  });
});
