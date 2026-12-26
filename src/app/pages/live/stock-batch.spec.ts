import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound } from '../../core/relief-current-round';
import { InventoryContext, LedgerEntry, ReliefStockApi, StockLot } from '../../core/relief-stock-api';
import { until } from '../../../testing/until';
import { StockBatchPage } from './stock-batch';

const person = (actions: string[]): Person => ({
  id: 'staff-person',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const lot: StockLot = {
  lot_id: 'lot-1',
  lot_version: 3,
  warehouse: { id: 'w1', version: 1, office_id: 'o', name: 'North warehouse', barangay_id: 'b1' },
  item: { id: 'i1', version: 1, office_id: 'o', name: 'Family food pack', unit_code: 'pack', precision: 0, active: true },
  lot_code: 'FFP-001',
  unit: { unit_code: 'pack', precision: 0, item_version: 1 },
  expiry_kind: 'known',
  expires_on: '2027-03-31',
  opening: {
    state: 'declared',
    declaration: {
      command_uuid: 'c',
      movement_id: 'm0',
      quantity: '100',
      unit: { unit_code: 'pack', precision: 0, item_version: 1 },
      source: 'Count',
      occurred_at: '2026-12-01T02:00:00Z',
      recorded_at: '2026-12-01T02:00:00Z',
      actor_user_id: 'u',
      acting_person_id: 'p',
    },
  },
  balance: { on_hand: '120', reserved: '15', quarantined: '5', available: '100', low_stock: false },
  receive: { allowed: true, reasons: [] },
  server_time: '2026-12-22T00:00:00Z',
};
const entry = (n: number, kind: LedgerEntry['kind'] = 'stock_receive'): LedgerEntry =>
  ({
    command_uuid: 'c' + n,
    kind,
    movement_id: 'm' + n,
    lot_id: 'lot-1',
    warehouse_id: 'w1',
    item_id: 'i1',
    actor_user_id: 'u',
    acting_person_id: 'p',
    quantity: String(n),
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    lot_before_version: n,
    lot_after_version: n + 1,
    before: { on_hand: '0', reserved: '0', quarantined: '0' },
    after: { on_hand: String(n), reserved: '0', quarantined: '0' },
    occurred_at: '2026-12-10T02:00:00Z',
    recorded_at: '2026-12-10T02:00:00Z',
    source: 'Delivery receipt',
    reason: '',
    provider: 'Sample donor ' + n,
    reference: 'DR-2026-' + String(n).padStart(4, '0'),
  }) as LedgerEntry;

/** Twelve movements over two server pages, oldest first as the server lists them: four deliveries, then other movements. */
const twelve = [
  [entry(1), entry(2), entry(3), entry(4), entry(10, 'stock_reserve'), entry(11, 'stock_reserve')],
  Array.from({ length: 6 }, (_, i) => entry(12 + i, 'stock_reserve')),
];

async function render(
  actions: string[],
  caps: Partial<InventoryContext['capabilities']> = {},
  balance?: () => Promise<StockLot>,
  pages = twelve,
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
    warehouses: [lot.warehouse],
    items: [lot.item],
  } as InventoryContext;
  const stock = {
    context: vi.fn().mockResolvedValue(context),
    balance: vi.fn(balance ?? (async () => structuredClone(lot))),
    ledger: vi.fn(async (_i: string, _w: string, _l?: string, cursor?: string) => {
      const n = Number(cursor ?? 0);
      return { items: pages[n]!, next_cursor: n + 1 < pages.length ? String(n + 1) : null, server_time: '' };
    }),
  };
  const relief = {
    warehouse: vi.fn().mockResolvedValue({ id: 'w1', address: 'Purok 2, beside the barangay hall', active: true }),
    item: vi.fn().mockResolvedValue({ id: 'i1', category: 'food', low_buffer: '20' }),
    barangays: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Tawad' }]),
  };
  TestBed.configureTestingModule({
    imports: [StockBatchPage],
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
        useValue: { snapshot: { paramMap: convertToParamMap({ lot: 'lot-1' }), queryParamMap: convertToParamMap({}), data: {} } },
      },
    ],
  });
  const fixture = TestBed.createComponent(StockBatchPage),
    page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  await until(
    () => !page.busy() && !page.readingLedger() && (!!page.lot() || page.notHere() || !!page.error()),
    () => fixture.detectChanges(),
  );
  fixture.detectChanges();
  const text = () => {
    fixture.detectChanges();
    return el.textContent!.replace(/\s+/g, ' ');
  };
  return { fixture, page, el, text, stock };
}

describe('a batch received before its expiry was known (25 Dec 2026)', () => {
  const later = (allowed = true): StockLot => ({
    ...structuredClone(lot),
    expiry_kind: 'unknown',
    expires_on: null,
    record_expiry: { allowed, reasons: allowed ? [] : ['ACTION_REQUIRED'] },
  });
  /** A box found by the words of its label (before its required mark). */
  const box = (el: HTMLElement, words: string) =>
    [...el.querySelectorAll('app-batch-expiry label')]
      .find((l) => (l.firstChild?.textContent ?? '').trim() === words)!
      .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
  const type = (control: HTMLInputElement | HTMLSelectElement, value: string) => {
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
  };
  const save = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('app-batch-expiry button[type="submit"]')!;

  it('records the expiry on the batch’s page; a lost answer sends the very same details again', async () => {
    let read: StockLot = later();
    const { fixture, el, text, stock } = await render(['View', 'Adjust stock'], {}, async () => read);
    const recordExpiry = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'No reply'))
      .mockResolvedValue({ current: lot });
    Object.assign(stock, { recordExpiry });
    expect(text()).toContain('Record when this batch expires');
    expect(save(el).disabled).toBe(true);
    type(box(el, 'Expiry'), 'known');
    fixture.detectChanges();
    type(box(el, 'How you know'), 'Printed on the box');
    // The date's box has just appeared: it is typed until the form has taken it.
    await until(
      () => {
        type(box(el, 'Expiry date'), '2027-03-31');
        fixture.detectChanges();
        return !save(el).disabled;
      },
      () => fixture.detectChanges(),
    );
    save(el).click();
    await until(
      () => save(el).textContent!.trim() === 'Check and save' && !save(el).disabled,
      () => fixture.detectChanges(),
    );
    expect(text()).toContain('It isn’t clear whether the expiry was saved.');
    read = structuredClone(lot);
    save(el).click();
    await until(
      () => !el.querySelector('app-batch-expiry'),
      () => fixture.detectChanges(),
    );
    expect(recordExpiry).toHaveBeenCalledTimes(2);
    expect(recordExpiry.mock.calls[1]).toEqual(recordExpiry.mock.calls[0]);
    expect(recordExpiry.mock.calls[0]).toEqual([
      'lot-1',
      {
        client_uuid: expect.any(String),
        expected_version: 3,
        expiry_kind: 'known',
        expires_on: '2027-03-31',
        reason: 'Printed on the box',
      },
    ]);
    expect(text()).toContain('31 Mar 2027');
  });

  it('keeps what was typed when the batch changed meanwhile, and sends it with the newest version', async () => {
    let read: StockLot = later();
    const { fixture, el, text, stock } = await render(['View', 'Adjust stock'], {}, async () => read);
    const recordExpiry = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale'))
      .mockResolvedValue({ current: lot });
    Object.assign(stock, { recordExpiry });
    type(box(el, 'Expiry'), 'not_applicable');
    type(box(el, 'How you know'), 'Water container');
    fixture.detectChanges();
    read = { ...later(), lot_version: 4 };
    save(el).click();
    await until(
      () => text().includes('What you typed is kept') && !save(el).disabled && stock.balance.mock.calls.length === 2,
      () => fixture.detectChanges(),
    );
    await until(
      () => fixture.componentInstance.lot()?.lot_version === 4,
      () => fixture.detectChanges(),
    );
    expect((box(el, 'How you know') as HTMLInputElement).value).toBe('Water container');
    save(el).click();
    await until(
      () => recordExpiry.mock.calls.length === 2,
      () => fixture.detectChanges(),
    );
    expect(recordExpiry.mock.calls[1]![1]).toMatchObject({ expected_version: 4, expiry_kind: 'not_applicable', expires_on: null });
  });

  it('asks before the page is left with the expiry filled in and not saved, and never after it is saved (25 Dec 2026)', async () => {
    let read: StockLot = later();
    const { fixture, page, el, stock } = await render(['View', 'Adjust stock'], {}, async () => read);
    Object.assign(stock, { recordExpiry: vi.fn().mockResolvedValue({ current: lot }) });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    type(box(el, 'Expiry'), 'not_applicable');
    type(box(el, 'How you know'), 'Water container');
    fixture.detectChanges();
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledExactlyOnceWith('This batch’s expiry isn’t saved. Leave this page and discard what you entered?');
    expect((box(el, 'How you know') as HTMLInputElement).value).toBe('Water container');
    read = structuredClone(lot);
    save(el).click();
    await until(
      () => !el.querySelector('app-batch-expiry'),
      () => fixture.detectChanges(),
    );
    expect(page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it('says who can record it to someone who can’t, and nothing on a server that can’t record it later', async () => {
    const { el } = await render(['View'], {}, async () => later(false));
    expect(el.querySelector('app-batch-expiry form')).toBeNull();
    expect(el.querySelector('app-batch-expiry')!.textContent).toContain('can correct stock counts');
    TestBed.resetTestingModule();
    const old = await render(['View'], {}, async () => ({ ...later(), record_expiry: undefined }));
    expect(old.el.querySelector('app-batch-expiry')).toBeNull();
  });
});

describe('a batch’s own page (master table, Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows what it holds, its item and warehouse, expiry and deliveries in two cards', async () => {
    const x = await render(['View']);
    const t = x.text();
    expect(x.el.querySelector('.rhead h2')!.textContent).toBe('Family food pack · FFP-001');
    expect(t).toContain('North warehouse · Brgy. Tawad');
    expect([...x.el.querySelectorAll('.bgrid > .rcard')]).toHaveLength(2);
    expect([...x.el.querySelectorAll('.rkv dt')].map((d) => d.textContent!.trim())).toEqual([
      'On hand',
      'Held for families',
      'Free to give',
    ]);
    // Free to give is the server's figure: the 5 packs it keeps back are never named (Ella, 22 Dec 2026).
    expect([...x.el.querySelectorAll('.rkv dd')].map((d) => d.textContent!.trim())).toEqual(['120 packs', '15 packs', '100 packs']);
    expect(t).not.toMatch(/set aside|set-aside|quarantin/i);
    const facts = [...x.el.querySelectorAll('.rrows > div')].map(
      (d) => d.querySelector('dt')!.textContent!.trim() + ': ' + d.querySelector('dd')!.textContent!.trim(),
    );
    expect(facts).toEqual([
      'Expires: 31 Mar 2027',
      'Starting count: 100 packs · counted 1 Dec 2026',
      'Low-stock level: 20 packs',
      'Item: Family food pack · Food',
      'Counted in: pack, whole numbers',
      'Warehouse: North warehouse',
      'Barangay: Barangay Tawad',
      'Address: Purok 2, beside the barangay hall',
    ]);
    // Three deliveries, newest first as the history lists them, and how many more.
    expect(
      [...x.el.querySelectorAll('.rcpts li')].map((li) => [
        li.querySelector('span')!.textContent!.trim(),
        li.querySelector('small')!.textContent,
      ]),
    ).toEqual([
      ['4 packs from Sample donor 4 · Ref. DR-2026-0004', '10 Dec 2026'],
      ['3 packs from Sample donor 3 · Ref. DR-2026-0003', '10 Dec 2026'],
      ['2 packs from Sample donor 2 · Ref. DR-2026-0002', '10 Dec 2026'],
    ]);
    expect(t).toContain('1 more in the history below.');
  });

  /** The amount of each row of the history on screen. */
  const amounts = (el: HTMLElement) =>
    [...el.querySelectorAll('app-stock-history tbody tr')].map((tr) => tr.querySelector('th small')!.textContent!.trim());

  it('shows the whole history newest first, read page by page from the server, ten entries a page (25 Dec 2026)', async () => {
    const x = await render(['View']);
    expect(x.stock.ledger).toHaveBeenCalledTimes(2);
    expect(x.page.entries()).toHaveLength(12);
    expect(amounts(x.el)).toEqual([17, 16, 15, 14, 13, 12, 11, 10, 4, 3].map((n) => n + ' packs'));
    x.page.histPage.set(1);
    x.fixture.detectChanges();
    expect(amounts(x.el)).toEqual(['2 packs', '1 pack']);
    expect(x.text()).not.toContain('Show newer changes');
  });

  it('a history longer than one reading says its newest changes are missing, and reads on from there', async () => {
    const x = await render(
      ['View'],
      {},
      undefined,
      Array.from({ length: 43 }, (_, i) => [entry(i + 1)]),
    );
    const press = () => {
      const button = [...x.el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Show newer changes')!;
      button.click();
      return until(
        () => !x.page.readingLedger(),
        () => x.fixture.detectChanges(),
      );
    };
    expect(x.stock.ledger).toHaveBeenCalledTimes(40);
    expect(x.text()).toContain('This batch has more than 40 changes. The newest aren’t here yet.');
    expect(x.text()).toContain('Newer deliveries may not be here yet: see the history below.');
    expect(amounts(x.el)[0]).toBe('40 packs');
    // Reading on fails once: what was read stays, and it can be pressed again.
    x.stock.ledger.mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'No reply'));
    await press();
    expect(x.text()).toContain('Newer changes could not be read.');
    expect(amounts(x.el)[0]).toBe('40 packs');
    await press();
    expect(amounts(x.el).slice(0, 4)).toEqual(['43 packs', '42 packs', '41 packs', '40 packs']);
    expect(x.page.entries()).toHaveLength(43);
    expect(x.text()).not.toMatch(/could not be read|aren’t here yet|may not be here yet/);
    expect(x.el.querySelector('.rcpts li')!.textContent).toContain('43 packs from Sample donor 43');
  });

  it('a history that could not be read is not “None yet” under Deliveries received', async () => {
    const x = await render(['View']);
    x.stock.ledger.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'No reply'));
    await x.page.load();
    await until(
      () => !x.page.readingLedger(),
      () => x.fixture.detectChanges(),
    );
    expect(x.text()).toContain('The history could not be read.');
    expect(x.el.querySelector('.rcpts')!.textContent!.trim()).toBe('They could not be read.');
  });

  it('offers each task only to someone who can do it, and always the way to its item and warehouse', async () => {
    const view = await render(['View']);
    const acts = (el: HTMLElement) => [...el.querySelectorAll('.bgrid a.btn')].map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(acts(view.el)).toEqual([
      ['Open item', '/sakuna/relief-and-logistics/items/i1'],
      ['Open warehouse', '/sakuna/relief-and-logistics/warehouses/w1'],
    ]);
    TestBed.resetTestingModule();
    const all = await render(['View', 'Receive stock', 'Adjust stock'], {
      receive_stock: true,
      adjust_stock: true,
      transfer_stock: true,
    });
    expect(acts(all.el).slice(0, 3)).toEqual([
      ['Receive into this batch', '/sakuna/relief-and-logistics/stock-receive?lot=lot-1'],
      ['Correct this count', '/sakuna/relief-and-logistics/stock-adjust?warehouse=w1&lot=lot-1'],
      ['Move stock', '/sakuna/relief-and-logistics/stock-move?warehouse=w1&lot=lot-1'],
    ]);
    expect(all.text()).not.toMatch(/set aside|set-aside|quarantin/i);
  });

  it('says a batch outside the person’s warehouses is not here, and returns to Inventory', async () => {
    const x = await render(['View'], {}, async () => {
      throw new ApiError(404, 'NOT_FOUND', 'Missing');
    });
    expect(x.page.notHere()).toBe(true);
    expect(x.el.querySelector('app-not-here')).not.toBeNull();
    expect(x.el.querySelector('.bgrid')).toBeNull();
  });

  it('says a link with a batch id the server cannot read is not here, with the way back and no Try again (matrix G N22.b)', async () => {
    const x = await render(['View'], {}, async () => {
      throw new ApiError(422, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid uuid' }]);
    });
    expect(x.page.notHere()).toBe(true);
    expect(x.page.error()).toBe('');
    expect(x.text()).toContain('That batch is not here');
    expect(x.text()).not.toMatch(/enter a valid ID|Try again/);
    const back = x.el.querySelector('app-not-here a') as HTMLAnchorElement;
    expect(back.textContent!.trim()).toBe('Back to Inventory');
    expect(back.getAttribute('href')).toBe('/sakuna/relief-and-logistics/inventory');
  });
});
