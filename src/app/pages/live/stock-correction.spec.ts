import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefStockApi, StockLot, InventoryContext, LedgerEntry } from '../../core/relief-stock-api';
import { reliefNowToMinute } from '../../core/relief-time';
import { CorrectStock, CorrectionOutcome, StockCorrectionApi, countAtoms, countText } from '../../core/stock-correction-api';
import { COUNT_REASONS, StockCorrectionPage, countReason, readCountReason } from './stock-correction';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
const actor: Person = {
  id: 'viewer',
  name: 'Synthetic inventory staff',
  role: 'Manager',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Adjust stock'] } } },
};
const lot = (): StockLot => ({
  lot_id: 'lot',
  lot_version: 3,
  warehouse: { id: 'warehouse', version: 1, office_id: 'office', name: 'Synthetic warehouse', barangay_id: 'bar' },
  item: { id: 'item', version: 1, office_id: 'office', name: 'Synthetic rice', unit_code: 'kg', precision: 3, active: true },
  lot_code: 'Synthetic batch',
  unit: { unit_code: 'kg', precision: 3, item_version: 1 },
  expiry_kind: 'unknown',
  expires_on: null,
  opening: {
    state: 'declared',
    declaration: {
      command_uuid: 'opening',
      movement_id: 'opening-move',
      quantity: '10.000',
      unit: { unit_code: 'kg', precision: 3, item_version: 1 },
      source: 'Opening source',
      occurred_at: '2026-10-23T00:00:00Z',
      recorded_at: '2026-10-23T00:00:00Z',
      actor_user_id: 'user',
      acting_person_id: 'viewer',
    },
  },
  balance: { on_hand: '10.000', reserved: '2.000', quarantined: '1.000', available: '7.000', low_stock: false },
  receive: { allowed: false, reasons: ['EXPIRY_UNKNOWN'] },
  adjust: { allowed: true, reasons: [] },
  server_time: '2026-10-24T00:00:00Z',
});
function outcome(body: CorrectStock): CorrectionOutcome {
  const l = lot(),
    after = countAtoms(body.fields.counted_on_hand, 3)!,
    delta = after - 10000n,
    changed = delta !== 0n;
  return {
    original: {
      command_uuid: body.client_uuid,
      kind: 'stock_adjustment',
      movement_id: changed ? 'movement' : null,
      changed,
      lot_id: 'lot',
      warehouse_id: 'warehouse',
      item_id: 'item',
      actor_user_id: 'user',
      acting_person_id: 'viewer',
      quantity: countText(delta, 3),
      counted_on_hand: countText(after, 3),
      unit: l.unit,
      lot_before_version: 3,
      lot_after_version: changed ? 4 : 3,
      before: { on_hand: '10.000', reserved: '2.000', quarantined: '1.000' },
      after: { on_hand: countText(after, 3), reserved: '2.000', quarantined: '1.000' },
      source: body.fields.source,
      reason: body.fields.reason,
      occurred_at: body.fields.occurred_at,
      recorded_at: new Date().toISOString(),
    },
    current: { ...l, lot_version: 6, balance: { ...l.balance, on_hand: '11.000', available: '8.000' } },
    server_time: new Date().toISOString(),
  };
}
/** The correction as the stock history returns it: the count went from 10.000 to 8.250, what is held kept. */
function correctionEntry(): LedgerEntry {
  return {
    command_uuid: 'correction',
    kind: 'stock_adjustment',
    movement_id: 'movement',
    lot_id: 'lot',
    warehouse_id: 'warehouse',
    item_id: 'item',
    actor_user_id: 'user',
    acting_person_id: 'viewer',
    quantity: '-1.750',
    unit: { unit_code: 'kg', precision: 3, item_version: 1 },
    lot_before_version: 3,
    lot_after_version: 4,
    before: { on_hand: '10.000', reserved: '2.000', quarantined: '1.000' },
    after: { on_hand: '8.250', reserved: '2.000', quarantined: '1.000' },
    occurred_at: '2026-12-15T02:00:00Z',
    recorded_at: '2026-12-15T02:00:05Z',
    source: 'Shelf count',
    reason: 'Counted after the flood',
    provider: null,
  };
}
function setup(withLedger = false) {
  const who = signal(structuredClone(actor)),
    viewAs = signal(false),
    l = lot();
  const context: InventoryContext = {
    contract: 'S07-STOCK-1',
    capabilities: {
      view_inventory: true,
      receive_stock: false,
      declare_opening: false,
      view_ledger: withLedger,
      recover_own_commands: true,
      adjust_stock: true,
    },
    dependencies: { stock_recording: 'available', entitlement: 'unavailable', distribution: 'unavailable' },
    warehouses: [l.warehouse],
    items: [l.item],
  };
  const stock = {
    context: vi.fn(async () => context),
    inventory: vi.fn(async () => ({ items: [l], next_cursor: null, server_time: l.server_time })),
    balance: vi.fn(async () => structuredClone(l)),
    ledger: vi.fn(async (_item: string, _warehouse: string, _lot?: string, _cursor?: string) => ({
      items: withLedger ? [correctionEntry()] : [],
      next_cursor: null as string | null,
    })),
  };
  const api = {
    correct: vi.fn(async (_id: string, body: CorrectStock) => outcome(body)),
    recover: vi.fn(async (_id: string, _signal?: AbortSignal): Promise<CorrectionOutcome> => {
      throw new ApiError(404, 'NOT_FOUND', 'Missing');
    }),
  };
  TestBed.configureTestingModule({
    imports: [StockCorrectionPage],
    providers: [
      provideRouter([]),
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } },
      { provide: AccessService, useValue: { current: who, signedIn: who, viewingAs: viewAs } },
      { provide: ReliefStockApi, useValue: stock },
      { provide: StockCorrectionApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(StockCorrectionPage);
  return { fixture, page: fixture.componentInstance, api, stock, who, viewAs };
}
async function ready(s: ReturnType<typeof setup>, count = '8.250') {
  s.fixture.detectChanges();
  await until(
    () => !!s.page.context() && !s.page.busy(),
    () => s.fixture.detectChanges(),
  );
  await s.page.choose('lot');
  s.page.set('count', count);
  s.page.set('occurred', reliefNowToMinute());
  s.page.set('source', 'SYNTHETIC_PRIVATE_COUNT_SOURCE');
  s.page.set('reason', 'Observed count difference');
  await s.page.prepareReview();
}
describe('stock correction original/current and command protection', () => {
  it('30 Dec 2026: batches that couldn’t be read are not "no batches yet", and the line goes once they are read', async () => {
    const s = setup(),
      el = s.fixture.nativeElement as HTMLElement;
    const text = () => {
      s.fixture.detectChanges();
      return el.textContent!.replace(/\s+/g, ' ');
    };
    s.stock.inventory.mockRejectedValueOnce(new ApiError(503, 'SERVICE_UNAVAILABLE', 'x'));
    await until(() => !!s.page.context() && !s.page.busy() && !!s.page.lotsLost(), text);
    expect(text()).toContain('The batches in this warehouse couldn’t be read.');
    expect(text()).toContain('The batches couldn’t be read just now');
    expect(text()).not.toContain('No batches in this warehouse yet');
    expect(s.page.error()).toBe('');
    [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Try again')!.click();
    await until(() => s.page.lots().length === 1 && !s.page.busy(), text);
    expect(text()).not.toContain('couldn’t be read');
    // Refused, there is nothing to try again, and still no "No batches".
    s.stock.inventory.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    await s.page.filters(s.page.warehouse(), '');
    expect(text()).toContain('The batches in this warehouse couldn’t be read.');
    expect(text()).not.toContain('No batches in this warehouse yet');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent!.trim() === 'Try again')).toBe(false);
    // With no warehouse chosen the line goes.
    await s.page.filters('', '');
    expect(text()).not.toContain('couldn’t be read');
  });
  it('binds initial and deliberate retry dispatch to retained actor and current authority', async () => {
    const s = setup();
    await ready(s);
    let guard!: () => boolean;
    s.api.correct.mockImplementationOnce(async (_id, body, g?: () => boolean) => {
      guard = g!;
      expect(guard()).toBe(true);
      throw new ApiError(0, 'NETWORK', 'Uncertain');
    });
    await s.page.submit();
    expect(guard()).toBe(true);
    const pending = s.page.pending();
    s.page.pending.set({ ...pending! });
    expect(guard()).toBe(false);
    s.page.pending.set(pending);
    s.page.context.update((c) => (c ? { ...c, capabilities: { ...c.capabilities, adjust_stock: false } } : c));
    expect(guard()).toBe(false);
    const calls = s.api.correct.mock.calls.length;
    await s.page.sendOriginal();
    expect(s.api.correct.mock.calls.length).toBe(calls);
  });
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  it('a count typed and not saved asks before it is left; a recorded one does not (25 Dec 2026)', async () => {
    const s = setup();
    await ready(s);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      el = s.fixture.nativeElement as HTMLElement;
    el.dispatchEvent(new Event('click', { bubbles: true }));
    expect(s.page.typed.leave()).toBe(true);
    asTyped(el, () => s.page.set('count', '7.5'));
    expect(s.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This count isn’t saved yet. Leave this page and discard what you entered?');
    ask.mockRestore();
  });
  it('records exact count, protects held/quarantine and separates immutable original from later current', async () => {
    const s = setup();
    await ready(s);
    expect(s.page.canSubmit()).toBe(true);
    await s.page.submit();
    const body = s.api.correct.mock.calls[0][1];
    expect(body.fields.counted_on_hand).toBe('8.250');
    expect(Object.keys(body.fields).sort()).toEqual(['counted_on_hand', 'occurred_at', 'reason', 'source']);
    expect(s.page.outcome()?.original.quantity).toBe('-1.750');
    expect(s.page.outcome()?.original.after.reserved).toBe('2.000');
    expect(s.page.outcome()?.current.balance.on_hand).toBe('11.000');
    expect(s.page.pending()).toBeNull();
  });
  it('after a correction, shows the batch’s Stock history as the Relief stock page does, in its words', async () => {
    const s = setup(true);
    await ready(s);
    await s.page.submit();
    await until(
      () => s.page.entries().length === 1,
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    const el = s.fixture.nativeElement as HTMLElement;
    const t = el.textContent!;
    expect(t).toContain('Stock history · Synthetic rice');
    expect(t).not.toContain('Stock record (can');
    const table = el.querySelector('app-stock-history table')!;
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent!.trim())).toEqual([
      'When it happened',
      'What happened',
      'On hand',
      'Held',
      'Proof',
    ]);
    const row = table.querySelector('tbody tr')!.textContent!;
    expect(row).toContain('Physical count correction');
    expect(row).toContain('was 10');
    expect(row).toContain('Counted after the flood');
    // Ella, 22 Dec 2026: stock kept back is not on the website, under any name.
    expect(t).not.toMatch(/set aside|set-aside|quarantin/i);
    expect(t).not.toMatch(/· held |Held and/);
  });
  it('edge matrix J29 (24 Dec 2026): a count time later than now says why Review stays off', async () => {
    const s = setup();
    await ready(s);
    s.page.set('occurred', new Date(Date.now() + 86_400_000).toISOString());
    expect(s.page.canSubmit()).toBe(false);
    expect(s.page.missing()).toBe('When you counted can’t be later than now');
    s.page.set('occurred', new Date(Date.now() - 1000).toISOString());
    expect(s.page.missing()).toBe('');
  });
  it('accepts completed unchanged count with no movement/version change, while current can have advanced', async () => {
    const s = setup();
    await ready(s, '10');
    await s.page.submit();
    expect(s.page.outcome()?.original).toMatchObject({
      changed: false,
      movement_id: null,
      quantity: '0.000',
      lot_before_version: 3,
      lot_after_version: 3,
    });
    expect(s.page.outcome()?.current.lot_version).toBe(6);
    expect(s.page.notice()).toBe('');
    expect(s.page.outcome()?.original.changed).toBe(false);
  });
  it('blocks below-held counts and allows counting unknown expiry without claiming it issuable', async () => {
    const s = setup();
    await ready(s, '2.999');
    expect(s.page.preview()?.protected).toBe(false);
    await s.page.submit();
    expect(s.api.correct).not.toHaveBeenCalled();
    s.page.set('count', '3.000');
    await s.page.prepareReview();
    expect(s.page.canSubmit()).toBe(true);
    expect(s.page.selected()?.receive.allowed).toBe(false);
  });
  it('retains uncertain body/ref across404; only deliberate exact retry repeats that original', async () => {
    const s = setup();
    await ready(s);
    s.api.correct.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Lost response'));
    await s.page.submit();
    const frozen = JSON.stringify(s.page.pending()?.body);
    await s.page.recover();
    expect(s.page.error()).toContain('This does not mean it was not saved');
    await s.page.submit();
    expect(s.api.correct).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(s.page.pending()?.body)).toBe(frozen);
    await s.page.sendOriginal();
    expect(s.api.correct).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(s.api.correct.mock.calls[1][1])).toBe(frozen);
  });
  it('requires explicit recount after stale rejection; adoption never silently reuses the old count/time', async () => {
    const s = setup();
    await ready(s);
    s.api.correct.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'Stale'));
    await s.page.submit();
    expect(s.page.pending()).toBeNull();
    expect(s.page.conflict()).toBe(true);
    expect(s.page.input().count).toBe('8.250');
    await s.page.compare();
    s.page.adopt();
    expect(s.page.input().count).toBe('');
    expect(s.page.input().occurred).toBe('');
    expect(s.page.canSubmit()).toBe(false);
  });
  it('clears private pending details after authority denial and blocks view-as creation', async () => {
    const s = setup();
    await ready(s);
    s.api.correct.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Lost'));
    await s.page.submit();
    s.api.recover.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'Revoked'));
    await s.page.recover();
    s.fixture.detectChanges();
    expect(s.page.authorityLost()).toBe(true);
    expect(s.fixture.nativeElement.textContent).not.toContain('SYNTHETIC_PRIVATE_COUNT_SOURCE');
    expect(s.page.outcome()).toBeNull();
    s.viewAs.set(true);
    s.fixture.detectChanges();
    expect(s.page.canAdjust()).toBe(false);
  });
  it('does not infer actual assignment from SuperAdmin or an absent additive capability', async () => {
    const s = setup();
    await ready(s);
    s.who.set({ ...actor, superAdmin: true });
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    s.page.context.update((c) => (c ? { ...c, capabilities: { ...c.capabilities, adjust_stock: undefined } } : c));
    expect(s.page.canAdjust()).toBe(false);
  });
  it('does not treat authority at another warehouse as permission for the selected lot', async () => {
    const s = setup();
    await ready(s);
    s.page.selected.update((l) => (l ? { ...l, adjust: { allowed: false, reasons: ['ASSIGNMENT_REQUIRED'] } } : l));
    expect(s.page.canAdjust()).toBe(true);
    expect(s.page.canSubmit()).toBe(false);
    await s.page.submit();
    expect(s.api.correct).not.toHaveBeenCalled();
  });
  it('retains recovery when a returned original changes the protected held quantity', async () => {
    const s = setup();
    await ready(s);
    s.api.correct.mockImplementationOnce(async (_id, body) => {
      const r = outcome(body);
      r.original.after.reserved = '1.000';
      return r;
    });
    await s.page.submit();
    expect(s.page.pending()).not.toBeNull();
    expect(s.page.outcome()).toBeNull();
    expect(s.page.error()).toContain('does not match');
  });
  it('ignores an old actor’s late result without exposing its retained source to the next actor', async () => {
    const s = setup();
    await ready(s);
    let resolve!: (r: CorrectionOutcome) => void;
    let body!: CorrectStock;
    s.api.correct.mockImplementationOnce(async (_id, b) => {
      body = b;
      return new Promise((r) => (resolve = r));
    });
    const task = s.page.submit();
    s.who.set({ ...actor, id: 'another-actor' });
    s.fixture.detectChanges();
    resolve(outcome(body));
    await task;
    s.fixture.detectChanges();
    expect(s.page.outcome()).toBeNull();
    expect(s.page.pending()).toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('SYNTHETIC_PRIVATE_COUNT_SOURCE');
  });
});

describe('board 35 A: the correction stepper', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  const text = (s: ReturnType<typeof setup>) => {
    s.fixture.detectChanges();
    return (s.fixture.nativeElement as HTMLElement).textContent!;
  };
  it('goes Choose batch › Count › Review and record, with the batch balances beside the steps', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    expect(s.page.step()).toBe(1);
    // Master table (22 Dec 2026): a Warehouse box, then a Batch box.
    expect(text(s)).toContain('Choose the batch you counted');
    const el = s.fixture.nativeElement as HTMLElement;
    expect([...el.querySelectorAll('select')].map((x) => x.getAttribute('name'))).toEqual(['warehouse', 'lot']);
    await s.page.filters('warehouse', '');
    await s.page.pickBatch('lot');
    expect(s.page.step()).toBe(2);
    const t = text(s);
    expect(t).toContain('Free to give');
    expect(t).toContain('Synthetic batch');
    expect(t).toContain('Count everything in the batch, held goods included.');
    expect(t).not.toMatch(/set aside|set-aside|quarantin/i);
    expect([...el.querySelectorAll('.rkv dt')].map((d) => d.textContent!.trim())).toEqual(['On hand', 'Held', 'Free to give']);
    expect(t).not.toContain('You can read this stock');
    s.page.choosing.set(true);
    expect(s.page.step()).toBe(1);
    expect(s.page.selected()?.lot_id).toBe('lot');
    // Next: Count goes on with no refusal of an earlier try left over it.
    s.page.error.set('An earlier refusal.');
    s.fixture.detectChanges();
    [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Next: Count')!.click();
    expect(s.page.step()).toBe(2);
    expect(s.page.error()).toBe('');
    s.page.set('count', '8.250');
    s.page.set('occurred', reliefNowToMinute());
    s.page.set('source', 'Counted by MDRRMO Staff 1');
    s.page.set('reason', 'Sample recount');
    await s.page.prepareReview();
    expect(s.page.step()).toBe(3);
    const r = text(s);
    expect(r).toContain('On hand → counted');
    expect(r).toContain('10.000 → 8.250 kg');
    expect(r).toContain('Save correction');
    s.page.review.set(false);
    expect(s.page.step()).toBe(2);
  });
  it('without a warehouse of their own there is nothing to count: it says so, with no empty steps (29 Dec 2026)', async () => {
    const s = setup();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    expect(s.page.noWarehouse()).toBe(false);
    s.page.context.set({
      ...s.page.context()!,
      unassigned: true,
      warehouses: [],
      capabilities: { ...s.page.context()!.capabilities, adjust_stock: false },
    });
    const t = text(s);
    expect(t).toContain('You aren’t assigned to a warehouse yet');
    expect(t).toContain('Ask the Super Admin.');
    expect(t).not.toContain('Choose batch');
    expect(t).not.toContain('You can read this stock');
  });
  it('says in one line why a person without Adjust stock can read but not record, and keeps the count locked', async () => {
    const s = setup();
    s.who.set({
      ...structuredClone(actor),
      tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
    });
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    expect(text(s)).toContain('You can read this stock, but not correct a count. Who can correct it: ');
    await s.page.pickBatch('lot');
    expect(s.page.step()).toBe(2);
    text(s);
    const fieldset = (s.fixture.nativeElement as HTMLElement).querySelector('form.count fieldset') as HTMLFieldSetElement;
    expect(fieldset.disabled).toBe(true);
    expect(s.page.canAdjust()).toBe(false);
  });
});
describe('Correct a count: end-to-end run (22 Dec 2026)', () => {
  it('refuses a count above 100,000 at once and says the unit as people do', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    await s.page.choose('lot');
    s.page.set('count', '99999999999999');
    s.fixture.detectChanges();
    expect(s.page.tooMany()).toBe(true);
    expect(s.page.valid()).toBe(false);
    expect((s.fixture.nativeElement as HTMLElement).textContent).toContain('That is more than 100,000 kg. Check the number you typed.');
    s.page.set('count', '100000');
    s.fixture.detectChanges();
    expect(s.page.tooMany()).toBe(false);
    expect((s.fixture.nativeElement as HTMLElement).textContent).not.toContain('That is more than');
    expect(s.page.unit('199', 'pack')).toBe('packs');
    expect(s.page.unit('1', 'pack')).toBe('pack');
    expect(s.page.unit('8.250', 'kg')).toBe('kg');
  });
});
describe('Correct a count after saving: end-to-end run (22 Dec 2026)', () => {
  const entry = (i: number): LedgerEntry => ({ ...correctionEntry(), movement_id: 'movement-' + i, reason: 'Sample entry ' + i });
  it('shows only the newest five history entries, read to the end of a long history, and links to the whole of it', async () => {
    const s = setup(true);
    // Eight server pages, oldest first: the newest entry is on the last one.
    s.stock.ledger.mockImplementation(async (_item, _warehouse, _lot, cursor) => {
      const n = Number(cursor ?? 0);
      return { items: [entry(n)], next_cursor: n < 7 ? String(n + 1) : null };
    });
    await ready(s);
    await s.page.submit();
    await until(
      () => s.page.entries().length === 8,
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    const el = s.fixture.nativeElement as HTMLElement;
    const rows = [...el.querySelectorAll('app-stock-history tbody tr')].map((r) => /Sample entry \d/.exec(r.textContent!)?.[0]);
    expect(rows).toEqual([7, 6, 5, 4, 3].map((n) => 'Sample entry ' + n));
    expect(el.textContent).toContain('The last 5 of 8 entries.');
    const whole = [...el.querySelectorAll('a')].find((a) => a.textContent?.includes('See the batch’s whole history'));
    expect(whole?.getAttribute('href')).toBe('/sakuna/relief-and-logistics/inventory/lot');
  });
  it('never calls old entries the latest: a history too long to read here is said, with the way to all of it (25 Dec 2026)', async () => {
    const s = setup(true),
      el = s.fixture.nativeElement as HTMLElement;
    s.stock.ledger.mockImplementation(async () => ({ items: [entry(0)], next_cursor: 'more' }));
    await ready(s);
    await s.page.submit();
    await until(
      () => s.page.historyLong(),
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    expect(el.querySelector('app-stock-history')).toBeNull();
    expect(el.textContent).toContain('This batch’s history is too long to show here.');
    expect(el.textContent).not.toContain('No entries yet');
    expect([...el.querySelectorAll('a')].some((a) => a.textContent?.includes('See the batch’s whole history'))).toBe(true);
  });
});

describe('a count typed in later (25 Dec 2026)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-25T02:00:00Z')); // 10:00 AM in Milagros
  });
  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
  });
  const at = (time: string) => new Date('2026-12-25T' + time + ':00+08:00').toISOString();
  let version = 1;
  /** One entry of a batch of packs: on hand before and after it, when it happened and when it was saved. */
  const entry = (kind: LedgerEntry['kind'], before: string | null, after: string, happened: string, saved = happened): LedgerEntry => ({
    ...correctionEntry(),
    kind,
    movement_id: 'movement-' + version,
    quantity: '1',
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    lot_before_version: version,
    lot_after_version: ++version,
    before: { on_hand: before, reserved: '0', quarantined: '0' },
    after: { on_hand: after, reserved: '0', quarantined: '0' },
    occurred_at: at(happened),
    recorded_at: at(saved),
  });
  /** 201 packs at 8:00; one given on paper at 8:30 and typed at 9:20; then `out` families after 9:00, each held, then given. */
  function morning(out: number): LedgerEntry[] {
    version = 1;
    let left = 200;
    const list = [entry('stock_opening', null, '201', '08:00'), entry('stock_release', '201', '200', '08:30', '09:20')];
    for (let i = 0; i < out; i++) {
      list.push(entry('stock_reserve', String(left), String(left), '09:' + (25 + i)));
      list.push(entry('stock_release', String(left), String(left - 1), '09:' + (25 + i)));
      left--;
    }
    return list;
  }
  const packs = (onHand: string): StockLot => {
    const l = lot();
    return {
      ...l,
      item: { ...l.item, name: 'Family food pack', unit_code: 'pack', precision: 0 },
      unit: { unit_code: 'pack', precision: 0, item_version: 1 },
      balance: { on_hand: onHand, reserved: '0', quarantined: '0', available: onHand, low_stock: false },
    };
  };
  /** The page with 200 packs counted at 9:00, and the history in pages of four, oldest first, as the server lists it. */
  async function counted(history: LedgerEntry[], onHand: string, count = '200') {
    const s = setup(true),
      el = s.fixture.nativeElement as HTMLElement;
    s.stock.balance.mockImplementation(async () => packs(onHand));
    s.stock.ledger.mockImplementation(async (_item, _warehouse, _lot, cursor) => {
      const from = Number(cursor ?? 0);
      return { items: history.slice(from, from + 4), next_cursor: from + 4 < history.length ? String(from + 4) : null };
    });
    s.fixture.detectChanges();
    await until(
      () => !!s.page.context() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    await s.page.choose('lot');
    s.page.set('count', count);
    s.page.setTime('2026-12-25T09:00');
    s.page.set('source', 'Counted by MDRRMO Staff 2');
    s.page.set('reason', 'Counting error');
    await s.page.prepareReview();
    s.fixture.detectChanges();
    const words = (n: Element | null) => (n?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      ...s,
      el,
      note: () => words(el.querySelector('.since p')),
      buttons: () => [...el.querySelectorAll<HTMLButtonElement>('.since button')].map(words),
      press: (label: string) => {
        [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => words(b) === label)!.click();
        s.fixture.detectChanges();
      },
      review: () => [...el.querySelectorAll<HTMLButtonElement>('form.count button')].find((b) => words(b) === 'Review count')!,
      all: () => words(el),
    };
  }

  it('says what went out after the count and gives the number for now, and the record says where it comes from', async () => {
    const s = await counted(morning(15), '185');
    expect(s.page.review()).toBe(false);
    expect(s.note()).toBe(
      '15 packs went out after 9:00 AM, so 185 should be there now, not 200. If that had already left when you counted, keep 200. Nothing is saved yet.',
    );
    expect(s.buttons()).toEqual(['Use 185 packs', 'Keep 200 packs']);
    expect(s.review().disabled).toBe(true);
    expect(s.all()).toContain('Choose an answer above');
    s.press('Use 185 packs');
    expect(s.page.step()).toBe(3);
    expect(s.all()).toContain('185 → 185 packs');
    expect(s.all()).toContain('The count matches.');
    expect(s.all()).toContain('200 packs counted 25 Dec 2026, 9:00 AM; 15 packs went out after that');
    await s.page.submit();
    expect(s.api.correct.mock.calls[0]![1].fields).toEqual({
      counted_on_hand: '185',
      occurred_at: '2026-12-25T02:00:00.000Z',
      source: 'Counted by MDRRMO Staff 2 · 200 packs counted 25 Dec 2026, 9:00 AM; 15 packs went out after that',
      reason: 'Counting error',
    });
  });

  it('keeps the 200 when those packs had left before the count and were only typed in after it', async () => {
    const s = await counted(morning(15), '185'),
      reads = s.stock.ledger.mock.calls.length;
    s.press('Keep 200 packs');
    expect(s.page.step()).toBe(3);
    expect(s.all()).toContain('185 → 200 packs');
    expect(s.all()).toContain('200 packs counted 25 Dec 2026, 9:00 AM, after 15 packs went out');
    // Back and Review count again: it was answered, so it isn't asked again.
    s.press('Back');
    expect(s.note()).toBe('');
    await s.page.prepareReview();
    expect(s.page.review()).toBe(true);
    expect(s.stock.ledger.mock.calls.length).toBe(reads);
    await s.page.submit();
    expect(s.api.correct.mock.calls[0]![1].fields).toEqual({
      counted_on_hand: '200',
      occurred_at: '2026-12-25T01:00:00.000Z',
      source: 'Counted by MDRRMO Staff 2 · 200 packs counted 25 Dec 2026, 9:00 AM, after 15 packs went out',
      reason: 'Counting error',
    });
  });

  it('takes 185 typed over the 200 as the number for now, instead of taking the 15 off it again', async () => {
    const s = await counted(morning(15), '185'),
      reads = s.stock.ledger.mock.calls.length;
    s.page.set('count', '185');
    s.fixture.detectChanges();
    expect(s.el.querySelector('.since')).toBeNull();
    await s.page.prepareReview();
    expect(s.page.review()).toBe(true);
    expect(s.page.input()).toMatchObject({ count: '185', occurred: '2026-12-25T02:00:00.000Z' });
    expect(s.stock.ledger.mock.calls.length).toBe(reads);
  });

  it('counts what came in too, and gives no number for now when more went out than was counted', async () => {
    const more = await counted([...morning(15), entry('stock_receive', '185', '285', '09:50')], '285');
    expect(more.note()).toBe(
      '15 packs went out and 100 packs came in after 9:00 AM, so 285 should be there now, not 200. If that had already happened when you counted, keep 200. Nothing is saved yet.',
    );
    TestBed.resetTestingModule();
    const less = await counted(morning(15), '185', '10');
    expect(less.note()).toBe(
      '15 packs went out after 9:00 AM. That is more than the 10 you counted. If that had already left when you counted, keep 10. If not, count again. Nothing is saved yet.',
    );
    expect(less.buttons()).toEqual(['Count again', 'Keep 10 packs']);
  });

  it('a newer count of the batch can only be answered by counting again', async () => {
    const s = await counted([...morning(5), entry('stock_adjustment', '195', '190', '09:40')], '190');
    expect(s.note()).toBe('This batch has a newer count, from 9:40 AM. Count it again now. Nothing is saved yet.');
    expect(s.buttons()).toEqual(['Count again']);
    s.press('Count again');
    expect(s.page.input()).toMatchObject({ count: '', occurred: '2026-12-25T02:00:00.000Z', reason: 'Counting error' });
    expect(document.activeElement).toBe(s.el.querySelector('input[name="counted-total"]'));
    expect(s.note()).toBe('');
  });

  it('goes straight on when nothing went out after the count, and reads no history for a count made now', async () => {
    const s = await counted([...morning(0), entry('stock_reserve', '200', '200', '09:30')], '200', '198');
    expect(s.page.review()).toBe(true);
    expect(s.page.input().occurred).toBe('2026-12-25T01:00:00.000Z');
    s.stock.ledger.mockClear();
    await s.page.choose('lot');
    s.page.set('count', '198');
    s.page.set('reason', 'Counting error');
    await s.page.prepareReview();
    expect(s.page.review()).toBe(true);
    expect(s.stock.ledger).not.toHaveBeenCalled();
  });

  it('a history that can’t be read or is too long is said before the count is kept, and the record says so', async () => {
    const s = await counted(morning(15), '185');
    s.stock.ledger.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Lost'));
    s.page.set('count', '201');
    await s.page.prepareReview();
    s.fixture.detectChanges();
    expect(s.page.review()).toBe(false);
    expect(s.note()).toContain('What went out or came in after 9:00 AM couldn’t be read. The server can');
    expect(s.buttons()).toEqual(['Try again', 'Keep 201 packs']);
    s.press('Try again');
    await until(
      () => s.note().startsWith('15 packs went out after 9:00 AM, so 186 should be there now, not 201.'),
      () => s.fixture.detectChanges(),
    );
    s.stock.ledger.mockImplementation(async () => ({ items: [], next_cursor: 'more' }));
    s.page.set('count', '200');
    await s.page.prepareReview();
    s.fixture.detectChanges();
    expect(s.note()).toBe(
      'What went out or came in after 9:00 AM can’t be checked for this batch. If anything did, count it again now. Nothing is saved yet.',
    );
    expect(s.buttons()).toEqual(['Count again', 'Keep 200 packs']);
    s.press('Keep 200 packs');
    expect(s.page.step()).toBe(3);
    expect(s.all()).toContain('200 packs counted 25 Dec 2026, 9:00 AM; anything handed out or received after that isn’t in this count');
  });

  it('on a busy day a refused save brings the first count back, and the number for now is worked out again', async () => {
    const s = await counted(morning(15), '185');
    s.press('Use 185 packs');
    s.api.correct.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'Stale'));
    await s.page.submit();
    expect(s.page.conflict()).toBe(true);
    // One more family was served in between.
    const later = morning(16);
    s.stock.balance.mockImplementation(async () => packs('184'));
    s.stock.ledger.mockImplementation(async () => ({ items: later, next_cursor: null }));
    await s.page.compare();
    s.page.adopt();
    expect(s.page.input()).toMatchObject({ count: '200', occurred: '2026-12-25T01:00:00.000Z' });
    await s.page.prepareReview();
    s.fixture.detectChanges();
    expect(s.note()).toContain('16 packs went out after 9:00 AM, so 184 should be there now, not 200.');
    expect(s.buttons()).toEqual(['Use 184 packs', 'Keep 200 packs']);
  });
});

describe('why a count differs, from a list with a note (matrix G G-DATA-10)', () => {
  it('leads the reason line with the choice, and reads it back', () => {
    expect(COUNT_REASONS).toEqual([
      'Counting error',
      'Expired',
      'Damaged',
      'Pests',
      'Lost or missing',
      'Found more than recorded',
      'Other',
    ]);
    expect(countReason('Pests', 'torn open by rats')).toBe('Pests: torn open by rats');
    expect(countReason('Expired', '')).toBe('Expired');
    expect(countReason('Other', '')).toBe('Other: ');
    expect(countReason('', 'Typed before the list')).toBe('Typed before the list');
    expect(readCountReason('Pests: torn open by rats')).toEqual({ why: 'Pests', note: 'torn open by rats' });
    expect(readCountReason('Expired')).toEqual({ why: 'Expired', note: '' });
    expect(readCountReason('Counted after the flood')).toEqual({ why: '', note: 'Counted after the flood' });
    expect(readCountReason('')).toEqual({ why: '', note: '' });
  });

  it('on the page, a choice fills the reason, and Other waits for its note', async () => {
    const s = setup();
    await ready(s);
    s.page.setNote('');
    s.page.setWhy('Pests');
    s.page.setNote('2 packs torn open by rats');
    expect(s.page.input().reason).toBe('Pests: 2 packs torn open by rats');
    expect(s.page.missing()).toBe('');
    s.page.setWhy('Other');
    expect(s.page.input().reason).toBe('Other: 2 packs torn open by rats');
    s.page.setNote('');
    expect(s.page.missing()).toBe('Say what happened in the note');
    expect(s.page.valid()).toBe(false);
    s.fixture.detectChanges();
    const select = s.fixture.nativeElement.querySelector('select[name="count-why"]') as HTMLSelectElement | null;
    if (select) expect([...select.options].map((o) => o.textContent!.trim())).toEqual(['Choose a reason', ...COUNT_REASONS]);
  });
});
