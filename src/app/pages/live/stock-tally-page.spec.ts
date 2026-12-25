import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound } from '../../core/relief-current-round';
import { InventoryContext, LedgerEntry, ReliefStockApi, StockLot, WarehouseSummary } from '../../core/relief-stock-api';
import { until } from '../../../testing/until';
import { StockTallyPage } from './stock-tally-page';

const person: Person = {
  id: 'staff-person',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Receive stock'] } } },
};
const wh = (id: string, name: string): WarehouseSummary => ({ id, version: 1, office_id: 'o', name, barangay_id: 'b-' + id });
const main = wh('w1', 'Sample main warehouse'),
  annex = wh('w2', 'Sample annex');
const food = { id: 'i1', version: 1, office_id: 'o', name: 'Family food pack', unit_code: 'pack', precision: 0, active: true };
function lot(id: string, code: string, balance: Partial<StockLot['balance']>): StockLot {
  return {
    lot_id: id,
    lot_version: 1,
    warehouse: main,
    item: food,
    lot_code: code,
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    expiry_kind: 'known',
    expires_on: '2027-06-30',
    opening: { state: 'declared', declaration: {} as never },
    balance: { on_hand: '0', reserved: '0', quarantined: '0', available: '0', low_stock: false, ...balance },
    receive: { allowed: true, reasons: [] },
    server_time: '2026-12-22T00:00:00Z',
  };
}
let minute = 0;
const move = (kind: LedgerEntry['kind'], lotId: string, before: string | null, after: string, extra: Partial<LedgerEntry> = {}) =>
  ({
    kind,
    movement_id: 'm' + ++minute,
    lot_id: lotId,
    before: { on_hand: before, reserved: '0', quarantined: '0' },
    after: { on_hand: after, reserved: '0', quarantined: '0' },
    occurred_at: new Date(Date.UTC(2026, 11, 22, 0, minute)).toISOString(),
    recorded_at: new Date(Date.UTC(2026, 11, 22, 0, minute)).toISOString(),
    source: 'Sample source',
    reason: '',
    provider: null,
    ...extra,
  }) as LedgerEntry;

async function render(caps: Partial<InventoryContext['capabilities']> = {}, items = [food], record?: LedgerEntry[]) {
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
    warehouses: [main, annex],
    items,
  };
  // Two batches: 300 came in, 80 went to families, 10 moved out, 4 moved in, 2 fewer by count; 212 in stock, 20 held.
  const lots = [
    lot('a', 'SAMPLE-A', { on_hand: '200', reserved: '20', available: '180' }),
    lot('b', 'SAMPLE-B', { on_hand: '12', available: '12' }),
  ];
  const entries = record ?? [
    move('stock_opening', 'a', null, '100'),
    move('stock_receive', 'a', '100', '300', { provider: 'Sample donor', reference: 'DR-0001' }),
    move('stock_reserve', 'a', '300', '300'),
    move('stock_release', 'a', '300', '260', { source: 'Sample hand-out, Regular relief' }),
    move('stock_transfer_out', 'a', '260', '250', { counterpart_warehouse_id: 'w2' }),
    move('stock_adjustment', 'a', '250', '248', { reason: 'Two packs torn' }),
    move('stock_release', 'a', '248', '208'),
    move('stock_adjustment', 'a', '208', '200', { reason: 'Recount' }),
    move('stock_opening', 'b', null, '0', { source: 'Transfer from Sample annex' }),
    move('stock_transfer_in', 'b', '0', '4', { counterpart_warehouse_id: 'w2' }),
    move('stock_adjustment', 'b', '4', '12', { reason: 'Found in the back room' }),
  ];
  const stock = {
    context: vi.fn().mockResolvedValue(context),
    inventory: vi.fn().mockResolvedValue({ items: lots, next_cursor: null, server_time: '' }),
    ledger: vi.fn().mockResolvedValue({ items: entries, next_cursor: null, server_time: '' }),
  };
  TestBed.configureTestingModule({
    imports: [StockTallyPage],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal({ id: 'staff-person' }), viewingAs: signal(null) } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefStockApi, useValue: stock },
      { provide: ReliefApi, useValue: { barangays: vi.fn().mockResolvedValue([{ id: 'b-w1', name: 'Poblacion' }]) } },
      { provide: CurrentRound, useValue: { load: vi.fn(), rows: signal(null), summaries: signal([]) } },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { paramMap: convertToParamMap({ id: 'i1', warehouse: 'w1' }), queryParamMap: convertToParamMap({}), data: {} },
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(StockTallyPage),
    page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  await until(
    () => !page.busy() && (page.loaded() || page.notHere()),
    () => fixture.detectChanges(),
  );
  fixture.detectChanges();
  const text = () => {
    fixture.detectChanges();
    return el.textContent!.replace(/\s+/g, ' ');
  };
  return { fixture, page, el, text, stock };
}

describe('One item in one warehouse (plain stock tally, Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the row’s figures at the top, adding up with the moves and corrections named', async () => {
    const x = await render();
    expect(x.stock.inventory).toHaveBeenCalledWith('w1', 'i1', undefined, expect.anything());
    expect(x.stock.ledger.mock.calls[0]!.slice(0, 3)).toEqual(['i1', 'w1', undefined]);
    expect(x.el.querySelector('h2')!.textContent!.trim()).toBe('Family food pack');
    expect(x.text()).toContain('Sample main warehouse · Brgy. Poblacion');
    const tiles = [...x.el.querySelectorAll('.tally > div')].map((d) => [...d.children].map((c) => c.textContent!.trim()).join(' '));
    expect(tiles).toEqual([
      'Received 300 Deliveries and starting counts',
      'Handed out 80 To families',
      'In stock 212 packs 4 moved in · 10 moved out · 2 fewer after a count · 20 held for hand-out',
      'Expires 30 Jun 2027 In 2 batches',
    ]);
    expect(x.el.querySelector('.rhead .pill')!.textContent!.trim()).toBe('In stock');
    const links = [...x.el.querySelectorAll<HTMLAnchorElement>('.rfoot a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(links).toEqual([
      ['Receive stock', '/sakuna/relief-and-logistics/stock-receive?warehouse=w1&item=i1'],
      ['Open item', '/sakuna/relief-and-logistics/items/i1'],
      ['Open warehouse', '/sakuna/relief-and-logistics/warehouses/w1'],
    ]);
  });

  it('lists what came in and went out, newest first, ten to a page, each naming its batch with a link to it', async () => {
    const x = await render();
    const rows = () =>
      [...x.el.querySelectorAll('.hist tbody tr')].map((tr) =>
        [...tr.querySelectorAll('th, td')].slice(1).map((c) => c.textContent!.replace(/\s+/g, ' ').trim()),
      );
    expect(rows()).toEqual([
      ['Count corrected Found in the back room', '+8', 'SAMPLE-B'],
      ['Moved in from Sample annex', '+4', 'SAMPLE-B'],
      ['Count corrected Recount', '−8', 'SAMPLE-A'],
      ['Handed out Sample source', '−40', 'SAMPLE-A'],
      ['Count corrected Two packs torn', '−2', 'SAMPLE-A'],
      ['Moved to Sample annex', '−10', 'SAMPLE-A'],
      ['Handed out Sample hand-out, Regular relief', '−40', 'SAMPLE-A'],
      ['Delivery received From Sample donor · Ref. DR-0001', '+200', 'SAMPLE-A'],
      ['Starting count Sample source', '+100', 'SAMPLE-A'],
    ]);
    expect(x.el.querySelector('.hist tbody a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/inventory/b');
    // Holds and an empty batch opened for a move are not "came in or went out".
    expect(x.text()).not.toMatch(/Held for a family|quarantin|set aside/i);
  });

  it('says Could not count, never a wrong figure, when the record does not add up to what is in stock', async () => {
    const x = await render({}, [food], [move('stock_opening', 'a', null, '150')]);
    const tiles = [...x.el.querySelectorAll('.tally dd:not(.sub)')].map((d) => d.textContent!.trim());
    expect(tiles).toEqual(['—', '—', '212 packs', '30 Jun 2027']);
    expect(x.text()).toContain('Could not count what came in and went out.');
  });

  it('says a record too long to add up as it is, and leads to each batch’s own history instead (25 Dec 2026)', async () => {
    const x = await render();
    x.stock.ledger.mockResolvedValue({ items: [], next_cursor: 'more', server_time: '' });
    await x.page.load();
    expect(x.text()).toContain(
      'This item has more than 2,000 entries in this warehouse, so what came in and went out isn’t added up here. In stock is right. Open a batch to see its own history.',
    );
    expect(x.text()).not.toMatch(/Could not count|could not be read|Something went wrong|Try again/);
    const tiles = [...x.el.querySelectorAll('.tally dd:not(.sub)')].map((d) => d.textContent!.trim());
    expect(tiles).toEqual(['—', '—', '212 packs', '30 Jun 2027']);
    const batches = [...x.el.querySelectorAll('app-stock-list a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(batches).toEqual([
      ['SAMPLE-A', '/sakuna/relief-and-logistics/inventory/a'],
      ['SAMPLE-B', '/sakuna/relief-and-logistics/inventory/b'],
    ]);
  });

  it('shows only In stock and Expires to someone whose access does not include the stock record', async () => {
    const x = await render({ view_ledger: false });
    expect([...x.el.querySelectorAll('.tally dt')].map((d) => d.textContent!.trim())).toEqual(['In stock', 'Expires']);
    expect(x.stock.ledger).not.toHaveBeenCalled();
    expect(x.text()).toContain('Your access does not include the stock record.');
  });

  it('says the stock is not here for an item or warehouse the person does not work with', async () => {
    const x = await render({}, []);
    expect(x.page.notHere()).toBe(true);
    expect(x.text()).toContain('That stock is not here');
    expect(x.stock.inventory).not.toHaveBeenCalled();
  });
});
