import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter, withNavigationErrorHandler, withRouterConfig } from '@angular/router';
import { envelope, fakeBackend } from '../testing/fake-api';
import { until } from '../testing/until';
import { App } from './app';
import { AccessService } from './core/access';
import { API_CONFIG } from './core/api-config';
import { authGuard, guestGuard, homeRedirect } from './core/guards';
import { API_SESSION_KEY } from './core/session';
import { handleStaleBuild } from './core/stale-build';

/**
 * The screen until a page is open (25 Dec 2026): on a weak connection it said "Loading Milagros Admin…" and then stayed white,
 * and one dropped request at the start signed the person out. The guards and the router's settings are the portal's own.
 */
@Component({ template: '<p>The page</p>' })
class Page {}
@Component({ template: '<p>The sign-in page</p>' })
class SignInPage {}
@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class Inside {}

const LOADING = 'Loading Milagros Admin…';
const NOT_LOADED = "This page couldn't load. Check your connection. | Try again | Sign out";

describe('the screen until a page is open', () => {
  let api: ReturnType<typeof fakeBackend>;
  /** The server's answer to the first check of the saved sign-in; null for its usual one. */
  let check: (() => ReturnType<typeof envelope>) | null;
  /** The file of the page, and of the sign-in page: they come, or they don't. */
  let file: () => Promise<typeof Page>;
  let signInFile: () => Promise<typeof SignInPage>;
  /** Whether the portal's own address can be reached. */
  let up: boolean;
  const reload = vi.fn();
  const asked = vi.fn();

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    check = null;
    file = async () => Page;
    signInFile = async () => SignInPage;
    up = true;
  });
  afterEach(() => {
    api.restore();
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  function configure() {
    TestBed.configureTestingModule({
      providers: [
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
        provideRouter(
          [
            { path: 'sign-in', canActivate: [guestGuard], loadComponent: () => (asked('sign-in'), signInFile()) },
            {
              path: '',
              component: Inside,
              canActivate: [authGuard],
              children: [
                { path: '', pathMatch: 'full', canActivate: [homeRedirect], component: Page },
                { path: '**', loadComponent: () => (asked('page'), file()) },
              ],
            },
          ],
          withNavigationErrorHandler((e) => handleStaleBuild(e, { reload, assign: reload, answers: async () => up })),
          withRouterConfig({ canceledNavigationResolution: 'computed', resolveNavigationPromiseOnError: true }),
        ),
      ],
    });
  }
  /** The portal is loaded again at `url`, in a tab where `as` signed in before, three pages into the tab's history. */
  async function load(url: string, as = '') {
    reload.mockClear();
    asked.mockClear();
    if (as) {
      configure();
      await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
      TestBed.resetTestingModule();
      api.on((c) => (check && c.path === '/staff/me' ? check() : undefined), true);
    }
    configure();
    const location = TestBed.inject(Location),
      router = TestBed.inject(Router),
      place = { navigationId: 7, ɵrouterPageId: 3 };
    location.go(url, '', place);
    const moved = vi.spyOn(location, 'historyGo');
    const f = TestBed.createComponent(App),
      el = f.nativeElement as HTMLElement;
    router.initialNavigation();
    /** Everything the person reads, in order. */
    const says = () => {
      f.detectChanges();
      return Array.from(el.querySelectorAll('p, button'), (x) => x.textContent!.trim()).join(' | ');
    };
    return {
      location,
      router,
      place,
      moved,
      access: TestBed.inject(AccessService),
      says,
      reads: (words: string) => until(() => says() === words),
      press: (label: string) =>
        Array.from(el.querySelectorAll('button'))
          .find((b) => b.textContent!.trim() === label)!
          .click(),
    };
  }
  const checks = () => api.calls.filter((c) => c.path === '/staff/me').length;
  const dropped = () => {
    throw new TypeError('Failed to fetch');
  };
  const lost = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js'));

  it('says it is loading until the page is there, through a guard that sends the person on', async () => {
    let arrives!: (page: typeof Page) => void;
    file = () => new Promise((r) => (arrives = r));
    // The portal's own address leads to the person's first page.
    const { router, says, reads } = await load('/', 'mswdo2');
    await until(() => asked.mock.calls.length > 0);
    expect(says()).toBe(LOADING);
    arrives(Page);
    await reads('The page');
    expect(router.url).toBe('/dashboard/my-work-queue');
  });
  it('signed out, it says so until the sign-in page is there', async () => {
    let arrives!: (page: typeof SignInPage) => void;
    signInFile = () => new Promise((r) => (arrives = r));
    const { says, reads } = await load('/residents/households');
    await until(() => asked.mock.calls.length > 0);
    expect(says()).toBe(LOADING);
    arrives(SignInPage);
    await reads('The sign-in page');
  });

  for (const [what, answer] of [
    ['a dropped request', dropped],
    ['the server restarting', () => envelope(503, 'UNAVAILABLE')],
  ] as const)
    it('keeps the sign-in and opens nothing while the first check has no answer: ' + what, async () => {
      check = answer;
      const { access, location, reads, press } = await load('/residents/households', 'mswdo2');
      await reads(NOT_LOADED);
      expect(asked).not.toHaveBeenCalled();
      expect(access.signedIn()).toBeNull();
      expect(sessionStorage.getItem(API_SESSION_KEY)).not.toBeNull();
      // Pressed while there is still no answer, it asks and says so again.
      const before = checks();
      press('Try again');
      await until(() => checks() > before);
      await reads(NOT_LOADED);
      check = null;
      press('Try again');
      await reads('The page');
      expect(access.signedIn()?.id).toBe('mswdo2');
      expect(location.path()).toBe('/residents/households');
    });
  it('a sign-in the server refuses goes to the sign-in page, as before', async () => {
    check = () => envelope(403, 'NO_ACCESS');
    const { access, reads } = await load('/residents/households', 'mswdo2');
    await reads('The sign-in page');
    expect(access.endedReason()).toBe('NO_ACCESS');
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
    expect(asked).not.toHaveBeenCalledWith('page');
  });
  it('Sign out on that screen: the next person starts at the sign-in page, not at the last one’s page', async () => {
    check = dropped;
    const { access, location, router, reads, press } = await load('/residents/households', 'mswdo2');
    await reads(NOT_LOADED);
    press('Sign out');
    await reads('The sign-in page');
    expect(router.url).toBe('/sign-in');
    expect(location.path()).toBe('/sign-in');
    expect(location.getState()).not.toHaveProperty('next');
    expect(access.signedIn()).toBeNull();
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
  });

  it('a first page whose file doesn’t come says why, and Try again loads the portal once it answers', async () => {
    file = lost;
    up = false;
    const { location, place, moved, says, reads, press } = await load('/residents/households', 'mswdo2');
    await reads(NOT_LOADED);
    // After a reload the router counts from the first page: it would have gone three pages back, out of the portal.
    expect(moved).not.toHaveBeenCalled();
    expect(location.path()).toBe('/residents/households');
    expect(location.getState()).toEqual(place);
    press('Try again');
    await reads(NOT_LOADED);
    expect(reload).not.toHaveBeenCalled();
    up = true;
    press('Try again');
    await until(() => reload.mock.calls.length > 0);
    expect(says()).toBe(LOADING);
  });
  it('it loads by itself once when the portal answers; failing again within the minute, it says so', async () => {
    file = lost;
    const first = await load('/residents/households', 'mswdo2');
    await until(() => reload.mock.calls.length > 0);
    expect(first.says()).toBe(LOADING);
    expect(first.location.getState()).toEqual(first.place);
    TestBed.resetTestingModule();
    const again = await load('/residents/households', 'mswdo2');
    await again.reads(NOT_LOADED);
    expect(reload).not.toHaveBeenCalled();
  });
  it('a sign-in page that doesn’t come offers Try again only: nobody is signed in', async () => {
    signInFile = lost;
    up = false;
    const { reads } = await load('/sign-in');
    await reads(NOT_LOADED.replace(' | Sign out', ''));
  });
});
