import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { AdminPermissionsApi, PermissionCatalog, SavePermissionGrants } from './admin-permissions-api';

describe('normal admin permission API binding', () => {
  const base = 'https://api.test/api/v1';
  const catalog = (): PermissionCatalog => ({
    schema_version: 1,
    server_time: '2026-10-17T12:00:00Z',
    capabilities: { grant: true, revoke: false },
    barangays: [{ id: 'barangay-id', name: 'Current barangay' }],
    tabs: [
      {
        key: 'sakuna',
        label: 'Sakuna',
        cluster: 'Services',
        lgu_only: false,
        subs: [{ slug: 'relief-and-logistics', label: 'Relief & logistics' }],
        actions: ['View', 'Declare opening stock'],
        item_groups: [{ group: '', items: ['Relief & logistics'] }],
      },
    ],
  });
  const response = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  function setup() {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: base } }] });
    return TestBed.inject(AdminPermissionsApi);
  }
  afterEach(() => vi.unstubAllGlobals());

  it('discovers current catalogue actions and authoritative barangays with ordinary authorization', async () => {
    const api = setup();
    TestBed.inject(ApiClient).token = () => 'ORDINARY_SESSION';
    const value = catalog(),
      fetch = vi.fn(async (_url: string, _init: RequestInit) => response(value));
    vi.stubGlobal('fetch', fetch);
    expect(await api.catalog()).toEqual(value);
    expect(fetch).toHaveBeenCalledWith(
      base + '/staff/access/catalog',
      expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer ORDINARY_SESSION' }) }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails closed on missing, unknown or malformed catalogue instead of using static defaults', async () => {
    const api = setup();
    const noBarangays = catalog() as unknown as Record<string, unknown>;
    delete noBarangays['barangays'];
    for (const value of [
      null,
      {},
      { ...catalog(), schema_version: 2 },
      noBarangays,
      { ...catalog(), capabilities: { grant: 'yes', revoke: false } },
      { ...catalog(), tabs: [{ key: 'sakuna' }] },
    ]) {
      vi.stubGlobal('fetch', async () => response(value));
      await expect(api.catalog()).rejects.toMatchObject({ status: 503, code: 'PERMISSION_CATALOG_UNAVAILABLE' });
    }
    vi.stubGlobal('fetch', async () => response({ error: { code: 'NOT_FOUND', message: 'Unavailable endpoint' } }, 404));
    await expect(api.catalog()).rejects.toMatchObject({ status: 503, code: 'PERMISSION_CATALOG_UNAVAILABLE' });
  });

  it('preserves actual access denials instead of relabeling them as missing catalogue', async () => {
    const api = setup();
    vi.stubGlobal('fetch', async () => response({ error: { code: 'NO_ACCESS', message: 'Denied' } }, 403));
    await expect(api.catalog()).rejects.toMatchObject({ status: 403, code: 'NO_ACCESS' });
  });

  it('uses paginated include-access list and encoded target detail paths', async () => {
    const api = setup(),
      urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return response({ items: [], next_cursor: null });
    });
    await api.users('opaque&cursor=1');
    await api.user('user/a?b');
    const list = new URL(urls[0]);
    expect(list.pathname).toBe('/api/v1/staff/users');
    expect(list.searchParams.get('include')).toBe('access');
    expect(list.searchParams.get('limit')).toBe('50');
    expect(list.searchParams.get('cursor')).toBe('opaque&cursor=1');
    expect(urls[1]).toBe(base + '/staff/users/user%2Fa%3Fb');
  });

  it('sends the exact full tree, scope and profile revision via normal PUT without a UUID', async () => {
    const api = setup(),
      body: SavePermissionGrants = {
        scope: ['Existing scope', 'barangay-id'],
        expected_version: 7,
        tabs: {
          sakuna: {
            subs: ['relief-and-logistics', 'existing-extension'],
            items: { 'Relief & logistics': ['View', 'Declare opening stock'], 'Existing extension': ['View'] },
          },
          untouched: { subs: ['retained'], items: { Retained: ['View'] } },
        },
      };
    const original = JSON.stringify(body),
      fetch = vi.fn(async (_url: string, _init: RequestInit) => response({ id: 'user', version: 8, person: { tabs: body.tabs } }));
    vi.stubGlobal('fetch', fetch);
    await api.save('user/a', body);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe(base + '/staff/users/user%2Fa/grants');
    const init = fetch.mock.calls[0][1];
    expect(init.method).toBe('PUT');
    expect(init.body).toBe(original);
    expect(JSON.stringify(body)).toBe(original);
    expect(JSON.parse(init.body as string)).not.toHaveProperty('client_uuid');
  });

  it('requires an explicit positive profile revision before dispatch', async () => {
    const api = setup(),
      fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const version of [0, -1, 1.5, NaN, undefined])
      await expect(api.save('user', { scope: 'lgu', tabs: {}, expected_version: version } as SavePermissionGrants)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('propagates stale/network uncertainty without an automatic second PUT or replacement identity', async () => {
    const api = setup(),
      body: SavePermissionGrants = { scope: 'lgu', tabs: {}, expected_version: 2 };
    const stale = vi.fn(async () => response({ error: { code: 'VERSION_CONFLICT', message: 'Changed' } }, 409));
    vi.stubGlobal('fetch', stale);
    await expect(api.save('user', body)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(stale).toHaveBeenCalledTimes(1);
    const offline = vi.fn(async () => {
      throw Error('Network');
    });
    vi.stubGlobal('fetch', offline);
    await expect(api.save('user', body)).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
    expect(offline).toHaveBeenCalledTimes(1);
    expect(body).toEqual({ scope: 'lgu', tabs: {}, expected_version: 2 });
  });
});
