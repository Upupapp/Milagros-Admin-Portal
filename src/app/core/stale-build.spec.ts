import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withNavigationErrorHandler, withRouterConfig } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from './access';
import { FIRST_PAGE_FAILED, handleStaleBuild, isStaleBuildError, reloadForNewBuild } from './stale-build';
import { Toasts } from './toast';

@Component({ template: '' })
class Blank {}

class Mem {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe('stale build after a deploy', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('recognizes a page file that could not be loaded, in each browser', () => {
    expect(isStaleBuildError(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js'))).toBe(true);
    expect(isStaleBuildError(new TypeError('error loading dynamically imported module: https://x/chunk-AB12.js'))).toBe(true);
    expect(isStaleBuildError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleBuildError({ name: 'ChunkLoadError', message: 'Loading chunk 12 failed.' })).toBe(true);
  });

  it('leaves other navigation errors alone', () => {
    expect(isStaleBuildError(new Error('Cannot match any routes. URL Segment: x'))).toBe(false);
    expect(isStaleBuildError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isStaleBuildError(null)).toBe(false);
  });

  it('reloads the requested address once, and not again for a minute (no loop during an outage)', () => {
    const storage = new Mem();
    const went: string[] = [];
    let t = 1_000_000;
    const deps = { storage, now: () => t, assign: (u: string) => went.push(u) };
    expect(reloadForNewBuild('/tulong/applications', deps)).toBe(true);
    expect(reloadForNewBuild('/tulong/applications', deps)).toBe(false);
    expect(reloadForNewBuild('/dokyu/requests', deps)).toBe(true);
    t += 61_000;
    expect(reloadForNewBuild('/tulong/applications', deps)).toBe(true);
    expect(went).toEqual(['/tulong/applications', '/dokyu/requests', '/tulong/applications']);
  });

  it('still reloads when storage is blocked', () => {
    const went: string[] = [];
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(reloadForNewBuild('/x', { storage: blocked, assign: (u) => went.push(u) })).toBe(true);
    expect(went).toEqual(['/x']);
  });

  /**
   * On /b (or `open`), opened from /a, when the file of /a can't be loaded: a deploy took it away, or the connection dropped
   * (`answers`: whether the portal can be reached). The router's settings are the portal's own.
   */
  async function deployed({ storage = new Mem(), answers = async () => true, signedIn = true, open = '/b' } = {}) {
    const assign = vi.fn(),
      reload = vi.fn(),
      gone = vi.fn(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js')));
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'a', component: Blank },
            { path: 'b', component: Blank },
            { path: 'c', component: Blank },
            { path: 'sign-in', component: Blank },
          ],
          withNavigationErrorHandler((e) => handleStaleBuild(e, { storage, assign, reload, answers })),
          withRouterConfig({ canceledNavigationResolution: 'computed', resolveNavigationPromiseOnError: true }),
        ),
      ],
    });
    if (signedIn) TestBed.inject(AccessService).signIn('sa');
    const router = TestBed.inject(Router),
      location = TestBed.inject(Location),
      toasts = TestBed.inject(Toasts);
    // The portal's start turns this on: the router follows the browser's Back and Forward.
    router.setUpLocationChangeListener();
    const h = await RouterTestingHarness.create('/a'),
      place = location.getState();
    await h.navigateByUrl(open);
    router.resetConfig([
      { path: 'a', loadComponent: gone },
      { path: 'b', component: Blank },
      { path: 'c', component: Blank },
    ]);
    /** What the person reads over the open page, and its button. */
    const said = () => toasts.list().map((t) => t.text + ' [' + t.action?.label + ']'),
      press = () => toasts.list()[0].action!.run();
    return { router, location, assign, reload, gone, place, said, press, toasts, moved: vi.spyOn(location, 'historyGo') };
  }
  const SAID = "This page couldn't load. Check your connection. [Try again]";
  /** The address of /a was loaded afresh a moment ago. */
  const justLoaded = () => {
    const storage = new Mem();
    storage.setItem('milagros.stale-build-reload', JSON.stringify({ url: '/a', at: Date.now() }));
    return storage;
  };

  it('Back to such a page loads it where it is: the router does not move the browser on and stop the load', async () => {
    const { location, assign, reload, place, moved } = await deployed();
    location.back();
    await until(() => reload.mock.calls.length > 0);
    expect(location.path()).toBe('/a');
    expect(moved).not.toHaveBeenCalled();
    // Its place in the browser's history is as it was, so Back and Forward count right after the load.
    expect(location.getState()).toEqual(place);
    expect(assign).not.toHaveBeenCalled();
  });

  it('a link to such a page loads its address, as before', async () => {
    const { router, assign, reload, said } = await deployed();
    await router.navigateByUrl('/a');
    await until(() => assign.mock.calls.length > 0);
    expect(assign).toHaveBeenCalledExactlyOnceWith('/a');
    expect(reload).not.toHaveBeenCalled();
    expect(said()).toEqual([]);
  });

  it('Back to it again within the minute stays on the open page, with its own address, and says why', async () => {
    const { router, location, assign, reload, gone, moved, said } = await deployed({ storage: justLoaded() });
    location.back();
    await until(() => gone.mock.calls.length > 0 && moved.mock.calls.length > 0 && location.path() === '/b');
    expect(router.url).toBe('/b');
    expect(reload).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(said()).toEqual([SAID]);
  });

  describe('on a dropped connection (25 Dec 2026)', () => {
    it('a link pressed keeps the page being read and says why; Try again loads it once the portal answers', async () => {
      let up = false;
      const { router, assign, said, press, toasts } = await deployed({ answers: async () => up });
      await router.navigateByUrl('/a');
      await until(() => said().length > 0);
      expect(said()).toEqual([SAID]);
      expect(router.url).toBe('/b');
      // Pressed while the portal still doesn't answer, it only says so again.
      const first = toasts.list()[0].id;
      press();
      await until(() => toasts.list()[0].id !== first);
      expect(said()).toEqual([SAID]);
      expect(assign).not.toHaveBeenCalled();
      up = true;
      press();
      await until(() => assign.mock.calls.length > 0);
      expect(assign).toHaveBeenCalledExactlyOnceWith('/a');
    });
    it('right after a sign-in the card says it, not a message nobody can see there', async () => {
      let up = false;
      const { router, assign, said } = await deployed({ open: '/sign-in', answers: async () => up });
      const failed = TestBed.inject(FIRST_PAGE_FAILED);
      await router.navigateByUrl('/a');
      await until(() => !!failed());
      expect(said()).toEqual([]);
      up = true;
      failed()!();
      await until(() => assign.mock.calls.length > 0);
      expect(assign).toHaveBeenCalledExactlyOnceWith('/a');
    });
    it('a link that fails again within the minute says so, instead of doing nothing', async () => {
      const { router, assign, said, press } = await deployed({ storage: justLoaded() });
      await router.navigateByUrl('/a');
      await until(() => said().length > 0);
      expect(said()).toEqual([SAID]);
      expect(assign).not.toHaveBeenCalled();
      // The person's own press is not held back.
      press();
      await until(() => assign.mock.calls.length > 0);
    });
    it('Back stays on the page being read, with its own address, and says why', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const { router, location, reload, said } = await deployed();
      location.back();
      await until(() => said().length > 0 && location.path() === '/b');
      expect(said()).toEqual([SAID]);
      expect(router.url).toBe('/b');
      expect(reload).not.toHaveBeenCalled();
    });
    it('whoever has gone on to another page meanwhile is not taken away from it', async () => {
      const waiting: ((up: boolean) => void)[] = [];
      const { router, assign, said } = await deployed({ answers: () => new Promise((r) => waiting.push(r)) });
      await router.navigateByUrl('/a');
      await router.navigateByUrl('/c');
      waiting.shift()!(true);
      // Pressed again from there: only this press counts.
      await router.navigateByUrl('/a');
      waiting.shift()!(true);
      await until(() => assign.mock.calls.length > 0);
      expect(assign).toHaveBeenCalledExactlyOnceWith('/a');
      expect(said()).toEqual([]);
    });
    it('signed out, the next page is loaded whatever the connection: nothing of the last person stays on the screen', async () => {
      const { router, assign, said } = await deployed({ answers: async () => false, storage: justLoaded(), signedIn: false });
      await router.navigateByUrl('/a');
      expect(assign).toHaveBeenCalledExactlyOnceWith('/a');
      expect(said()).toEqual([]);
    });
  });
});
