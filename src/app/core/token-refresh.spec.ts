import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { routes } from '../app.routes';
import { envelope, fakeBackend } from '../../testing/fake-api';
import { AccessService } from './access';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { API_SESSION_KEY, loadApiSession } from './session';
import { REFRESH_SYNC, RefreshSync, Rotation } from './refresh-sync';
import { browser } from '../../testing/fake-tabs';
import { until } from '../../testing/until';

describe('refresh tokens (API mode, backend 1.1)', () => {
  let api: ReturnType<typeof fakeBackend>;
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    return { access: TestBed.inject(AccessService), client: TestBed.inject(ApiClient) };
  }
  const stored = () => JSON.parse(sessionStorage.getItem(API_SESSION_KEY)!);

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear(); // refresh locks and markers from earlier tests (the fake reuses session ids)
    api = fakeBackend();
  });
  afterEach(() => {
    api.restore();
    sessionStorage.clear();
    localStorage.clear();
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
    const replies = await Promise.all([
      client.get('/staff/me'),
      client.get('/staff/users'),
      client.get('/staff/me'),
      client.get('/staff/users/tawad1'),
    ]);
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

  it('a renewal that gets no answer fails that call only: the person stays signed in, and the next call renews', async () => {
    const { access, client } = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    let answer: (() => ReturnType<typeof envelope>) | null = () => {
      throw new TypeError('Failed to fetch');
    };
    api.on((c) => (answer && c.path === '/auth/refresh' ? answer() : undefined));
    api.expireAccess();
    await expect(client.get('/staff/me')).rejects.toMatchObject({ code: 'NETWORK' });
    answer = () => envelope(503, 'UNAVAILABLE');
    await expect(client.get('/staff/me')).rejects.toMatchObject({ status: 503 });
    expect(access.signedIn()?.id).toBe('mswdo2');
    expect(stored().refreshToken).toMatch(/^rt-mswdo2-/);
    answer = null;
    expect((await client.get<{ person: { id: string } }>('/staff/me')).person.id).toBe('mswdo2');
  });

  it('a command that may not be sent twice is not sent while the renewal before it gets no answer, and nobody is signed out', async () => {
    const { access, client } = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ ...stored(), expiresAt: '2000-01-01T00:00:00.000Z' }));
    // The service reads its own copy: make it see the expiry too.
    (access as unknown as { session: unknown }).session = loadApiSession();
    api.expireAccess();
    api.on((c) => {
      if (c.path === '/auth/refresh') throw new TypeError('Failed to fetch');
      return undefined;
    });
    await expect(client.post('/a-command', {}, { retryUnauthorized: false })).rejects.toMatchObject({ code: 'NETWORK' });
    expect(api.calls.some((c) => c.path === '/a-command')).toBe(false);
    expect(access.signedIn()?.id).toBe('mswdo2');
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
    sessionStorage.setItem(
      API_SESSION_KEY,
      JSON.stringify({
        token: 't',
        expiresAt: '2000-01-01T00:00:00.000Z',
        viewAs: null,
        refreshToken: 'rt',
        refreshExpiresAt: '2000-02-01T00:00:00.000Z',
      }),
    );
    expect(loadApiSession()).toBeNull();
    sessionStorage.setItem(
      API_SESSION_KEY,
      JSON.stringify({
        token: 't',
        expiresAt: '2000-01-01T00:00:00.000Z',
        viewAs: null,
        refreshToken: 'rt',
        refreshExpiresAt: '2099-02-01T00:00:00.000Z',
      }),
    );
    expect(loadApiSession()?.refreshToken).toBe('rt');
  });

  describe('across tabs that share the session (a duplicated tab)', () => {
    let tabs: ReturnType<typeof browser>;
    let thisTab: RefreshSync;
    function setupTabs() {
      tabs = browser();
      thisTab = tabs.tab();
      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes),
          { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
          { provide: REFRESH_SYNC, useValue: thisTab },
        ],
      });
      return { access: TestBed.inject(AccessService), client: TestBed.inject(ApiClient) };
    }
    /** The other tab spends the refresh token itself, straight against the (fake) server. */
    const otherRefresh = (client: ApiClient, from: string) => async (): Promise<Rotation | null> => {
      const r = await client.post<{ token: string; expires_at: string; refresh_token: string; refresh_expires_at: string }>(
        '/auth/refresh',
        { refresh_token: from },
        { anonymous: true },
      );
      return { from, token: r.token, expiresAt: r.expires_at, refreshToken: r.refresh_token, refreshExpiresAt: r.refresh_expires_at };
    };

    it('keeps the session id from sign-in, so a duplicated tab shares it', async () => {
      const { access } = setupTabs();
      await access.signInWithPassword('sa@milagros-admin.test', 'demo');
      expect(stored().sessionId).toBe('s-sa');
    });

    it('an idle tab moves to the tokens another tab rotated, and later refreshes with the new one', async () => {
      const { access, client } = setupTabs();
      await access.signInWithPassword('editor1@milagros-admin.test', 'demo');
      const s = stored();
      const other = tabs.tab();
      const r = await other.rotate(s.sessionId, s.refreshToken, otherRefresh(client, s.refreshToken));
      await until(() => stored().refreshToken === r!.refreshToken);
      expect(stored().token).toBe(r!.token);
      // This tab's own refresh later uses the new token: no REFRESH_REUSED, still signed in.
      api.expireAccess();
      await client.get('/staff/me');
      expect(api.refreshes).toBe(2);
      expect(api.calls.filter((c) => c.path === '/auth/refresh').map((c) => (c.body as { refresh_token: string }).refresh_token)).toEqual([
        s.refreshToken,
        r!.refreshToken,
      ]);
      expect(access.signedIn()?.id).toBe('editor1');
    });

    it('a tab whose call fails while another tab is rotating waits and takes its tokens (one refresh in all)', async () => {
      const { access, client } = setupTabs();
      await access.signInWithPassword('tawad1@milagros-admin.test', 'demo');
      const s = stored();
      api.expireAccess();
      const other = tabs.tab();
      // The other tab takes the lock and holds it until this tab's call has failed.
      let holding = false;
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      const otherDone = other.rotate(s.sessionId, s.refreshToken, async () => {
        holding = true;
        await released;
        return otherRefresh(client, s.refreshToken)();
      });
      await until(() => holding);
      const meCalls = () => api.calls.filter((c) => c.path === '/staff/me').length;
      const before = meCalls();
      const meCall = client.get<{ person: { id: string } }>('/staff/me');
      await until(() => meCalls() > before);
      release();
      const me = await meCall;
      const r = await otherDone;
      expect(me.person.id).toBe('tawad1');
      expect(api.refreshes).toBe(1);
      expect(stored().refreshToken).toBe(r!.refreshToken);
      expect(access.signedIn()?.id).toBe('tawad1');
    });
  });
});
