import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withNavigationErrorHandler, withRouterConfig } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { handleStaleBuild, isStaleBuildError, reloadForNewBuild } from './stale-build';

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

  /** On /b, opened from /a, when a deploy takes away the file of /a. The router's settings are the portal's own. */
  async function deployed(storage = new Mem()) {
    const assign = vi.fn(),
      reload = vi.fn(),
      gone = vi.fn(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js')));
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'a', component: Blank },
            { path: 'b', component: Blank },
          ],
          withNavigationErrorHandler((e) => handleStaleBuild(e, { storage, assign, reload })),
          withRouterConfig({ canceledNavigationResolution: 'computed', resolveNavigationPromiseOnError: true }),
        ),
      ],
    });
    const router = TestBed.inject(Router),
      location = TestBed.inject(Location);
    // The portal's start turns this on: the router follows the browser's Back and Forward.
    router.setUpLocationChangeListener();
    const h = await RouterTestingHarness.create('/a'),
      place = location.getState();
    await h.navigateByUrl('/b');
    router.resetConfig([
      { path: 'a', loadComponent: gone },
      { path: 'b', component: Blank },
    ]);
    return { router, location, assign, reload, gone, place, moved: vi.spyOn(location, 'historyGo') };
  }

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
    const { router, assign, reload } = await deployed();
    await router.navigateByUrl('/a');
    expect(assign).toHaveBeenCalledExactlyOnceWith('/a');
    expect(reload).not.toHaveBeenCalled();
  });

  it('Back to it again within the minute stays on the open page, with its own address', async () => {
    const storage = new Mem();
    storage.setItem('milagros.stale-build-reload', JSON.stringify({ url: '/a', at: Date.now() }));
    const { router, location, assign, reload, gone, moved } = await deployed(storage);
    location.back();
    await until(() => gone.mock.calls.length > 0 && moved.mock.calls.length > 0 && location.path() === '/b');
    expect(router.url).toBe('/b');
    expect(reload).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});
