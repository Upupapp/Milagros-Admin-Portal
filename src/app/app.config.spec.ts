import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../testing/until';
import { appConfig } from './app.config';
import { NavHistory } from './core/nav-history';

@Component({ template: '' })
class Blank {}

/** The portal's own router settings, with three small pages: the last one asks before it is left. */
describe('The browser’s Back on a page that asks before typed work is lost (live run L3.4, 25 Dec 2026)', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('staying uses up no page: Back, stay, Back, leave lands on the page before, not one further', async () => {
    TestBed.configureTestingModule({ providers: [...appConfig.providers] });
    const router = TestBed.inject(Router),
      location = TestBed.inject(Location),
      history = TestBed.inject(NavHistory);
    let leave = false,
      asked = 0;
    router.resetConfig([
      { path: 'disasters', component: Blank, title: 'Disasters' },
      { path: 'advisories', component: Blank, title: 'Advisories & alerts' },
      { path: 'compose', component: Blank, title: 'New advisory', canDeactivate: [() => (asked++, leave)] },
    ]);
    const h = await RouterTestingHarness.create();
    for (const url of ['/disasters', '/advisories', '/compose']) await h.navigateByUrl(url);

    location.back();
    await until(() => asked === 1 && location.path() === '/compose');
    expect(router.url).toBe('/compose');
    expect(history.previous()?.title).toBe('Advisories & alerts');

    leave = true;
    location.back();
    await until(() => router.url !== '/compose');
    expect(router.url).toBe('/advisories');
    expect(location.path()).toBe('/advisories');
    // The page's own back link agrees with the browser's Back.
    expect(history.previous()?.title).toBe('Disasters');
  });
});
