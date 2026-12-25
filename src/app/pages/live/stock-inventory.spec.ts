import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound } from '../../core/relief-current-round';
import { InventoryContext, LedgerEntry, ReliefStockApi, StockLot, WarehouseSummary } from '../../core/relief-stock-api';
import { ApiError } from '../../core/api-client';
import { until } from '../../../testing/until';
import { ReliefInventoryPage } from './stock-inventory';

const person = (actions: string[]): Person => ({
  id: 'staff-person',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const wh = (id: string, name: string): WarehouseSummary => ({ id, version: 1, office_id: 'o', name, barangay_id: 'b-' + id });
const north = wh('w1', 'North warehouse'),
  annex = wh('w2', 'Annex');
function lot(id: string, item: string, balance: Partial<StockLot['balance']> = {}): StockLot {
  return {
    lot_id: id,
    lot_version: 1,
    warehouse: north,
    item: { id: 'i-' + item, version: 1, office_id: 'o', name: item, unit_code: 'pack', precision: 0, active: true },
    lot_code: 'FFP-' + id,
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    expiry_kind: 'known',
    expires_on: '2027-03-31',
    opening: { state: 'declared', declaration: {} as never },
    balance: { on_hand: '120', reserved: '15', quarantined: '0', available: '105', low_stock: false, ...balance },
    receive: { allowed: true, reasons: [] },
    server_time: '2026-12-22T00:00:00Z',
  };
}
let seq = 0;
const move = (kind: LedgerEntry['kind'], l: StockLot, before: string | null, after: string): LedgerEntry =>
  ({
    kind,
    movement_id: 'm' + ++seq,
    lot_id: l.lot_id,
    before: { on_hand: before, reserved: '0', quarantined: '0' },
    after: { on_hand: after, reserved: '0', quarantined: '0' },
    occurred_at: '2026-12-22T01:00:00Z',
    recorded_at: '2026-12-22T01:00:00Z',
    source: 'Sample',
    reason: '',
    provider: null,
  }) as LedgerEntry;

async function render(
  actions: string[],
  query: Record<string, string> = {},
  caps: Partial<InventoryContext['capabilities']> = {},
  more: { warehouses?: WarehouseSummary[]; lots?: Record<string, StockLot[]>; unassigned?: boolean; wait?: boolean; scope?: string } = {},
) {
  const current = signal(person(actions)),
    signedIn = signal({ id: 'staff-person' }),
    viewingAs = signal<string | null>(null);
  const context: InventoryContext = {
    contract: 'S07-STOCK-1',
    capabilities: {
      view_inventory: true,
      receive_stock: true,
      declare_opening: true,
      view_ledger: true,
      recover_own_commands: true,
      ...caps,
    },
    dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
    warehouses: more.warehouses ?? [north, annex],
    items: [lot('1', 'Rice').item],
    ...(more.unassigned ? { unassigned: true } : {}),
  };
  // Rice in two batches (one with a move and a count correction), Water low, and ten more items: thirteen rows, two pages.
  const rice = lot('a', 'Rice'),
    rice2 = lot('a2', 'Rice', { on_hand: '30', reserved: '0', available: '30' });
  const lots = [rice, rice2, lot('b', 'Water', { low_stock: true, available: '2', on_hand: '2', reserved: '0' })];
  for (let i = 0; i < 10; i++) lots.push(lot('x' + i, 'Tents ' + i, { reserved: '0', available: '120' }));
  const byWarehouse = (w: string) => (w === 'w1' ? lots : (more.lots?.[w] ?? []));
  // 240 received (100 + 110 + 30), 80 handed out, 5 moved out, 5 fewer after a count: 150 in stock.
  const riceRecord = [
    move('stock_opening', rice, null, '100'),
    move('stock_receive', rice, '100', '210'),
    move('stock_reserve', rice, '210', '210'),
    move('stock_release', rice, '210', '130'),
    move('stock_transfer_out', rice, '130', '125'),
    move('stock_adjustment', rice, '125', '120'),
    move('stock_opening', rice2, null, '30'),
  ];
  const ledger = vi.fn(async (item: string, w: string) => ({
    items:
      item === 'i-Rice' && w === 'w1'
        ? riceRecord
        : byWarehouse(w)
            .filter((l) => l.item.id === item && l.balance.on_hand !== null)
            .map((l) => move('stock_opening', l, null, l.balance.on_hand!)),
    next_cursor: null as string | null,
    server_time: '',
  }));
  const stock = {
    context: vi.fn().mockResolvedValue(context),
    inventory: vi.fn(async (w: string) => ({ items: byWarehouse(w), next_cursor: null, server_time: '' })),
    ledger,
  };
  TestBed.configureTestingModule({
    imports: [ReliefInventoryPage],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter: signal(more.scope ?? 'ALL') } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefStockApi, useValue: stock },
      { provide: ReliefApi, useValue: { barangays: vi.fn().mockResolvedValue([{ id: 'b-w1', name: 'Tawad' }]) } },
      { provide: CurrentRound, useValue: { load: vi.fn(), rows: signal(null), summaries: signal([]) } },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query), data: {} } } },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(ReliefInventoryPage),
    page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  await until(
    () => page.book.loaded() && !page.book.loading() && (more.wait === false || !!el.querySelector('app-stock-tally-list tbody tr')),
    () => fixture.detectChanges(),
  );
  const text = () => {
    fixture.detectChanges();
    return el.textContent!.replace(/\s+/g, ' ');
  };
  const rows = () => {
    fixture.detectChanges();
    return [...el.querySelectorAll('app-stock-tally-list tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
    );
  };
  /** Waits until no row on the page is still being counted. */
  const counted = () =>
    until(
      () => !rows().some((r) => r.some((c) => c === '…')),
      () => fixture.detectChanges(),
    );
  return { fixture, page, el, text, rows, stock, navigate, current, counted };
}

describe('Inventory as a plain stock tally (Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows one row per item per warehouse with Received, Handed out and In stock, and no batch codes', async () => {
    const x = await render(['View', 'Receive stock']);
    expect(x.stock.inventory.mock.calls.map((c) => c[0])).toEqual(['w1', 'w2']);
    // Twelve items, held in one warehouse: the empty Annex is not counted.
    expect(x.text()).toContain('12 items in 1 warehouse');
    expect([...x.el.querySelectorAll('app-stock-tally-list thead th')].map((th) => th.textContent!.trim())).toEqual([
      'Item',
      'Where',
      'Received',
      'Handed out',
      'In stock',
      'Expires',
      'Status',
    ]);
    await x.counted();
    const rows = x.rows();
    expect(rows).toHaveLength(10);
    // The two Rice batches are one row; the move and the correction are named so 240 − 80 comes to 150.
    expect(rows[0]).toEqual([
      'Rice Counted in packs',
      'North warehouse Brgy. Tawad',
      '240',
      '80',
      '150 5 moved out 5 fewer after a count 15 held for hand-out',
      '31 Mar 2027',
      'In stock',
    ]);
    expect(rows[1]).toEqual(['Tents 0 Counted in packs', 'North warehouse Brgy. Tawad', '120', '0', '120', '31 Mar 2027', 'In stock']);
    expect(x.el.querySelector('app-pager')).not.toBeNull();
    // Only the rows on screen are counted from the stock record.
    expect(x.stock.ledger).toHaveBeenCalledTimes(10);
    expect(x.text()).not.toMatch(/FFP-|Free to give|set aside|quarantin/i);
    expect(x.text()).not.toMatch(/\bHeld\b/);
    // The last page ends with the empty warehouse's one row.
    x.page.page.set(1);
    await x.counted();
    expect(x.rows().at(-1)).toEqual(['Nothing here yet', 'Annex', '']);
    expect(x.rows()[1]!.slice(2)).toEqual(['2', '0', '2', '31 Mar 2027', 'Low']);
    expect(x.stock.ledger).toHaveBeenCalledTimes(12);
  });

  it('opens that item in that warehouse from its row and its name, and a Nothing here yet row opens its warehouse', async () => {
    const x = await render(['View']);
    const rice = [...x.el.querySelectorAll<HTMLAnchorElement>('app-stock-tally-list tbody a')].find(
      (a) => a.textContent!.trim() === 'Rice',
    )!;
    expect(rice.getAttribute('href')).toBe('/sakuna/relief-and-logistics/items/i-Rice/w1');
    (x.el.querySelector('app-stock-tally-list tbody tr') as HTMLElement).click();
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics', 'items', 'i-Rice', 'w1']);
    x.page.setQuery({ warehouse: 'w2' });
    x.fixture.detectChanges();
    (x.el.querySelector('app-stock-tally-list tbody tr') as HTMLElement).click();
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics', 'warehouses', 'w2']);
  });

  it('filters by search, warehouse and status, keeps the filters in the address and starts at page one', async () => {
    const x = await render(['View']);
    x.page.page.set(1);
    x.page.setQuery({ q: 'water' });
    expect(x.rows().map((r) => r[0])).toEqual(['Water Counted in packs']);
    expect(x.page.page()).toBe(0);
    expect(x.text()).toContain('Showing 1 of 12');
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics', 'inventory'], {
      queryParams: { q: 'water' },
      replaceUrl: true,
    });
    x.page.setQuery({ q: 'north' });
    expect(x.rows()).toHaveLength(10);
    x.page.setQuery({ q: '', warehouse: 'w2' });
    expect(x.rows()).toEqual([['Nothing here yet', 'Annex', '']]);
    x.page.setQuery({ warehouse: '', status: 'low' });
    expect(x.rows().map((r) => r[0])).toEqual(['Water Counted in packs']);
    const status = [...x.el.querySelectorAll<HTMLSelectElement>('.filters select')].at(-1)!;
    expect([...status.options].map((o) => o.textContent!.trim())).toEqual(['All', 'Use first', 'Low', 'Out', 'Expired', 'Not counted']);
    expect(x.el.querySelector<HTMLInputElement>('.srch input')!.placeholder).toBe('Item or warehouse');
    x.page.setQuery({ status: 'all', q: 'nothing like it' });
    expect(x.rows()).toEqual([['Nothing matches these filters.']]);
  });

  it('opens with the filters an Overview alert or an older link names (?status=, ?level=, ?warehouse=)', async () => {
    const low = await render(['View'], { level: 'low', warehouse: 'w1' });
    expect(low.page.query()).toEqual({ q: '', warehouse: 'w1', status: 'low' });
    expect(low.rows().map((r) => r[0])).toEqual(['Water Counted in packs']);
    TestBed.resetTestingModule();
    const old = await render(['View'], { lot: 'a' });
    expect(old.navigate).toHaveBeenCalledWith(['/sakuna/relief-and-logistics', 'inventory', 'a'], { replaceUrl: true });
  });

  it('says Could not count, never a wrong figure, and counts again on Try again', async () => {
    const x = await render(['View']);
    await x.counted();
    x.page.tally.clear();
    x.stock.ledger.mockRejectedValueOnce(new Error('offline'));
    x.page.setQuery({ q: 'rice' });
    await until(
      () => x.rows()[0]![2] === 'Could not count Try again',
      () => x.fixture.detectChanges(),
    );
    expect(x.rows()[0]![3]).toBe('150 15 held for hand-out');
    x.el.querySelector<HTMLButtonElement>('app-stock-tally-list .tlink')!.click();
    await x.counted();
    expect(x.rows()[0]!.slice(2, 4)).toEqual(['240', '80']);
    // A record that does not add up to In stock (stock moved while it was read) reads the stock again.
    x.page.tally.clear();
    x.stock.ledger.mockResolvedValue({ items: [], next_cursor: null, server_time: '' });
    x.page.setQuery({ q: 'tents 1' });
    await until(
      () => x.rows()[0]![2] === 'Could not count Try again',
      () => x.fixture.detectChanges(),
    );
    const reads = x.stock.context.mock.calls.length;
    x.el.querySelector<HTMLButtonElement>('app-stock-tally-list .tlink')!.click();
    await until(() => x.stock.context.mock.calls.length > reads);
  });

  it('P3-7 (26 Dec 2026): Refresh without a signal leaves the list and its counts, and says from when they are', async () => {
    const x = await render(['View']);
    await x.counted();
    const before = x.rows(),
      bad = () => x.el.querySelector('.rnote.bad');
    x.stock.context.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Synthetic network error'));
    [...x.el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Refresh')!.click();
    await until(
      () => !!bad(),
      () => x.fixture.detectChanges(),
    );
    expect(bad()!.textContent).toMatch(/What you see is from .+ [AP]M\./);
    expect(x.rows()).toEqual(before);
    bad()!.querySelector('button')!.click();
    await until(
      () => !bad() && !x.page.book.loading(),
      () => x.fixture.detectChanges(),
    );
    await x.counted();
    expect(x.rows()).toEqual(before);
  });

  it('says Too many entries, with no Try again, when the stock record is too long to add up (25 Dec 2026)', async () => {
    const x = await render(['View']);
    await x.counted();
    x.page.tally.clear();
    x.stock.ledger.mockResolvedValue({ items: [], next_cursor: 'more', server_time: '' });
    x.page.setQuery({ q: 'rice' });
    await until(
      () => x.rows()[0]![2] === 'Too many entries to add up here',
      () => x.fixture.detectChanges(),
    );
    expect(x.el.querySelector('app-stock-tally-list .tlink')).toBeNull();
    expect(x.rows()[0]![3]).toBe('150 15 held for hand-out');
  });

  it('leaves out Received and Handed out for someone whose access does not include the stock record', async () => {
    const x = await render(['View'], {}, { view_ledger: false });
    expect([...x.el.querySelectorAll('app-stock-tally-list thead th')].map((th) => th.textContent!.trim())).toEqual([
      'Item',
      'Where',
      'In stock',
      'Expires',
      'Status',
    ]);
    expect(x.rows()[0]).toEqual([
      'Rice Counted in packs',
      'North warehouse Brgy. Tawad',
      '150 15 held for hand-out',
      '31 Mar 2027',
      'In stock',
    ]);
    expect(x.stock.ledger).not.toHaveBeenCalled();
  });

  it('keeps Receive stock in the banner and the other stock tasks under More, each only for someone who can do it', async () => {
    const all = await render(['View', 'Receive stock', 'Adjust stock'], {}, { adjust_stock: true, transfer_stock: true });
    expect([...all.el.querySelectorAll('app-page-frame a.btn')].map((a) => a.textContent!.trim())).toEqual(['Receive stock']);
    expect([...all.el.querySelectorAll('app-action-menu a')].map((a) => a.textContent!.trim())).toEqual(['Correct a count', 'Move stock']);
    all.page.setQuery({ warehouse: 'w1' });
    all.fixture.detectChanges();
    expect(all.el.querySelector('app-page-frame a.btn')!.getAttribute('href')).toBe(
      '/sakuna/relief-and-logistics/stock-receive?warehouse=w1',
    );
    TestBed.resetTestingModule();
    const view = await render(['View'], {}, { receive_stock: false });
    expect([...view.el.querySelectorAll('app-page-frame a.btn')]).toEqual([]);
    expect(view.el.querySelector('app-action-menu')).toBeNull();
    expect(view.text()).not.toContain('Now giving');
  });

  it('shows New warehouse, New item and the full lists only to someone who can manage the relief catalogue', async () => {
    const plain = await render(['View', 'Receive stock']);
    expect(plain.el.querySelector('app-action-menu')).toBeNull();
    // Receive stock into an empty warehouse needs a first batch, which only the catalogue's managers make.
    plain.page.setQuery({ warehouse: 'w2' });
    expect(plain.rows()[0]).toEqual(['Nothing here yet', 'Annex', '']);
    TestBed.resetTestingModule();
    const manager = await render(['View', 'Receive stock', 'Manage relief catalogue']);
    expect([...manager.el.querySelectorAll('app-action-menu a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['Warehouses (2)', '/sakuna/relief-and-logistics/warehouses'],
      ['Items (1)', '/sakuna/relief-and-logistics/items'],
      ['New warehouse', '/sakuna/relief-and-logistics/warehouses?new=1'],
      ['New item', '/sakuna/relief-and-logistics/items?new=1'],
    ]);
    manager.page.setQuery({ warehouse: 'w2' });
    manager.fixture.detectChanges();
    const receive = manager.el.querySelector('app-stock-tally-list tbody tr td[colspan] a')!;
    expect([receive.textContent!.trim(), receive.getAttribute('href')]).toEqual([
      'Receive stock into it',
      '/sakuna/relief-and-logistics/stock-receive?warehouse=w2',
    ]);
  });

  it('tells someone with no warehouse assigned to ask for one, not that there are no warehouses (staging, 22 Dec 2026)', async () => {
    const x = await render(['View', 'Receive stock', 'Manage relief catalogue'], {}, {}, { warehouses: [], unassigned: true, wait: false });
    expect(x.text()).toContain('You aren’t assigned to a warehouse yet');
    expect(x.text()).toContain('Ask the Super Admin.');
    expect(x.text()).not.toContain('No warehouses yet');
    expect(x.text()).not.toContain('Add one to start');
    // Receive stock would lead only to the same message, so the banner leaves it out.
    expect(x.el.querySelector('app-page-frame a.btn')).toBeNull();
    TestBed.resetTestingModule();
    const none = await render(['View', 'Manage relief catalogue'], {}, {}, { warehouses: [], wait: false });
    expect(none.text()).toContain('No warehouses yet');
  });
});

describe('Inventory after Remove warehouse (Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('drops a removed warehouse from the table, its Nothing here yet row and the Warehouse filter, but never hides stock left in one', async () => {
    const removed = { ...annex, active: false },
      old = { ...wh('w3', 'Old store'), active: false },
      left = { ...lot('o1', 'Rice', { on_hand: '7', available: '7', reserved: '0' }), warehouse: old },
      emptied = { ...lot('o2', 'Water', { on_hand: '0', available: '0', reserved: '0' }), warehouse: old };
    const x = await render(
      ['View', 'Manage relief catalogue'],
      {},
      {},
      { warehouses: [north, removed, old], lots: { w3: [left, emptied] } },
    );
    // The Annex (removed, empty) has no row at all; the Old store (removed) keeps only the item it still holds.
    expect(
      x.page
        .rows()
        .filter((r) => r.warehouse.id !== 'w1')
        .map((r) => r.key),
    ).toEqual(['i-Rice|w3|pack|0']);
    expect(x.text()).toContain('12 items in 1 warehouse');
    expect(x.text()).not.toContain('Nothing here yet');
    const options = [...x.el.querySelectorAll<HTMLSelectElement>('.filters select')[0]!.options].map((o) => o.textContent!.trim());
    expect(options).toEqual(['All warehouses', 'North warehouse', 'Old store (removed)']);
    // The full list counts only the warehouses in use.
    expect([...x.el.querySelectorAll('a')].some((a) => a.textContent!.trim() === 'Warehouses (1)')).toBe(true);
    // The stock left in a removed warehouse says so under its name.
    x.page.setQuery({ warehouse: 'w3' });
    await x.counted();
    expect(x.rows()).toEqual([['Rice Counted in packs', 'Old store Removed', '7', '0', '7', '31 Mar 2027', 'In stock']]);
  });

  it('with one barangay chosen at the top, shows only the warehouses there and says so beside the title (matrix G M11)', async () => {
    const annexStock = { ...lot('n1', 'Blankets'), warehouse: annex };
    const x = await render(['View'], {}, {}, { lots: { w2: [annexStock] }, scope: 'Tawad' });
    // North warehouse is in Barangay Tawad (b-w1); the Annex (b-w2) is not.
    expect(x.page.rows().every((r) => r.warehouse.id === 'w1')).toBe(true);
    expect(x.text()).toContain('Barangay Tawad only');
    expect(x.text()).not.toContain('Blankets');
    const options = [...x.el.querySelectorAll<HTMLSelectElement>('.filters select')[0]!.options].map((o) => o.textContent!.trim());
    expect(options).toEqual(['All warehouses', 'North warehouse']);
  });

  it('lists the items with a batch to give first when Use first is chosen (matrix G, DR-54)', async () => {
    const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const biscuits = { ...lot('u1', 'Biscuits', { reserved: '0', available: '120' }), warehouse: annex, expires_on: soon };
    // The North warehouse's batches expire on 31 Mar 2027, within 3 months from 31 Dec 2026: the Annex alone keeps this
    // test from depending on the day it runs, with a batch far from expiry beside the one to give first.
    const blankets = { ...lot('u2', 'Blankets', { reserved: '0', available: '120' }), warehouse: annex, expires_on: '2099-12-31' };
    const x = await render(['View'], { status: 'use_first', warehouse: 'w2' }, {}, { lots: { w2: [biscuits, blankets] } });
    expect(x.page.query().status).toBe('use_first');
    expect(x.page.shown().map((r) => (r.kind === 'item' ? r.item.name : ''))).toEqual(['Biscuits']);
    const status = [...x.el.querySelectorAll<HTMLSelectElement>('.filters select')[1]!.options].map((o) => o.textContent!.trim());
    expect(status).toContain('Use first');
  });

  it('says when an address names a filter that does not exist, instead of showing everything silently (matrix G N23.c)', async () => {
    const x = await render(['View'], { status: 'xx' });
    expect(x.page.query().status).toBe('all');
    expect(x.text()).toContain('That filter isn’t available, so every status is shown.');
    x.page.setQuery({ q: 'Rice' });
    expect(x.text()).not.toContain('That filter isn’t available');
  });

  it('says so too when the address names a warehouse the person doesn’t have (matrix G N23.c)', async () => {
    const y = await render(['View'], { warehouse: 'bogus' });
    expect(y.page.query().warehouse).toBe('');
    expect(y.text()).toContain('That filter isn’t available, so every warehouse is shown.');
  });
});
