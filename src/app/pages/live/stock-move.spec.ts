import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AccessService, type Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { CurrentRound } from '../../core/relief-current-round';
import { ReliefStockApi, type StockLot } from '../../core/relief-stock-api';
import { StockMoveApi } from '../../core/stock-move-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { StockMovePage, moveProblem } from './stock-move';

const office = 'office-1';
const wA = { id: 'wa', version: 1, office_id: office, name: 'Sample warehouse A (synthetic)', barangay_id: 'b1' },
  wB = { id: 'wb', version: 1, office_id: office, name: 'Sample warehouse B (synthetic)', barangay_id: 'b2' },
  wOther = { id: 'wo', version: 1, office_id: 'office-2', name: 'Other office warehouse (synthetic)', barangay_id: 'b3' };
const lot = (over: Partial<StockLot['balance']> = {}): StockLot =>
  ({
    lot_id: 'lot-1',
    lot_version: 3,
    warehouse: wA,
    item: { id: 'i1', version: 1, office_id: office, name: 'Sample food pack', unit_code: 'pack', precision: 0, active: true },
    lot_code: 'SAMPLE-1',
    unit: { unit_code: 'pack', precision: 0 },
    expiry_kind: 'known',
    expires_on: '2099-01-01',
    opening: { state: 'declared' },
    balance: { on_hand: '200', reserved: '10', quarantined: '5', available: '185', low_stock: false, ...over },
    receive: { allowed: true, reasons: [] },
    transfer: { allowed: true, reasons: [] },
    server_time: '2026-12-21T00:00:00Z',
  }) as unknown as StockLot;
const who: Person = {
  id: 'sa',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: true,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Adjust stock'] } } },
} as Person;

describe('what is wrong with a move before it is sent (relief stage B, 21 Dec 2026)', () => {
  const d = (over = {}) => ({ quantity: '20', to: 'wb', reference: '', reason: '', ...over });
  it('moves only what is free, to a chosen warehouse', () => {
    expect(moveProblem(lot(), d())).toBe('');
    expect(moveProblem(lot(), d({ quantity: '186' }))).toBe('This batch has only 185 packs free.');
    expect(moveProblem(lot(), d({ to: '' }))).toBe('Choose the warehouse to move it to.');
    expect(moveProblem(lot(), d({ quantity: '1.5' }))).toContain('whole numbers');
    expect(moveProblem(null, d())).toBe('Choose the batch.');
  });
});

async function setup(
  opts: {
    caps?: object;
    warehouses?: object[];
    transfer?: () => Promise<unknown>;
    balance?: () => Promise<StockLot>;
    /** Every batch of the warehouse, oldest first, and the batch the address names. */
    lots?: StockLot[];
    link?: string;
    /** What the first reading of the batches does instead. */
    lost?: Error;
  } = {},
) {
  const lots = opts.lots ?? [lot()];
  let lost = opts.lost;
  const stock = {
    context: vi.fn().mockResolvedValue({
      contract: 'S07-STOCK-1',
      capabilities: { view_inventory: true, transfer_stock: true, quarantine_stock: true, ...opts.caps },
      dependencies: { stock_recording: 'available' },
      warehouses: opts.warehouses ?? [wA, wB, wOther],
    }),
    // 50 batches to a page at most, as the server sends them.
    inventory: vi.fn(async (_warehouse: string, _item?: string, cursor?: string) => {
      const e = lost;
      lost = undefined;
      if (e) throw e;
      const from = Number(cursor ?? 0);
      return { items: lots.slice(from, from + 50), next_cursor: from + 50 < lots.length ? String(from + 50) : null };
    }),
    balance: vi.fn(opts.balance ?? (() => Promise.resolve(lot()))),
  };
  const move = {
    transfer: vi.fn(opts.transfer ?? (() => Promise.resolve({ original: { to: { lot_id: 'lot-2', lot_created: true } }, current: lot() }))),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap({ warehouse: 'wa', lot: opts.link ?? 'lot-1' }) } },
      },
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal({ id: 'sa' }), viewingAs: signal(null) } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefStockApi, useValue: stock },
      { provide: StockMoveApi, useValue: move },
      { provide: CurrentRound, useValue: { rows: signal([]), summaries: signal([]), complete: signal(true), load: vi.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(StockMovePage);
  const el = fixture.nativeElement as HTMLElement;
  const render = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  await until(
    () =>
      (opts.warehouses?.length === 0
        ? !render().includes('Reading your warehouses')
        : fixture.componentInstance.lots().length > 0 || !!fixture.componentInstance.lotsLost()) && !fixture.componentInstance.busy(),
    () => render(),
  );
  render();
  return { fixture, el, page: fixture.componentInstance, move, render, stock };
}

describe('Move stock (relief stage B, 21 Dec 2026)', () => {
  it('moves stock to another warehouse of the same office only, and says what happened', async () => {
    const x = await setup();
    expect([...x.el.querySelectorAll('select[name=to] option')].map((o) => o.textContent!.trim())).toEqual([
      'Choose the warehouse',
      'Sample warehouse B (synthetic)',
    ]);
    x.page.set('to', 'wb');
    x.page.set('quantity', '50');
    x.page.set('reference', 'TR-1');
    x.render();
    await x.page.save();
    expect(x.move.transfer).toHaveBeenCalledWith(
      'lot-1',
      expect.objectContaining({ expected_version: 3, to_warehouse_id: 'wb', quantity: '50', reference: 'TR-1' }),
    );
    const text = x.render();
    expect(text).toContain('Moved 50 packs');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('Moved 50 packs to Sample warehouse B (synthetic).');
    expect(text).toContain('from Sample warehouse A (synthetic) to Sample warehouse B (synthetic)');
    expect(text).toContain('A batch with the same name was made there.');
    // Matrix G I35: what the batch still has free here, from the server's answer.
    expect(text).toContain('SAMPLE-1 now has 185 packs free in Sample warehouse A (synthetic).');
  });

  it('live run L1.9 (25 Dec 2026): a filled form asks before it is left; the batch the page opened with does not', async () => {
    const x = await setup();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const box = x.el.querySelector<HTMLInputElement>('input[name=quantity]')!;
    box.dispatchEvent(new Event('click', { bubbles: true }));
    expect(x.page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    box.value = '50';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(x.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This stock isn’t moved yet. Leave this page and discard what you entered?');
    x.page.set('to', 'wb');
    await x.page.save();
    // Moved: nothing is left to lose.
    expect(x.page.typed.leave()).toBe(true);
    ask.mockRestore();
  });

  it('reads the batch again before a new move, and sends nothing when it changed since the page read it (matrix G I35)', async () => {
    // Another tab moved one pack after this page read the batch.
    const x = await setup({ balance: () => Promise.resolve(lot({ on_hand: '199', available: '184' })) });
    x.page.set('to', 'wb');
    x.page.set('quantity', '1');
    await x.page.save();
    expect(x.move.transfer).not.toHaveBeenCalled();
    expect(x.render()).toContain(
      'This batch changed since you opened this page: it now has 184 packs free (it had 185 packs free). Nothing was moved.',
    );
    // The page now holds the new figures: pressing again, after checking, moves it once.
    expect(x.page.lot()!.balance.available).toBe('184');
    await x.page.save();
    expect(x.move.transfer).toHaveBeenCalledTimes(1);
  });

  it('offers only batches with stock free to move, and says how much (walkthrough, 22 Dec 2026)', async () => {
    const x = await setup();
    const empty = { ...lot({ on_hand: null, available: null }), lot_id: 'lot-3', lot_code: 'EMPTY-1' };
    const held = { ...lot({ on_hand: '20', reserved: '20', available: '0' }), lot_id: 'lot-4', lot_code: 'HELD-1' };
    x.page.lots.set([lot(), empty, held]);
    x.render();
    expect([...x.el.querySelectorAll('select[name=lot] option')].map((o) => o.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Choose the batch',
      'Sample food pack · SAMPLE-1 · 185 packs free',
    ]);
  });

  it('look check (25 Dec 2026): opened from a batch with nothing free, the box names that batch and does not stand empty', async () => {
    const held = { ...lot({ on_hand: '20', reserved: '20', available: '0' }), lot_id: 'lot-4', lot_code: 'HELD-1' };
    const x = await setup({ lots: [lot(), held], link: 'lot-4' });
    const box = x.el.querySelector<HTMLSelectElement>('select[name=lot]')!;
    await until(
      () => box.value === 'lot-4',
      () => x.render(),
    );
    expect(box.selectedOptions[0].textContent!.replace(/\s+/g, ' ').trim()).toBe('Sample food pack · HELD-1 · none free to move');
  });

  it('offers a batch past the first 50 of its warehouse, also from its link and after a refused move (25 Dec 2026)', async () => {
    const old = Array.from({ length: 50 }, (_, i) => ({
      ...lot({ on_hand: '0', reserved: '0', quarantined: '0', available: '0' }),
      lot_id: 'old-' + i,
      lot_code: 'OLD-' + i,
    }));
    const x = await setup({
      lots: [...old, { ...lot(), lot_id: 'lot-51', lot_code: 'SAMPLE-51' }],
      link: 'lot-51',
      balance: () => Promise.resolve({ ...lot(), lot_id: 'lot-51', lot_code: 'SAMPLE-51' }),
      transfer: () => Promise.reject(new ApiError(409, 'VERSION_CONFLICT', 'x')),
    });
    expect(x.page.lot()?.lot_code).toBe('SAMPLE-51');
    expect([...x.el.querySelectorAll('select[name=lot] option')].map((o) => o.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Choose the batch',
      'Sample food pack · SAMPLE-51 · 185 packs free',
    ]);
    x.page.set('to', 'wb');
    x.page.set('quantity', '10');
    const read = x.page.lots();
    await x.page.save();
    await until(() => x.page.lots() !== read);
    expect(x.page.lots()).toHaveLength(51);
    expect(x.page.lot()?.lot_code).toBe('SAMPLE-51');
  });

  it('says so when the batch its link names is not in the warehouse, instead of an empty choice (25 Dec 2026)', async () => {
    const x = await setup({ link: 'lot-of-another-warehouse' });
    expect(x.page.lot()).toBeNull();
    expect(x.render()).toContain('That batch isn’t in this warehouse’s list. Choose the batch to move.');
    x.page.pickLot('lot-1');
    expect(x.render()).not.toContain('That batch isn’t in this warehouse’s list.');
  });

  it('resends the same request after an unclear answer, so it is never done twice', async () => {
    let calls = 0;
    const x = await setup({
      transfer: () =>
        ++calls === 1 ? Promise.reject(new ApiError(503, 'UNAVAILABLE', 'x')) : Promise.resolve({ original: {}, current: lot() }),
    });
    x.page.set('to', 'wb');
    x.page.set('quantity', '10');
    await x.page.save();
    expect(x.render()).toContain('We could not confirm it was saved.');
    await x.page.save();
    const [first, second] = x.move.transfer.mock.calls.map((c) => ((c as unknown[])[1] as { client_uuid: string }).client_uuid);
    expect(second).toBe(first);
    // The resend is not checked against a fresh read: the first try may have moved it already.
    expect(x.stock.balance).toHaveBeenCalledTimes(1);
  });

  it('names a refusal by its code in plain words', async () => {
    const x = await setup({ transfer: () => Promise.reject(new ApiError(422, 'RELIEF_WAREHOUSE_INACTIVE', 'x')) });
    x.page.set('to', 'wb');
    x.page.set('quantity', '10');
    await x.page.save();
    expect(x.render()).toContain('That warehouse is archived. Choose a warehouse in use.');
  });

  it('only moves stock: no set-aside or release choice, and no set-aside figure (Ella, 22 Dec 2026)', async () => {
    const x = await setup();
    const text = x.render();
    expect(text).toContain('Move stock');
    expect(text).not.toMatch(/set aside|set-aside|quarantin|Release what/i);
    expect(x.el.querySelectorAll('[role=radio]').length).toBe(0);
    expect([...x.el.querySelectorAll('.mfacts dt')].map((d) => d.textContent!.trim())).toEqual([
      'On hand',
      'Free to give',
      'Held for families',
    ]);
  });

  it('30 Dec 2026: batches that couldn’t be read are not "no batch here", and what was chosen stays while they are read again', async () => {
    const x = await setup({ lost: new ApiError(503, 'SERVICE_UNAVAILABLE', 'x') });
    const again = () => [...x.el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Try again');
    expect(x.render()).toContain('The batches in this warehouse couldn’t be read.');
    expect(x.render()).not.toContain('No batch here has stock free to move');
    expect(x.el.querySelector('[role=alert]')).toBeNull();
    // Filling in another box doesn't take the way out away.
    x.page.set('to', 'wb');
    x.render();
    again()!.click();
    await until(
      () => x.page.lotId() === 'lot-1' && !x.page.busy(),
      () => x.render(),
    );
    expect(x.render()).not.toContain('couldn’t be read');
    expect(again()).toBeUndefined();
    expect(x.page.draft().to).toBe('wb');
  });

  it('names who can move stock when this account may not, and says it when no warehouse is theirs', async () => {
    const x = await setup({ caps: { transfer_stock: false } });
    expect(x.render()).toContain('You can’t move stock yourself. Who can move it: ');
    TestBed.resetTestingModule();
    const none = await setup({ caps: { transfer_stock: false }, warehouses: [] });
    expect(none.render()).toContain('You aren’t assigned to a warehouse yet');
    expect(none.render()).not.toContain('Who can move it');
  });
});
