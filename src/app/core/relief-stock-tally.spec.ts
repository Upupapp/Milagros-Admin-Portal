import { vi } from 'vitest';
import type { LedgerEntry, StockLot, WarehouseSummary } from './relief-stock-api';
import type { StockQuery } from './relief-stock-table';
import {
  TallyBook,
  countRow,
  countText,
  groupExpiry,
  groupStatus,
  heldLine,
  itemStock,
  LedgerTooLong,
  matchesTally,
  movedSince,
  readLedger,
  readLedgerFrom,
  stockEvents,
  tallyAddsUp,
  tallyLines,
  tallyOf,
  tallyRows,
  warehousesHolding,
  type ItemRow,
} from './relief-stock-tally';
import { until } from '../../testing/until';

const wh = (id: string, name: string, extra: Partial<WarehouseSummary> = {}): WarehouseSummary => ({
  id,
  version: 1,
  office_id: 'o',
  name,
  barangay_id: 'b-' + id,
  ...extra,
});
const north = wh('w1', 'North warehouse'),
  south = wh('w2', 'South warehouse'),
  annex = wh('w3', 'Annex');
function lot(
  id: string,
  w: WarehouseSummary,
  item: string,
  balance: Partial<StockLot['balance']> = {},
  extra: Partial<StockLot> = {},
): StockLot {
  return {
    lot_id: id,
    lot_version: 1,
    warehouse: w,
    item: { id: 'i-' + item, version: 1, office_id: 'o', name: item, unit_code: 'pack', precision: 0, active: true },
    lot_code: 'B-' + id,
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    expiry_kind: 'not_applicable',
    expires_on: null,
    opening: { state: 'declared', declaration: {} as never },
    balance: { on_hand: '10', reserved: '0', quarantined: '0', available: '10', low_stock: false, ...balance },
    receive: { allowed: true, reasons: [] },
    server_time: '2026-12-22T00:00:00Z',
    ...extra,
  };
}
let seq = 0;
/** One stock record entry: what on hand was before and after it. */
function entry(
  kind: LedgerEntry['kind'],
  lotId: string,
  before: string | null,
  after: string,
  extra: Partial<LedgerEntry> = {},
): LedgerEntry {
  seq++;
  const at = new Date(Date.UTC(2026, 11, 22) + seq * 60_000).toISOString();
  return {
    command_uuid: 'c' + seq,
    kind,
    movement_id: 'm' + seq,
    lot_id: lotId,
    warehouse_id: 'w1',
    item_id: 'i-Food pack',
    actor_user_id: 'u',
    acting_person_id: 'p',
    quantity: '0',
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    lot_before_version: seq,
    lot_after_version: seq + 1,
    before: { on_hand: before, reserved: '0', quarantined: '0' },
    after: { on_hand: after, reserved: '0', quarantined: '0' },
    occurred_at: at,
    recorded_at: at,
    source: 'Sample source',
    reason: '',
    provider: null,
    ...extra,
  };
}
/**
 * A batch like FFP-2026-12-A at the Municipal Relief Warehouse on staging: a starting count and a delivery, hand-outs,
 * two moves and two count corrections. 300 in − 80 handed out + 4 moved in − 10 moved out − 2 by count = 212.
 */
const record = () => [
  entry('stock_opening', 'a', null, '100'),
  entry('stock_receive', 'a', '100', '300', { provider: 'DSWD Field Office V', reference: 'DR-1042' }),
  entry('stock_reserve', 'a', '300', '300'),
  entry('stock_release', 'a', '300', '260', { source: 'Hand-out to a family, Regular relief' }),
  entry('stock_transfer_out', 'a', '260', '250', { counterpart_warehouse_id: 'w2', source: 'Transfer to South warehouse' }),
  entry('stock_adjustment', 'a', '250', '247', { reason: 'Three packs torn' }),
  entry('stock_release', 'a', '247', '207'),
  entry('stock_transfer_in', 'a', '207', '211', { counterpart_warehouse_id: 'w9', source: 'Transfer from Old store' }),
  entry('stock_adjustment', 'a', '211', '212', { reason: 'Recount' }),
];
const all: StockQuery = { q: '', warehouse: '', status: 'all' };

describe('Inventory as a plain stock tally: the rows (Ella, 22 Dec 2026)', () => {
  it('sums each item’s batches in each warehouse into one row, by item then warehouse, and a Nothing here yet row last', () => {
    const rows = tallyRows(
      [north, south, annex],
      [
        lot('a', north, 'Rice', { on_hand: '7', available: '7', reserved: '0' }),
        lot('b', north, 'Rice', { on_hand: '13', available: '8', reserved: '5' }),
        lot('c', south, 'Rice'),
        lot('d', north, 'Canned goods'),
      ],
    );
    expect(rows.map((r) => (r.kind === 'item' ? r.item.name + ' @ ' + r.warehouse.name : 'nothing @ ' + r.warehouse.name))).toEqual([
      'Canned goods @ North warehouse',
      'Rice @ North warehouse',
      'Rice @ South warehouse',
      'nothing @ Annex',
    ]);
    const rice = rows[1] as ItemRow;
    expect(rice.lots.map((l) => l.lot_id)).toEqual(['a', 'b']);
    expect(rice.inStock).toBe(20n);
    expect(rice.held).toBe(5n);
    expect(heldLine(rice)).toBe('5 held for hand-out');
    expect(heldLine(rows[0] as ItemRow)).toBe('');
  });

  it('keeps a batch counted in another unit on its own row, and shows a removed warehouse only while it holds stock', () => {
    const old = wh('w4', 'Old store', { active: false }),
      gone = wh('w5', 'Gone store', { active: false });
    const kg = lot('k', north, 'Rice', {}, { unit: { unit_code: 'kg', precision: 2, item_version: 2 } });
    const rows = tallyRows(
      [north, old, gone],
      [lot('a', north, 'Rice'), kg, lot('o', old, 'Rice'), lot('g', gone, 'Rice', { on_hand: '0', available: '0' })],
    );
    expect(rows.map((r) => r.key)).toEqual(['i-Rice|w1|kg|2', 'i-Rice|w1|pack|0', 'i-Rice|w4|pack|0']);
    expect(warehousesHolding(rows)).toBe(1);
  });

  it('gives a row one status: Not counted, Expired, Out, Low or In stock', () => {
    const now = Date.parse('2026-12-22T04:00:00Z');
    const uncounted = lot('u', north, 'Rice', { on_hand: null, available: null }, { opening: { state: 'unknown', declaration: null } });
    expect(groupStatus([uncounted], now)).toBe('uncounted');
    const stale = lot('e', north, 'Rice', {}, { expiry_kind: 'known', expires_on: '2026-12-01' });
    expect(groupStatus([lot('a', north, 'Rice'), stale], now)).toBe('expired');
    // An empty expired batch does not make the row Expired.
    expect(groupStatus([{ ...stale, balance: { ...stale.balance, on_hand: '0', available: '0' } }, lot('a', north, 'Rice')], now)).toBe(
      'available',
    );
    expect(groupStatus([lot('a', north, 'Rice', { available: '0', reserved: '10' }), uncounted], now)).toBe('out');
    expect(groupStatus([lot('a', north, 'Rice', { low_stock: true }), lot('b', north, 'Rice', { low_stock: true })], now)).toBe('low');
    // One batch above its low level is enough for In stock; an empty batch flagged low does not count.
    expect(groupStatus([lot('a', north, 'Rice', { low_stock: true }), lot('b', north, 'Rice')], now)).toBe('available');
    expect(groupStatus([lot('a', north, 'Rice', { available: '0', on_hand: '0', low_stock: true }), lot('b', north, 'Rice')], now)).toBe(
      'available',
    );
  });

  it('says the earliest known expiry among the batches that hold stock, or what is known', () => {
    const on = (id: string, date: string | null, kind: StockLot['expiry_kind'] = 'known', on_hand = '10') =>
      lot(id, north, 'Rice', { on_hand }, { expiry_kind: kind, expires_on: date });
    expect(groupExpiry([on('a', '2027-05-01'), on('b', '2027-03-31'), on('c', '2027-01-01', 'known', '0')])).toBe('31 Mar 2027');
    expect(groupExpiry([on('a', null, 'unknown'), on('b', null, 'not_applicable')])).toBe('Not known');
    expect(groupExpiry([on('a', null, 'not_applicable')])).toBe('No expiry');
    expect(groupExpiry([on('a', '2027-01-01', 'known', '0')])).toBe('—');
  });

  it('sums one item over its warehouses for its card on Items, each warehouse with its own amount and status (28 Dec 2026)', () => {
    const kg = { unit: { unit_code: 'kg', precision: 1, item_version: 1 } };
    const rows = tallyRows(
      [north, south, annex],
      [
        lot('a', north, 'Food pack', { on_hand: '1200', reserved: '5' }),
        lot('b', south, 'Food pack', { on_hand: '1', available: '1', low_stock: true }),
        lot('c', annex, 'Rice', { on_hand: '10' }),
        lot('d', annex, 'Rice', { on_hand: '2.5' }, kg),
        lot('e', annex, 'Soap', { on_hand: null, available: null }, { opening: { state: 'unknown', declaration: null } }),
      ],
    );
    expect(itemStock(rows, 'i-Food pack')).toEqual({
      total: '1,201 packs',
      places: [
        expect.objectContaining({
          id: 'w1',
          name: 'North warehouse',
          amount: '1,200 packs',
          held: '5 held for hand-out',
          status: 'available',
        }),
        expect.objectContaining({ id: 'w2', name: 'South warehouse', amount: '1 pack', held: '', status: 'low' }),
      ],
    });
    // Two units are never added up into one figure.
    expect(itemStock(rows, 'i-Rice')!.total.split(', ').sort()).toEqual(['10 packs', '2.5 kg']);
    expect(itemStock(rows, 'i-Soap')).toMatchObject({ total: 'Not counted yet', places: [{ amount: '', status: 'uncounted' }] });
    expect(itemStock(rows, 'i-Blanket')).toBeNull();
  });

  it('filters by search (item, warehouse or barangay), warehouse and status; a status hides Nothing here yet', () => {
    const now = Date.parse('2026-12-22T04:00:00Z');
    const rows = tallyRows([north, south, annex], [lot('a', south, 'Rice'), lot('b', north, 'Water', { low_stock: true })], now);
    const keep = (f: Partial<StockQuery>, names: (id: string) => string = () => '') =>
      rows.filter((r) => matchesTally(r, { ...all, ...f }, names)).map((r) => r.key);
    expect(keep({ q: 'water' })).toEqual(['i-Water|w1|pack|0']);
    expect(keep({ q: 'south' })).toEqual(['i-Rice|w2|pack|0']);
    expect(keep({ q: 'tawad' }, (id) => (id === 'b-w2' ? 'Brgy. Tawad' : ''))).toEqual(['i-Rice|w2|pack|0']);
    expect(keep({ warehouse: 'w3' })).toEqual(['empty:w3']);
    expect(keep({ status: 'low' })).toEqual(['i-Water|w1|pack|0']);
    expect(keep({ status: 'out' })).toEqual([]);
  });
});

describe('Inventory as a plain stock tally: the maths (Ella, 22 Dec 2026)', () => {
  it('counts deliveries and starting counts as Received and hand-outs as Handed out; moves and corrections make it add up', () => {
    const t = tallyOf(record(), new Set(['a']), 0)!;
    expect(t).toEqual({ received: 300n, handedOut: 80n, movedIn: 4n, movedOut: 10n, corrected: -2n, undone: 0 });
    expect(tallyAddsUp(t, 212n)).toBe(true);
    expect(tallyAddsUp(t, 208n)).toBe(false);
    expect(tallyLines(t, 0)).toEqual(['4 moved in', '10 moved out', '2 fewer after a count']);
    expect(tallyLines({ received: 5n, handedOut: 0n, movedIn: 0n, movedOut: 0n, corrected: 3n, undone: 0 }, 0)).toEqual([
      '3 more after a count',
    ]);
    // With no move and no correction Received − Handed out is In stock already: no line.
    expect(tallyLines({ received: 5n, handedOut: 2n, movedIn: 0n, movedOut: 0n, corrected: 0n, undone: 0 }, 0)).toEqual([]);
  });

  it('counts only the row’s batches, once each, and a moved-in batch that opened empty', () => {
    const entries = [
      ...record(),
      entry('stock_opening', 'b', null, '0', { source: 'Transfer from Old store' }),
      entry('stock_transfer_in', 'b', '0', '5'),
      entry('stock_receive', 'other', '0', '999'),
    ];
    const t = tallyOf([...entries, entries[1]!], new Set(['a', 'b']), 0)!;
    expect(t.received).toBe(300n);
    expect(t.movedIn).toBe(9n);
    expect(tallyAddsUp(t, 217n)).toBe(true);
  });

  it('gives no figure for an entry it cannot read exactly, or a kind that changes on hand it does not know', () => {
    expect(tallyOf([entry('stock_receive', 'a', '0', 'ten')], new Set(['a']), 0)).toBeNull();
    expect(tallyOf([entry('stock_mystery' as never, 'a', '0', '4')], new Set(['a']), 0)).toBeNull();
    // A kind that does not change on hand (the server's keep-back) is simply left out.
    expect(tallyOf([entry('stock_quarantine', 'a', '4', '4')], new Set(['a']), 0)).toEqual({
      received: 0n,
      handedOut: 0n,
      movedIn: 0n,
      movedOut: 0n,
      corrected: 0n,
      undone: 0,
    });
  });

  it('leaves out a delivery typed wrong and taken back by a count the same day, and says so (22 Dec 2026)', () => {
    const typo = [
      entry('stock_opening', 'a', null, '100'),
      entry('stock_receive', 'a', '100', '99999999999999999'),
      entry('stock_adjustment', 'a', '99999999999999999', '100', { reason: 'Wrong amount typed' }),
      entry('stock_release', 'a', '100', '92'),
    ];
    const t = tallyOf(typo, new Set(['a']), 0)!;
    expect(t).toEqual({ received: 100n, handedOut: 8n, movedIn: 0n, movedOut: 0n, corrected: 0n, undone: 1 });
    expect(tallyAddsUp(t, 92n)).toBe(true);
    expect(tallyLines(t, 0)).toEqual(['1 wrong delivery undone']);
    // A smaller count is a real correction, not a typing mistake; so is one on another day or in another batch.
    const partial = [entry('stock_receive', 'a', '0', '50'), entry('stock_adjustment', 'a', '50', '10')];
    expect(tallyOf(partial, new Set(['a']), 0)).toMatchObject({ received: 50n, corrected: -40n, undone: 0 });
    const later = [
      entry('stock_receive', 'a', '0', '50'),
      entry('stock_adjustment', 'a', '50', '0', { recorded_at: '2026-12-23T03:00:00.000Z' }),
    ];
    expect(tallyOf(later, new Set(['a']), 0)).toMatchObject({ received: 50n, corrected: -50n, undone: 0 });
    const elsewhere = [entry('stock_receive', 'a', '0', '50'), entry('stock_adjustment', 'b', '60', '10')];
    expect(tallyOf(elsewhere, new Set(['a', 'b']), 0)).toMatchObject({ received: 50n, corrected: -50n, undone: 0 });
  });

  it('writes amounts with thousands and exact decimals', () => {
    expect(countText(1250000n, 0)).toBe('1,250,000');
    expect(countText(250n, 2)).toBe('2.5');
    expect(countText(-300n, 0)).toBe('−300');
  });

  it('lists what came in and went out, newest first, naming the other warehouse and leaving out holds', () => {
    const events = stockEvents(record(), new Set(['a']), 0, (id) => (id === 'w2' ? 'South warehouse' : ''));
    expect(events.map((e) => [e.what, e.change])).toEqual([
      ['Count corrected', '+1'],
      ['Moved in from another warehouse', '+4'],
      ['Handed out', '−40'],
      ['Count corrected', '−3'],
      ['Moved to South warehouse', '−10'],
      ['Handed out', '−40'],
      ['Delivery received', '+200'],
      ['Starting count', '+100'],
    ]);
    expect(events.find((e) => e.what === 'Delivery received')!.detail).toBe('From DSWD Field Office V · Ref. DR-1042');
    expect(events.find((e) => e.what.startsWith('Moved in'))!.detail).toBe('Transfer from Old store');
    expect(events.at(-3)!.detail).toBe('Hand-out to a family, Regular relief');
    expect(events[0]!.detail).toBe('Recount');
  });
});

describe('Inventory as a plain stock tally: reading the stock record', () => {
  const row = (key: string, inStock: bigint, lots = ['a']): ItemRow =>
    ({
      kind: 'item',
      key,
      item: { id: 'i-' + key, name: key },
      warehouse: north,
      lots: lots.map((id) => ({ lot_id: id })),
      unit: 'pack',
      precision: 0,
      status: 'available',
      inStock,
      held: 0n,
      expires: 'No expiry',
    }) as never;

  it('reads every page of the record, and refuses one too long to count', async () => {
    const ledger = vi.fn(async (_i: string, _w: string, _l?: string, cursor?: string) => ({
      items: [entry('stock_receive', 'a', String(Number(cursor ?? 0)), String(Number(cursor ?? 0) + 1))],
      next_cursor: Number(cursor ?? 0) < 2 ? String(Number(cursor ?? 0) + 1) : null,
      server_time: '',
    }));
    expect(await readLedger({ ledger }, 'i1', 'w1')).toHaveLength(3);
    expect(ledger.mock.calls[0]!.slice(0, 4)).toEqual(['i1', 'w1', undefined, undefined]);
    const endless = vi.fn(async () => ({ items: [], next_cursor: 'more', server_time: '' }));
    await expect(readLedger({ ledger: endless }, 'i1', 'w1')).rejects.toBeInstanceOf(LedgerTooLong);
    expect(endless).toHaveBeenCalledTimes(40);
    // A page that shows the record keeps what was read, and reads on from there.
    expect((await readLedgerFrom({ ledger: endless }, 'i1', 'w1', 'a')).next).toBe('more');
    ledger.mockClear();
    expect(await readLedgerFrom({ ledger }, 'i1', 'w1', 'a', '1')).toMatchObject({ entries: [{}, {}], next: null });
    expect(ledger.mock.calls.map((c) => c.slice(2, 4))).toEqual([
      ['a', '1'],
      ['a', '2'],
    ]);
  });

  it('what went out and came in after a count goes by when it happened, not by when it was saved (25 Dec 2026)', () => {
    const on = (time: string, saved = time) => ({
      occurred_at: '2026-12-25T' + time + ':00Z',
      recorded_at: '2026-12-25T' + saved + ':05Z',
    });
    const now = (on_hand: string) => lot('a', north, 'Food pack', { on_hand, available: on_hand }),
      nine = '2026-12-25T09:00:00Z';
    const morning = [
      entry('stock_opening', 'a', null, '201', on('08:00')),
      entry('stock_reserve', 'a', '201', '201', on('09:10')),
      entry('stock_release', 'a', '201', '196', on('09:11')),
      // Given on paper at 8:30 and typed at 9:20: the count at 9:00 did not find it on the shelf either.
      entry('stock_release', 'a', '196', '195', on('08:30', '09:20')),
      entry('stock_transfer_out', 'a', '195', '185', on('09:30')),
      entry('stock_receive', 'a', '185', '285', on('09:40')),
      entry('stock_release', 'b', '50', '40', on('09:41')),
    ];
    expect(movedSince(morning, now('285'), nine)).toEqual({ out: 15n, came: 100n, counted: '' });
    expect(movedSince(morning, now('285'), '2026-12-25T09:45:00Z')).toEqual({ out: 0n, came: 0n, counted: '' });
    // A count's time is a whole minute: what left within that minute is taken as before it.
    expect(movedSince(morning, now('285'), '2026-12-25T09:11:00Z')).toEqual({ out: 10n, came: 100n, counted: '' });
    // Read a moment later, the batch holds 283: two more left while its history was being read.
    expect(movedSince(morning, now('283'), nine)).toEqual({ out: 17n, came: 100n, counted: '' });
    expect(movedSince([...morning].reverse(), now('283'), nine)).toEqual({ out: 17n, came: 100n, counted: '' });
    // The same count typed wrong, and corrected, is not a newer one; a count made at 9:50 is.
    const slip = entry('stock_adjustment', 'a', '285', '20', on('09:00', '09:45'));
    expect(movedSince([...morning, slip], now('20'), nine)).toEqual({ out: 15n, came: 100n, counted: '' });
    const newer = entry('stock_adjustment', 'a', '20', '283', on('09:50'));
    expect(movedSince([...morning, slip, newer], now('283'), nine)!.counted).toBe('2026-12-25T09:50:00Z');
    expect(movedSince([entry('stock_release', 'a', 'x', '1', on('09:10'))], now('1'), nine)).toBeNull();
  });

  it('reads a record that does not add up once more, then gives up rather than show a wrong figure', async () => {
    const ledger = vi.fn().mockResolvedValue({ items: record(), next_cursor: null, server_time: '' });
    expect(await countRow({ ledger }, row('food', 212n))).toMatchObject({ received: 300n });
    expect(ledger).toHaveBeenCalledTimes(1);
    expect(await countRow({ ledger }, row('food', 208n))).toBe('changed');
    expect(ledger).toHaveBeenCalledTimes(3);
  });

  it('counts the rows asked for a few at a time, once each, until cleared', async () => {
    let open = 0,
      most = 0;
    const ledger = vi.fn(async () => {
      open++;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return { items: [entry('stock_receive', 'a', '0', '10')], next_cursor: null, server_time: '' };
    });
    const book = new TallyBook({ ledger }, 2);
    const rows = ['r1', 'r2', 'r3', 'r4', 'r5'].map((k) => row(k, 10n));
    book.want(rows);
    expect([...book.states().values()].every((s) => s.state === 'reading')).toBe(true);
    await until(() => [...book.states().values()].every((s) => s.state === 'done'));
    expect(most).toBe(2);
    expect(ledger).toHaveBeenCalledTimes(5);
    book.want(rows);
    expect(ledger).toHaveBeenCalledTimes(5);
    // A row not counted yet (no batch counted) needs no record.
    book.want([{ ...row('r6', 0n), inStock: null }]);
    expect(book.states().has('r6')).toBe(false);
    book.clear();
    expect(book.states().size).toBe(0);
  });

  it('marks a row that could not be read, and counts it again on Try again', async () => {
    const ledger = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ items: [entry('stock_receive', 'a', '0', '10')], next_cursor: null, server_time: '' });
    const book = new TallyBook({ ledger });
    const r = row('r1', 10n);
    book.want([r]);
    await until(() => book.states().get('r1')?.state === 'failed');
    expect(book.states().get('r1')).toEqual({ state: 'failed', changed: false });
    book.retry(r);
    await until(() => book.states().get('r1')?.state === 'done');
  });

  it('tells a record too long to count apart from one that could not be read (25 Dec 2026)', async () => {
    const book = new TallyBook({ ledger: vi.fn(async () => ({ items: [], next_cursor: 'more', server_time: '' })) });
    book.want([row('r1', 10n)]);
    await until(() => book.states().get('r1')?.state !== 'reading');
    expect(book.states().get('r1')).toEqual({ state: 'long' });
  });
});
