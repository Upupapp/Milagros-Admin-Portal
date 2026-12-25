import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import {
  CoordinationApi,
  CoordinationContact,
  coordinationLeaseRemaining,
  directoryScopeLine,
  emptyCoordinationData,
  emptyCoordinationScope,
  waitsForApp,
} from './coordination-api';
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
  it('preserves available-but-filtered-empty separately from unavailable catalog', async () => {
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

describe('WA1 (25 Dec 2026): a checked contact that residents are meant to see and don’t', () => {
  const AT = Date.parse('2026-12-25T12:00:00Z');
  const minutes = (n: number) => new Date(AT + n * 60_000).toISOString();
  const contact = (over: Partial<CoordinationContact> = {}, state: Partial<CoordinationContact['state']> = {}) =>
    ({
      id: 'c',
      updated_at: minutes(-30),
      verification_current: true,
      publication_current: false,
      ...over,
      state: {
        data: { ...emptyCoordinationData(), visibility: 'public' },
        verification: { recorded_at: minutes(-30) },
        availability: { value: 'unknown', source_evidence: '', checked_at: null, expires_at: null },
        revoked_at: null,
        ...state,
      },
    }) as unknown as CoordinationContact;
  const line = (value: string, checked_at: string) =>
    ({ value, source_evidence: 'x', checked_at, expires_at: minutes(3 * 24 * 60) }) as CoordinationContact['state']['availability'];
  it('waits for whoever can put it in the app once it is checked', () => {
    expect(waitsForApp(contact(), AT)).toBe(true);
  });
  it('does not wait when it is in the app, for staff only, not checked, or no longer verified', () => {
    expect(waitsForApp(contact({ publication_current: true }), AT)).toBe(false);
    expect(waitsForApp(contact({}, { data: { ...emptyCoordinationData(), visibility: 'internal' } }), AT)).toBe(false);
    expect(waitsForApp(contact({ verification_current: false }, { verification: null }), AT)).toBe(false);
    expect(waitsForApp(contact({}, { revoked_at: minutes(-1) }), AT)).toBe(false);
  });
  it('does not ask again for one somebody took out on purpose: its check is not the last thing done to it', () => {
    expect(waitsForApp(contact({ updated_at: minutes(-5) }), AT)).toBe(false);
  });
  it('a test call after the check keeps it waiting when the line answered, not when it did not', () => {
    const tested = (value: string) => contact({ updated_at: minutes(-9) }, { availability: line(value, minutes(-10)) });
    expect(waitsForApp(tested('reported_available'), AT)).toBe(true);
    expect(waitsForApp(tested('reported_unavailable'), AT)).toBe(false);
  });
});

describe('directoryScopeLine (live Flow 4, 14 Dec 2026)', () => {
  const context = (scope: ReturnType<typeof emptyCoordinationScope> | null, super_admin = false) => ({
    person_id: 'p',
    super_admin,
    scope,
    actions: [],
    centre_authority: 'unavailable' as const,
    server_time: '2026-12-14T00:00:00Z',
  });
  const names = new Map([['b-tawad', 'Tawad']]);
  it('names the barangays and counts the offices of the person’s own scope', () => {
    const scope = { ...emptyCoordinationScope(), office_ids: ['o-1'], barangay_ids: ['b-tawad'] };
    expect(directoryScopeLine(context(scope), names)).toBe('You can see contacts for: Barangay Tawad and 1 office.');
  });
  it('keeps an id it has no name for, and lists the whole LGU first', () => {
    const scope = { ...emptyCoordinationScope(), lgu: true, office_ids: ['o-1', 'o-2'], barangay_ids: ['b-x'], event_ids: ['e'] };
    expect(directoryScopeLine(context(scope), names)).toBe('You can see contacts for: the whole LGU, Barangay b-x, 2 offices and 1 event.');
  });
  it('says nothing without a scope to describe', () => {
    expect(directoryScopeLine(null, names)).toBe('');
    expect(directoryScopeLine(context(null), names)).toBe('');
    expect(directoryScopeLine(context(emptyCoordinationScope()), names)).toBe('');
    expect(directoryScopeLine(context({ ...emptyCoordinationScope(), lgu: true }, true), names)).toBe('');
  });
});
