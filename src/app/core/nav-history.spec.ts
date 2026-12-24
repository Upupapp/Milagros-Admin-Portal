import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RoutesRecognized, provideRouter } from '@angular/router';
import { NavHistory } from './nav-history';
import { until } from '../../testing/until';

@Component({ template: '' })
class Blank {}

/** Owner (14 Dec 2026): the trail of pages a back link returns along, as the browser's Back button would. */
describe('NavHistory', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'sign-in', component: Blank, title: 'Sign in · Milagros Admin' },
          { path: 'list', component: Blank, title: 'Advisories & alerts · Milagros Admin' },
          { path: 'advisory', component: Blank, title: 'Advisory · Milagros Admin' },
          { path: 'coverage', component: Blank, title: 'Coverage & outreach · Milagros Admin' },
          { path: 'search', component: Blank, title: 'Search · Milagros Admin' },
        ]),
      ],
    });
    return { history: TestBed.inject(NavHistory), router: TestBed.inject(Router) };
  }

  it('names the page before this one by its title, without the portal name', async () => {
    const { history, router } = setup();
    expect(history.previous()).toBeNull();
    await router.navigateByUrl('/list');
    expect(history.previous()).toBeNull();
    await router.navigateByUrl('/advisory');
    expect(history.previous()).toEqual({ url: '/list', title: 'Advisories & alerts' });
  });

  it('goes back one page at a time, as the browser does', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/list');
    await router.navigateByUrl('/advisory');
    await router.navigateByUrl('/coverage');
    expect(history.back()).toBe(true);
    await until(() => router.url === '/advisory');
    expect(history.previous()?.title).toBe('Advisories & alerts');
    expect(history.back()).toBe(true);
    await until(() => router.url === '/list');
    expect(history.previous()).toBeNull();
    expect(history.back()).toBe(false);
  });

  it('returns to a page further back and drops the pages after it; not to one never visited', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/list?tab=2');
    await router.navigateByUrl('/advisory');
    await router.navigateByUrl('/coverage');
    expect(history.backTo('/coverage')).toBe(false);
    expect(history.backTo('/nowhere')).toBe(false);
    expect(history.backTo('/list')).toBe(true);
    await until(() => router.url === '/list?tab=2');
    expect(history.previous()).toBeNull();
  });

  it('a new query on the same page (a tab or a step) is not a page to go back to', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/list');
    await router.navigateByUrl('/advisory');
    await router.navigateByUrl('/advisory?step=Withdraw');
    expect(history.previous()?.url).toBe('/list');
  });

  /** A reload starts the app again in the same tab. */
  function reload() {
    TestBed.resetTestingModule();
    return setup();
  }

  it('a reload keeps the page the person came from, and the pages before it (Kim, 17 Dec 2026)', async () => {
    const first = setup();
    await first.router.navigateByUrl('/list');
    await first.router.navigateByUrl('/advisory');
    await first.router.navigateByUrl('/coverage?step=1');
    const { history, router } = reload();
    await router.navigateByUrl('/coverage?step=1');
    expect(history.previous()).toEqual({ url: '/advisory', title: 'Advisory' });
    expect(history.back()).toBe(true);
    await until(() => router.url === '/advisory');
    expect(history.previous()?.url).toBe('/list');
  });

  it('a name searched for in a list is not kept in the browser: Back has it until a reload, then opens the list without it', async () => {
    const KEY = 'milagros-admin.nav-trail.v1';
    for (const [url, kept] of [
      ['/list?q=Sample%20Name', '/list'],
      ['/list?q=Sample%20Name&tab=2', '/list?tab=2'],
      ['/list?tab=2&q=Sample%20Name', '/list?tab=2'],
      // The page number belongs to the search, so it goes with it; without a search it stays.
      ['/list?tab=2&q=Sample%20Name&page=3', '/list?tab=2'],
      ['/list?tab=2&page=3', '/list?tab=2&page=3'],
      ['/search?q=rice', '/search?q=rice'],
    ]) {
      sessionStorage.clear();
      const first = reload();
      await first.router.navigateByUrl(url);
      await first.router.navigateByUrl('/advisory');
      expect(first.history.previous()?.url).toBe(url);
      expect(sessionStorage.getItem(KEY)).not.toContain('Sample');
      const again = reload();
      await again.router.navigateByUrl('/advisory');
      expect(again.history.previous()?.url).toBe(kept);
    }
  });

  it('tells a page being opened whether the person goes back to it, so a list knows when to bring its search back (25 Dec 2026)', async () => {
    const { history, router } = setup();
    const seen: [string, boolean][] = [];
    router.events.subscribe((e) => {
      if (e instanceof RoutesRecognized) seen.push([e.url, history.returning()]);
    });
    await router.navigateByUrl('/list?status=open');
    await router.navigateByUrl('/advisory');
    history.back();
    await until(() => router.url === '/list?status=open');
    await router.navigateByUrl('/advisory');
    await router.navigateByUrl('/list?status=open');
    expect(seen).toEqual([
      ['/list?status=open', false],
      ['/advisory', false],
      ['/list?status=open', true],
      ['/advisory', false],
      ['/list?status=open', false],
    ]);
    expect(history.returning()).toBe(false);
  });

  it('another address opened in the same tab starts fresh', async () => {
    const first = setup();
    await first.router.navigateByUrl('/list');
    await first.router.navigateByUrl('/advisory');
    const { history, router } = reload();
    await router.navigateByUrl('/coverage');
    expect(history.previous()).toBeNull();
  });

  it('signing out forgets the pages, also after a reload', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/list');
    await router.navigateByUrl('/advisory');
    await router.navigateByUrl('/sign-in');
    await router.navigateByUrl('/coverage');
    expect(history.previous()).toBeNull();
    const again = reload();
    await again.router.navigateByUrl('/coverage');
    expect(again.history.previous()).toBeNull();
  });

  it('works when what is stored cannot be read', async () => {
    sessionStorage.setItem('milagros-admin.nav-trail.v1', '{broken');
    const { history, router } = setup();
    await router.navigateByUrl('/list');
    await router.navigateByUrl('/advisory');
    expect(history.previous()?.url).toBe('/list');
  });

  it('never returns to signing in', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/sign-in');
    await router.navigateByUrl('/list');
    expect(history.previous()).toBeNull();
  });

  it('N25 (25 Dec 2026): staying on a page that asked about typed work leaves the trail as it was', async () => {
    let stay = true,
      asked = 0;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'list', component: Blank, title: 'List · Milagros Admin' },
          { path: 'form', component: Blank, title: 'Form · Milagros Admin', canDeactivate: [() => (asked++, !stay)] },
          { path: 'other', component: Blank, title: 'Other · Milagros Admin' },
        ]),
      ],
    });
    const history = TestBed.inject(NavHistory),
      router = TestBed.inject(Router);
    await router.navigateByUrl('/list');
    await router.navigateByUrl('/form');
    history.back();
    await until(() => asked === 1 && !router.currentNavigation());
    expect(router.url).toBe('/form');
    expect(history.previous()?.title).toBe('List');
    stay = false;
    // The list opened from a link this time, not by going back: the form stays on the trail.
    await router.navigateByUrl('/list');
    expect(history.previous()?.title).toBe('Form');
  });
});
