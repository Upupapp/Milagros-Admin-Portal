import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ReliefApi, emptyReliefFields } from './relief-api';
describe('S07 bounded transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  function setup() {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
    return TestBed.inject(ReliefApi);
  }
  it('preserves exact decimal text and treats mutations as minimal receipts, not current drafts', async () => {
    const api = setup();
    let body: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string);
      return new Response('{"entity_id":"draft","version":2,"kind":"request","command_uuid":"key","recorded_at":"now"}');
    });
    const r = await api.create({ client_uuid: 'key', fields: { ...emptyReliefFields(), quantity: '1.125000' }, private_note: 'Private' });
    expect(body).toMatchObject({ fields: { quantity: '1.125000' }, private_note: 'Private' });
    expect(r.entity_id).toBe('draft');
    expect(r).not.toHaveProperty('fields');
  });
  it('preserves null unavailable balances instead of converting them to zero', async () => {
    const api = setup();
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          '{"authority":"unavailable","availability":"unavailable","on_hand":null,"reserved":null,"available":null,"quarantined":null,"low_stock":null}',
        ),
    );
    expect(await api.balance('lot')).toMatchObject({
      authority: 'unavailable',
      on_hand: null,
      reserved: null,
      available: null,
      low_stock: null,
    });
  });
  it('uses canonical by-ID draft/history routes and opaque cursor', async () => {
    const api = setup();
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(u);
      return new Response('{}');
    });
    await api.get('id');
    await api.history('id', 'page2');
    expect(urls[0]).toBe('http://api.test/api/v1/staff/relief-requests/id');
    expect(new URL(urls[1]).searchParams.get('cursor')).toBe('page2');
  });
  it('creates warehouses, items and cycles on their own routes with the caller UUID and data only', async () => {
    const api = setup();
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), body: JSON.parse(init.body as string) });
      return new Response('{}');
    });
    const provenance = { source: 'Sample (synthetic)', checked_at: '2026-11-09T00:00:00.000Z', expires_at: '2027-11-09T00:00:00.000Z' };
    await api.createWarehouse({
      client_uuid: 'w',
      data: { office_id: 'o', barangay_id: 'b', name: 'Sample warehouse (synthetic)', active: true, provenance },
    });
    await api.createItem({
      client_uuid: 'i',
      data: {
        office_id: 'o',
        name: 'Sample item (synthetic)',
        unit_code: 'kg',
        precision: 3,
        low_buffer: '1.000',
        active: true,
        provenance,
      },
    });
    await api.createCycle({
      client_uuid: 'c',
      data: {
        office_id: 'o',
        code: 'SAMPLE-1',
        name: 'Sample cycle (synthetic)',
        opens_at: '2026-11-10T00:00:00.000Z',
        closes_at: '2026-12-10T00:00:00.000Z',
        event_id: null,
        active: true,
        provenance,
      },
    });
    expect(calls.map((c) => c.method + ' ' + c.url)).toEqual([
      'POST http://api.test/api/v1/staff/relief-warehouses',
      'POST http://api.test/api/v1/staff/relief-items',
      'POST http://api.test/api/v1/staff/relief-cycles',
    ]);
    expect(
      calls.map((c) =>
        Object.keys(c.body as object)
          .sort()
          .join(','),
      ),
    ).toEqual(['client_uuid,data', 'client_uuid,data', 'client_uuid,data']);
    expect((calls[1]!.body as { data: { low_buffer: string } }).data.low_buffer).toBe('1.000');
  });
  it('reads every page of canonical office labels and the public barangay list', async () => {
    const api = setup();
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      if (url.includes('/barangays')) return new Response('{"items":[{"id":"b","name":"Tawad","code":"tawad"}]}');
      return new Response(
        url.includes('cursor=p2')
          ? '{"items":[{"id":"o2","name":"Office two"}],"next_cursor":null}'
          : '{"items":[{"id":"o1","name":"Office one"}],"next_cursor":"p2"}',
      );
    });
    expect(await api.offices()).toEqual([
      { id: 'o1', name: 'Office one' },
      { id: 'o2', name: 'Office two' },
    ]);
    expect(urls[0]).toContain('/staff/evacuation-offices?limit=25');
    expect(urls[1]).toContain('cursor=p2');
    expect(await api.barangays()).toEqual([{ id: 'b', name: 'Tawad' }]);
  });
  it('edits each record by ID with the version it was read at, and lists cycles with an optional office', async () => {
    const api = setup();
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), body: init.body ? JSON.parse(init.body as string) : null });
      return new Response('{"items":[],"next_cursor":null,"server_time":"now"}');
    });
    const provenance = { source: 'Sample (synthetic)', checked_at: '2026-11-09T00:00:00.000Z', expires_at: '2027-11-09T00:00:00.000Z' };
    await api.editWarehouse('w 1', {
      client_uuid: 'u1',
      expected_version: 3,
      data: { office_id: 'o', barangay_id: 'b', name: 'Sample warehouse (synthetic)', active: false, provenance },
    });
    await api.editItem('i', {
      client_uuid: 'u2',
      expected_version: 1,
      data: {
        office_id: 'o',
        name: 'Sample item (synthetic)',
        unit_code: 'kg',
        precision: 3,
        low_buffer: '1.000',
        active: true,
        provenance,
      },
    });
    await api.editCycle('c', {
      client_uuid: 'u3',
      expected_version: 2,
      data: {
        office_id: 'o',
        code: 'S',
        name: 'Sample cycle (synthetic)',
        opens_at: '2026-11-10T00:00:00.000Z',
        closes_at: '2026-12-10T00:00:00.000Z',
        event_id: null,
        active: true,
        provenance,
      },
    });
    await api.cycles();
    await api.cycles({ office_id: 'o', cursor: 'p2' });
    expect(calls.map((c) => c.method + ' ' + c.url)).toEqual([
      'PATCH http://api.test/api/v1/staff/relief-warehouses/w%201',
      'PATCH http://api.test/api/v1/staff/relief-items/i',
      'PATCH http://api.test/api/v1/staff/relief-cycles/c',
      'GET http://api.test/api/v1/staff/relief-cycles?limit=25',
      'GET http://api.test/api/v1/staff/relief-cycles?office_id=o&cursor=p2&limit=25',
    ]);
    expect(calls[0]!.body).toMatchObject({ client_uuid: 'u1', expected_version: 3, data: { active: false } });
  });
});
