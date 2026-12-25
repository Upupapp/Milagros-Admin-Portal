import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefApi, ReliefLot, ReliefItem, ReliefWarehouse } from '../../core/relief-api';
import { InventoryContext, ReliefStockApi, StockLot } from '../../core/relief-stock-api';
import { CreateBatch, StockBatchApi } from '../../core/stock-batch-api';
import { realDate } from '../../core/dates';
import { StockBatchCreatePage, joinedTail, validBatchPending } from './stock-batch-create';
import { until } from '../../../testing/until';
const actor: Person = {
  id: 'creator',
  name: 'Synthetic catalog staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Manage relief catalogue'] } } },
};
const stamp = '2026-10-24T00:00:00Z',
  provenance = { source: 'Synthetic reference', checked_at: stamp, expires_at: stamp };
const warehouse: ReliefWarehouse = {
  id: 'warehouse',
  version: 1,
  created_at: stamp,
  updated_at: stamp,
  office_id: 'office',
  barangay_id: 'bar',
  name: 'Synthetic warehouse',
  active: true,
  provenance,
};
const item: ReliefItem = {
  id: 'item',
  version: 1,
  created_at: stamp,
  updated_at: stamp,
  office_id: 'office',
  name: 'Synthetic rice',
  unit_code: 'kg',
  precision: 3,
  low_buffer: '0',
  active: true,
  provenance,
};
function metadata(body: CreateBatch): ReliefLot {
  return {
    ...body.data,
    id: body.client_uuid,
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    unit_code: 'kg',
    precision: 3,
    authority: 'unavailable',
  };
}
function stockLot(id: string): StockLot {
  return {
    lot_id: id,
    lot_version: 1,
    warehouse,
    item,
    lot_code: 'SYNTHETIC_PRIVATE_BATCH',
    unit: { unit_code: 'kg', precision: 3, item_version: 1 },
    expiry_kind: 'unknown',
    expires_on: null,
    opening: { state: 'unknown', declaration: null },
    balance: { on_hand: null, reserved: null, quarantined: null, available: null, low_stock: null },
    receive: { allowed: false, reasons: ['OPENING_UNKNOWN'] },
    server_time: stamp,
  };
}
function setup() {
  const who = signal(structuredClone(actor)),
    viewAs = signal(false);
  let submitted: CreateBatch | null = null;
  const api = {
    create: vi.fn(async (body: CreateBatch) => {
      submitted = body;
      return metadata(body);
    }),
    current: vi.fn(async (id: string, _signal?: AbortSignal): Promise<ReliefLot> => {
      if (!submitted) throw Error('No submission');
      return { ...metadata(submitted), id };
    }),
  };
  const context: InventoryContext = {
    contract: 'S07-STOCK-1',
    capabilities: { view_inventory: true, view_ledger: false, receive_stock: false, declare_opening: false, recover_own_commands: false },
    dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
    warehouses: [warehouse],
    items: [item],
  };
  const stock = {
    context: vi.fn(async () => context),
    balance: vi.fn(async (id: string, _signal?: AbortSignal) => stockLot(id)),
    opening: vi.fn(),
    receive: vi.fn(),
  };
  const refs = { warehouse: vi.fn(async () => warehouse), item: vi.fn(async () => item) };
  TestBed.configureTestingModule({
    imports: [StockBatchCreatePage],
    providers: [
      provideRouter([]),
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: AccessService, useValue: { current: who, signedIn: who, viewingAs: viewAs } },
      { provide: StockBatchApi, useValue: api },
      { provide: ReliefStockApi, useValue: stock },
      { provide: ReliefApi, useValue: refs },
    ],
  });
  const fixture = TestBed.createComponent(StockBatchCreatePage);
  return { fixture, page: fixture.componentInstance, api, stock, refs, who, viewAs };
}
async function ready(s: ReturnType<typeof setup>) {
  s.fixture.detectChanges();
  await until(
    () => !!s.page.context() && !s.page.busy(),
    () => s.fixture.detectChanges(),
  );
  await s.page.select('warehouse', 'item');
  s.page.set('code', 'SYNTHETIC_PRIVATE_BATCH');
  s.page.set('expiry', 'unknown');
  s.page.prepareReview();
  expect(s.page.canSubmit()).toBe(true);
}
describe('empty batch creation and current identity safety', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  it('says what is still missing under the form and enables Create batch once it is complete', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    const text = () => {
      s.fixture.detectChanges();
      return (s.fixture.nativeElement as HTMLElement).textContent!;
    };
    const create = () =>
      [...(s.fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent!.includes('Create batch'))!;
    expect(s.page.form().warehouse).not.toBe('');
    expect(s.page.missing()).toBe('Choose an item');
    expect(text()).toContain('Choose an item');
    expect(create().disabled).toBe(true);
    await s.page.select('warehouse', 'item');
    s.page.set('code', 'SAMPLE-BATCH-1');
    expect(s.page.missing()).toBe('Choose the expiry');
    s.page.set('expiry', 'known');
    expect(s.page.missing()).toBe('Choose the expiry date');
    s.page.set('date', '2020-01-31');
    expect(s.page.pastExpiry()).toBe(true);
    expect(text()).toContain('This date has already passed.');
    s.page.set('date', '2999-01-31');
    expect(s.page.pastExpiry()).toBe(false);
    expect(text()).not.toContain('This date has already passed.');
    s.page.set('date', '2027-01-31');
    expect(s.page.missing()).toBe('');
    expect(s.page.review()).toBe(false);
    expect(s.page.canSubmit()).toBe(true);
    expect(text()).not.toContain('Choose the expiry date');
    expect(create().disabled).toBe(false);
  });
  it('a batch typed and not made asks before it is left, and its refusal is brought into view (25 Dec 2026)', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    const el = s.fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    el.click();
    expect(s.page.typed.leave()).toBe(true);
    const item = el.querySelector<HTMLSelectElement>('select[name="batch-expiry"]')!;
    item.value = item.options[item.options.length - 1].value;
    item.dispatchEvent(new Event('change', { bubbles: true }));
    expect(s.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This batch isn’t made yet. Leave this page and discard what you entered?');
    const press = el.querySelector('button')!;
    press.focus();
    press.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    s.page.error.set('This batch could not be made. Nothing was saved.');
    s.fixture.detectChanges();
    expect(document.activeElement?.textContent).toContain('This batch could not be made.');
    ask.mockRestore();
  });
  it('does not offer "Not known yet" for expiry, and says why: such a batch could never take stock (bug seen 24 Dec 2026)', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    await s.page.select('warehouse', 'item');
    s.fixture.detectChanges();
    const root = s.fixture.nativeElement as HTMLElement;
    const sel = root.querySelector<HTMLSelectElement>('select[name="batch-expiry"]')!;
    expect([...sel.options].map((o) => o.value)).toEqual(['', 'known', 'not_applicable']);
    expect(sel.getAttribute('aria-describedby')).toBe('batch-expiry-why');
    expect(root.querySelector('#batch-expiry-why')!.textContent).toContain('can’t be received, moved or handed out');
  });
  it('creates metadata once then reads canonical current and unknown opening, never physical stock', async () => {
    const s = setup();
    await ready(s);
    await s.page.submit();
    const body = s.api.create.mock.calls[0][0];
    expect(Object.keys(body).sort()).toEqual(['client_uuid', 'data']);
    expect(body.data).toEqual({
      warehouse_id: 'warehouse',
      item_id: 'item',
      lot_code: 'SYNTHETIC_PRIVATE_BATCH',
      expiry_kind: 'unknown',
      expires_on: null,
    });
    expect(s.api.current.mock.calls[0][0]).toBe(body.client_uuid);
    expect(s.page.received()).toBe(true);
    expect(s.page.balance()?.balance.on_hand).toBeNull();
    expect(s.stock.opening).not.toHaveBeenCalled();
    expect(s.stock.receive).not.toHaveBeenCalled();
    await s.page.submit();
    expect(s.api.create).toHaveBeenCalledTimes(1);
  });
  it('Walkthrough (23 Dec 2026): a normal save never shows We could not confirm; a save that ends unconfirmed does', async () => {
    const s = setup();
    await ready(s);
    const text = () => {
      s.fixture.detectChanges();
      return (s.fixture.nativeElement as HTMLElement).textContent!;
    };
    const create = s.api.create.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.api.create.mockImplementationOnce(async (b) => {
      await gate;
      return create(b);
    });
    const saving = s.page.submit();
    expect(s.page.writing()).toBe(true);
    expect(text()).not.toContain('We could not confirm the new batch');
    release();
    await saving;
    expect(s.page.current()).not.toBeNull();
    expect(text()).not.toContain('We could not confirm the new batch');
    TestBed.resetTestingModule();
    sessionStorage.clear();
    const t = setup();
    await ready(t);
    t.api.current.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'Read failed'));
    await t.page.submit();
    t.fixture.detectChanges();
    const shown = (t.fixture.nativeElement as HTMLElement).textContent!;
    expect(shown).toContain('We could not confirm the new batch');
    expect(shown).toContain('couldn’t be read back');
  });
  it('retains a known creation after readback failure without another POST', async () => {
    const s = setup();
    await ready(s);
    s.api.current.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'Read failed'));
    await s.page.submit();
    expect(s.page.received()).toBe(true);
    expect(s.page.pending()?.received).toBe(true);
    expect(s.page.current()).toBeNull();
    await s.page.readCurrent();
    expect(s.page.current()).not.toBeNull();
    expect(s.api.create).toHaveBeenCalledTimes(1);
  });
  it('labels uncertain readback existence only and keeps404 unresolved without retry/new reference', async () => {
    const s = setup();
    await ready(s);
    const create = s.api.create.getMockImplementation()!;
    s.api.create.mockImplementationOnce(async (b) => {
      await create(b);
      throw new ApiError(0, 'NETWORK', 'Lost');
    });
    await s.page.submit();
    const frozen = JSON.stringify(s.page.pending()?.body);
    await s.page.readCurrent();
    expect(s.page.received()).toBe(false);
    expect(s.page.notice()).toContain('It is not clear which earlier request made it');
    s.api.current.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Missing'));
    await s.page.readCurrent();
    expect(s.page.error()).toContain('It may still have been created');
    await s.page.submit();
    expect(s.api.create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(s.page.pending()?.body)).toBe(frozen);
  });
  it('blocks a mismatched current reference without overwrite or substitution', async () => {
    const s = setup();
    await ready(s);
    const current = s.api.current.getMockImplementation()!;
    s.api.current.mockImplementationOnce(async (id, signal) => ({ ...(await current(id, signal)), lot_code: 'Different record' }));
    await s.page.submit();
    expect(s.page.pending()).not.toBeNull();
    expect(s.page.current()).toBeNull();
    expect(s.page.error()).toContain('does not match');
    expect(s.stock.balance).not.toHaveBeenCalled();
  });
  it('does not claim idempotent duplicate success; retains details for an explicit new review', async () => {
    const s = setup();
    await ready(s);
    s.api.create.mockRejectedValueOnce(new ApiError(409, 'DUPLICATE', 'Code exists'));
    await s.page.submit();
    expect(s.page.received()).toBe(false);
    expect(s.page.pending()).toBeNull();
    expect(s.page.review()).toBe(false);
    expect(s.page.form().code).toBe('SYNTHETIC_PRIVATE_BATCH');
    expect(s.api.current).not.toHaveBeenCalled();
  });
  it('requires acknowledgment of captured unit drift before the separate stock-recording link', async () => {
    const s = setup();
    await ready(s);
    const create = s.api.create.getMockImplementation()!,
      current = s.api.current.getMockImplementation()!;
    s.api.create.mockImplementationOnce(async (b) => ({ ...(await create(b)), unit_code: 'L', precision: 0 }));
    s.api.current.mockImplementationOnce(async (id, signal) => ({ ...(await current(id, signal)), unit_code: 'L', precision: 0 }));
    s.stock.balance.mockImplementationOnce(async (id) => ({ ...stockLot(id), unit: { unit_code: 'L', precision: 0, item_version: 2 } }));
    await s.page.submit();
    s.fixture.detectChanges();
    expect(s.page.unitDrift()).toBe(true);
    expect(s.page.unitAcknowledged()).toBe(false);
    expect(s.fixture.nativeElement.textContent).not.toContain('Add stock to this batch');
    s.page.useCurrent();
    expect(s.page.pending()).not.toBeNull();
    s.page.unitAcknowledged.set(true);
    s.page.useCurrent();
    expect(s.page.pending()).toBeNull();
    expect(s.stock.opening).not.toHaveBeenCalled();
  });
  it('clears protected batch details on current denial and blocks view-as creation', async () => {
    const s = setup();
    await ready(s);
    s.api.current.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'Revoked'));
    await s.page.submit();
    s.fixture.detectChanges();
    expect(s.page.authorityLost()).toBe(true);
    expect(s.fixture.nativeElement.textContent).not.toContain('SYNTHETIC_PRIVATE_BATCH');
    s.viewAs.set(true);
    s.fixture.detectChanges();
    expect(s.page.canCreate()).toBe(false);
  });
  it('ignores a prior actor’s late creation response', async () => {
    const s = setup();
    await ready(s);
    let resolve!: (r: ReliefLot) => void, body!: CreateBatch;
    s.api.create.mockImplementationOnce(async (b) => {
      body = b;
      return new Promise((r) => (resolve = r));
    });
    const task = s.page.submit();
    s.who.set({ ...actor, id: 'another-actor' });
    s.fixture.detectChanges();
    resolve(metadata(body));
    await task;
    s.fixture.detectChanges();
    expect(s.page.received()).toBe(false);
    expect(s.page.current()).toBeNull();
    expect(s.page.pending()).toBeNull();
    expect(s.api.current).not.toHaveBeenCalled();
  });
  it('validates explicit expiry without inferring usability or accepting stock input in a retained body', () => {
    expect(realDate('2026-02-30')).toBe(false);
    expect(realDate('2024-02-29')).toBe(true);
    const p = {
      schema: 1,
      actor: 'a',
      received: false,
      preview: { unit_code: 'kg', precision: 3, item_version: 1, warehouse_version: 1 },
      body: {
        client_uuid: '10000000-0000-4000-8000-000000000001',
        data: { warehouse_id: 'w', item_id: 'i', lot_code: 'Code', expiry_kind: 'known', expires_on: '2020-01-01' },
      },
    };
    expect(validBatchPending(p, 'a')).toBe(true);
    expect(validBatchPending({ ...p, body: { ...p.body, data: { ...p.body.data, quantity: '1' } } }, 'a')).toBe(false);
    expect(validBatchPending({ ...p, body: { ...p.body, data: { ...p.body.data, expiry_kind: 'unknown' } } }, 'a')).toBe(false);
  });
});
describe('batch code and expiry as people read them (test matrix G, 24 Dec 2026)', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  it('G4.2: writes a known expiry as "30 Jun 2027"', () => {
    const s = setup();
    expect(s.page.expiryText('known', '2027-06-30')).toBe('30 Jun 2027');
    expect(s.page.expiryText('not_applicable', null)).toBe('Doesn’t expire');
  });
  it('follows the newest batch of the item, past the first 50 the server sends (25 Dec 2026)', async () => {
    const s = setup(),
      coded = (lot_code: string): StockLot => ({ ...stockLot(lot_code), lot_code });
    Object.assign(s.stock, {
      inventory: vi.fn(async (_warehouse: string, _item?: string, cursor?: string) =>
        cursor
          ? { items: [coded('FFP-2026-12-C')], next_cursor: null }
          : { items: Array.from({ length: 50 }, (_, i) => coded('FFP-2025-' + (i + 1))), next_cursor: 'next' },
      ),
    });
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    await s.page.select('warehouse', 'item');
    expect(s.page.suggestedCode()).toBe('FFP-2026-12-D');
  });
  it('G4.6: tells two codes run together from a code built on the suggestion', () => {
    expect(joinedTail('FFP-2026-12-C', 'FFP-2026-12-CFFP-BEN-A')).toBe('FFP-BEN-A');
    expect(joinedTail('FFP-2026-12-C', 'FFP-2026-12-C2')).toBe('');
    expect(joinedTail('FFP-2026-12-C', 'FFP-2026-12-C')).toBe('');
    expect(joinedTail('', 'FFP-BEN-A')).toBe('');
  });
  it('G4.6: a code typed after the suggested one is pointed out, and one click keeps only the typed code', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    await s.page.select('warehouse', 'item');
    const suggested = s.page.suggestedCode();
    expect(suggested).not.toBe('');
    expect(s.page.form().code).toBe(suggested);
    const el = () => {
      s.fixture.detectChanges();
      return s.fixture.nativeElement as HTMLElement;
    };
    expect(el().textContent).toContain('Type to replace it.');
    s.page.set('code', suggested + 'FFP-BEN-A');
    expect(el().textContent).toContain('This code reads as ' + suggested + ' and FFP-BEN-A run together.');
    const use = [...el().querySelectorAll('button')].find((b) => b.textContent!.includes('Use FFP-BEN-A only'))!;
    use.click();
    expect(s.page.form().code).toBe('FFP-BEN-A');
    expect(el().textContent).not.toContain('run together');
    expect(el().textContent).not.toContain('Type to replace it.');
  });
});
