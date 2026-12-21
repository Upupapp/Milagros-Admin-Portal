import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound } from '../../core/relief-current-round';
import { InventoryContext, ReliefStockApi, StockLot } from '../../core/relief-stock-api';
import { until } from '../../../testing/until';
import { StockPlacePage } from './stock-place';

const person = (actions: string[]): Person => ({
  id: 'staff-person',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const north = { id: 'w1', version: 1, office_id: 'o', name: 'North warehouse', barangay_id: 'b1' };
const annex = { id: 'w2', version: 1, office_id: 'o', name: 'Annex', barangay_id: 'b2' };
const rice = { id: 'i1', version: 1, office_id: 'o', name: 'Rice', unit_code: 'kg', precision: 0, active: true };
const water = { id: 'i2', version: 1, office_id: 'o', name: 'Water', unit_code: 'bottle', precision: 0, active: true };
const lot = (id: string, warehouse: typeof north, item: typeof rice, code: string): StockLot =>
  ({
    lot_id: id,
    lot_version: 1,
    warehouse,
    item,
    lot_code: code,
    unit: { unit_code: item.unit_code, precision: 0, item_version: 1 },
    expiry_kind: 'none',
    expires_on: null,
    opening: { state: 'declared' },
    balance: { on_hand: '10', reserved: '0', quarantined: '0', available: '10', low_stock: false },
    receive: { allowed: true, reasons: [] },
    server_time: '2026-12-22T00:00:00Z',
  }) as unknown as StockLot;
const lots = [lot('l1', north, rice, 'R-1'), lot('l2', north, water, 'W-1'), lot('l3', annex, rice, 'R-2')];

async function render(kind: 'warehouse' | 'item', id: string, actions: string[], caps: Partial<InventoryContext['capabilities']> = {}) {
  const context = {
    contract: 'S07-STOCK-1',
    capabilities: {
      view_inventory: true,
      receive_stock: false,
      declare_opening: false,
      view_ledger: true,
      recover_own_commands: true,
      ...caps,
    },
    dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
    warehouses: [north, annex],
    items: [rice, water],
  } as InventoryContext;
  const stock = {
    context: vi.fn().mockResolvedValue(context),
    inventory: vi.fn(async (w: string, i?: string) => ({
      items: lots.filter((l) => l.warehouse.id === w && (!i || l.item.id === i)),
      next_cursor: null,
      server_time: '',
    })),
  };
  const relief = {
    warehouse: vi.fn().mockResolvedValue({ id: 'w1', address: 'Purok 2, beside the barangay hall', description: '', active: true }),
    item: vi.fn().mockResolvedValue({ id: 'i1', category: 'food', low_buffer: '50' }),
    barangays: vi.fn().mockResolvedValue([
      { id: 'b1', name: 'Tawad' },
      { id: 'b2', name: 'Bacolod' },
    ]),
  };
  TestBed.configureTestingModule({
    imports: [StockPlacePage],
    providers: [
      provideRouter([]),
      {
        provide: AccessService,
        useValue: { current: signal(person(actions)), signedIn: signal({ id: 'staff-person' }), viewingAs: signal(null) },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefStockApi, useValue: stock },
      { provide: ReliefApi, useValue: relief },
      { provide: CurrentRound, useValue: { load: vi.fn(), rows: signal(null), summaries: signal([]) } },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id }), queryParamMap: convertToParamMap({}), data: { kind } } },
      },
    ],
  });
  const fixture = TestBed.createComponent(StockPlacePage),
    page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  await until(
    // Read, and the record's own facts in too (a place the person does not work with has none to wait for).
    () => page.book.loaded() && !page.book.loading() && (!page.summary() || (kind === 'warehouse' ? !!page.warehouse() : !!page.item())),
    () => fixture.detectChanges(),
  );
  fixture.detectChanges();
  const facts = () =>
    [...el.querySelectorAll('.facts .rrows > div')].map(
      (d) => d.querySelector('dt')!.textContent!.trim() + ': ' + d.querySelector('dd')!.textContent!.trim(),
    );
  const heads = () => [...el.querySelectorAll('app-stock-list th')].map((th) => th.textContent!.trim());
  const firstCells = () =>
    [...el.querySelectorAll('app-stock-list tbody tr')].map((tr) => tr.querySelector('td')!.textContent!.replace(/\s+/g, ' ').trim());
  const link = (label: string) => [...el.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent!.trim() === label);
  return { fixture, page, el, facts, heads, firstCells, link, stock };
}

describe('a warehouse’s and an item’s own page (master table, Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a warehouse page shows its facts beside the batches it keeps, without a Warehouse column', async () => {
    const x = await render('warehouse', 'w1', ['View']);
    expect(x.el.querySelector('h2')!.textContent!.trim()).toBe('North warehouse');
    expect(x.facts()).toEqual(['Barangay: Barangay Tawad', 'Address: Purok 2, beside the barangay hall', 'Holds: 2 batches']);
    expect(x.heads()).toEqual(['Item · batch', 'On hand', 'Free to give', 'Expires', 'Status']);
    expect(x.firstCells().map((t) => t.split(' ')[0])).toEqual(['Rice', 'Water']);
    // Only this warehouse's stock is read.
    expect(x.stock.inventory.mock.calls.map((c) => c[0])).toEqual(['w1']);
    // Without Receive stock or Manage relief catalogue there is nothing to press.
    expect(x.link('Receive stock into it')).toBeUndefined();
    expect(x.link('Edit')).toBeUndefined();
  });

  it('offers Receive stock into it and Edit only to someone who can use them', async () => {
    const x = await render('warehouse', 'w1', ['View', 'Receive stock', 'Manage relief catalogue'], { receive_stock: true });
    expect(x.link('Receive stock into it')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-receive?warehouse=w1');
    expect(x.link('Edit')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/warehouses?edit=w1');
  });

  it('an item page lists where it is kept, with a Warehouse column and no Item column', async () => {
    const x = await render('item', 'i1', ['View', 'Receive stock'], { receive_stock: true });
    expect(x.el.querySelector('h2')!.textContent!.trim()).toBe('Rice');
    expect(x.el.textContent).toContain('Where it is kept');
    expect(x.facts()).toEqual(['Counted in: kg, whole numbers', 'Category: Food', 'Low-stock level: 50 kg', 'Kept in: 2 warehouses']);
    expect(x.heads()).toEqual(['Batch', 'Warehouse', 'On hand', 'Free to give', 'Expires', 'Status']);
    expect(x.firstCells()).toEqual(['R-2', 'R-1']);
    expect(x.link('Receive stock of it')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-receive?item=i1');
    expect(x.link('Edit')).toBeUndefined();
  });

  it('says the place is not here when the person does not work with it', async () => {
    const x = await render('warehouse', 'w9', ['View']);
    expect(x.el.querySelector('app-not-here')).not.toBeNull();
    expect(x.el.querySelector('app-stock-list')).toBeNull();
  });
});
