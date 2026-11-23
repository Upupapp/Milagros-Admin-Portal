import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { StockBatchApi } from './stock-batch-api';
describe('batch metadata transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('sends only metadata and reads the known resource ID, with no command replay or balance write', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } }] });
    const api = TestBed.inject(StockBatchApi),
      calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'known-ref' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const body = {
      client_uuid: 'known-ref',
      data: { warehouse_id: 'warehouse', item_id: 'item', lot_code: 'Batch', expiry_kind: 'unknown' as const, expires_on: null },
    };
    await api.create(body);
    await api.current('known/ref');
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.test/api/v1/staff/relief-lots',
      'https://api.test/api/v1/staff/relief-lots/known%2Fref',
    ]);
    expect(JSON.parse(calls[0].init.body as string)).toEqual(body);
    expect(calls[1].init.method).toBe('GET');
  });
});
