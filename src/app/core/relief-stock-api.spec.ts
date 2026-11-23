import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient, ApiError } from './api-client';
import { DeclareOpening, ReceiveStock, ReliefStockApi, StockLot, exactDecimalValid, exactDecimalEquivalent } from './relief-stock-api';

describe('normal relief stock API bindings', () => {
  const base = 'https://api.test/api/v1';
  afterEach(() => vi.unstubAllGlobals());
  function setup() {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: base } }] });
    return TestBed.inject(ReliefStockApi);
  }
  function respond(value: unknown, status = 200) {
    return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  }

  it('reads only the additive inventory context; old policy fields cannot enable stock', async () => {
    const api = setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respond({ stock: 'unavailable' })),
    );
    expect(await api.context()).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respond({ inventory: { contract: 'OTHER' }, stock: 'current' })),
    );
    expect(await api.context()).toBeNull();
    const inventory = { contract: 'S07-STOCK-1', capabilities: { receive_stock: false } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respond({ inventory, stock: 'unavailable' })),
    );
    expect(await api.context()).toEqual(inventory);
  });

  it('encodes scoped selectors and opaque cursors without composing query paths', async () => {
    const api = setup(),
      urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return respond({ items: [], next_cursor: null });
    });
    await api.inventory('warehouse/a', 'item?x', 'opaque&cursor=1');
    await api.ledger('item/a', 'warehouse?x', 'lot/a', 'opaque+cursor');
    const inventory = new URL(urls[0]),
      ledger = new URL(urls[1]);
    expect(inventory.pathname).toBe('/api/v1/staff/relief-inventory');
    expect(inventory.searchParams.get('warehouse_id')).toBe('warehouse/a');
    expect(inventory.searchParams.get('item_id')).toBe('item?x');
    expect(inventory.searchParams.get('cursor')).toBe('opaque&cursor=1');
    expect(inventory.searchParams.get('limit')).toBe('50');
    expect(ledger.pathname).toBe('/api/v1/staff/relief-items/item%2Fa/ledger');
    expect(ledger.searchParams.get('warehouse_id')).toBe('warehouse?x');
    expect(ledger.searchParams.get('lot_id')).toBe('lot/a');
    expect(ledger.searchParams.get('cursor')).toBe('opaque+cursor');
  });

  it('unwraps only the stock projection, preserving unknown nulls and explicitly declared zero', async () => {
    const api = setup();
    const stock = {
      opening: { state: 'unknown', declaration: null },
      balance: { on_hand: null, reserved: null, quarantined: null, available: null, low_stock: null },
    } as StockLot;
    vi.stubGlobal('fetch', async () => respond({ on_hand: '0', inventory: stock }));
    expect(await api.balance('lot')).toEqual(stock);
    const zero = {
      ...stock,
      opening: { state: 'declared', declaration: { quantity: '0' } },
      balance: { on_hand: '0', reserved: '0', quarantined: '0', available: '0', low_stock: false },
    };
    vi.stubGlobal('fetch', async () => respond({ on_hand: null, inventory: zero }));
    expect(await api.balance('lot')).toEqual(zero);
    vi.stubGlobal('fetch', async () => respond({ on_hand: '0' }));
    await expect(api.balance('lot')).rejects.toMatchObject({ code: 'RELIEF_EXECUTION_NOT_AVAILABLE' });
  });

  it('preserves exact write quantity, UUID and item/lot revisions with ordinary session headers', async () => {
    const api = setup(),
      sent: { url: string; init: RequestInit }[] = [];
    TestBed.inject(ApiClient).token = () => 'ORDINARY_SESSION';
    const outcome = {
      original: { command_uuid: 'key', quantity: '1.125000', lot_after_version: 3 },
      current: { lot_version: 4 },
      server_time: 'now',
    };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return respond(outcome);
    });
    const opening: DeclareOpening = {
      client_uuid: 'opening-key',
      expected_version: 1,
      expected_item_version: 7,
      fields: { quantity: '0', occurred_at: '2026-10-17T10:00:00Z', source: 'Staff count', reason: 'Opening declaration' },
    };
    const receive: ReceiveStock = {
      client_uuid: 'receive-key',
      expected_version: 2,
      expected_item_version: 7,
      fields: {
        quantity: '1.125000',
        damaged: '0',
        occurred_at: '2026-10-17T10:00:00Z',
        source: 'Delivery record',
        provider: 'Provider',
        reason: 'Receive',
        follow_up: '',
        condition: 'usable',
      },
    };
    expect(await api.opening('lot/a', opening)).toEqual(outcome);
    expect(await api.receive('lot/a', receive)).toEqual(outcome);
    expect(sent.map((x) => x.url)).toEqual([base + '/staff/relief-lots/lot%2Fa/opening', base + '/staff/relief-lots/lot%2Fa/receive']);
    expect(JSON.parse(sent[0].init.body as string)).toEqual(opening);
    expect(JSON.parse(sent[1].init.body as string)).toEqual(receive);
    expect(sent[1].init.headers).toMatchObject({ authorization: 'Bearer ORDINARY_SESSION' });
  });

  it('own404 remains an error and never triggers a write or alternate UUID', async () => {
    const api = setup(),
      fetch = vi.fn(async (_url: string, _init: RequestInit) => respond({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404));
    vi.stubGlobal('fetch', fetch);
    await expect(api.recover('own/key')).rejects.toBeInstanceOf(ApiError);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe(base + '/staff/relief-stock-commands/own%2Fkey');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET' });
  });
});

describe('exact stock decimal input', () => {
  it('compares canonical receipt quantities in exact scaled atoms without changing the request text', () => {
    const request = { quantity: '1.25' },
      original = JSON.stringify(request);
    expect(exactDecimalEquivalent(request.quantity, '1.250', 3)).toBe(true);
    expect(JSON.stringify(request)).toBe(original);
    expect(exactDecimalEquivalent('0', '0.000', 3)).toBe(true);
    expect(exactDecimalEquivalent('999999999999999999.999999', '999999999999999999.999999', 6)).toBe(true);
    expect(exactDecimalEquivalent('999999999999999999.999998', '999999999999999999.999999', 6)).toBe(false);
    expect(exactDecimalEquivalent('1', '1', 0)).toBe(true);
  });
  it('does not accept malformed or overprecision text merely because rounding would compare equal', () => {
    for (const [left, right, precision] of [
      ['1.2500', '1.25', 3],
      ['1.0', '1', 0],
      ['1e0', '1', 3],
      ['01', '1', 3],
      ['1 ', '1', 3],
      ['-0', '0', 3],
      ['1', '1', 7],
      ['1', '1', 1.5],
      [1, '1', 3],
      ['1', null, 3],
    ] as const)
      expect(exactDecimalEquivalent(left, right, precision)).toBe(false);
  });
  it('accepts unit precision without converting large or fractional text', () => {
    for (const value of ['1', '999999999999999999', '0.000001', '1.125000']) expect(exactDecimalValid(value, 6)).toBe(true);
    expect(exactDecimalValid('1', 0)).toBe(true);
    expect(exactDecimalValid('1.0', 0)).toBe(false);
    expect(exactDecimalValid('1.125', 2)).toBe(false);
    expect(exactDecimalValid('1.12', 2)).toBe(true);
  });
  it('allows an explicit zero only when requested, and rejects ambiguous or malformed values', () => {
    for (const zero of ['0', '0.000000']) {
      expect(exactDecimalValid(zero, 6)).toBe(false);
      expect(exactDecimalValid(zero, 6, true)).toBe(true);
    }
    for (const value of [
      '01',
      '1e3',
      '+1',
      '-1',
      '.1',
      '1.',
      '1,25',
      ' 1',
      '1 ',
      '1\n',
      '1000000000000000000',
      '0.0000001',
      '',
      1,
      null,
      undefined,
    ])
      expect(exactDecimalValid(value, 6, true)).toBe(false);
    for (const precision of [-1, 7, 1.5, NaN, Infinity]) expect(exactDecimalValid('1', precision)).toBe(false);
  });
});
