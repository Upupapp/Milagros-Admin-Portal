import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BackLink } from './back-link';
import { NavHistory } from '../core/nav-history';
import { until } from '../../testing/until';

@Component({ template: '<p>Reports</p>' })
class Reports {}
@Component({ template: '<p>Somewhere else</p>' })
class Elsewhere {}
@Component({
  imports: [BackLink],
  template: '<a class="back" appBackLink="/reports" #bk="back">‹ {{ bk.label(\'Incident reports\') }}</a>',
})
class Overview {}
@Component({
  imports: [BackLink],
  template: '<a class="back" appBackLink="/reports" backSkip="/elsewhere" #bk="back">‹ {{ bk.label(\'Incident reports\') }}</a>',
})
class Published {}
@Component({
  imports: [BackLink],
  template: '<a class="back" appBackLink="/reports" [backAlways]="true" #bk="back">‹ {{ bk.label(\'Incident reports\') }}</a>',
})
class Fixed {}

/**
 * Owner (10 Dec 2026, and 14 Dec 2026: "if I ever click on a button like this, it will go back to the previous page where
 * I was able to access the current page"): a back link returns to the portal page the person came from and is named after
 * it; opened straight from an address it opens its fallback page, named as that page.
 */
describe('Back link (appBackLink)', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  async function harness() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'reports', component: Reports, title: 'Incident reports · Milagros Admin' },
          { path: 'elsewhere', component: Elsewhere, title: 'Advisories & alerts · Milagros Admin' },
          { path: 'overview', component: Overview, title: 'Command overview · Milagros Admin' },
          { path: 'fixed', component: Fixed, title: 'Record departures · Milagros Admin' },
          { path: 'published', component: Published, title: 'Advisory · Milagros Admin' },
        ]),
      ],
    });
    // Started with the app (app.config.ts), so the first page is on the trail.
    TestBed.inject(NavHistory);
    const h = await RouterTestingHarness.create();
    return { h, router: TestBed.inject(Router) };
  }
  const link = (h: RouterTestingHarness) => h.routeNativeElement!.querySelector<HTMLAnchorElement>('a.back')!;

  it('goes back to the portal page it was opened from, and is named after that page', async () => {
    const { h, router } = await harness();
    await h.navigateByUrl('/elsewhere');
    await h.navigateByUrl('/overview');
    expect(link(h).getAttribute('href')).toBe('/reports');
    expect(link(h).textContent!.trim()).toBe('‹ Advisories & alerts');
    link(h).click();
    await until(() => router.url === '/elsewhere');
  });

  it('opened straight from an address, it opens its fallback page and is named after it', async () => {
    const { h, router } = await harness();
    await h.navigateByUrl('/overview');
    expect(link(h).textContent!.trim()).toBe('‹ Incident reports');
    link(h).click();
    await until(() => router.url === '/reports');
  });

  it('owner, 14 Dec 2026: skips a page it must not return to (an Edit draft once published) and opens its fallback', async () => {
    const { h, router } = await harness();
    await h.navigateByUrl('/elsewhere');
    await h.navigateByUrl('/published');
    expect(link(h).textContent!.trim()).toBe('‹ Incident reports');
    link(h).click();
    await until(() => router.url === '/reports');
  });

  it('backAlways opens its own page wherever the person came from, and that page does not lead back here (Kim, 17 Dec 2026)', async () => {
    const { h, router } = await harness();
    await h.navigateByUrl('/elsewhere');
    await h.navigateByUrl('/fixed');
    expect(link(h).textContent!.trim()).toBe('‹ Incident reports');
    link(h).click();
    await until(() => router.url === '/reports');
    expect(TestBed.inject(NavHistory).previous()?.url).toBe('/elsewhere');
  });

  it('leaves a click with a modifier key to the browser (a new tab on the fallback page)', async () => {
    const { h, router } = await harness();
    await h.navigateByUrl('/elsewhere');
    await h.navigateByUrl('/overview');
    // What the link left for the browser, read after it ran; the test then stops the browser opening a tab.
    let leftToBrowser = false;
    link(h).parentElement!.addEventListener('click', (e) => {
      leftToBrowser = !e.defaultPrevented;
      e.preventDefault();
    });
    link(h).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(leftToBrowser).toBe(true);
    expect(router.url).toBe('/overview');
  });
});
