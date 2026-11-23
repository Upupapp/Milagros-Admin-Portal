import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import {
  CentreProfilesApi,
  blankCentreProfile,
  centreLeaseRemaining,
  normalizedReportedServices,
  unknownReportedServices,
} from './centre-profiles-api';
function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  return { api: TestBed.inject(CentreProfilesApi), client: TestBed.inject(ApiClient) };
}
describe('S05-A1 centre transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps reported unknowns distinct from operational measurements and sends exact profile/UUID', async () => {
    const { api } = setup();
    let sent: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response('{"entity_id":"centre","version":1,"content_revision":1,"command_uuid":"key","recorded_at":"now"}');
    });
    const profile = blankCentreProfile(),
      r = await api.create(profile, 'key');
    expect(sent).toEqual({ profile, client_uuid: 'key' });
    expect(profile.reported_capacity).toBeNull();
    expect(profile.latitude).toBeNull();
    expect(profile).not.toHaveProperty('occupancy');
    expect(r).not.toHaveProperty('state');
  });
  it('does not attach bearer/view-as/refresh to public reads or fallback after unavailable', async () => {
    const { api, client } = setup();
    client.token = () => 'synthetic';
    client.viewAs = () => 'staff';
    client.tokenExpiring = () => true;
    client.refreshSession = vi.fn();
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push(url);
      const headers = new Headers(init.headers);
      expect(headers.has('authorization')).toBe(false);
      expect(headers.has('x-view-as')).toBe(false);
      return new Response('{"error":{"code":"CENTRE_UNAVAILABLE","message":"Unavailable"}}', { status: 404 });
    });
    await expect(api.publicDetail('withheld')).rejects.toMatchObject({ status: 404 });
    expect(requests).toEqual(['http://api.test/api/v1/centre-profiles/withheld']);
    expect(client.refreshSession).not.toHaveBeenCalled();
  });
  it('preserves available empty page and cursor instead of inferring catalogue unavailable', async () => {
    const { api } = setup();
    vi.stubGlobal(
      'fetch',
      async () => new Response('{"items":[],"next_cursor":"next","availability":"available","server_time":"now","valid_until":"later"}'),
    );
    expect(await api.publicList()).toMatchObject({ items: [], next_cursor: 'next', availability: 'available' });
  });
  it('shares separately and reads current independently from immutable receipts', async () => {
    const { api } = setup(),
      calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body as string) : null });
      return new Response('{}');
    });
    await api.share(
      'id',
      { client_uuid: 'key', expected_version: 2 },
      { attested: true, checked_at: 'checked', expires_at: 'expires', evidence: 'private' },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ expected_version: 2, client_uuid: 'key', attested: true, evidence: 'private' });
    await api.get('id');
    expect(calls[1].body).toBeNull();
    expect(calls[1].url).toBe('http://api.test/api/v1/staff/centre-profiles/id');
  });
});
describe('reported-service command safety', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('does not replay a profile edit after a signed-in 401', async () => {
    const { api, client } = setup();
    let token = 'original',
      calls = 0;
    client.token = () => token;
    client.refreshSession = async () => {
      token = 'changed';
      return true;
    };
    vi.stubGlobal('fetch', async () => {
      calls++;
      return new Response('{}', { status: 401 });
    });
    await expect(api.edit('centre', blankCentreProfile(), { client_uuid: 'one', expected_version: 1 })).rejects.toMatchObject({
      status: 401,
    });
    expect(calls).toBe(1);
  });
  it('aborts a reviewed sharing intent changed during proactive refresh', async () => {
    const { api, client } = setup();
    let valid = true,
      calls = 0,
      release!: (v: boolean) => void;
    client.token = () => 'token';
    client.tokenExpiring = () => true;
    client.refreshSession = () => new Promise<boolean>((r) => (release = r));
    vi.stubGlobal('fetch', async () => {
      calls++;
      return new Response('{}');
    });
    const pending = api.share(
      'centre',
      { client_uuid: 'one', expected_version: 1 },
      { attested: true, checked_at: 'checked', expires_at: 'expires', evidence: 'Synthetic' },
      () => valid,
    );
    const result = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    valid = false;
    release(true);
    await result;
    expect(calls).toBe(0);
  });
});
describe('S05 public lease', () => {
  const c = {
    shared_at: '2026-10-16T00:00:00Z',
    server_time: '2026-10-16T01:00:00Z',
    valid_until: '2026-10-16T01:00:30Z',
    expires_at: '2026-10-16T02:00:00Z',
  };
  it('consumes transit elapsed time and expires exclusively without using device wall clock', () => {
    expect(centreLeaseRemaining(c, 100, 1100)).toBe(29000);
    expect(centreLeaseRemaining(c, 100, 30100)).toBe(0);
  });
  it('withholds invalid/future/overlong/expired or backwards-clock leases', () => {
    expect(centreLeaseRemaining({ ...c, shared_at: '2026-10-16T01:00:01Z' }, 0, 1)).toBe(0);
    expect(centreLeaseRemaining({ ...c, valid_until: '2026-10-16T01:00:31Z' }, 0, 1)).toBe(0);
    expect(centreLeaseRemaining({ ...c, expires_at: c.server_time }, 0, 1)).toBe(0);
    expect(centreLeaseRemaining(c, 10, 9)).toBe(0);
    expect(centreLeaseRemaining({ ...c, valid_until: '' }, 0, 1)).toBe(0);
  });
});

describe('reported service facts', () => {
  it('keeps omitted legacy, partial and malformed service maps unknown', () => {
    for (const input of [
      undefined,
      null,
      {},
      { water: 'available' },
      { ...unknownReportedServices(), extra: 'available' },
      { ...unknownReportedServices(), water: 'yes' },
      { ...unknownReportedServices(), water: ['available'] },
    ])
      expect(normalizedReportedServices(input)).toEqual(unknownReportedServices());
    const facts = { ...unknownReportedServices(), water: 'available' as const, generator: 'unavailable' as const };
    expect(normalizedReportedServices(facts)).toEqual(facts);
    expect(blankCentreProfile()).not.toHaveProperty('reported_services');
  });
  it('sends all nine explicit statuses, with null capacity and no private-readiness fields', async () => {
    const { api } = setup(),
      facts = { ...unknownReportedServices(), water: 'available' as const, generator: 'unavailable' as const };
    let sent: any;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response('{}');
    });
    await api.edit('centre', { ...blankCentreProfile(), reported_services: facts }, { client_uuid: 'original', expected_version: 3 });
    expect(sent.profile.reported_services).toEqual(facts);
    expect(Object.keys(sent.profile.reported_services)).toHaveLength(9);
    expect(sent.profile.reported_capacity).toBeNull();
    expect(sent).toMatchObject({ client_uuid: 'original', expected_version: 3 });
    expect(sent.profile).not.toHaveProperty('declaration');
    vi.unstubAllGlobals();
  });
});
