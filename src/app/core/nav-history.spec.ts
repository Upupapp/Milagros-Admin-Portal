import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NavHistory } from './nav-history';
import { until } from '../../testing/until';

@Component({ template: '' })
class Blank {}

/** Owner (14 Dec 2026): the trail of pages a back link returns along, as the browser's Back button would. */
describe('NavHistory', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'sign-in', component: Blank, title: 'Sign in · Milagros Admin' },
          { path: 'list', component: Blank, title: 'Advisories & alerts · Milagros Admin' },
          { path: 'advisory', component: Blank, title: 'Advisory · Milagros Admin' },
          { path: 'coverage', component: Blank, title: 'Coverage & outreach · Milagros Admin' },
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

  it('a new query on the same page (a tab or a step) is not a page to go back to', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/list');
    await router.navigateByUrl('/advisory');
    await router.navigateByUrl('/advisory?step=Withdraw');
    expect(history.previous()?.url).toBe('/list');
  });

  it('never returns to signing in', async () => {
    const { history, router } = setup();
    await router.navigateByUrl('/sign-in');
    await router.navigateByUrl('/list');
    expect(history.previous()).toBeNull();
  });
});
