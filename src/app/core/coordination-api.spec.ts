import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { CoordinationApi, coordinationLeaseRemaining, emptyCoordinationData, emptyCoordinationScope } from './coordination-api';
function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  return { api: TestBed.inject(CoordinationApi), client: TestBed.inject(ApiClient) };
}
describe('S10 canonical coordination transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps contact mutations minimal and current GET separate, preserving exact UUID/version/evidence', async () => {
    const { api } = setup();
    const requests: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, body: init.body ? JSON.parse(init.body as string) : null });
      return new Response('{"entity_id":"id","version":3,"content_revision":1,"command_uuid":"key","recorded_at":"now"}');
    });
    const result = await api.verify('id', {
      client_uuid: 'key',
      expected_version: 2,
      attested: true,
      checked_at: '2026-10-16T00:00:00Z',
      expires_at: '2026-10-17T00:00:00Z',
      evidence: 'Synthetic private evidence',
    });
    expect(result.entity_id).toBe('id');
    expect(result).not.toHaveProperty('state');
    expect(requests[0].body).toMatchObject({
      client_uuid: 'key',
      expected_version: 2,
      attested: true,
      evidence: 'Synthetic private evidence',
    });
    await api.get('id');
    expect(requests[1].url).toBe('http://api.test/api/v1/staff/coordination-contacts/id');
  });
  it('uses explicit public guest reads without staff bearer/view-as/refresh and does not fallback on404', async () => {
    const { api, client } = setup();
    client.token = () => 'synthetic-staff-token';
    client.viewAs = () => 'synthetic-person';
    client.tokenExpiring = () => true;
    const refresh = vi.fn();
    client.refreshSession = refresh;
    const requests: { url: string; headers: Headers }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, headers: new Headers(init.headers) });
      return new Response('{"error":{"code":"NOT_FOUND","message":"Unavailable"}}', { status: 404 });
    });
    await expect(api.publicDetail('revoked')).rejects.toMatchObject({ status: 404 });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('http://api.test/api/v1/coordination-contacts/revoked');
    expect(requests[0].headers.has('authorization')).toBe(false);
    expect(requests[0].headers.has('x-view-as')).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });
  it('preserves available-but-filtered-empty separately from unavailable catalogue', async () => {
    const { api } = setup();
    vi.stubGlobal(
      'fetch',
      async () => new Response('{"items":[],"next_cursor":null,"availability":"available","server_time":"now","valid_until":"later"}'),
    );
    const r = await api.publicList({ search: 'No match', group: 'BFP', cursor: 'next' });
    expect(r.items).toEqual([]);
    expect(r.availability).toBe('available');
  });
  it('uses version-only object-scope PUT without inventing a contact UUID/grant protocol', async () => {
    const { api } = setup();
    let body: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string);
      return new Response('{}');
    });
    await api.assign('staff', { ...emptyCoordinationScope(), expected_version: 0, office_ids: ['office'] });
    expect(body).toEqual({ lgu: false, office_ids: ['office'], barangay_ids: [], event_ids: [], centre_ids: [], expected_version: 0 });
    expect(body).not.toHaveProperty('client_uuid');
    expect(emptyCoordinationData()).toMatchObject({ phone: null, website: null, visibility: 'internal', source_evidence: '' });
  });
});
describe('S10 server-relative public lease', () => {
  const dto = {
    server_time: '2026-10-16T00:00:00Z',
    valid_until: '2026-10-16T00:00:30Z',
    checked_at: '2026-10-15T23:00:00Z',
    verification_expires_at: '2026-10-17T00:00:00Z',
  };
  it('subtracts full request elapsed time and treats the valid-until boundary exclusively', () => {
    expect(coordinationLeaseRemaining(dto, 1000, 2500)).toBe(28500);
    expect(coordinationLeaseRemaining(dto, 1000, 31000)).toBe(0);
    expect(coordinationLeaseRemaining({ ...dto, valid_until: '2026-10-16T00:00:05Z' }, 1000, 6000)).toBe(0);
  });
  it('fails closed on future checks, invalid clocks, overlong leases or verification expiry', () => {
    expect(coordinationLeaseRemaining({ ...dto, checked_at: '2026-10-16T00:00:01Z' }, 0, 1)).toBe(0);
    expect(coordinationLeaseRemaining({ ...dto, valid_until: '2026-10-16T00:00:31Z' }, 0, 1)).toBe(0);
    expect(coordinationLeaseRemaining({ ...dto, verification_expires_at: dto.server_time }, 0, 1)).toBe(0);
    expect(coordinationLeaseRemaining(dto, 10, 9)).toBe(0);
    expect(coordinationLeaseRemaining({ ...dto, server_time: '' }, 0, 1)).toBe(0);
  });
});
