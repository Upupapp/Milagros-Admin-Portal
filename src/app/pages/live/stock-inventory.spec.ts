import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound } from '../../core/relief-current-round';
import { InventoryContext, ReliefStockApi, StockLot, WarehouseSummary } from '../../core/relief-stock-api';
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
    balance: { on_hand: '120', reserved: '15', quarantined: '5', available: '100', low_stock: false, ...balance },
    receive: { allowed: true, reasons: [] },
    server_time: '2026-12-22T00:00:00Z',
  };
}

async function render(
  actions: string[],
  query: Record<string, string> = {},
  caps: Partial<InventoryContext['capabilities']> = {},
  more: { warehouses?: WarehouseSummary[]; lots?: Record<string, StockLot[]> } = {},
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
  };
  // Twelve batches in the North warehouse: two pages of ten.
  const lots = [lot('a', 'Rice'), lot('b', 'Water', { low_stock: true, available: '2', on_hand: '2', reserved: '0', quarantined: '0' })];
  for (let i = 0; i < 10; i++) lots.push(lot('x' + i, 'Tents', { reserved: '0', quarantined: '0' }));
  const stock = {
    context: vi.fn().mockResolvedValue(context),
    inventory: vi.fn(async (w: string) => ({ items: w === 'w1' ? lots : (more.lots?.[w] ?? []), next_cursor: null, server_time: '' })),
  };
  TestBed.configureTestingModule({
    imports: [ReliefInventoryPage],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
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
    () => page.book.loaded() && !page.book.loading() && !!el.querySelector('app-stock-list tbody tr'),
    () => fixture.detectChanges(),
  );
  const text = () => {
    fixture.detectChanges();
    return el.textContent!.replace(/\s+/g, ' ');
  };
  const rows = () => {
    fixture.detectChanges();
    return [...el.querySelectorAll('app-stock-list tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
    );
  };
  return { fixture, page, el, text, rows, stock, navigate, current };
}

describe('Inventory as one master table (Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists every warehouse’s batches in one table, ten a page, with a No stock yet row for an empty warehouse', async () => {
    const x = await render(['View', 'Receive stock']);
    expect(x.stock.inventory.mock.calls.map((c) => c[0])).toEqual(['w1', 'w2']);
    expect(x.text()).toContain('12 batches in 2 warehouses');
    expect([...x.el.querySelectorAll('app-stock-list thead th')].map((th) => th.textContent!.trim())).toEqual([
      'Item · batch',
      'Warehouse',
      'On hand',
      'Free to give',
      'Expires',
      'Status',
    ]);
    const rows = x.rows();
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual(['No stock yet', 'Annex', '']);
    // Secondary facts sit on a muted second line: the batch, the barangay, what is held.
    expect(rows.find((r) => r[0]!.startsWith('Rice'))).toEqual([
      'Rice FFP-a',
      'North warehouse Brgy. Tawad',
      '120 packs',
      '100 packs 15 held',
      '31 Mar 2027',
      'In stock',
    ]);
    expect(x.el.querySelector('app-pager')).not.toBeNull();
    // No Reserved column, nothing kept back named (Ella, 22 Dec 2026), and no row of Inventory views.
    expect(x.text()).not.toMatch(/set aside|set-aside|quarantin/i);
    expect(x.text()).not.toContain('Stock levels');
    expect(x.el.querySelector('.rparts')).toBeNull();
  });

  it('opens a batch’s own page from its row and its name, and a No stock yet row opens its warehouse', async () => {
    const x = await render(['View']);
    const rice = [...x.el.querySelectorAll<HTMLAnchorElement>('app-stock-list tbody a')].find((a) => a.textContent!.trim() === 'Rice')!;
    expect(rice.getAttribute('href')).toBe('/sakuna/relief-and-logistics/inventory/a');
    (x.el.querySelector('app-stock-list tbody tr') as HTMLElement).click();
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics', 'warehouses', 'w2']);
  });

  it('filters by search, warehouse and status, keeps the filters in the address and starts at page one', async () => {
    const x = await render(['View']);
    x.page.page.set(1);
    x.page.setQuery({ q: 'water' });
    expect(x.rows().map((r) => r[0])).toEqual(['Water FFP-b']);
    expect(x.page.page()).toBe(0);
    expect(x.text()).toContain('1 of 12 batches');
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics', 'inventory'], {
      queryParams: { q: 'water' },
      replaceUrl: true,
    });
    x.page.setQuery({ q: '', warehouse: 'w2' });
    expect(x.rows()).toEqual([['No stock yet', 'Annex', '']]);
    x.page.setQuery({ warehouse: '', status: 'low' });
    expect(x.rows().map((r) => r[0])).toEqual(['Water FFP-b']);
    // The Status filter has no Set aside choice (Ella, 22 Dec 2026).
    const status = [...x.el.querySelectorAll<HTMLSelectElement>('.filters select')].at(-1)!;
    expect([...status.options].map((o) => o.textContent!.trim())).toEqual(['All', 'In stock', 'Low', 'Out', 'Not counted', 'Expired']);
    x.page.setQuery({ q: 'nothing like it' });
    expect(x.rows()).toEqual([['No batch matches these filters.']]);
  });

  it('opens with the filters an Overview alert or an older link names (?status=, ?level=, ?warehouse=)', async () => {
    const low = await render(['View'], { level: 'low', warehouse: 'w1' });
    expect(low.page.query()).toEqual({ q: '', warehouse: 'w1', status: 'low' });
    expect(low.rows().map((r) => r[0])).toEqual(['Water FFP-b']);
    TestBed.resetTestingModule();
    const old = await render(['View'], { lot: 'a' });
    expect(old.navigate).toHaveBeenCalledWith(['/sakuna/relief-and-logistics', 'inventory', 'a'], { replaceUrl: true });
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
    expect(plain.rows()[0]).toEqual(['No stock yet', 'Annex', '']);
    TestBed.resetTestingModule();
    const manager = await render(['View', 'Receive stock', 'Manage relief catalogue']);
    expect([...manager.el.querySelectorAll('app-action-menu a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['Warehouses (2)', '/sakuna/relief-and-logistics/warehouses'],
      ['Items (1)', '/sakuna/relief-and-logistics/items'],
      ['New warehouse', '/sakuna/relief-and-logistics/warehouses?new=1'],
      ['New item', '/sakuna/relief-and-logistics/items?new=1'],
    ]);
    const receive = manager.el.querySelector('app-stock-list tbody tr td[colspan] a')!;
    expect([receive.textContent!.trim(), receive.getAttribute('href')]).toEqual([
      'Receive stock into it',
      '/sakuna/relief-and-logistics/stock-receive?warehouse=w2',
    ]);
  });
});

describe('Inventory after Remove warehouse (Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('drops a removed warehouse from the table, its No stock yet row and the Warehouse filter, but never hides stock left in one', async () => {
    const removed = { ...annex, active: false },
      old = { ...wh('w3', 'Old store'), active: false },
      left = { ...lot('o1', 'Rice', { on_hand: '7', available: '7', reserved: '0', quarantined: '0' }), warehouse: old },
      emptied = { ...lot('o2', 'Water', { on_hand: '0', available: '0', reserved: '0', quarantined: '0' }), warehouse: old };
    const x = await render(
      ['View', 'Manage relief catalogue'],
      {},
      {},
      { warehouses: [north, removed, old], lots: { w3: [left, emptied] } },
    );
    // The Annex (removed, empty) has no row at all; the Old store (removed) keeps only its batch that still holds stock.
    expect(
      x.page
        .rows()
        .map((r) => (r.kind === 'lot' ? r.lot.lot_id : 'empty:' + r.warehouse.id))
        .filter((k) => !k.startsWith('x')),
    ).toEqual(['a', 'b', 'o1']);
    expect(x.text()).toContain('13 batches in 2 warehouses');
    expect(x.text()).not.toContain('No stock yet');
    const options = [...x.el.querySelectorAll<HTMLSelectElement>('.filters select')[0]!.options].map((o) => o.textContent!.trim());
    expect(options).toEqual(['All warehouses', 'North warehouse', 'Old store (removed)']);
    // The full list counts only the warehouses in use.
    expect([...x.el.querySelectorAll('a')].some((a) => a.textContent!.trim() === 'Warehouses (1)')).toBe(true);
    // The stock left in a removed warehouse says so under its name.
    x.page.setQuery({ warehouse: 'w3' });
    expect(x.rows()).toEqual([
      [expect.stringContaining('Rice'), 'Old store Removed', '7 packs', '7 packs', expect.any(String), 'In stock'],
    ]);
  });
});
