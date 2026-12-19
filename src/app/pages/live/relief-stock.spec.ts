import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { InventoryContext, ReliefStockApi, StockLot, StockOutcome } from '../../core/relief-stock-api';
import { ReliefStockPage } from './relief-stock';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { until } from '../../../testing/until';

const person = (actions = ['View', 'Receive stock', 'Declare opening stock']): Person => ({
  id: 'staff-person',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const serverTime = '2026-10-17T10:00:00Z';
function lot(version = 2, declared = true): StockLot {
  return {
    lot_id: 'lot',
    lot_version: version,
    warehouse: { id: 'warehouse', version: 1, office_id: 'office', name: 'Warehouse', barangay_id: 'barangay' },
    item: { id: 'item', version: 7, office_id: 'office', name: 'Rice', unit_code: 'kg', precision: 3, active: true },
    lot_code: 'Batch',
    unit: { unit_code: 'kg', precision: 3, item_version: 7 },
    expiry_kind: 'not_applicable',
    expires_on: null,
    opening: declared
      ? {
          state: 'declared',
          declaration: {
            command_uuid: 'opening-key',
            movement_id: 'opening-movement',
            quantity: '0',
            unit: { unit_code: 'kg', precision: 3, item_version: 7 },
            source: 'Opening count',
            occurred_at: serverTime,
            recorded_at: serverTime,
            actor_user_id: 'staff-user',
            acting_person_id: 'staff-person',
          },
        }
      : { state: 'unknown', declaration: null },
    balance: {
      on_hand: declared ? '0' : null,
      reserved: declared ? '0' : null,
      quarantined: declared ? '0' : null,
      available: declared ? '0' : null,
      low_stock: declared ? false : null,
    },
    receive: { allowed: declared, reasons: declared ? [] : ['OPENING_UNKNOWN'] },
    server_time: serverTime,
  };
}
function outcome(uuid: string, kind: 'stock_receive' | 'stock_opening' = 'stock_receive'): StockOutcome {
  return {
    original: {
      command_uuid: uuid,
      kind,
      movement_id: 'movement',
      lot_id: 'lot',
      warehouse_id: 'warehouse',
      item_id: 'item',
      actor_user_id: 'staff-user',
      acting_person_id: 'staff-person',
      quantity: kind === 'stock_opening' ? '0' : '1.125',
      unit: { unit_code: 'kg', precision: 3, item_version: 7 },
      lot_before_version: 2,
      lot_after_version: 3,
      before: { on_hand: '0', reserved: '0', quarantined: '0' },
      after: { on_hand: '1.125', reserved: '0', quarantined: '0' },
      occurred_at: serverTime,
      recorded_at: serverTime,
    },
    current: { ...lot(4), balance: { on_hand: '5.125', reserved: '0', quarantined: '0', available: '5.125', low_stock: false } },
    server_time: serverTime,
  };
}
async function setup(requested?: string) {
  const current = signal(person()),
    signedIn = signal({ id: 'staff-person' }),
    viewingAs = signal<string | null>(null);
  const context: InventoryContext = {
    contract: 'S07-STOCK-1',
    capabilities: { view_inventory: true, receive_stock: true, declare_opening: true, view_ledger: true, recover_own_commands: true },
    dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
    warehouses: [lot().warehouse],
    items: [lot().item],
  };
  const api = {
    context: vi.fn().mockResolvedValue(context),
    inventory: vi.fn().mockResolvedValue({ items: [requested ? lot(1, false) : lot()], next_cursor: null, server_time: serverTime }),
    ledger: vi.fn().mockResolvedValue({ items: [], next_cursor: null, server_time: serverTime }),
    balance: vi.fn().mockResolvedValue(requested ? lot(1, false) : lot()),
    opening: vi.fn(),
    receive: vi.fn(),
    recover: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [ReliefStockPage],
    providers: [
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: ReliefStockApi, useValue: api },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            data: { view: 'stock-receive' },
            queryParamMap: { get: (key: string) => (key === 'lot' ? (requested ?? null) : null) },
          },
        },
      },
    ],
  }).overrideComponent(ReliefStockPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(ReliefStockPage);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  const page = fixture.componentInstance;
  if (!requested) await page.choose('lot');
  expect(page.selected()?.lot_id).toBe('lot');
  return { fixture, page, api, current, signedIn, viewingAs };
}
function enter(page: ReliefStockPage, quantity = '1.125') {
  page.set('quantity', quantity);
  page.set('source', 'Generated delivery record');
  page.set('provider', 'Generated supplier');
  page.set('reason', 'Stock received');
  page.set('occurred_at', '2026-01-01T00:00:00Z');
  page.set('confirmed', true);
}

describe('normal stock command safety', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('binds the transport dispatch guard to the retained actual actor before asynchronous refresh finishes', async () => {
    const { page, api, signedIn } = await setup();
    enter(page);
    let reject!: (error: unknown) => void;
    let guard!: () => boolean;
    api.receive.mockImplementation((_id: string, _body: unknown, captured: () => boolean) => {
      guard = captured;
      expect(guard()).toBe(true);
      return new Promise((_resolve, fail) => (reject = fail));
    });
    const request = page.submit();
    expect(api.receive).toHaveBeenCalledTimes(1);
    signedIn.set({ id: 'another-actor' });
    expect(guard()).toBe(false);
    reject(new DOMException('Request context changed', 'AbortError'));
    await request;
    expect(page.outcome()).toBeNull();
    expect(api.receive).toHaveBeenCalledTimes(1);
  });

  it('opens the explicitly linked current batch without declaring or receiving stock', async () => {
    const { page, api } = await setup('lot');
    expect(api.balance).toHaveBeenCalledTimes(1);
    expect(page.selected()?.opening.state).toBe('unknown');
    expect(page.selected()?.balance.on_hand).toBeNull();
    expect(page.input().quantity).toBe('');
    expect(api.opening).not.toHaveBeenCalled();
    expect(api.receive).not.toHaveBeenCalled();
  });

  it('retains exact uncertain body/UUID through edits and remount, without a replacement command', async () => {
    const { page, fixture, api } = await setup();
    enter(page);
    api.receive.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.submit();
    const original = structuredClone(page.pending());
    expect(original?.body.fields.quantity).toBe('1.125');
    page.set('quantity', '9.999');
    page.changeMode('opening');
    await page.choose('other');
    await page.submit();
    expect(page.pending()).toEqual(original);
    expect(page.input().quantity).toBe('1.125');
    expect(api.receive).toHaveBeenCalledTimes(1);
    fixture.destroy();
    const reloaded = TestBed.createComponent(ReliefStockPage);
    reloaded.detectChanges();
    await reloaded.whenStable();
    await vi.waitFor(() => expect(reloaded.componentInstance.busy()).toBe(false));
    expect(reloaded.componentInstance.pending()).toEqual(original);
    await reloaded.componentInstance.submit();
    expect(api.receive).toHaveBeenCalledTimes(1);
    await reloaded.componentInstance.sendOriginal();
    expect(api.receive).toHaveBeenCalledTimes(2);
    expect(api.receive.mock.calls[1].slice(0, 2)).toEqual(api.receive.mock.calls[0].slice(0, 2));
    reloaded.destroy();
  });

  it('treats own404 as unresolved, retains the marker and sends no automatic second command', async () => {
    const { page, api } = await setup();
    enter(page);
    api.receive.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.submit();
    const original = structuredClone(page.pending());
    api.recover.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    await page.recover();
    expect(page.pending()).toEqual(original);
    expect(page.error()).toContain('It may still be saved');
    await page.submit();
    expect(api.receive).toHaveBeenCalledTimes(1);
    expect(api.opening).not.toHaveBeenCalled();
    expect(api.recover).toHaveBeenCalledWith(original!.body.client_uuid, expect.any(AbortSignal));
  });

  it('keeps an original receipt distinct from a later current balance', async () => {
    const { page, api } = await setup();
    enter(page);
    api.receive.mockImplementation(async (_id: string, body: { client_uuid: string }) => outcome(body.client_uuid));
    await page.submit();
    expect(page.outcome()?.original.lot_after_version).toBe(3);
    expect(page.outcome()?.original.after.on_hand).toBe('1.125');
    expect(page.selected()?.lot_version).toBe(4);
    expect(page.selected()?.balance.on_hand).toBe('5.125');
    expect(page.pending()).toBeNull();
    expect(Object.keys(sessionStorage)).toHaveLength(0);
  });

  it('clears a previous success notice when preparing the next receive and keeps it cleared on a stale conflict', async () => {
    const { page, api } = await setup();
    enter(page);
    api.receive.mockImplementationOnce(async (_id: string, body: { client_uuid: string }) => outcome(body.client_uuid));
    await page.submit();
    // Owner (17 Dec 2026): the saved card says it; no line above the page repeats the toast.
    expect(page.outcome()).not.toBeNull();
    expect(page.notice()).toBe('');
    api.balance.mockResolvedValue(lot(4));
    await page.choose('lot');
    expect(page.selected()?.lot_version).toBe(4);
    expect(page.outcome()).toBeNull();
    expect(page.notice()).not.toContain('recorded');
    expect(page.notice()).not.toContain('original receipt');
    enter(page, '4');
    api.receive.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'Changed'));
    await page.submit();
    expect(api.receive).toHaveBeenCalledTimes(2);
    expect(api.receive.mock.calls[1][1]).toMatchObject({ expected_version: 4, fields: { quantity: '4' } });
    expect(page.conflict()).toBe(true);
    expect(page.outcome()).toBeNull();
    expect(page.notice()).not.toContain('recorded');
    expect(page.notice()).not.toContain('original receipt');
    expect(page.input().quantity).toBe('4');
    expect(page.pending()).toBeNull();
  });

  it('does not turn unknown opening into zero and explicitly declares zero with the current revisions', async () => {
    const { page, api } = await setup();
    page.selected.set(lot(2, false));
    enter(page);
    await page.submit();
    expect(api.receive).not.toHaveBeenCalled();
    expect(page.quantity(null)).toBe('Not counted');
    expect(page.quantity('0')).toBe('0');
    page.changeMode('opening');
    enter(page, '0');
    api.opening.mockImplementation(async (_id: string, body: { client_uuid: string }) => outcome(body.client_uuid, 'stock_opening'));
    await page.submit();
    expect(api.opening).toHaveBeenCalledWith(
      'lot',
      expect.objectContaining({ expected_version: 2, expected_item_version: 7, fields: expect.objectContaining({ quantity: '0' }) }),
      expect.any(Function),
    );
  });

  it('retains stale-version input and requires explicit comparison/adoption and reconfirmation', async () => {
    const { page, api } = await setup();
    enter(page);
    api.receive.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'Changed'));
    await page.submit();
    expect(page.pending()).toBeNull();
    expect(page.conflict()).toBe(true);
    expect(page.input().quantity).toBe('1.125');
    await page.submit();
    expect(api.receive).toHaveBeenCalledTimes(1);
    api.balance.mockResolvedValue(lot(5));
    await page.compare();
    expect(page.selected()?.lot_version).toBe(2);
    expect(page.latest()?.lot_version).toBe(5);
    page.adopt();
    expect(page.selected()?.lot_version).toBe(5);
    expect(page.conflict()).toBe(false);
    expect(page.input().quantity).toBe('1.125');
    expect(page.input().confirmed).toBe(false);
    await page.submit();
    expect(api.receive).toHaveBeenCalledTimes(1);
  });

  it('ignores a late successful write after the actor loses authority while preserving the old marker', async () => {
    const { page, fixture, api, current } = await setup();
    enter(page);
    let finish!: (value: StockOutcome) => void;
    api.receive.mockImplementation(
      () =>
        new Promise<StockOutcome>((r) => {
          finish = r;
        }),
    );
    const pending = page.submit(),
      uuid = page.pending()!.body.client_uuid;
    current.set(person([]));
    fixture.detectChanges();
    await fixture.whenStable();
    finish(outcome(uuid));
    await pending;
    expect(page.outcome()).toBeNull();
    expect(page.selected()).toBeNull();
    expect(page.context()).toBeNull();
    expect(Object.keys(sessionStorage)).toHaveLength(1);
  });

  it('blocks view-as writes even when stale capability flags say receive is allowed', async () => {
    const { page, api, fixture, viewingAs } = await setup();
    viewingAs.set('other-person');
    fixture.detectChanges();
    await fixture.whenStable();
    page.selected.set(lot());
    enter(page);
    expect(page.canWrite()).toBe(false);
    await page.submit();
    expect(api.receive).not.toHaveBeenCalled();
    expect(api.opening).not.toHaveBeenCalled();
  });

  it('never clears a pending marker for a mismatched original command response', async () => {
    const { page, api } = await setup();
    enter(page);
    api.receive.mockResolvedValue(outcome('OTHER-COMMAND'));
    await page.submit();
    expect(page.pending()).not.toBeNull();
    expect(page.outcome()).toBeNull();
    expect(Object.keys(sessionStorage)).toHaveLength(1);
  });

  it('accepts a canonical fixed-precision receipt without rewriting the original request body', async () => {
    const { page, api } = await setup();
    enter(page, '1.25');
    let originalBody = '';
    api.receive.mockImplementation(async (_id: string, body: { client_uuid: string; fields: { quantity: string } }) => {
      originalBody = JSON.stringify(body);
      const result = outcome(body.client_uuid);
      result.original.quantity = '1.250';
      return result;
    });
    await page.submit();
    expect(page.outcome()?.original.quantity).toBe('1.250');
    expect(page.pending()).toBeNull();
    expect(api.receive.mock.calls[0][1].fields.quantity).toBe('1.25');
    expect(JSON.stringify(api.receive.mock.calls[0][1])).toBe(originalBody);
  });

  const invalidReceipts: { name: string; mutate: (result: StockOutcome) => void }[] = [
    {
      name: 'unit code',
      mutate: (r) => {
        r.original.unit.unit_code = 'other';
      },
    },
    {
      name: 'unit precision',
      mutate: (r) => {
        r.original.unit.precision = 2;
      },
    },
    {
      name: 'item identity',
      mutate: (r) => {
        r.original.item_id = 'other-item';
      },
    },
    {
      name: 'warehouse identity',
      mutate: (r) => {
        r.original.warehouse_id = 'other-warehouse';
      },
    },
    {
      name: 'accepted item revision',
      mutate: (r) => {
        r.original.unit.item_version = 8;
      },
    },
    {
      name: 'lot before revision',
      mutate: (r) => {
        r.original.lot_before_version = 1;
      },
    },
    {
      name: 'lot after revision',
      mutate: (r) => {
        r.original.lot_after_version = 4;
      },
    },
    {
      name: 'missing actual actor',
      mutate: (r) => {
        r.original.actor_user_id = '';
      },
    },
  ];
  for (const { name, mutate } of invalidReceipts) {
    it('retains the marker when the original receipt has mismatched ' + name, async () => {
      const { page, api } = await setup();
      enter(page);
      api.receive.mockImplementation(async (_id: string, body: { client_uuid: string }) => {
        const result = outcome(body.client_uuid);
        mutate(result);
        return result;
      });
      await page.submit();
      expect(page.pending()).not.toBeNull();
      expect(page.outcome()).toBeNull();
      expect(page.error()).toContain('does not match');
      const key = Object.keys(sessionStorage)[0]!;
      expect(sessionStorage.getItem(key)).toBe(JSON.stringify(page.pending()));
    });
  }

  it('blocks original retry and recovery when stored bytes change, even with identical parsed data', async () => {
    const { page, api } = await setup();
    enter(page);
    api.receive.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.submit();
    const original = structuredClone(page.pending()),
      key = Object.keys(sessionStorage)[0]!;
    const changed = sessionStorage.getItem(key)! + '\n';
    sessionStorage.setItem(key, changed);
    await page.sendOriginal();
    await page.recover();
    await page.submit();
    expect(api.receive).toHaveBeenCalledTimes(1);
    expect(api.recover).not.toHaveBeenCalled();
    expect(page.storageError()).toBe(true);
    expect(page.pending()).toEqual(original);
    expect(sessionStorage.getItem(key)).toBe(changed);
  });

  it('does not clear altered storage when an in-flight original write succeeds', async () => {
    const { page, api } = await setup();
    enter(page);
    let finish!: (value: StockOutcome) => void;
    api.receive.mockImplementation(
      () =>
        new Promise<StockOutcome>((r) => {
          finish = r;
        }),
    );
    const promise = page.submit(),
      uuid = page.pending()!.body.client_uuid,
      key = Object.keys(sessionStorage)[0]!;
    const changed = sessionStorage.getItem(key)! + ' ';
    sessionStorage.setItem(key, changed);
    finish(outcome(uuid));
    await promise;
    expect(page.pending()?.body.client_uuid).toBe(uuid);
    expect(page.outcome()).toBeNull();
    expect(page.storageError()).toBe(true);
    expect(sessionStorage.getItem(key)).toBe(changed);
  });

  it('fails closed on malformed stored recovery data and never deletes it or issues a replacement', async () => {
    const { page, fixture, api } = await setup();
    enter(page);
    api.receive.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.submit();
    const key = Object.keys(sessionStorage)[0]!,
      malformed = '{"schema":1,"body":{"client_uuid":"not-valid"}}';
    sessionStorage.setItem(key, malformed);
    fixture.destroy();
    const reloaded = TestBed.createComponent(ReliefStockPage);
    reloaded.detectChanges();
    await reloaded.whenStable();
    await vi.waitFor(() => expect(reloaded.componentInstance.busy()).toBe(false));
    const restored = reloaded.componentInstance;
    expect(restored.storageError()).toBe(true);
    expect(restored.pending()).toBeNull();
    await restored.choose('lot');
    enter(restored);
    await restored.submit();
    await restored.sendOriginal();
    await restored.recover();
    expect(api.receive).toHaveBeenCalledTimes(1);
    expect(api.opening).not.toHaveBeenCalled();
    expect(api.recover).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(key)).toBe(malformed);
    reloaded.destroy();
  });
});

describe('stock page and the warehouse, item and cycle panel', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('reads the stock choices again after a warehouse or item is saved, but not during a stock command', async () => {
    const { page, api } = await setup();
    const reads = api.context.mock.calls.length;
    page.referencesChanged();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(api.context.mock.calls.length).toBe(reads + 1);
    page.writing.set(true);
    page.referencesChanged();
    expect(api.context.mock.calls.length).toBe(reads + 1);
  });
});

describe('AC 1.3 office assignment hint on stock work', () => {
  async function render(scope: { offices: number | null; extra: number | null }, warehouses = 0) {
    const current = signal(person()),
      signedIn = signal({ id: 'staff-person' }),
      viewingAs = signal<string | null>(null),
      hint = officeHint(scope);
    const context: InventoryContext = {
      contract: 'S07-STOCK-1',
      capabilities: { view_inventory: true, receive_stock: true, declare_opening: true, view_ledger: true, recover_own_commands: true },
      dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
      warehouses: warehouses ? [lot().warehouse] : [],
      items: [lot().item],
    };
    const api = {
      context: vi.fn().mockResolvedValue(context),
      inventory: vi.fn().mockResolvedValue({ items: [lot()], next_cursor: null, server_time: serverTime }),
      ledger: vi.fn().mockResolvedValue({ items: [], next_cursor: null, server_time: serverTime }),
      balance: vi.fn().mockResolvedValue(lot()),
      opening: vi.fn(),
      receive: vi.fn(),
      recover: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [ReliefStockPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, mode: 'api' } },
        { provide: ReliefStockApi, useValue: api },
        hint.provider,
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'stock-receive' }, queryParamMap: { get: () => null } } } },
      ],
    });
    const fixture = TestBed.createComponent(ReliefStockPage);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () => api.context.mock.calls.length > 0 && !fixture.componentInstance.busy() && text().includes('Choose warehouse and item'),
      () => fixture.detectChanges(),
    );
    if (!warehouses) await settleHint(fixture, hint.asked);
    else {
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, hint };
  }
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });
  it('explains stock work with no warehouse to staff who hold Relief & logistics', async () => {
    const { fixture, hint } = await render({ offices: 1, extra: 0 });
    expect(hint.asked).toEqual(['relief']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain('Stock work shows only warehouses assigned to you, and you have none yet.');
  });
  it('explains it to staff with no office either', async () => {
    const { fixture } = await render({ offices: 0, extra: 0 });
    expect(hintText(fixture)).toContain('stock and relief work (Relief & logistics) shows only records from the offices assigned to you');
  });
  it("stays hidden when the person's own scope has a warehouse", async () => {
    const { fixture } = await render({ offices: 1, extra: 1 });
    expect(hintText(fixture)).toBe('');
  });
  it('is not shown when warehouses are in scope', async () => {
    const { fixture, hint } = await render({ offices: 0, extra: 0 }, 1);
    expect(hint.asked).toEqual([]);
    expect(hintText(fixture)).toBe('');
  });
});

describe('Final-QA L-1 and L-3: a refused opening count', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  it('names each refused field by its label, sends nothing and keeps the confirmation while it is corrected', async () => {
    const { page, api } = await setup();
    page.selected.set(lot(2, false));
    page.changeMode('opening');
    enter(page, '10.0001');
    page.set('source', '');
    page.set('confirmed', true);
    await page.submit();
    expect(api.opening).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Some details need fixing. Nothing was sent; your entries are kept. Starting count (kg): enter a number with up to 3 decimal places; zero is allowed. Delivery proof: fill this in.',
    );
    expect(page.input().confirmed).toBe(true);
    page.set('quantity', '10');
    page.set('source', 'Generated opening count');
    expect(page.input().confirmed).toBe(true);
    api.opening.mockImplementation(async (_id: string, body: { client_uuid: string }) => outcome(body.client_uuid, 'stock_opening'));
    await page.submit();
    expect(api.opening).toHaveBeenCalledTimes(1);
  });
  it('still asks for the confirmation again after an edit when nothing was refused, and after a new batch', async () => {
    const { page } = await setup();
    page.selected.set(lot(2, false));
    page.changeMode('opening');
    enter(page, '1');
    page.set('quantity', '2');
    expect(page.input().confirmed).toBe(false);
    page.set('source', '');
    page.set('confirmed', true);
    await page.submit();
    expect(page.error()).toContain('Delivery proof: fill this in.');
    expect(page.input().confirmed).toBe(true);
    page.changeMode('receive');
    page.set('confirmed', true);
    page.set('quantity', '3');
    expect(page.input().confirmed).toBe(false);
  });
});

describe('board 33 B: stock actions in the header and a batch row that opens in place', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  it('opens the chosen row in place with its balance and Receive, and a second press closes it', async () => {
    const current = signal(person(['View', 'Adjust stock'])),
      signedIn = signal({ id: 'staff-person' }),
      viewingAs = signal<string | null>(null);
    const context: InventoryContext = {
      contract: 'S07-STOCK-1',
      capabilities: {
        view_inventory: true,
        receive_stock: true,
        adjust_stock: true,
        declare_opening: false,
        view_ledger: true,
        recover_own_commands: true,
      } as InventoryContext['capabilities'],
      dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
      warehouses: [lot().warehouse],
      items: [lot().item],
    };
    const unknown = lot(1, false);
    const api = {
      context: vi.fn().mockResolvedValue(context),
      inventory: vi.fn().mockResolvedValue({ items: [unknown], next_cursor: null, server_time: serverTime }),
      ledger: vi.fn(),
      balance: vi.fn().mockResolvedValue(unknown),
      opening: vi.fn(),
      receive: vi.fn(),
      recover: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [ReliefStockPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, mode: 'api' } },
        { provide: ReliefStockApi, useValue: api },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'inventory' }, queryParamMap: { get: () => null } } } },
      ],
    });
    const fixture = TestBed.createComponent(ReliefStockPage),
      el = fixture.nativeElement as HTMLElement,
      page = fixture.componentInstance;
    const text = () => {
      fixture.detectChanges();
      return el.textContent!;
    };
    await until(
      () => !page.busy() && page.lots().length === 1,
      () => fixture.detectChanges(),
    );
    // Owner's pick A (17 Dec 2026): Receive stock and Correct a count are the banner's buttons; no row of pages under
    // the tabs, and no "Stock recording" pill.
    expect([...el.querySelectorAll('app-page-frame a.btn')].map((a) => a.textContent!.trim())).toEqual([
      'Receive stock',
      'Correct a count',
    ]);
    expect(el.querySelector('app-relief-tabs .rsub')).toBeNull();
    expect(text()).not.toContain('Stock recording');
    // Review run 3 (19 Dec 2026): no hidden double-click; the chosen batch shows a Stock history link.
    expect(text()).toContain('Choose a batch to see what it holds and open its stock history.');
    expect(text()).not.toContain('Double-click');
    expect(el.querySelector('tr.lot')!.getAttribute('title')).toBeNull();
    expect(el.querySelector('tr.exp')).toBeNull();
    (el.querySelector('.rowbtn') as HTMLButtonElement).click();
    await until(
      () => !page.busy() && !!page.selected(),
      () => fixture.detectChanges(),
    );
    text();
    const exp = el.querySelector('tr.exp')!;
    expect(exp.textContent).toContain('On hand');
    expect(exp.textContent).toContain('No starting count yet');
    expect(exp.querySelector('a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-receive?lot=lot');
    expect([...exp.querySelectorAll('a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['Receive', '/sakuna/relief-and-logistics/stock-receive?lot=lot'],
      ['Stock history', '/sakuna/relief-and-logistics/stock-ledger?lot=lot'],
    ]);
    expect(el.querySelector('app-page-frame a.btn.ghost')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-adjust?lot=lot');
    expect(el.querySelector('.rowbtn')!.getAttribute('aria-expanded')).toBe('true');
    page.pick('lot');
    text();
    expect(el.querySelector('tr.exp')).toBeNull();
    // Relief plan B6 (18 Dec 2026): Correct a count needs Adjust stock, and Receive needs Receive stock (no button that
    // leads nowhere).
    current.set(person(['View']));
    page.context.set({ ...context, capabilities: { ...context.capabilities, receive_stock: false, adjust_stock: false } });
    page.pick('lot');
    text();
    expect([...el.querySelectorAll('app-page-frame a.btn')].map((a) => a.textContent!.trim())).toEqual([]);
    expect(el.querySelector('tr.exp a')).toBeNull();
  });
});

describe('relief plan (19 Dec 2026): Receive stock names only what the person can use', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  async function receive(actions: string[]) {
    const current = signal(person(actions)),
      signedIn = signal({ id: 'staff-person' }),
      viewingAs = signal<string | null>(null);
    const context: InventoryContext = {
      contract: 'S07-STOCK-1',
      capabilities: { view_inventory: true, receive_stock: true, declare_opening: true, view_ledger: true, recover_own_commands: true },
      dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
      warehouses: [lot().warehouse],
      items: [lot().item],
    };
    const api = {
      context: vi.fn().mockResolvedValue(context),
      // Two batches: with one, Receive stock opens it straight away and the hint is not needed.
      inventory: vi.fn().mockResolvedValue({ items: [lot(), { ...lot(), lot_id: 'lot-2' }], next_cursor: null, server_time: serverTime }),
      ledger: vi.fn().mockResolvedValue({ items: [], next_cursor: null, server_time: serverTime }),
      balance: vi.fn().mockResolvedValue(lot()),
      opening: vi.fn(),
      receive: vi.fn(),
      recover: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [ReliefStockPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, mode: 'api' } },
        { provide: ReliefStockApi, useValue: api },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'stock-receive' }, queryParamMap: { get: () => null } } } },
      ],
    });
    const fixture = TestBed.createComponent(ReliefStockPage),
      page = fixture.componentInstance;
    await until(
      () => !page.busy() && page.lots().length === 2,
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const batchLink = 'a[href="/sakuna/relief-and-logistics/batch-create"]';

  it('links New empty batch directly, and only for someone who can make one', async () => {
    const plain = await receive(['View', 'Receive stock']);
    expect(plain.textContent).toContain('Click the batch the stock goes into.');
    expect(plain.textContent).not.toContain('More ›');
    expect(plain.querySelector(batchLink)).toBeNull();
    TestBed.resetTestingModule();
    const catalogue = await receive(['View', 'Receive stock', 'Manage relief catalogue']);
    expect(catalogue.querySelector(batchLink)?.textContent).toBe('Make a new empty batch');
    expect(catalogue.textContent).not.toContain('More ›');
  });

  it('names the tick box by its label on the form when it is not ticked', async () => {
    const { page } = await setup();
    enter(page);
    page.set('confirmed', false);
    expect(page.problems(page.selected()!, page.input(), false)).toEqual([
      'Tick "I counted it and checked the batch, quantity, time and proof".',
    ]);
    page.changeMode('opening');
    enter(page, '0');
    page.set('reason', '');
    page.set('occurred_at', '');
    expect(page.problems(page.selected()!, page.input(), true)).toEqual([
      'When it was counted: fill this in.',
      'Why you are entering the starting count: fill this in.',
      'Tick "I counted it and checked the batch, quantity, time and proof".',
    ]);
  });
});
