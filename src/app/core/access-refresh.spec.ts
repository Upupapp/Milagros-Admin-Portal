import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { envelope, fakeBackend } from '../../testing/fake-api';
import { STAFF_ME } from '../../testing/staff-me.fixtures';
import { until } from '../../testing/until';
import { ACCESS_CHANGE_SHOWS, AccessService, StaffMe } from './access';
import { API_CONFIG } from './api-config';

/** mswdo2 after the Super Admin took Tulong away. */
function withoutTulong(): StaffMe {
  const me = structuredClone(STAFF_ME.mswdo2) as StaffMe;
  me.sidebar = me.sidebar.filter((t) => t.key !== 'tulong');
  delete me.person.tabs['tulong'];
  return me;
}

describe('access refresh while signed in (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let served: StaffMe | null;
  const meCalls = () => api.calls.filter((c) => c.method === 'GET' && c.path === '/staff/me').length;
  const gap = AccessService.FOCUS_GAP_MS;

  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    return TestBed.inject(AccessService);
  }

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    served = null;
    // Once `served` is set, /staff/me (without view-as) answers with it: the access the Super Admin changed.
    api.on((c) =>
      served && c.method === 'GET' && c.path === '/staff/me' && !c.headers['x-view-as'] && c.headers['authorization']
        ? { status: 200, body: served }
        : undefined,
    );
  });
  afterEach(() => {
    AccessService.FOCUS_GAP_MS = gap;
    TestBed.inject(AccessService).signOut();
    api.restore();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it('applies changed access without a reload', async () => {
    const access = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    expect(access.tabs().map((t) => t.key)).toContain('tulong');
    served = withoutTulong();
    await access.refresh();
    expect(access.tabs().map((t) => t.key)).toEqual(['dashboard', 'residents', 'dokyu']);
    expect(access.signedIn()?.tabs['tulong']).toBeUndefined();
  });

  it('moves the person off a page they may no longer open', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/tulong/applications');
    expect(router.url).toBe('/tulong/applications');
    const went = vi.spyOn(router, 'navigate');
    served = withoutTulong();
    await access.refresh();
    await until(() => router.url === '/no-access');
    // In place of the closed page: Back leads to the page before it, not here again.
    expect(went).toHaveBeenCalledWith(['/no-access'], expect.objectContaining({ replaceUrl: true }));
    harness.detectChanges();
    const side = Array.from(harness.routeNativeElement!.ownerDocument.body.querySelectorAll('nav.side a.tab')).map((a) =>
      a.textContent!.trim(),
    );
    expect(side).toEqual(['Dashboard', 'Residents', 'Dokyu']);
  });

  it('stays on a page that is still allowed', async () => {
    const access = setup();
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    await harness.navigateByUrl('/dokyu/request-queue');
    const before = router.url;
    served = withoutTulong();
    await access.refresh();
    await TestBed.inject(ApplicationRef).whenStable(); // any navigation the refresh started has finished
    expect(router.url).toBe(before);
  });

  it('checks again every 5 minutes while signed in, and stops after sign-out', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const access = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    const n = meCalls();
    served = withoutTulong();
    vi.advanceTimersByTime(AccessService.REFRESH_MS - 1000);
    expect(meCalls()).toBe(n);
    vi.advanceTimersByTime(1000);
    expect(meCalls()).toBe(n + 1);
    await until(() => !access.tabs().some((t) => t.key === 'tulong'));
    access.signOut();
    vi.advanceTimersByTime(AccessService.REFRESH_MS * 3);
    expect(meCalls()).toBe(n + 1);
  });

  it('checks again when the browser tab gets focus, but not more than once in the gap', async () => {
    const access = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    const n = meCalls();
    window.dispatchEvent(new Event('focus'));
    expect(meCalls()).toBe(n); // just signed in: inside the gap
    AccessService.FOCUS_GAP_MS = 0;
    served = withoutTulong();
    window.dispatchEvent(new Event('focus'));
    await until(() => !access.tabs().some((t) => t.key === 'tulong'));
    expect(meCalls()).toBe(n + 1);
  });

  it('keeps the view-as person while refreshing, and the Super Admin keeps their own access', async () => {
    const access = setup();
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await access.viewAs('tawad1');
    await access.refresh();
    const last = api.calls.filter((c) => c.path === '/staff/me').pop()!;
    expect(last.headers['x-view-as']).toBe('tawad1');
    expect(access.current().id).toBe('tawad1');
    expect(access.signedIn()?.id).toBe('sa');
    expect(access.viewingAs()).toBe(true);
  });

  it('ends the session on a 401, as any call does', async () => {
    const access = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    api.expireAll();
    await access.refresh();
    expect(access.signedIn()).toBeNull();
    expect(access.endedReason()).toBe('INVALID_TOKEN');
  });

  it('keeps the access shown when the server cannot be reached, and tries again later', async () => {
    const access = setup();
    await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    let down = true;
    api.on((c) => (down && c.path === '/staff/me' ? envelope(503, 'UNAVAILABLE') : undefined));
    // It says whether the server has answered: "Check again" on No access tells the person (26 Dec 2026).
    expect(await access.refresh()).toBe(false);
    expect(access.signedIn()?.id).toBe('mswdo2');
    expect(access.tabs().map((t) => t.key)).toContain('tulong');
    down = false;
    expect(await access.refresh()).toBe(true);
  });
});

describe("B26: what staff are told about when a change to someone's access shows", () => {
  it('names the same wait as the re-read, and coming back to the portal (focus)', () => {
    expect(ACCESS_CHANGE_SHOWS).toBe(`within ${AccessService.REFRESH_MS / 60_000} minutes, or as soon as they come back to the portal`);
  });
});
