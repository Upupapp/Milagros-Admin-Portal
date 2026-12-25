import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withNavigationErrorHandler, withRouterConfig } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService } from '../core/access';
import { handleStaleBuild } from '../core/stale-build';
import { Toasts } from '../core/toast';
import { Shell } from './shell';

@Component({ template: 'page' })
class AnyPage {}

/** The file of a page on a slow line: it comes, or fails, when the spec says so. */
function onItsWay() {
  let comes!: () => void, fails!: () => void;
  const file = new Promise<typeof AnyPage>((ok, lost) => {
    comes = () => ok(AnyPage);
    fails = () => lost(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js'));
  });
  file.catch(() => {});
  return { file, comes, fails };
}

describe('a page that takes a while to arrive (25 Dec 2026)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
  });

  /** The portal open on its overview; `slow` is the page whose file is on its way. */
  async function portal(file: Promise<typeof AnyPage>, answers: () => Promise<boolean> = async () => true) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            {
              path: '',
              component: Shell,
              children: [
                { path: 'dashboard/slow', loadComponent: () => file },
                { path: '**', component: AnyPage },
              ],
            },
          ],
          withNavigationErrorHandler((e) => handleStaleBuild(e, { answers, assign: vi.fn(), reload: vi.fn() })),
          withRouterConfig({ canceledNavigationResolution: 'computed', resolveNavigationPromiseOnError: true }),
        ),
      ],
    });
    TestBed.inject(AccessService).signIn('sa');
    const harness = await RouterTestingHarness.create('/dashboard/overview');
    harness.detectChanges();
    vi.useFakeTimers();
    /** What the line says once this much time has passed. */
    const after = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      harness.detectChanges();
      return harness.routeNativeElement!.querySelector('.opening[role="status"]')!.textContent!.trim();
    };
    return { router: TestBed.inject(Router), after };
  }

  it('says Opening… once it takes longer than half a second, and stops when the page is there', async () => {
    const { file, comes } = onItsWay(),
      { router, after } = await portal(file),
      going = router.navigateByUrl('/dashboard/slow');
    expect(await after(0)).toBe('');
    expect(await after(400)).toBe('');
    expect(await after(200)).toBe('Opening…');
    comes();
    expect(await going).toBe(true);
    expect(await after(0)).toBe('');
  });

  it('a page that opens at once, or a change of filter, says nothing', async () => {
    const { router, after } = await portal(onItsWay().file);
    expect(await router.navigateByUrl('/dashboard/other?show=late')).toBe(true);
    expect(await after(0)).toBe('');
    expect(await after(600)).toBe('');
  });

  it('it stays while the portal is asked whether it answers; then the reason is said in its place', async () => {
    let answer!: (up: boolean) => void;
    const { file, fails } = onItsWay(),
      { router, after } = await portal(file, () => new Promise((r) => (answer = r))),
      going = router.navigateByUrl('/dashboard/slow');
    await after(0);
    fails();
    expect(await going).toBe(false);
    expect(await after(600)).toBe('Opening…');
    answer(false);
    expect(await after(0)).toBe('');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(["This page couldn't load. Check your connection."]);
  });

  it('whoever goes on to another page meanwhile doesn’t read it there', async () => {
    const { file, fails } = onItsWay(),
      { router, after } = await portal(file, () => new Promise(() => {})),
      going = router.navigateByUrl('/dashboard/slow');
    await after(0);
    fails();
    await going;
    expect(await after(600)).toBe('Opening…');
    await router.navigateByUrl('/dashboard/other');
    expect(await after(600)).toBe('');
  });
});
