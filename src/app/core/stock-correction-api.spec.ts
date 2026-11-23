import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { StockLot } from './relief-stock-api';
import { StockCorrectionApi, countAtoms, countText, previewCount } from './stock-correction-api';

const lot = {
  unit: { precision: 3 },
  opening: { state: 'declared' },
  balance: { on_hand: '10.000', reserved: '2.000', quarantined: '1.000', available: '7.000' },
} as StockLot;
describe('physical count exact arithmetic and protection', () => {
  it('derives signed changes and protected floor without converting large quantities to Number', () => {
    expect(previewCount(lot, '8.250')).toEqual({
      before: '10.000',
      counted: '8.250',
      delta: '-1.750',
      floor: '3.000',
      available: '5.250',
      changed: true,
      protected: true,
    });
    expect(previewCount(lot, '12.125')).toMatchObject({ delta: '2.125', available: '9.125', changed: true, protected: true });
    expect(previewCount(lot, '3')).toMatchObject({ available: '0.000', protected: true });
    expect(previewCount(lot, '2.999')).toMatchObject({ available: '-0.001', protected: false });
    expect(countText(countAtoms('999999999999999999.999999', 6)! - countAtoms('999999999999999999.999998', 6)!, 6)).toBe('0.000001');
  });
  it('distinguishes explicit zero/no change, unknown and inconsistent source balances', () => {
    expect(previewCount(lot, '10')).toMatchObject({ changed: false, delta: '0.000' });
    expect(
      previewCount({ ...lot, balance: { ...lot.balance, reserved: '0.000', quarantined: '0.000', available: '10.000' } }, '0'),
    ).toMatchObject({ counted: '0.000', protected: true });
    for (const count of ['', '01', '-1', '1e3', '1.0001']) expect(previewCount(lot, count)).toBeNull();
    expect(previewCount({ ...lot, opening: { state: 'unknown', declaration: null } }, '0')).toBeNull();
    expect(previewCount({ ...lot, balance: { ...lot.balance, on_hand: null } }, '0')).toBeNull();
    expect(previewCount({ ...lot, balance: { ...lot.balance, available: '9.000' } }, '8')).toBeNull();
  });
});
describe('stock correction transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('sends exact reviewed body to adjust and uses only the existing own recovery endpoint', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } }] });
    const api = TestBed.inject(StockCorrectionApi),
      sent: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(JSON.stringify({ original: { kind: 'stock_adjustment' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const body = {
      client_uuid: 'original-ref',
      expected_version: 3,
      expected_item_version: 1,
      fields: { counted_on_hand: '8.250', occurred_at: '2026-10-24T00:00:00Z', source: 'Count sheet', reason: 'Count discrepancy' },
    };
    await api.correct('lot/a', body);
    await api.recover('ref/a');
    expect(sent[0].url).toBe('https://api.test/api/v1/staff/relief-lots/lot%2Fa/adjust');
    expect(JSON.parse(sent[0].init.body as string)).toEqual(body);
    expect(sent[1].url).toBe('https://api.test/api/v1/staff/relief-stock-commands/ref%2Fa');
    expect(sent[1].init.method).toBe('GET');
  });
});
