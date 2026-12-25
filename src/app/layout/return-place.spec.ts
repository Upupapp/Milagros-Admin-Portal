import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { NavHistory } from '../core/nav-history';
import { LIST_TIMEOUT_MS } from '../core/remote-list';
import { returnTo } from './return-place';
import { Shell } from './shell';

/**
 * Going back opens a page where the person left it (25 Dec 2026). jsdom lays nothing out and scrolls nothing, so here the
 * test says how long the page is, and tells what a browser tells when a box changes its height.
 */
const WINDOW = 800;
let long = 0;
let watched: { by: Watcher; box: Element; tell: () => void }[] = [];
class Watcher {
  constructor(private readonly tell: () => void) {}
  observe(box: Element) {
    watched.push({ by: this, box, tell: this.tell });
  }
  disconnect() {
    watched = watched.filter((w) => w.by !== this);
  }
}
/** The page is `px` long from now on, as when its rows arrive. */
function grow(px: number) {
  long = px;
  for (const w of watched) if (w.box.id === 'main') w.tell();
}

@Component({ template: 'page' })
class AnyPage {}
const routes: Routes = [{ path: '', component: Shell, children: [{ path: '**', component: AnyPage }] }];
const LIST = '/residents/resident-registry',
  RECORD = '/residents/resident/sample';

describe('a page the person goes back to', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    long = 0;
    watched = [];
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => long);
    vi.stubGlobal('ResizeObserver', Watcher);
    vi.stubGlobal('innerHeight', WINDOW);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', ({ top = 0 }: ScrollToOptions) => vi.stubGlobal('scrollY', Math.max(0, Math.min(top, long - WINDOW))));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  /** The person went 900 down a long list and opened a record from there. A list opens with its loading line only. */
  async function onRecord() {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    const router = TestBed.inject(Router),
      history = TestBed.inject(NavHistory),
      location = TestBed.inject(Location);
    let opened = 0;
    router.events.subscribe((e) => e instanceof NavigationEnd && opened++);
    // The portal's start turns this on: the router follows the browser's Back and Forward.
    router.setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create(LIST);
    harness.detectChanges();
    grow(2400);
    window.scrollTo({ top: 900 });
    await router.navigateByUrl(RECORD);
    expect(window.scrollY).toBe(0);
    long = 500;
    const goes = async (how: () => unknown) => {
      const before = opened;
      how();
      await until(() => opened > before);
      expect(router.url.split('?')[0]).toBe(LIST);
    };
    return { router, back: () => goes(() => location.back()), backLink: () => goes(() => history.back()) };
  }

  it('the browser’s Back follows the list down to that place as its rows arrive, and then leaves it alone', async () => {
    const { back } = await onRecord();
    await back();
    grow(500);
    expect(window.scrollY).toBe(0);
    grow(1300);
    expect(window.scrollY).toBe(500);
    grow(2400);
    expect(window.scrollY).toBe(900);
    window.scrollTo({ top: 200 });
    grow(2600);
    expect(window.scrollY).toBe(200);
  });
  it('the page’s own back link does the same', async () => {
    const { backLink } = await onRecord();
    await backLink();
    grow(2400);
    expect(window.scrollY).toBe(900);
  });
  it('a list that came back shorter stays at its end', async () => {
    const { back } = await onRecord();
    await back();
    grow(1500);
    expect(window.scrollY).toBe(700);
  });
  it('a list that writes its own page in the address as it opens is still followed', async () => {
    const { router, back } = await onRecord();
    await back();
    await router.navigateByUrl(LIST + '?page=2', { replaceUrl: true });
    grow(2400);
    expect(window.scrollY).toBe(900);
  });
  for (const sign of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
    it('is left alone from the person’s first sign on: ' + sign, async () => {
      const { back } = await onRecord();
      await back();
      grow(1300);
      expect(window.scrollY).toBe(500);
      document.body.dispatchEvent(new Event(sign, { bubbles: true }));
      grow(2400);
      expect(window.scrollY).toBe(500);
    });
  it('another page opened meanwhile starts at its own top', async () => {
    const { router, back } = await onRecord();
    await back();
    grow(1300);
    await router.navigateByUrl('/residents/households');
    grow(2400);
    expect(window.scrollY).toBe(0);
  });
  it('the same list opened afresh starts at its top, however far down it was left', async () => {
    const { router } = await onRecord();
    await router.navigateByUrl(LIST);
    grow(2400);
    expect(window.scrollY).toBe(0);
  });
  it('is given up when a list has stopped waiting for its rows', () => {
    vi.useFakeTimers();
    const main = document.createElement('main');
    main.id = 'main';
    returnTo(900, main);
    grow(1300);
    expect(window.scrollY).toBe(500);
    vi.advanceTimersByTime(LIST_TIMEOUT_MS);
    grow(2400);
    expect(window.scrollY).toBe(500);
  });
});
