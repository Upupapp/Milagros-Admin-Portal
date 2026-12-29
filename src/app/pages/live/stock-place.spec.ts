import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound } from '../../core/relief-current-round';
import { InventoryContext, ReliefStockApi, StockLot } from '../../core/relief-stock-api';
import { Toasts } from '../../core/toast';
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

async function render(
  kind: 'warehouse' | 'item',
  id: string,
  actions: string[],
  caps: Partial<InventoryContext['capabilities']> = {},
  more: { warehouses?: InventoryContext['warehouses']; record?: object; edit?: ReturnType<typeof vi.fn> } = {},
) {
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
    warehouses: more.warehouses ?? [north, annex],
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
    warehouse: vi
      .fn()
      .mockResolvedValue(more.record ?? { id: 'w1', address: 'Purok 2, beside the barangay hall', description: '', active: true }),
    editWarehouse: more.edit ?? vi.fn(),
    item: vi.fn(async (id: string) => ({ id, category: 'food', low_buffer: '50' })),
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
  const button = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === label);
  return { fixture, page, el, facts, heads, firstCells, link, button, stock, relief };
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

  it('D2 (25 Dec 2026): an item the person’s warehouses don’t hold is not said to be nowhere', async () => {
    const x = await render('item', 'i2', ['View'], {}, { warehouses: [annex] });
    expect(x.el.textContent).toContain('No stock of this item in your warehouses yet.');
    expect(x.el.textContent).not.toContain('No stock of this item yet.');
    expect(x.facts()).toContain('Kept in: None of your warehouses');
  });

  it('says the place is not here when the person does not work with it', async () => {
    const x = await render('warehouse', 'w9', ['View']);
    expect(x.el.querySelector('app-not-here')).not.toBeNull();
    expect(x.el.querySelector('app-stock-list')).toBeNull();
  });
});

describe('Remove warehouse on its own page (Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());
  const manager = ['View', 'Manage relief catalogue'];
  // An empty warehouse, with every field the edit sends back.
  const spare = { id: 'w3', version: 3, office_id: 'o', name: 'Spare warehouse', barangay_id: 'b1', active: true };
  const record = (over: object = {}) => ({
    ...spare,
    provenance: { source: 'Sample setup (synthetic)', checked_at: '2026-12-01T00:00:00Z', expires_at: '2027-12-01T00:00:00Z' },
    address: 'Purok 1',
    description: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  });

  it('offers Remove warehouse only to someone who can manage the relief catalogue, and only for an empty warehouse', async () => {
    const viewer = await render('warehouse', 'w3', ['View'], {}, { warehouses: [north, spare], record: record() });
    expect(viewer.button('Remove warehouse')).toBeUndefined();
    TestBed.resetTestingModule();
    const empty = await render('warehouse', 'w3', manager, {}, { warehouses: [north, spare], record: record() });
    expect(empty.button('Remove warehouse')).toBeDefined();
    expect(empty.el.textContent).not.toContain('still holds stock');
    TestBed.resetTestingModule();
    // North holds 10 kg of rice: no Remove; the line says why, with the way to empty it for someone who can move stock.
    const full = await render('warehouse', 'w1', manager, { transfer_stock: true }, { warehouses: [north, spare] });
    expect(full.button('Remove warehouse')).toBeUndefined();
    expect(full.el.textContent).toContain('It still holds stock. Move its stock out first, then you can remove it.');
    expect(full.link('Move stock')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-move?warehouse=w1');
    expect(full.el.textContent).not.toMatch(/set aside|set-aside|quarantin/i);
    TestBed.resetTestingModule();
    const noMove = await render('warehouse', 'w1', manager, {}, { warehouses: [north, spare] });
    expect(noMove.el.textContent).toContain('It still holds stock.');
    expect(noMove.link('Move stock')).toBeUndefined();
  });

  it('asks first, then sends active: false with every other field unchanged at the version read, and can bring it back', async () => {
    const edit = vi.fn(async (_id: string, body: { data: object; expected_version: number }) => record({ ...body.data, version: 4 }));
    const x = await render('warehouse', 'w3', manager, {}, { warehouses: [north, spare], record: record(), edit });
    x.button('Remove warehouse')!.click();
    x.fixture.detectChanges();
    const dialog = x.el.querySelector('[role=alertdialog]')!;
    expect(dialog.querySelector('h2')!.textContent!.trim()).toBe('Remove Spare warehouse?');
    expect(dialog.textContent).toContain(
      'It stops showing in Inventory and in the lists you pick from. Its past records stay, and you can bring it back later.',
    );
    // Cancel sends nothing.
    [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === 'Cancel')!.click();
    x.fixture.detectChanges();
    expect(x.el.querySelector('[role=alertdialog]')).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    x.button('Remove warehouse')!.click();
    x.fixture.detectChanges();
    x.el.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger')!.click();
    await until(
      () => edit.mock.calls.length === 1 && !x.page.saving(),
      () => x.fixture.detectChanges(),
    );
    x.fixture.detectChanges();
    const [id, body] = edit.mock.calls[0]! as unknown as [string, { client_uuid: string; expected_version: number; data: object }];
    expect(id).toBe('w3');
    expect(body.expected_version).toBe(3);
    expect(body.client_uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.data).toEqual({
      office_id: 'o',
      barangay_id: 'b1',
      name: 'Spare warehouse',
      active: false,
      provenance: { source: 'Sample setup (synthetic)', checked_at: '2026-12-01T00:00:00Z', expires_at: '2027-12-01T00:00:00Z' },
      address: 'Purok 1',
    });
    // Its stock was read again before removing.
    expect(x.stock.inventory.mock.calls.filter((c) => c[0] === 'w3').length).toBe(2);
    expect(x.el.querySelector('[role=alertdialog]')).toBeNull();
    expect(x.el.querySelector('.did-note')!.textContent).toContain('Removed. It no longer shows in Inventory or the pick-lists.');
    expect(x.el.querySelector('.rhead .pill')!.textContent!.trim()).toBe('Removed');
    expect(x.button('Remove warehouse')).toBeUndefined();
    x.button('Bring back')!.click();
    await until(
      () => edit.mock.calls.length === 2 && !x.page.saving(),
      () => x.fixture.detectChanges(),
    );
    x.fixture.detectChanges();
    const back = edit.mock.calls[1]![1] as unknown as { expected_version: number; data: { active: boolean } };
    expect(back.expected_version).toBe(4);
    expect(back.data.active).toBe(true);
    expect(x.el.querySelector('.did-note')!.textContent).toContain('Brought back.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['Spare warehouse is removed. You can bring it back here.', 'Spare warehouse is back in use.']);
    expect(x.button('Remove warehouse')).toBeDefined();
  });

  it('on a removed warehouse says so in one line and offers Bring back instead of Remove', async () => {
    const gone = { ...spare, active: false };
    const viewer = await render('warehouse', 'w3', ['View'], {}, { warehouses: [north, gone], record: record({ active: false }) });
    expect(viewer.el.textContent).toContain('Removed. It no longer shows in Inventory or the pick-lists.');
    expect(viewer.button('Bring back')).toBeUndefined();
    TestBed.resetTestingModule();
    const x = await render('warehouse', 'w3', manager, {}, { warehouses: [north, gone], record: record({ active: false }) });
    expect(x.button('Bring back')).toBeDefined();
    expect(x.button('Remove warehouse')).toBeUndefined();
  });

  it('after a version conflict says it changed and reads the warehouse again', async () => {
    const edit = vi.fn().mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'stale'));
    const x = await render('warehouse', 'w3', manager, {}, { warehouses: [north, spare], record: record(), edit });
    const reads = x.relief.warehouse.mock.calls.length;
    x.button('Remove warehouse')!.click();
    x.fixture.detectChanges();
    x.el.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger')!.click();
    await until(
      () => !!x.page.error() && x.relief.warehouse.mock.calls.length > reads,
      () => x.fixture.detectChanges(),
    );
    x.fixture.detectChanges();
    expect(x.el.querySelector('[role=alert]')!.textContent).toContain('Someone changed this warehouse just now, so nothing was saved.');
    expect(x.el.querySelector('[role=alertdialog]')).toBeNull();
  });
});
