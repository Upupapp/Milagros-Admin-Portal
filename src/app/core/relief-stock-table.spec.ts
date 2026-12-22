import { vi } from 'vitest';
import type { StockLot, WarehouseSummary } from './relief-stock-api';
import { readAllLots } from './relief-stock-api';
import {
  STOCK_FILTERS,
  StockBook,
  expiryText,
  heldNote,
  matchesStock,
  stockFilterOf,
  stockRows,
  unitText,
  type StockQuery,
} from './relief-stock-table';

const wh = (id: string, name: string, barangay = 'b-' + id): WarehouseSummary => ({
  id,
  version: 1,
  office_id: 'o',
  name,
  barangay_id: barangay,
});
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
const north = wh('w1', 'North warehouse'),
  south = wh('w2', 'South warehouse'),
  empty = wh('w3', 'Annex');
const all: StockQuery = { q: '', warehouse: '', status: 'all' };

describe('Inventory’s master table rows (Ella, 22 Dec 2026)', () => {
  const lots = [
    lot('a', south, 'Rice'),
    lot('b', north, 'Water', { low_stock: true, available: '2', on_hand: '2' }),
    lot('c', north, 'Canned goods'),
  ];
  const rows = stockRows([north, south, empty], lots);

  it('lists every batch of every warehouse, by warehouse then item, and one No stock yet row for a warehouse with none', () => {
    expect(rows.map((r) => (r.kind === 'lot' ? r.warehouse.name + ' / ' + r.lot.item.name : r.warehouse.name + ' / no stock'))).toEqual([
      'Annex / no stock',
      'North warehouse / Canned goods',
      'North warehouse / Water',
      'South warehouse / Rice',
    ]);
  });

  it('filters by search (item, batch, warehouse or barangay), warehouse and status; a status hides No stock yet', () => {
    const keep = (f: Partial<StockQuery>, names: (id: string) => string = () => '') =>
      rows.filter((r) => matchesStock(r, { ...all, ...f }, names)).map((r) => r.key);
    expect(keep({ q: 'water' })).toEqual(['b']);
    expect(keep({ q: 'b-c' })).toEqual(['c']);
    expect(keep({ q: 'north' })).toEqual(['c', 'b']);
    expect(keep({ q: 'tawad' }, (id) => (id === 'b-w2' ? 'Brgy. Tawad' : ''))).toEqual(['a']);
    expect(keep({ warehouse: 'w3' })).toEqual(['empty:w3']);
    expect(keep({ status: 'low' })).toEqual(['b']);
    expect(keep({ status: 'available' })).toEqual(['c', 'a']);
  });

  it('reads a Status filter from the address, the older level= too, and All for anything else', () => {
    expect(stockFilterOf('uncounted')).toBe('uncounted');
    // Ella, 22 Dec 2026: no Set aside filter; an old ?status=quarantined address shows everything.
    expect(stockFilterOf('quarantined')).toBe('all');
    expect(STOCK_FILTERS.map((f) => f.label)).toEqual(['All', 'In stock', 'Low', 'Out', 'Not counted', 'Expired']);
    expect(stockFilterOf('nonsense')).toBe('all');
    expect(stockFilterOf(null)).toBe('all');
  });

  it('notes what is held for families, and nothing when none is', () => {
    expect(heldNote(lot('x', north, 'Rice', { reserved: '3', quarantined: '2' }))).toBe('3 held');
    expect(heldNote(lot('x', north, 'Rice'))).toBe('');
    expect(heldNote(lot('x', north, 'Rice', { reserved: null, quarantined: null }))).toBe('');
  });

  it('says expiry and units in plain words', () => {
    expect(expiryText({ expiry_kind: 'not_applicable', expires_on: null })).toBe('No expiry');
    expect(expiryText({ expiry_kind: 'unknown', expires_on: null })).toBe('Not known');
    expect(expiryText({ expiry_kind: 'known', expires_on: '2027-03-31' })).toBe('31 Mar 2027');
    expect(unitText('kg', 2)).toBe('kg, up to 2 decimal places');
    expect(unitText('pack', 0)).toBe('pack, whole numbers');
  });
});

describe('reading every warehouse’s stock', () => {
  it('reads each page of a warehouse in turn, ten at most', async () => {
    const inventory = vi.fn(async (_w: string, _i?: string, cursor?: string) => ({
      items: [lot(cursor ?? 'first', north, 'Rice')],
      next_cursor: Number(cursor ?? 0) < 20 ? String(Number(cursor ?? 0) + 1) : null,
      server_time: '',
    }));
    const lots = await readAllLots({ inventory }, 'w1', 'i-Rice');
    expect(lots).toHaveLength(10);
    expect(inventory.mock.calls[0]!.slice(0, 3)).toEqual(['w1', 'i-Rice', undefined]);
    expect(inventory.mock.calls[1]![2]).toBe('1');
  });

  it('joins every warehouse’s batches, with the barangays’ names, and only the one asked for when a page is about it', async () => {
    const context = vi.fn().mockResolvedValue({ capabilities: { view_inventory: true }, warehouses: [north, south], items: [] });
    const inventory = vi.fn(async (w: string) => ({
      items: [lot('in-' + w, w === 'w1' ? north : south, 'Rice')],
      next_cursor: null,
      server_time: '',
    }));
    const barangays = vi.fn().mockResolvedValue([{ id: 'b-w1', name: 'Tawad' }]);
    const book = new StockBook({ context, inventory } as never, { barangays });
    await book.load();
    expect(book.lots().map((l) => l.lot_id)).toEqual(['in-w1', 'in-w2']);
    expect(book.barangay('b-w1')).toBe('Brgy. Tawad');
    expect(book.barangay('b-w2')).toBe('');
    expect(book.loaded()).toBe(true);
    await book.load({ warehouse: 'w2' });
    expect(book.lots().map((l) => l.lot_id)).toEqual(['in-w2']);
    expect(barangays).toHaveBeenCalledTimes(1);
  });

  it('reads an item only in its own office’s warehouses, so another office’s warehouse cannot fail the page', async () => {
    const other = { ...wh('w3', 'Farm store'), office_id: 'mao' };
    const rice = { id: 'i-Rice', version: 1, office_id: 'o', name: 'Rice', unit_code: 'pack', precision: 0, active: true };
    const context = vi.fn().mockResolvedValue({ capabilities: { view_inventory: true }, warehouses: [north, other, south], items: [rice] });
    const inventory = vi.fn(async (w: string) => {
      if (w === 'w3') throw new Error('The warehouse, item and relief cycle must all belong to the same office.');
      return { items: [lot('in-' + w, w === 'w1' ? north : south, 'Rice')], next_cursor: null, server_time: '' };
    });
    const book = new StockBook({ context, inventory } as never, { barangays: vi.fn().mockResolvedValue([]) });
    await book.load({ item: 'i-Rice' });
    expect(book.error()).toBe('');
    expect(book.lots().map((l) => l.lot_id)).toEqual(['in-w1', 'in-w2']);
    expect(inventory.mock.calls.map((c) => c[0])).toEqual(['w1', 'w2']);
  });

  it('says why the stock could not be read, and reads no batches without the inventory permission', async () => {
    const failing = new StockBook({ context: vi.fn().mockRejectedValue(new Error('offline')), inventory: vi.fn() } as never, {
      barangays: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await failing.load();
    expect(failing.error()).not.toBe('');
    const inventory = vi.fn();
    const closed = new StockBook(
      {
        context: vi.fn().mockResolvedValue({ capabilities: { view_inventory: false }, warehouses: [north], items: [] }),
        inventory,
      } as never,
      { barangays: vi.fn().mockResolvedValue([]) },
    );
    await closed.load();
    expect(inventory).not.toHaveBeenCalled();
    expect(closed.lots()).toEqual([]);
  });
});
