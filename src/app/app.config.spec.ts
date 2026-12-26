import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationCancel, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../testing/until';
import { appConfig } from './app.config';
import { AccessService } from './core/access';
import { NavHistory } from './core/nav-history';
import { leaveTyped } from './core/typed-work';

@Component({ template: '' })
class Blank {}
/** A new report with something typed on it. After its first save it wrote its own address over the empty form's. */
@Component({ template: '' })
class Report {
  static asked = 0;
  static leave = false;
  readonly typed = { leave: () => (Report.asked++, Report.leave), keep: () => undefined };
  here(url: string) {
    return url === '/compose/7';
  }
}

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
    // The portal's start turns this on: the router follows the browser's Back and Forward.
    router.setUpLocationChangeListener();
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

  it('staying on a report that got its own address at its first save asks once, not twice', async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, { provide: AccessService, useValue: { signedIn: () => ({ id: 'staff' }) } }],
    });
    const router = TestBed.inject(Router),
      location = TestBed.inject(Location);
    Report.asked = 0;
    Report.leave = false;
    router.resetConfig([
      { path: 'disasters', component: Blank },
      { path: 'advisories', component: Blank },
      { path: 'compose', component: Report, canDeactivate: [leaveTyped] },
      { path: 'compose/:id', component: Report, canDeactivate: [leaveTyped] },
    ]);
    // The portal's start turns this on: the router follows the browser's Back and Forward.
    router.setUpLocationChangeListener();
    const h = await RouterTestingHarness.create();
    for (const url of ['/disasters', '/advisories', '/compose']) await h.navigateByUrl(url);
    location.replaceState('/compose/7', '', location.getState());
    const stayed: string[] = [];
    router.events.subscribe((e) => e instanceof NavigationCancel && stayed.push(e.url));

    location.back();
    // Back is refused, and so is the browser's way forward again to the address the router doesn't know.
    await until(() => stayed.length === 2);
    expect(stayed).toEqual(['/advisories', '/compose/7']);
    expect(Report.asked).toBe(1);
    expect(location.path()).toBe('/compose/7');

    Report.leave = true;
    location.back();
    await until(() => router.url === '/advisories');
    expect(Report.asked).toBe(2);
    expect(location.path()).toBe('/advisories');
  });
});
