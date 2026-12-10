import { Component } from '@angular/core';
import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BackLink } from './back-link';
import { until } from '../../testing/until';

@Component({ template: '<p>Reports</p>' })
class Reports {}
@Component({ template: '<p>Somewhere else</p>' })
class Elsewhere {}
@Component({ imports: [BackLink], template: '<a class="back" appBackLink="/reports">Back</a>' })
class Overview {}

/** Owner (10 Dec 2026): Back on the Command overview returns to the previous page, or to Incident reports. */
describe('Back link (appBackLink)', () => {
  async function harness() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'reports', component: Reports },
          { path: 'elsewhere', component: Elsewhere },
          { path: 'overview', component: Overview },
        ]),
      ],
    });
    const h = await RouterTestingHarness.create();
    return { h, router: TestBed.inject(Router), location: TestBed.inject(Location) };
  }
  const link = (h: RouterTestingHarness) => h.routeNativeElement!.querySelector<HTMLAnchorElement>('a.back')!;

  it('goes back to the portal page it was opened from', async () => {
    const { h, location } = await harness();
    await h.navigateByUrl('/elsewhere');
    await h.navigateByUrl('/overview');
    expect(link(h).getAttribute('href')).toBe('/reports');
    const back = vi.spyOn(location, 'back').mockImplementation(() => {});
    link(h).click();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('opened straight from an address, it opens its fallback page instead of leaving the portal', async () => {
    const { h, router, location } = await harness();
    await h.navigateByUrl('/overview');
    const back = vi.spyOn(location, 'back').mockImplementation(() => {});
    link(h).click();
    await until(() => router.url === '/reports');
    expect(back).not.toHaveBeenCalled();
  });

  it('leaves a click with a modifier key to the browser (a new tab on the fallback page)', async () => {
    const { h, router, location } = await harness();
    await h.navigateByUrl('/elsewhere');
    await h.navigateByUrl('/overview');
    const back = vi.spyOn(location, 'back').mockImplementation(() => {});
    // What the link left for the browser, read after it ran; the test then stops the browser opening a tab.
    let leftToBrowser = false;
    link(h).parentElement!.addEventListener('click', (e) => {
      leftToBrowser = !e.defaultPrevented;
      e.preventDefault();
    });
    link(h).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(back).not.toHaveBeenCalled();
    expect(leftToBrowser).toBe(true);
    expect(router.url).toBe('/overview');
  });
});
