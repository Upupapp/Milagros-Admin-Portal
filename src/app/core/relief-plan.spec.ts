import { describe, expect, it } from 'vitest';
import { ApiError } from './api-client';
import {
  batchGiveable,
  fromSites,
  fromUnits,
  planError,
  planKey,
  planProblem,
  siteDays,
  siteKey,
  toSites,
  toUnits,
  type PlanLook,
  type PlanRow,
} from './relief-plan';
import type { StockLot } from './relief-stock-api';

const W_A = '00000000-0000-4000-8000-00000000000a',
  W_B = '00000000-0000-4000-8000-00000000000b',
  ITEM = '00000000-0000-4000-8000-0000000000f1',
  TAWAD = '00000000-0000-4000-8000-0000000000b1',
  BARA = '00000000-0000-4000-8000-0000000000b2';
const look: PlanLook = {
  barangays: [
    { id: TAWAD, name: 'Tawad' },
    { id: BARA, name: 'Bara' },
  ],
  warehouses: [
    { id: W_A, version: 1, office_id: 'o', name: 'Sample warehouse A', barangay_id: TAWAD },
    { id: W_B, version: 1, office_id: 'o', name: 'Sample warehouse B', barangay_id: BARA },
  ],
  items: [{ id: ITEM, version: 1, office_id: 'o', name: 'Family food pack', unit_code: 'pack', precision: 0, active: true }],
};
const row = (over: Partial<PlanRow> = {}): PlanRow => ({
  id: crypto.randomUUID(),
  barangay_id: TAWAD,
  warehouse_id: W_A,
  item_id: ITEM,
  planned_quantity: '100',
  from: '',
  to: '',
  ...over,
});
const lot = (over: Partial<StockLot> & { available?: string | null } = {}): StockLot =>
  ({
    lot_id: crypto.randomUUID(),
    lot_version: 1,
    warehouse: look.warehouses[0],
    item: look.items[0],
    lot_code: 'SAMPLE-1',
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    expiry_kind: 'known',
    expires_on: '2099-01-01',
    opening: { state: 'declared', declaration: {} },
    balance: {
      on_hand: '200',
      reserved: '0',
      quarantined: '0',
      available: over.available === undefined ? '200' : over.available,
      low_stock: false,
    },
    receive: { allowed: true, reasons: [] },
    server_time: new Date().toISOString(),
    ...over,
  }) as StockLot;

describe('relief plan (stage C, 21 Dec 2026)', () => {
  it('adds decimal quantities exactly', () => {
    expect(toUnits('12.5', 2)).toBe(1250n);
    expect(toUnits('3', 0)).toBe(3n);
    expect(toUnits('1.25', 1)).toBeNull();
    expect(toUnits('abc', 0)).toBeNull();
    expect(fromUnits(1250n, 2)).toBe('12.50');
    expect(fromUnits(-5n, 0)).toBe('-5');
  });

  it('counts only stock that can be given: counted, same unit, expiry known and not past, or not applicable', () => {
    const item = look.items[0];
    expect(batchGiveable(lot(), item)).toBe(200n);
    expect(batchGiveable(lot({ expiry_kind: 'not_applicable', expires_on: null }), item)).toBe(200n);
    expect(batchGiveable(lot({ opening: { state: 'unknown', declaration: null }, available: null }), item)).toBe(0n);
    expect(batchGiveable(lot({ expiry_kind: 'unknown', expires_on: null }), item)).toBe(0n);
    expect(batchGiveable(lot({ expires_on: '2020-01-01' }), item)).toBe(0n);
    expect(batchGiveable(lot({ unit: { unit_code: 'box', precision: 0, item_version: 1 } }), item)).toBe(0n);
  });

  it('says what is missing, row by row, in plain words', () => {
    const free = new Map([[planKey(W_A, ITEM), 200n]]);
    expect(planProblem([row({ barangay_id: '' })], free, look)).toBe('Row 1: choose the barangay.');
    expect(planProblem([row({ warehouse_id: '' })], free, look)).toBe('Tawad: choose the warehouse the goods come from.');
    // Remove warehouse (22 Dec 2026): a row still naming a removed warehouse (not in the list any more) is chosen again.
    expect(planProblem([row({ warehouse_id: '00000000-0000-4000-8000-0000000000f9' })], free, look)).toBe(
      'Tawad: choose the warehouse the goods come from.',
    );
    expect(planProblem([row({ item_id: '' })], free, look)).toBe('Tawad: choose what is handed out.');
    expect(planProblem([row({ planned_quantity: '0' })], free, look)).toBe(
      // Walkthrough (23 Dec 2026): the unit reads as a plural, "how many packs", not "how many pack".
      'Tawad: enter how many packs to hand out, more than zero, a whole number.',
    );
    expect(planProblem([row({ from: '2026-12-23', to: '2026-12-22' })], free, look)).toBe(
      'Tawad: the last hand-out day is before the first.',
    );
    expect(planProblem([row(), row()], free, look)).toBe('Tawad has Family food pack twice. Keep one row for it.');
    expect(planProblem([row()], null, look)).toBe('Reading the stock free to give…');
    expect(planProblem([], null, look)).toBe('');
  });

  it('26 Dec 2026: says that a row’s item is out of use, and what to do when its packs were handed out already', () => {
    const free = new Map([[planKey(W_A, ITEM), 200n]]),
      kit = row({ item_id: '00000000-0000-4000-8000-0000000000f9' });
    expect(planProblem([kit], null, look)).toBe('Reading the stock free to give…');
    expect(planProblem([kit], free, look)).toBe('Tawad: its item is out of use now. Choose another one, or remove the row.');
    expect(planProblem([kit], free, look, { out: new Map([[kit.id, 40n]]), held: new Map(), holds: new Map() })).toBe(
      'Tawad: its item is out of use now. Put it back in use in Inventory, then change the plan.',
    );
  });

  it('checks the total planned from each warehouse against what it can give (Typhoon Ada: A 200, B 50)', () => {
    const free = new Map([
      [planKey(W_A, ITEM), 200n],
      [planKey(W_B, ITEM), 50n],
    ]);
    expect(
      planProblem([row({ planned_quantity: '150' }), row({ barangay_id: BARA, warehouse_id: W_B, planned_quantity: '50' })], free, look),
    ).toBe('');
    expect(planProblem([row({ planned_quantity: '150' }), row({ barangay_id: BARA, planned_quantity: '60' })], free, look)).toBe(
      'Sample warehouse A has 200 packs of Family food pack free to give, and the plan asks for 210. Lower the quantities or choose another warehouse.',
    );
    expect(planProblem([row({ barangay_id: BARA, warehouse_id: W_B, planned_quantity: '51' })], free, look)).toContain(
      'Sample warehouse B has 50 pack',
    );
  });

  it('R6 (25 Dec 2026): on a running operation, packs that already left need no stock any more', () => {
    const free = new Map([[planKey(W_A, ITEM), 50n]]),
      done = row({ planned_quantity: '150' }),
      next = row({ barangay_id: BARA, planned_quantity: '50' });
    expect(planProblem([done, next], free, look)).toContain('the plan asks for 200');
    const out = (n: bigint) => ({ out: new Map([[done.id, n]]), held: new Map<string, bigint>(), holds: new Map<string, bigint>() });
    expect(planProblem([done, next], free, look, out(150n))).toBe('');
    expect(planProblem([done, { ...next, planned_quantity: '60' }], free, look, out(160n))).toContain(
      'has 50 packs of Family food pack free to give, and the plan still needs 60.',
    );
  });

  it('25 Dec 2026: on a running operation, packs on hold for a family are off the free stock already', () => {
    // 200 were there: 20 are on hold for Tawad's families, so 180 are free.
    const free = new Map([[planKey(W_A, ITEM), 180n]]),
      tawad = row({ planned_quantity: '150' }),
      bara = row({ barangay_id: BARA, planned_quantity: '50' }),
      held = { out: new Map<string, bigint>(), held: new Map([[siteKey(tawad), 20n]]), holds: new Map([[tawad.id, 20n]]) };
    expect(planProblem([tawad, bara], free, look)).toContain('the plan asks for 200');
    expect(planProblem([tawad, bara], free, look, held)).toBe('');
    expect(planProblem([tawad, { ...bara, planned_quantity: '51' }], free, look, held)).toContain('the plan still needs 181.');
    // The hold stays with the barangay, whichever row names it.
    expect(
      planProblem(
        [
          { ...tawad, barangay_id: BARA },
          { ...bara, barangay_id: TAWAD },
        ],
        free,
        look,
        held,
      ),
    ).toBe('');
    expect(planProblem([{ ...tawad, barangay_id: BARA, planned_quantity: '181' }], free, look, held)).toContain('still needs 181.');
  });

  it('25 Dec 2026: a saved row from a warehouse not assigned to this person is left as it is; a removed one is chosen again', () => {
    const free = new Map([[planKey(W_A, ITEM), 200n]]),
      theirs = row({ warehouse_id: '00000000-0000-4000-8000-0000000000f8', planned_quantity: '900' }),
      gone = row({ warehouse_id: '00000000-0000-4000-8000-0000000000f9' }),
      mine = row({ barangay_id: BARA }),
      known = { ...look, known: new Set([W_A, W_B, gone.warehouse_id]) };
    expect(planProblem([theirs, mine], free, known)).toBe('');
    expect(planProblem([theirs, mine], free, { ...known, items: [] })).toContain('Bara: its item is out of use now.');
    expect(planProblem([gone], free, known)).toBe('Tawad: choose the warehouse the goods come from.');
    // The server takes a barangay's item once, whichever warehouse gives it.
    expect(planProblem([theirs, row()], free, known)).toBe('Tawad has Family food pack twice. Keep one row for it.');
    expect(planProblem([theirs], free, { ...known, known: undefined })).toContain('choose the warehouse');
  });

  it('sends hand-out days as Manila day bounds and reads them back as the same days', () => {
    const [site] = toSites([row({ planned_quantity: ' 20 ', from: '2026-12-22', to: '2026-12-23' })]);
    expect(site).toMatchObject({ planned_quantity: '20', starts_at: '2026-12-21T16:00:00.000Z', ends_at: '2026-12-23T15:59:00.000Z' });
    expect(fromSites([site!])[0]).toMatchObject({ from: '2026-12-22', to: '2026-12-23' });
    expect(toSites([row()])[0]).toMatchObject({ starts_at: null, ends_at: null });
  });

  it('F3 (25 Dec 2026): says a barangay’s hand-out days in words, and nothing when none are set', () => {
    const says = (from: string, to: string) => siteDays(toSites([row({ from, to })])[0]!);
    expect(says('2026-12-28', '2026-12-30')).toBe('Hand out 28 Dec 2026 to 30 Dec 2026');
    expect(says('2026-12-28', '2026-12-28')).toBe('Hand out on 28 Dec 2026');
    expect(says('2026-12-28', '')).toBe('Hand out from 28 Dec 2026');
    expect(says('', '2026-12-30')).toBe('Hand out until 30 Dec 2026');
    expect(says('', '')).toBe('');
  });
  it('words the server plan codes with the warehouse and item names', () => {
    const short = new ApiError(409, 'RELIEF_SITE_SHORT', 'x', {
      warehouse_id: W_B,
      item_id: ITEM,
      planned: '60',
      giveable: '50',
      site_ids: [],
    });
    expect(planError(short, look)).toBe(
      'Sample warehouse B has only 50 packs of Family food pack free to give, and the plan asks for 60. Lower the quantities or choose another warehouse.',
    );
    expect(planError(new ApiError(422, 'RELIEF_SITE_WAREHOUSE', 'x', { reason: 'INACTIVE' }), look)).toBe(
      'A warehouse in the plan was removed. Choose another warehouse.',
    );
    expect(planError(new ApiError(409, 'RELIEF_OPERATION_NOT_DRAFT', 'x'), look)).toContain('already started');
    expect(planError(new ApiError(409, 'VERSION_CONFLICT', 'x'), look)).toBeNull();
    expect(planError(new Error('x'), look)).toBeNull();
  });
});
