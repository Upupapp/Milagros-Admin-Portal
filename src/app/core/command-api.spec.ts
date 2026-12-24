import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { CommandApi, emptyCommandFields } from './command-api';
function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  return { api: TestBed.inject(CommandApi), client: TestBed.inject(ApiClient) };
}
describe('S03 canonical transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('preserves nullable event/location/people and known-zero households without inventing canonical identity', async () => {
    const { api } = setup();
    let body: unknown;
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      body = JSON.parse(init.body as string);
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    });
    const data = emptyCommandFields();
    data.households = 0;
    data.title = 'Synthetic';
    await api.create({
      client_uuid: 'stable-key',
      event_id: null,
      office_id: 'office',
      barangay_id: 'barangay',
      reporter: 'Synthetic staff attribution',
      source: 'other',
      data,
    });
    expect(body).toMatchObject({
      client_uuid: 'stable-key',
      event_id: null,
      data: {
        people: null,
        households: 0,
        location: { lat: null, lng: null, accuracy_m: null, observed_at: null },
        relation: { kind: 'none', reported_id: '', source: '' },
      },
    });
  });
  it('uses server-required service barangay and cursor, and resource mutation returns a record rather than invented readiness', async () => {
    const { api } = setup();
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      requests.push(u);
      return new Response('{"id":"resource","version":2}', { headers: { 'content-type': 'application/json' } });
    });
    await api.resources('barangay', 'next');
    const query = new URL(requests[0]).searchParams;
    expect(query.get('barangay_id')).toBe('barangay');
    expect(query.get('cursor')).toBe('next');
    expect(query.has('area')).toBe(false);
    // S2.39: the teams outside that barangay.
    await api.resources('barangay', undefined, undefined, 'other');
    expect(new URL(requests[1]).searchParams.get('area')).toBe('other');
    const r = await api.readiness('resource', {
      client_uuid: 'key',
      expected_version: 1,
      readiness: {
        state: 'unavailable',
        source: 'Synthetic',
        checked_at: '2026-10-15T00:00:00Z',
        expires_at: '2026-10-15T01:00:00Z',
        roster_checked: true,
        equipment_checked: true,
        comms_checked: true,
      },
    });
    expect(r.version).toBe(2);
    expect(r).not.toHaveProperty('readiness_current');
  });
  it('authenticates private byte retrieval and uses the existing one-refresh retry', async () => {
    const { api, client } = setup();
    let token = 'old';
    client.token = () => token;
    client.viewAs = () => 'staff';
    client.refreshSession = async () => {
      token = 'new';
      return true;
    };
    const headers: Headers[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      headers.push(new Headers(init.headers));
      return headers.length === 1
        ? new Response('{"error":{"code":"TOKEN_EXPIRED","message":"expired"}}', { status: 401 })
        : new Response('ORIGINAL', { headers: { 'content-type': 'image/png' } });
    });
    const bytes = await api.raw('case', 'file');
    expect(await bytes.text()).toBe('ORIGINAL');
    expect(headers[0].get('authorization')).toBe('Bearer old');
    expect(headers[1].get('authorization')).toBe('Bearer new');
    expect(headers[1].get('x-view-as')).toBe('staff');
  });
  it('never automatically redispatches command mutations or evidence upload after 401', async () => {
    const { api, client } = setup();
    client.token = () => 'expired';
    const refresh = vi.fn().mockResolvedValue(true);
    client.refreshSession = refresh;
    const fetcher = vi
      .fn()
      .mockImplementation(async () => new Response('{"error":{"code":"TOKEN_EXPIRED","message":"expired"}}', { status: 401 }));
    vi.stubGlobal('fetch', fetcher);
    const body = { client_uuid: 'exact-reference', expected_version: 1 } as never;
    const operations = [
      () => api.create(body),
      () => api.edit('case', body),
      () => api.verify('case', body),
      () => api.dispatch('case', body),
      () => api.cancel('case', body),
      () => api.response('case', body),
      () => api.closure('case', body),
      () => api.review('case', body),
      () => api.createResource(body),
      () => api.editResource('resource', body),
      () => api.readiness('resource', body),
      () => api.handoff('case', body),
      () => api.acknowledge('receiving', body),
      () => api.adopt('legacy', body),
      () => api.upload(new File(['synthetic'], 'sample.txt')),
    ];
    for (const operation of operations) {
      const count = fetcher.mock.calls.length;
      await expect(operation()).rejects.toMatchObject({ status: 401 });
      expect(fetcher).toHaveBeenCalledTimes(count + 1);
    }
    expect(refresh).not.toHaveBeenCalled();
  });
});
