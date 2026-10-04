import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { routes } from '../app.routes';
import { fakeBackend } from '../../testing/fake-api';
import { AccessService } from './access';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { API_SESSION_KEY, loadApiSession } from './session';

describe('refresh tokens (API mode, backend 1.1)', () => {
  let api: ReturnType<typeof fakeBackend>;
  function setup() {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    return { access: TestBed.inject(AccessService), client: TestBed.inject(ApiClient) };
  }
  const stored = () => JSON.parse(sessionStorage.getItem(API_SESSION_KEY)!);

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    api.restore();
    sessionStorage.clear();
  });

  it('keeps the refresh token from sign-in', async () => {
    const { access } = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    expect(stored().refreshToken).toMatch(/^rt-mswdo2-/);
    expect(stored().refreshExpiresAt).toBe('2099-02-01T00:00:00.000Z');
  });

  it('renews an expired token once and retries the call, with the new refresh token kept', async () => {
    const { access, client } = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    const firstRt = stored().refreshToken;
    api.expireAccess();
    const me = await client.get<{ person: { id: string } }>('/staff/me');
    expect(me.person.id).toBe('mswdo2');
    expect(api.refreshes).toBe(1);
    const refresh = api.calls.find((c) => c.path === '/auth/refresh')!;
    expect(refresh.body).toEqual({ refresh_token: firstRt });
    expect(refresh.headers['authorization']).toBeUndefined();
    expect(stored().refreshToken).not.toBe(firstRt);
    expect(access.signedIn()?.id).toBe('mswdo2');
  });

  it('shares one refresh between calls that fail at the same time (single flight)', async () => {
    const { access, client } = setup();
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    api.expireAccess();
    const replies = await Promise.all([client.get('/staff/me'), client.get('/staff/users'), client.get('/staff/me'), client.get('/staff/users/tawad1')]);
    expect(replies).toHaveLength(4);
    expect(api.refreshes).toBe(1); // a second use of the same refresh token would close the session
    expect(access.signedIn()?.id).toBe('sa');
  });

  it('renews before sending when the token is about to expire, also shared', async () => {
    const { access, client } = setup();
    await access.signInWithPassword('editor1@milagros-admin.test', 'demo');
    const s = stored();
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ ...s, expiresAt: new Date(Date.now() + 10_000).toISOString() }));
    // The service reads its own copy: make it see the near expiry too.
    (access as unknown as { session: unknown }).session = loadApiSession();
    await Promise.all([client.get('/staff/me'), client.get('/staff/me')]);
    expect(api.refreshes).toBe(1);
    const meCalls = api.calls.filter((c) => c.path === '/staff/me').slice(-2);
    expect(meCalls.every((c) => c.headers['authorization'] !== 'Bearer ' + s.token)).toBe(true);
  });

  it('signs out when the refresh fails', async () => {
    const { access, client } = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    api.expireAll(); // refresh tokens no longer work either
    await expect(client.get('/staff/me')).rejects.toMatchObject({ status: 401 });
    expect(api.refreshes).toBe(1);
    expect(access.signedIn()).toBeNull();
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
  });

  it('restores a session whose access token expired, through the refresh token', async () => {
    let first = setup();
    await first.access.signInWithPassword('tawad1@milagros-admin.test', 'demo');
    const s = stored();
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ ...s, expiresAt: '2000-01-01T00:00:00.000Z' }));
    api.expireAccess();
    TestBed.resetTestingModule();
    first = setup();
    await first.access.ready();
    expect(first.access.signedIn()?.id).toBe('tawad1');
    expect(api.refreshes).toBe(1);
  });

  it('drops a saved session when both tokens have expired', () => {
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 't', expiresAt: '2000-01-01T00:00:00.000Z', viewAs: null, refreshToken: 'rt', refreshExpiresAt: '2000-02-01T00:00:00.000Z' }));
    expect(loadApiSession()).toBeNull();
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 't', expiresAt: '2000-01-01T00:00:00.000Z', viewAs: null, refreshToken: 'rt', refreshExpiresAt: '2099-02-01T00:00:00.000Z' }));
    expect(loadApiSession()?.refreshToken).toBe('rt');
  });
});
