import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { ExecutiveApi, ExecutiveParams } from './executive-api';
const params: ExecutiveParams = {
  kind: 'damage',
  event_id: 'event',
  office_ids: ['office-a', 'office-b'],
  barangay_ids: ['barangay-a', 'barangay-b'],
  from: '2026-10-15T00:00:00Z',
  through: '2026-10-15T01:00:00Z',
  cutoff: null,
};
function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  return { api: TestBed.inject(ExecutiveApi), client: TestBed.inject(ApiClient) };
}
describe('S09 canonical transport boundaries', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('preserves explicit current knowledge, exact multi-scope and stable generation command', async () => {
    const { api } = setup();
    let body: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string);
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    });
    await api.generate(params, 'stable-key');
    expect(body).toEqual({ ...params, client_uuid: 'stable-key' });
  });
  it('paginates inside the entire selected scope instead of merging scope pages', async () => {
    const { api } = setup();
    let url = '';
    vi.stubGlobal('fetch', async (u: string) => {
      url = u;
      return new Response('{"items":[],"next_cursor":null}', { headers: { 'content-type': 'application/json' } });
    });
    await api.list(params, 'next');
    const query = new URL(url).searchParams;
    expect(query.get('office_ids')).toBe('office-a,office-b');
    expect(query.get('barangay_ids')).toBe('barangay-a,barangay-b');
    expect(query.get('event_id')).toBe('event');
    expect(query.get('cursor')).toBe('next');
  });
  it('retrieves frozen export bytes under fresh actor authorization and preserves content', async () => {
    const { api, client } = setup();
    client.token = () => 'current-token';
    client.viewAs = () => 'current-person';
    let headers = new Headers();
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      headers = new Headers(init.headers);
      return new Response('\uFEFFSYNTHETIC,FROZEN\r\n', { headers: { 'content-type': 'text/csv' } });
    });
    const bytes = await api.export('saved', 'csv');
    expect(headers.get('authorization')).toBe('Bearer current-token');
    expect(headers.get('x-view-as')).toBe('current-person');
    expect(Array.from(new Uint8Array(await bytes.arrayBuffer())).slice(0, 3)).toEqual([239, 187, 191]);
  });
});
