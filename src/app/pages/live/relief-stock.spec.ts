import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { InventoryContext, ReliefStockApi, StockLot, StockOutcome } from '../../core/relief-stock-api';
import { DONOR_SUGGESTIONS, ReliefStockPage } from './relief-stock';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
import { StockBatchApi } from '../../core/stock-batch-api';
import type { CreateBatch } from '../../core/stock-batch-api';
import { nextBatchCode } from '../../core/relief-cycle-code';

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

  it('batches that could not be read are not "no batch here yet" (30 Dec 2026)', async () => {
    const { page, api } = await setup();
    expect(page.lotsRead()).toBe(true);
    api.inventory.mockRejectedValueOnce(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    await page.pickItem('item');
    expect(page.lots()).toEqual([]);
    expect(page.lotsRead()).toBe(false);
    expect(page.error()).not.toBe('');
    await page.readBatchesAgain();
    expect(page.lotsRead()).toBe(true);
    expect(page.lots()).toHaveLength(1);
    expect(page.error()).toBe('');
  });
  it('stock typed and not recorded asks before it is left; once recorded, nothing does (25 Dec 2026)', async () => {
    const { page, fixture } = await setup(),
      el = fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    el.dispatchEvent(new Event('click', { bubbles: true }));
    expect(page.typed.leave()).toBe(true);
    asTyped(el, () => enter(page));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This stock isn’t recorded yet. Leave this page and discard what you entered?');
    page.outcome.set(outcome('00000000-0000-4000-8000-000000000001'));
    expect(page.typed.leave()).toBe(true);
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

  it('keeps an unconfirmed receipt with a long supplier or donor (up to 1,000, as the server takes) across a reload', async () => {
    const { page, fixture, api } = await setup();
    enter(page);
    page.set('provider', 'd'.repeat(1000));
    page.set('confirmed', true);
    api.receive.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.submit();
    expect(page.pending()?.body.fields).toMatchObject({ provider: 'd'.repeat(1000) });
    fixture.destroy();
    const reloaded = TestBed.createComponent(ReliefStockPage);
    reloaded.detectChanges();
    await reloaded.whenStable();
    await vi.waitFor(() => expect(reloaded.componentInstance.busy()).toBe(false));
    expect(reloaded.componentInstance.pending()?.body.fields).toMatchObject({ provider: 'd'.repeat(1000) });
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
    // Walkthrough (22 Dec 2026): after a starting count the main button leads to the delivery.
    expect(page.nextLabel(page.outcome()!)).toBe('Add the delivery');
    expect(page.nextLabel(outcome('r'))).toBe('Receive more');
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

describe('AC 1.3 office assignment hint on stock work', () => {
  async function render(scope: { offices: number | null; extra: number | null }, warehouses = 0, unassigned = false) {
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
      ...(unassigned ? { unassigned: true } : {}),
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
      () =>
        api.context.mock.calls.length > 0 &&
        !fixture.componentInstance.busy() &&
        (text().includes('No warehouses yet') || text().includes('Where the stock goes') || text().includes('assigned to a warehouse')),
      () => fixture.detectChanges(),
    );
    if (!warehouses && !unassigned) await settleHint(fixture, hint.asked);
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
  it('tells someone with no warehouse assigned to ask for one, not that there are no warehouses (staging, 22 Dec 2026)', async () => {
    const { fixture } = await render({ offices: 0, extra: 0 }, 0, true);
    const text = (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('You aren’t assigned to a warehouse yet');
    expect(text).toContain('Ask the Super Admin.');
    expect(text).not.toContain('No warehouses yet');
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

describe('relief plan (19 Dec 2026): Receive stock names only what the person can use', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  async function receive(actions: string[], more: InventoryContext['warehouses'] = []) {
    const current = signal(person(actions)),
      signedIn = signal({ id: 'staff-person' }),
      viewingAs = signal<string | null>(null);
    const context: InventoryContext = {
      contract: 'S07-STOCK-1',
      capabilities: { view_inventory: true, receive_stock: true, declare_opening: true, view_ledger: true, recover_own_commands: true },
      dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
      warehouses: [lot().warehouse, ...more],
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
    // FI-59: the batch made on this page comes back as sent, with the reference as its id.
    const made = (body: CreateBatch) => ({
      id: body.client_uuid,
      version: 1,
      warehouse_id: body.data.warehouse_id,
      item_id: body.data.item_id,
      lot_code: body.data.lot_code,
      expiry_kind: body.data.expiry_kind,
      expires_on: body.data.expires_on,
      unit_code: 'kg',
      precision: 3,
    });
    const batches = { create: vi.fn(async (body: CreateBatch) => made(body)), current: vi.fn() };
    TestBed.configureTestingModule({
      imports: [ReliefStockPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, mode: 'api' } },
        { provide: ReliefStockApi, useValue: api },
        { provide: StockBatchApi, useValue: batches },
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
    return { el: fixture.nativeElement as HTMLElement, page, fixture, api, batches, made };
  }
  const options = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLOptionElement>('select[name="batch"] option')].map((o) => o.textContent!.trim());

  it('asks Warehouse, Item, then Batch, and offers A new batch only to someone who can make one (master table, 22 Dec 2026)', async () => {
    const { el: plain } = await receive(['View', 'Receive stock']);
    expect([...plain.querySelectorAll('form select')].map((x) => x.getAttribute('name'))).toEqual(['warehouse', 'item', 'batch']);
    expect(options(plain)).toEqual(['Choose the batch', 'Batch · 0 kg on hand · no expiry', 'Batch · 0 kg on hand · no expiry']);
    expect(plain.querySelector('a[href^="/sakuna/relief-and-logistics/batch-create"]')).toBeNull();
    expect(plain.textContent).not.toContain('More ›');
    TestBed.resetTestingModule();
    const { el: catalogue } = await receive(['View', 'Receive stock', 'Manage relief catalogue']);
    expect(options(catalogue).at(-1)).toBe('A new batch');
  });

  it('does not offer a removed warehouse (Remove warehouse, Ella, 22 Dec 2026)', async () => {
    const gone = { id: 'gone', version: 2, office_id: 'office', name: 'Old store', barangay_id: 'barangay', active: false };
    const { el } = await receive(['View', 'Receive stock'], [{ ...lot().warehouse, id: 'second', name: 'Annex', active: true }, gone]);
    expect([...el.querySelectorAll<HTMLOptionElement>('select[name="warehouse"] option')].map((o) => o.textContent!.trim())).toEqual([
      'Warehouse',
      'Annex',
    ]);
  });

  it('FI-59 (matrix G): opens on the warehouse this person last received into', async () => {
    localStorage.setItem('milagros-admin.relief-last-warehouse:staff-person', JSON.stringify('second'));
    try {
      const { page } = await receive(['View', 'Receive stock'], [{ ...lot().warehouse, id: 'second', name: 'Annex', active: true }]);
      expect(page.warehouse()).toBe('second');
    } finally {
      localStorage.removeItem('milagros-admin.relief-last-warehouse:staff-person');
    }
  });

  it('G-DATA-9 (matrix G): Supplier or donor suggests the usual sources; a name can still be typed after them', async () => {
    const { el, page, fixture } = await receive(['View', 'Receive stock']);
    await page.pickBatch('lot');
    await until(
      () => !!el.querySelector('input[name="provider"]'),
      () => fixture.detectChanges(),
    );
    const box = el.querySelector('input[name="provider"]') as HTMLInputElement;
    expect(box.getAttribute('list')).toBe('stock-donors');
    expect(box.maxLength).toBe(1000);
    expect([...el.querySelectorAll('#stock-donors option')].map((o) => o.getAttribute('value'))).toEqual([...DONOR_SUGGESTIONS]);
  });

  // FI-59 (24 Dec 2026): A new batch is made on Receive stock, then chosen, so a delivery is logged in one page.
  /** A box found by the words of its label (the label's text before its required mark). */
  const box = (el: HTMLElement, words: string) =>
    [...el.querySelectorAll('label')]
      .find((l) => (l.firstChild?.textContent ?? '').trim() === words)
      ?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select') ?? null;
  const pick = (control: HTMLInputElement | HTMLSelectElement, value: string) => {
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
  };
  const press = (el: HTMLElement, words: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === words)!;
  async function newBatch() {
    const t = await receive(['View', 'Receive stock', 'Manage relief catalogue']);
    await t.page.pickBatch('new');
    await until(
      () => !!box(t.el, 'Batch code'),
      () => t.fixture.detectChanges(),
    );
    return t;
  }

  it('FI-59: makes A new batch here with a suggested code, then chooses it to receive into', async () => {
    const { el, page, fixture, api, batches } = await newBatch();
    expect(el.querySelector('a[href^="/sakuna/relief-and-logistics/batch-create"]')).toBeNull();
    const suggested = nextBatchCode(['Batch', 'Batch'], 'Rice');
    await until(
      () => (box(el, 'Batch code') as HTMLInputElement).value === suggested,
      () => fixture.detectChanges(),
    );
    expect(press(el, 'Make the batch').disabled).toBe(true);
    expect(el.textContent).toContain('Fill in Expiry.');
    pick(box(el, 'Expiry')!, 'known');
    fixture.detectChanges();
    expect(el.textContent).toContain('Fill in Expiry date.');
    pick(box(el, 'Expiry')!, 'not_applicable');
    fixture.detectChanges();
    expect(box(el, 'Expiry date')).toBeNull();
    api.balance.mockImplementation(async (id: string) => ({ ...lot(2, false), lot_id: id, lot_code: suggested }));
    const reads = api.inventory.mock.calls.length;
    press(el, 'Make the batch').click();
    await until(
      () => !!page.selected() && page.selected()!.lot_id !== 'lot',
      () => fixture.detectChanges(),
    );
    const sent = batches.create.mock.calls[0]![0];
    expect(sent.data).toEqual({
      warehouse_id: 'warehouse',
      item_id: 'item',
      lot_code: suggested,
      expiry_kind: 'not_applicable',
      expires_on: null,
    });
    expect(page.selected()!.lot_id).toBe(sent.client_uuid);
    expect(page.batchChoice()).toBe(sent.client_uuid);
    // The batches are read again, so the new one is in the Batch box.
    expect(api.inventory.mock.calls.length).toBe(reads + 1);
    // An empty new batch needs its starting count first: 0 is filled in for the person to tick and save.
    expect(page.mode()).toBe('opening');
    expect(page.input().quantity).toBe('0');
    expect(page.input().reason).toBe('New batch, made empty just now');
    expect(page.input().confirmed).toBe(false);
  });

  it('offers “Not known yet” only on a server that records the expiry later (25 Dec 2026)', async () => {
    const old = await newBatch();
    const kinds = (el: HTMLElement) => [...box(el, 'Expiry')!.querySelectorAll('option')].map((o) => o.textContent!.trim());
    expect(kinds(old.el)).not.toContain('Not known yet');
    expect(old.el.textContent).toContain('stock with no expiry date can’t be received');
    old.page.expiryLater.set(true);
    old.fixture.detectChanges();
    expect(kinds(old.el)).toContain('Not known yet');
    expect(old.el.textContent).toContain('until its expiry is recorded on the batch’s page');
    pick(box(old.el, 'Expiry')!, 'unknown');
    old.fixture.detectChanges();
    press(old.el, 'Make the batch').click();
    await until(
      () => old.batches.create.mock.calls.length === 1,
      () => old.fixture.detectChanges(),
    );
    expect(old.batches.create.mock.calls[0]![0].data).toMatchObject({ expiry_kind: 'unknown', expires_on: null });
  });

  it('learns from the batches read whether the expiry can be recorded later', async () => {
    const { page, api } = await receive(['View', 'Receive stock', 'Manage relief catalogue']);
    expect(page.expiryLater()).toBe(false);
    // An item with no batch here yet: any batch in the warehouse says it.
    page.lots.set([]);
    api.inventory.mockResolvedValue({
      items: [{ ...lot(), record_expiry: { allowed: false, reasons: ['EXPIRY_ALREADY_RECORDED'] } }],
      next_cursor: null,
      server_time: serverTime,
    });
    await page.pickBatch('new');
    await until(() => page.expiryLater());
    expect(api.inventory).toHaveBeenLastCalledWith('warehouse', undefined, undefined, expect.anything());
  });

  it('FI-59: a reply that never came back is checked by its reference first, so a second press never makes two', async () => {
    const { el, page, fixture, api, batches, made } = await newBatch();
    pick(box(el, 'Expiry')!, 'not_applicable');
    batches.create.mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'No reply'));
    fixture.detectChanges();
    press(el, 'Make the batch').click();
    await until(
      () => !!page.batchError(),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('.newbatch [role="alert"]')!.textContent).toContain('It isn’t clear whether the batch was made.');
    expect((box(el, 'Batch code') as HTMLInputElement).readOnly).toBe(true);
    const sent = batches.create.mock.calls[0]![0];
    batches.current.mockResolvedValueOnce(made(sent));
    api.balance.mockImplementation(async (id: string) => ({ ...lot(), lot_id: id }));
    press(el, 'Check and make the batch').click();
    await until(
      () => page.selected()?.lot_id === sent.client_uuid,
      () => fixture.detectChanges(),
    );
    expect(batches.current).toHaveBeenCalledWith(sent.client_uuid, expect.anything());
    expect(batches.create).toHaveBeenCalledTimes(1);
  });

  it('FI-59: a refused code can be changed and sent as a new request', async () => {
    const { el, page, fixture, batches } = await newBatch();
    pick(box(el, 'Expiry')!, 'not_applicable');
    batches.create.mockRejectedValueOnce(new ApiError(409, 'DUPLICATE', 'Batch code already used'));
    fixture.detectChanges();
    press(el, 'Make the batch').click();
    await until(
      () => !!page.batchError(),
      () => fixture.detectChanges(),
    );
    expect(page.batchError()).not.toContain('It isn’t clear');
    expect((box(el, 'Batch code') as HTMLInputElement).readOnly).toBe(false);
    pick(box(el, 'Batch code')!, 'RICE-DONOR-A');
    fixture.detectChanges();
    press(el, 'Make the batch').click();
    await until(
      () => batches.create.mock.calls.length === 2,
      () => fixture.detectChanges(),
    );
    const [first, second] = batches.create.mock.calls.map((c) => c[0]);
    expect(second!.data.lot_code).toBe('RICE-DONOR-A');
    expect(second!.client_uuid).not.toBe(first!.client_uuid);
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
  it('refuses a delivery above 100,000 at once, a typing slip (E2E 22 Dec 2026)', async () => {
    const { page } = await setup();
    enter(page, '99999999999999');
    expect(page.problems(page.selected()!, page.input(), false)).toEqual([
      'Quantity received (kg): 99999999999999 is more than 100,000 at once. Check the number; record a bigger delivery in parts.',
    ]);
    enter(page, '100000');
    expect(page.problems(page.selected()!, page.input(), false)).toEqual([]);
  });
});
