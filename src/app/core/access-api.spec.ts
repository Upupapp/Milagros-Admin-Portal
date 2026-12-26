import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { envelope, fakeBackend } from '../../testing/fake-api';
import { STAFF_ME } from '../../testing/staff-me.fixtures';
import { until } from '../../testing/until';
import {
  AccessService,
  can,
  canManageChats,
  canOpenChats,
  canOpenSub,
  canReadChat,
  canReplyChat,
  personFromServer,
  tabsFromSidebar,
} from './access';
import { API_CONFIG } from './api-config';
import { ApiError } from './api-client';
import { LIST_TIMEOUT_MS } from './remote-list';
import { API_SESSION_KEY, lastPerson } from './session';

const tabKeys = (a: AccessService) => a.tabs().map((t) => t.key);

describe('access from the server (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;

  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    return TestBed.inject(AccessService);
  }

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    api.restore();
    sessionStorage.clear();
  });

  it('reads chat access from the /staff/me grants tree: View reads, a working action answers (FE-12, BE-10)', () => {
    const me = structuredClone(STAFF_ME.mswdo2);
    me.person.tabs['tulong'].items['Medical AICS'] = ['View'];
    const p = personFromServer(me);
    expect(canReplyChat(p, 'tulong', 'Burial AICS')).toBe(true);
    expect(canReadChat(p, 'tulong', 'Medical AICS')).toBe(true);
    expect(canReplyChat(p, 'tulong', 'Medical AICS')).toBe(false);
    expect(canManageChats(p)).toBe(true);
    // A grant on a queue the sidebar does not list opens no chat.
    const off = structuredClone(STAFF_ME.mswdo2);
    off.sidebar = off.sidebar.filter((t) => t.key !== 'tulong');
    expect(canReadChat(personFromServer(off), 'tulong', 'Burial AICS')).toBe(false);
    expect(canManageChats(personFromServer(structuredClone(STAFF_ME.viewer)))).toBe(false);
  });

  it('reads incident report chat access from Command & response in /staff/me: View reads, Respond answers (23 Nov 2026)', () => {
    const withCommand = (actions: string[], listed = true) => {
      const me = structuredClone(STAFF_ME.viewer);
      me.person.tabs['sakuna'].subs.push('command-and-response');
      me.person.tabs['sakuna'].items['Command & response'] = actions;
      const side = me.sidebar.find((t) => t.key === 'sakuna')!;
      if (listed) side.subs.push({ label: 'Command & response', slug: 'command-and-response' });
      return personFromServer(me);
    };
    const responder = withCommand(['View', 'Respond']);
    expect(canReplyChat(responder, 'incident', '')).toBe(true);
    expect(canOpenChats(responder, true)).toBe(true);
    expect(canManageChats(responder, true)).toBe(true);
    const reader = withCommand(['View']);
    expect(canReadChat(reader, 'incident', '')).toBe(true);
    expect(canReplyChat(reader, 'incident', '')).toBe(false);
    expect(canManageChats(reader, true)).toBe(false);
    // Command & response the sidebar does not list opens no incident chat.
    expect(canReadChat(withCommand(['View', 'Respond'], false), 'incident', '')).toBe(false);
    // The seeded auditor has no Command & response at all.
    expect(canReadChat(personFromServer(structuredClone(STAFF_ME.viewer)), 'incident', '')).toBe(false);
  });

  it('maps /staff/me into the person the UI reads, keeping only what the sidebar lists', () => {
    const me = structuredClone(STAFF_ME.mswdo2);
    // A grant the server did not put in the sidebar is not shown.
    me.person.tabs['payments'] = { subs: ['transactions'], items: { Transactions: ['View'] } };
    me.person.tabs['tulong'].subs.push('payouts');
    const p = personFromServer(me);
    expect(Object.keys(p.tabs).sort()).toEqual(['dashboard', 'dokyu', 'residents', 'tulong']);
    expect(canOpenSub(p, 'tulong', 'payouts')).toBe(false);
    expect(canOpenSub(p, 'tulong', 'applications')).toBe(true);
    expect(can(p, 'tulong', 'Medical AICS', 'Approve')).toBe(true);
    expect(can(p, 'dokyu', 'Indigency', 'Process')).toBe(false);
    expect(tabsFromSidebar(me.sidebar).map((t) => t.key)).toEqual(['dashboard', 'residents', 'dokyu', 'tulong']);
    expect(tabsFromSidebar(STAFF_ME.sa.sidebar)).toHaveLength(14);
  });

  it('opens Services for a Requirements & forms grant a server still sends (owner, 7 Dec 2026)', () => {
    const me = structuredClone(STAFF_ME.mswdo2);
    const dokyu = me.sidebar.find((t) => t.key === 'dokyu')!;
    dokyu.subs = [
      { label: 'Request queue', slug: 'request-queue' },
      { label: 'Requirements & forms', slug: 'requirements-and-forms' },
    ];
    me.person.tabs['dokyu'].subs = ['request-queue', 'requirements-and-forms'];
    const p = personFromServer(me);
    expect(p.tabs['dokyu'].subs).toEqual(['request-queue', 'services-catalogue']);
    expect(canOpenSub(p, 'dokyu', 'services-catalogue')).toBe(true);
    expect(canOpenSub(p, 'dokyu', 'requirements-and-forms')).toBe(false);
    // Both the old and the new slug: listed once.
    dokyu.subs.push({ label: 'Services catalogue', slug: 'services-catalogue' });
    me.person.tabs['dokyu'].subs.push('services-catalogue');
    expect(personFromServer(me).tabs['dokyu'].subs).toEqual(['request-queue', 'services-catalogue']);
    // The Super Admin's sidebar too.
    const sa = structuredClone(STAFF_ME.sa);
    sa.sidebar.find((t) => t.key === 'dokyu')!.subs.push({ label: 'Requirements & forms', slug: 'requirements-and-forms' });
    expect(personFromServer(sa).tabs['dokyu'].subs).toEqual(['request-queue', 'services-catalogue', 'fees', 'release-and-pickup']);
    expect(
      tabsFromSidebar(sa.sidebar)
        .find((t) => t.key === 'dokyu')!
        .subs.map((x) => x.slug),
    ).toEqual(['request-queue', 'services-catalogue', 'fees', 'release-and-pickup']);
  });

  it('does not show App content › App text & labels in an API build, even when the server lists it (FE-21, QA-03 H3)', () => {
    for (const id of ['sa', 'editor1', 'viewer'] as const) {
      const me = STAFF_ME[id];
      expect(
        me.sidebar.find((t) => t.key === 'app-content')!.subs.map((s) => s.slug),
        id,
      ).toContain('app-text-and-labels');
      const p = personFromServer(me);
      expect(canOpenSub(p, 'app-content', 'app-text-and-labels'), id).toBe(false);
      expect(canOpenSub(p, 'app-content', 'home-banners'), id).toBe(true);
      expect(p.tabs['app-content']?.subs ?? [], id).not.toContain('app-text-and-labels');
      const tab = tabsFromSidebar(me.sidebar).find((t) => t.key === 'app-content')!;
      expect(
        tab.subs.map((s) => s.label),
        id,
      ).toEqual(['Home banners', 'Tab pop-up posters', 'Welcome screens']);
    }
    // A person whose only App content grant is the hidden sub function has no App content tab at all.
    const only = structuredClone(STAFF_ME.editor1);
    only.person.tabs['app-content'] = { subs: ['app-text-and-labels'], items: { 'App text & labels': ['View'] } };
    only.sidebar.find((t) => t.key === 'app-content')!.subs = [{ label: 'App text & labels', slug: 'app-text-and-labels' }];
    expect(Object.keys(personFromServer(only).tabs)).toEqual(['balita']);
    expect(tabsFromSidebar(only.sidebar).map((t) => t.key)).toEqual(['balita']);
  });

  it('signs a staff member in with a password, loads /staff/me and keeps the session for the tab', async () => {
    const access = setup();
    expect(access.mode).toBe('api');
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    expect(access.signedIn()?.id).toBe('mswdo2');
    expect(access.current().name).toBe('MSWDO Staff 2');
    expect(tabKeys(access)).toEqual(['dashboard', 'residents', 'dokyu', 'tulong']);
    expect(access.all().map((p) => p.id)).toEqual(['mswdo2']); // no Access control: only themself
    expect(api.calls.map((c) => c.method + ' ' + c.path)).toEqual(['POST /auth/sign-in', 'GET /staff/me']);
    expect(api.calls[1].headers['authorization']).toMatch(/^Bearer tok-mswdo2-/);
    expect(JSON.parse(sessionStorage.getItem(API_SESSION_KEY)!).token).toMatch(/^tok-mswdo2-/);
  });

  it('gives each demo staff member the tabs the server lists for them', async () => {
    const expected: Record<string, string[]> = {
      sa: [
        'dashboard',
        'residents',
        'digital-id',
        'dokyu',
        'tulong',
        'sakuna',
        'payments',
        'balita',
        'app-content',
        'notifications',
        'directory',
        'support',
        'access',
        'settings',
      ],
      mswdo2: ['dashboard', 'residents', 'dokyu', 'tulong'],
      tawad1: ['dashboard', 'residents', 'dokyu', 'sakuna'],
      editor1: ['balita', 'app-content'],
      viewer: [
        'dashboard',
        'residents',
        'digital-id',
        'dokyu',
        'tulong',
        'sakuna',
        'payments',
        'balita',
        'app-content',
        'notifications',
        'directory',
        'support',
        'settings',
      ],
    };
    const access = setup();
    for (const id of Object.keys(expected)) {
      await access.signInWithPassword(id + '@milagros-admin.test', 'demo');
      expect(tabKeys(access)).toEqual(expected[id]);
      access.signOut();
    }
  });

  it('shows a wrong password as an error and stays signed out', async () => {
    const access = setup();
    const err = (await access.signInWithPassword('mswdo2@milagros-admin.test', 'nope').catch((e) => e)) as ApiError;
    expect(err.code).toBe('INVALID_CREDENTIALS');
    expect(access.signedIn()).toBeNull();
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
  });

  it('turns away a resident account', async () => {
    const access = setup();
    const err = (await access.signInWithPassword('sample.resident19@example.com', 'demo').catch((e) => e)) as ApiError;
    expect(err.code).toBe('STAFF_ONLY');
    expect(access.signedIn()).toBeNull();
  });

  it('restores a saved session from the server after a reload', async () => {
    const first = setup();
    await first.signInWithPassword('tawad1@milagros-admin.test', 'demo');
    TestBed.resetTestingModule();
    const access = setup();
    expect(access.signedIn()).toBeNull();
    await access.ready();
    expect(access.signedIn()?.id).toBe('tawad1');
    expect(tabKeys(access)).toEqual(['dashboard', 'residents', 'dokyu', 'sakuna']);
  });

  describe('the first check after a reload gets no answer (weak connection, 25 Dec 2026)', () => {
    const saved = () => JSON.parse(sessionStorage.getItem(API_SESSION_KEY) ?? 'null') as { viewAs: string | null } | null;
    const dropped = () => {
      throw new TypeError('Failed to fetch');
    };
    afterEach(() => vi.restoreAllMocks());
    beforeEach(async () => {
      // The Super Admin was viewing the portal as someone when they reloaded it.
      const before = setup();
      await before.signInWithPassword('sa@milagros-admin.test', 'demo');
      await before.viewAs('editor1');
      TestBed.resetTestingModule();
    });
    function check() {
      const access = setup();
      let passed = false;
      void access.ready().then(() => (passed = true));
      return { access, passed: () => passed };
    }

    it('keeps the sign-in and whom they were viewing, shows nothing of it, and goes on from there once it answers', async () => {
      // Their own check passes, then the connection drops.
      let down = true;
      const looks = () => api.calls.filter((c) => c.path.startsWith('/staff/view-as/')).length;
      const before = looks();
      api.on((c) => (down && c.headers['x-view-as'] ? dropped() : undefined));
      const { access, passed } = check();
      await until(() => !!access.unanswered());
      expect(passed()).toBe(false);
      expect(access.signedIn()).toBeNull();
      expect(access.current().id).toBe('');
      expect(access.tabs()).toEqual([]);
      expect(saved()?.viewAs).toBe('editor1');
      down = false;
      access.unanswered()!();
      await until(passed);
      expect(access.unanswered()).toBeNull();
      expect(access.signedIn()?.id).toBe('sa');
      expect(access.current().id).toBe('editor1');
      // It is the same look going on: the audit log gets no second "Viewed the portal as …" (B28, 26 Dec 2026).
      expect(looks()).toBe(before);
    });
    it('the person they were viewing is gone: back to their own view, still signed in, and the page can say why', async () => {
      api.on((c) => (c.headers['x-view-as'] ? envelope(404, 'NOT_FOUND') : undefined));
      const { access, passed } = check();
      await until(passed);
      expect(access.signedIn()?.id).toBe('sa');
      expect(access.viewingAs()).toBe(false);
      expect(saved()?.viewAs).toBeNull();
      expect(access.viewEnded()).toContain('You are back in your own view.');
    });
    it('a check that hangs is given up like a list that does, and can be asked again', async () => {
      const limits: AbortController[] = [];
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
        limits.push(new AbortController());
        return limits.at(-1)!.signal;
      });
      const answering = globalThis.fetch;
      let hangs = true;
      globalThis.fetch = ((url, init) =>
        hangs
          ? new Promise((_, lost) => init!.signal!.addEventListener('abort', () => lost(init!.signal!.reason)))
          : answering(url, init)) as typeof fetch;
      const { access, passed } = check();
      expect(timeout).toHaveBeenCalledExactlyOnceWith(LIST_TIMEOUT_MS);
      limits[0].abort(new DOMException('Timed out', 'TimeoutError'));
      await until(() => !!access.unanswered());
      expect(saved()).not.toBeNull();
      hangs = false;
      access.unanswered()!();
      await until(passed);
      expect(access.signedIn()?.id).toBe('sa');
    });
    /** The time limits of a check, ended by hand. */
    function timeLimits() {
      const limits: AbortController[] = [];
      vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
        limits.push(new AbortController());
        return limits.at(-1)!.signal;
      });
      return { limits, end: (n: number) => limits[n].abort(new DOMException('Timed out', 'TimeoutError')) };
    }
    it('a renewal that hangs is given up too, but not cut: Try again joins the one still under way', async () => {
      // The computer slept overnight, so the saved sign-in is renewed before it is checked.
      const kept = JSON.parse(sessionStorage.getItem(API_SESSION_KEY)!) as object;
      sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ ...kept, expiresAt: '2020-01-01T00:00:00.000Z' }));
      const { limits, end } = timeLimits(),
        answering = globalThis.fetch;
      let renewals = 0,
        answer!: () => void;
      const held = new Promise<void>((go) => (answer = go));
      globalThis.fetch = (async (url, init) => {
        if (String(url).endsWith('/auth/refresh')) {
          renewals++;
          await held;
        }
        return answering(url, init);
      }) as typeof fetch;
      const { access, passed } = check();
      await until(() => renewals === 1);
      end(0);
      await until(() => !!access.unanswered());
      expect(passed()).toBe(false);
      expect(saved()?.viewAs).toBe('editor1');
      access.unanswered()!();
      await until(() => limits.length === 2);
      answer();
      await until(passed);
      expect(access.signedIn()?.id).toBe('sa');
      expect(access.current().id).toBe('editor1');
      expect(renewals).toBe(1);
    });
    it('the view a reload interrupted is given up like the check itself, and comes back with Try again', async () => {
      const answering = globalThis.fetch;
      const { limits, end } = timeLimits();
      let down = true;
      globalThis.fetch = ((url, init) =>
        down && 'x-view-as' in (init!.headers as object)
          ? new Promise((_, lost) => init!.signal!.addEventListener('abort', () => lost(init!.signal!.reason)))
          : answering(url, init)) as typeof fetch;
      const { access, passed } = check();
      await until(() => limits.length === 2);
      end(1);
      await until(() => !!access.unanswered());
      expect(saved()?.viewAs).toBe('editor1');
      down = false;
      access.unanswered()!();
      await until(passed);
      expect(access.current().id).toBe('editor1');
      globalThis.fetch = answering;
    });
    it('signing out ends the wait', async () => {
      api.on(() => envelope(503, 'UNAVAILABLE'));
      const { access, passed } = check();
      await until(() => !!access.unanswered());
      access.signOut();
      await until(passed);
      expect(access.signedIn()).toBeNull();
      expect(saved()).toBeNull();
    });
  });

  it('signs out: drops the token and the person', async () => {
    const access = setup();
    await access.signInWithPassword('editor1@milagros-admin.test', 'demo');
    access.signOut();
    expect(access.signedIn()).toBeNull();
    expect(access.current().id).toBe('');
    expect(access.tabs()).toEqual([]);
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
  });

  it('revokes the session on the server when signing out (POST /auth/sign-out)', async () => {
    const access = setup();
    await access.signInWithPassword('editor1@milagros-admin.test', 'demo');
    const token = api.calls[1].headers['authorization'];
    access.signOut();
    await until(() => api.calls.some((c) => c.path === '/auth/sign-out'));
    const out = api.calls.find((c) => c.path === '/auth/sign-out')!;
    expect(out.method).toBe('POST');
    expect(out.headers['authorization']).toBe(token);
    // The old token no longer works.
    const again = await fetch(api.base + '/staff/me', { headers: { authorization: token } });
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe('SESSION_REVOKED');
    expect(access.endedReason()).toBeNull();
  });

  it('loads the admin users with their access in one call (?include=access)', async () => {
    const access = setup();
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    const users = api.calls.filter((c) => c.path.startsWith('/staff/users'));
    expect(users.map((c) => c.path + c.search)).toEqual(['/staff/users?include=access&limit=100']);
    expect(access.person('tawad1')?.scope).toEqual(STAFF_ME.tawad1.person.scope);
    expect(Object.keys(access.person('mswdo2')!.tabs)).toEqual(Object.keys(STAFF_ME.mswdo2.person.tabs));
  });

  it('goes back to sign-in when the server says the session ended', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/');
    expect(router.url).toBe('/dashboard/overview');
    api.expireAll();
    await access.viewAs('mswdo2').catch(() => {});
    await until(() => router.url.startsWith('/sign-in'));
    expect(access.signedIn()).toBeNull();
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
    // The sign-in screen says why, once.
    harness.detectChanges();
    expect(harness.routeNativeElement!.ownerDocument.body.querySelector('[role=status]')!.textContent).toContain(
      'Your session has ended. Sign in again.',
    );
  });

  it('lets the Super Admin view as someone through the server, and audit names the real actor', async () => {
    const access = setup();
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    expect(access.all().map((p) => p.id)).toEqual(['sa', 'mswdo2', 'tawad1', 'editor1', 'viewer']);
    await access.viewAs('editor1');
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/staff/view-as/editor1')).toBe(true);
    expect(api.calls.at(-1)!.headers['x-view-as']).toBe('editor1');
    expect(access.viewingAs()).toBe(true);
    expect(access.current().id).toBe('editor1');
    expect(tabKeys(access)).toEqual(['balita', 'app-content']);
    expect(access.actor()).toBe('Super Admin (viewing as Content Editor 1)');
    await access.viewAs('sa');
    expect(access.viewingAs()).toBe(false);
    expect(api.calls.at(-1)!.headers['x-view-as']).toBeUndefined();
    expect(tabKeys(access)).toHaveLength(14);
  });

  it('keeps the person in view when switching view fails, and the account pill has no picker (owner, 17 Dec 2026)', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/');
    harness.detectChanges();
    api.on((c) =>
      c.path.startsWith('/staff/view-as/') ? { status: 503, body: { error: { code: 'INTERNAL', message: 'down' } } } : undefined,
    );
    const body = harness.routeNativeElement!.ownerDocument.body;
    expect(body.querySelector('.viewas, header.top .me select')).toBeNull();
    await access.viewAs('mswdo2').catch(() => undefined);
    harness.detectChanges();
    expect(access.viewingAs()).toBe(false);
    expect(access.current().id).toBe('sa');
    expect(body.querySelector('header.top .me b')!.textContent).toBe('Super Admin');
  });

  /**
   * B3, 26 Dec 2026: whom the page shows and as whom it reads and saves are one thing. The second of the two answers could be
   * lost: the page still showed the Super Admin while every call went out as the other person, or the other way round.
   */
  describe('the portal changes to another person as a whole or not at all', () => {
    const viewed = () => api.calls.at(-1)!.headers['x-view-as'];
    const looks = () => api.calls.filter((c) => c.path.startsWith('/staff/view-as/')).length;
    async function asSuperAdmin() {
      const access = setup();
      await access.signInWithPassword('sa@milagros-admin.test', 'demo');
      return access;
    }

    it('their access never arrived: still my own view, and the next call goes out as myself', async () => {
      const access = await asSuperAdmin();
      let down = true;
      api.on((c) => (down && c.headers['x-view-as'] ? envelope(503, 'UNAVAILABLE') : undefined));
      await expect(access.viewAs('mswdo2')).rejects.toBeInstanceOf(ApiError);
      expect(access.viewingAs()).toBe(false);
      expect(access.current().id).toBe('sa');
      expect(access.switchingTo()).toBeNull();
      expect(JSON.parse(sessionStorage.getItem(API_SESSION_KEY)!).viewAs).toBeNull();
      await access.refresh();
      expect(viewed()).toBeUndefined();
      down = false;
      await access.viewAs('mswdo2');
      expect(access.current().id).toBe('mswdo2');
      expect(viewed()).toBe('mswdo2');
    });

    it('pressed twice, it is asked and logged once, and says for whom it waits', async () => {
      const access = await asSuperAdmin();
      const first = access.viewAs('editor1');
      expect(access.switchingTo()).toBe('editor1');
      const second = access.viewAs('editor1');
      await Promise.all([first, second]);
      expect(looks()).toBe(1);
      expect(access.switchingTo()).toBeNull();
      expect(access.current().id).toBe('editor1');
    });

    it('back to my own view works at once, also with no connection', async () => {
      const access = await asSuperAdmin();
      await access.viewAs('editor1');
      api.on(() => {
        throw new TypeError('Failed to fetch');
      });
      void access.viewAs('sa');
      expect(access.viewingAs()).toBe(false);
      expect(access.current().id).toBe('sa');
      expect(tabKeys(access)).toHaveLength(14);
      expect(viewed()).toBeUndefined();
      await access.refresh();
      expect(access.current().id).toBe('sa');
    });

    it('from one person to the next: never the first one’s page with the second one’s calls', async () => {
      const access = await asSuperAdmin();
      await access.viewAs('editor1');
      api.on((c) => (c.headers['x-view-as'] === 'mswdo2' ? envelope(503, 'UNAVAILABLE') : undefined));
      await access.viewAs('mswdo2').catch(() => undefined);
      expect(access.current().id).toBe('sa');
      await access.refresh();
      expect(viewed()).toBeUndefined();
    });

    it('their account is deleted while I look: my own view again, with the reason', async () => {
      const access = await asSuperAdmin();
      await access.viewAs('editor1');
      api.on((c) => (c.headers['x-view-as'] === 'editor1' ? envelope(404, 'NOT_FOUND') : undefined));
      expect(await access.refresh()).toBe(true);
      expect(access.viewingAs()).toBe(false);
      expect(access.current().id).toBe('sa');
      expect(access.viewEnded()).toBe(
        "You are back in your own view. The portal can't be shown as Content Editor 1 any more; their account may have been deleted.",
      );
      await access.viewAs('tawad1');
      expect(access.viewEnded()).toBe('');
    });

    it('a server that is only busy ends nothing: the view of that person stays', async () => {
      const access = await asSuperAdmin();
      await access.viewAs('editor1');
      api.on((c) => (c.headers['x-view-as'] ? envelope(503, 'UNAVAILABLE') : undefined));
      expect(await access.refresh()).toBe(false);
      expect(access.current().id).toBe('editor1');
      expect(access.viewEnded()).toBe('');
    });
  });

  describe('the page a session ended on opens again only for the same person (shared computers, 25 Dec 2026)', () => {
    const PAGE = '/search?q=Zzsample';
    async function open(url: string, as?: string) {
      const access = setup(),
        router = TestBed.inject(Router);
      if (as) await access.signInWithPassword(as + '@milagros-admin.test', 'demo');
      const harness = await RouterTestingHarness.create(url);
      const signIn = async (id: string) => {
        const form = () => harness.routeNativeElement?.ownerDocument.querySelector<HTMLFormElement>('form') ?? null;
        await until(
          () => router.url === '/sign-in' && !!form(),
          () => harness.detectChanges(),
        );
        const [who, password] = form()!.querySelectorAll('input');
        who.value = id + '@milagros-admin.test';
        password.value = 'demo';
        form()!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(
          () => access.signedIn()?.id === id && router.url !== '/sign-in' && !router.currentNavigation(),
          () => harness.detectChanges(),
        );
      };
      return { access, router, signIn };
    }
    const end = async (access: AccessService) => {
      api.expireAll();
      await access.refresh().catch(() => {});
      await until(() => !access.signedIn());
    };

    it('someone else starts on their own first page, with nothing of the last person', async () => {
      const { access, router, signIn } = await open(PAGE, 'sa');
      expect(router.url).toBe(PAGE);
      await end(access);
      await signIn('mswdo2');
      expect(router.url).toBe('/dashboard/my-work-queue');
      // From now on it is the new person's own pages that open again.
      expect(lastPerson()).toBe('mswdo2');
    });
    it('the same person finds their page again', async () => {
      const { access, router, signIn } = await open(PAGE, 'sa');
      await end(access);
      await signIn('sa');
      expect(router.url).toBe(PAGE);
    });
    it('a link opened while signed out opens after signing in, and Sign out keeps nobody', async () => {
      const { access, router, signIn } = await open(PAGE);
      await signIn('sa');
      expect(router.url).toBe(PAGE);
      access.signOut();
      expect(lastPerson()).toBe('');
    });
  });

  it('takes the barangay limit from the server’s sidebar', async () => {
    const access = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    const tulong = access.tabs().find((t) => t.key === 'tulong');
    expect(access.barangaysFor(tulong)).toEqual(['Tawad', 'Bacolod']);
    access.scopeFilter.set('Tawad');
    expect(access.barangaysFor(tulong)).toEqual(['Tawad']);
  });

  it('drives the sidebar and blocks typed addresses from the server’s access', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await harness.navigateByUrl('/');
    expect(router.url).toBe('/sign-in');
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/');
    harness.detectChanges();
    expect(router.url).toBe('/dashboard/my-work-queue');
    const body = harness.routeNativeElement!.ownerDocument.body;
    expect(Array.from(body.querySelectorAll('nav.side a.tab')).map((a) => a.textContent!.trim())).toEqual([
      'Dashboard',
      'Residents',
      'Dokyu',
      'Tulong',
    ]);
    await harness.navigateByUrl('/tulong/programs');
    expect(router.url).toBe('/no-access');
    // Owner, 23 Nov 2026: Payouts has no server page yet, so an API build does not have it at all (API_HIDDEN_SUBS).
    await harness.navigateByUrl('/tulong/payouts');
    expect(router.url).toBe('/not-found');
    await harness.navigateByUrl('/access/permissions');
    expect(router.url).toBe('/no-access');
  });

  it('sends the old Requirements & forms address to the Requirements tab of Services, keeping the service (7 Dec 2026)', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/dokyu/requirements-and-forms?service=dokyu_live_birth');
    expect(router.url).toBe('/dokyu/services-catalogue?service=dokyu_live_birth&tab=requirements');
    await harness.navigateByUrl('/dokyu/requirements-and-forms');
    expect(router.url).toBe('/dokyu/services-catalogue?tab=requirements');
    expect(document.title).toBe('Services · Milagros Admin');
  });

  it('sends an old Fees address to Services, keeping the service (Kim, 25 Dec 2026)', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/dokyu/fees?service=dokyu_live_birth');
    expect(router.url).toBe('/dokyu/services-catalogue?service=dokyu_live_birth');
  });
});

describe('the sign-in screen (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => api.restore());

  async function screen() {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sign-in');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    const fill = (id: string, pw: string) => {
      (body.querySelector('input[name=identifier]') as HTMLInputElement).value = id;
      (body.querySelector('input[name=password]') as HTMLInputElement).value = pw;
      (body.querySelector('form.signin button[type=submit]') as HTMLButtonElement).click();
    };
    return { harness, body, fill, router: TestBed.inject(Router) };
  }

  it('shows a password form instead of the sample account list, and lists the mock accounts', async () => {
    const { harness, body } = await screen();
    expect(body.querySelector('button.acct')).toBeNull();
    expect(body.querySelector('input[type=password]')).not.toBeNull();
    await until(
      () => body.textContent!.includes('mswdo2@milagros-admin.test'),
      () => harness.detectChanges(),
    );
  });

  it('says so when the password is wrong, then signs in and lands on the person’s first page', async () => {
    const { harness, body, fill, router } = await screen();
    fill('mswdo2@milagros-admin.test', 'wrong');
    await until(
      () => !!body.querySelector('[role=alert]'),
      () => harness.detectChanges(),
    );
    expect(body.querySelector('[role=alert]')!.textContent).toContain('That email, mobile number, or password is not right.');
    expect(body.querySelector('[role=alert]')!.getAttribute('aria-live')).toBe('assertive');
    fill('mswdo2@milagros-admin.test', 'demo');
    await until(
      () => router.url === '/dashboard/my-work-queue',
      () => harness.detectChanges(),
    );
  });

  it('shows and hides the password with an accessible toggle', async () => {
    const { harness, body } = await screen();
    const input = body.querySelector('#signin-pw') as HTMLInputElement;
    const eye = body.querySelector('button.eye') as HTMLButtonElement;
    expect([input.type, input.autocomplete, eye.type, eye.getAttribute('aria-label'), eye.getAttribute('aria-pressed')]).toEqual([
      'password',
      'current-password',
      'button',
      'Show password',
      'false',
    ]);
    expect((body.querySelector('input[name=identifier]') as HTMLInputElement).autocomplete).toBe('username');
    eye.click();
    harness.detectChanges();
    expect([input.type, eye.getAttribute('aria-label'), eye.getAttribute('aria-pressed')]).toEqual(['text', 'Hide password', 'true']);
  });

  it('keeps the testing aids in one labeled block below the form, one email per line', async () => {
    const { harness, body } = await screen();
    await until(
      () => body.querySelectorAll('.dev .emails li').length === 5,
      () => harness.detectChanges(),
    );
    // A quiet note under the card that opens to the list (sign-in redesign, 23 Nov 2026).
    const dev = body.querySelector('details.dev')!;
    expect(dev.querySelector('summary')!.textContent).toBe('Demo accounts');
    expect(dev.textContent).not.toContain('Reset sample data');
    expect(dev.textContent).toContain('records come from the LGU system');
    expect(body.querySelector('form.signin')!.textContent).not.toContain('Reset sample data');
    expect(body.querySelector('form.signin')!.compareDocumentPosition(dev) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('asks for both fields before calling the server', async () => {
    const { harness, body, fill } = await screen();
    fill('', '');
    harness.detectChanges();
    expect(body.querySelector('[role=alert]')!.textContent).toContain('Enter your email');
    expect(api.calls.filter((c) => c.path === '/auth/sign-in')).toHaveLength(0);
  });
});
