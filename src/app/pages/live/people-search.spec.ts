import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NavHistory } from '../../core/nav-history';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeResidents } from '../../../testing/fake-residents';
import { until } from '../../../testing/until';

/**
 * Lists of people (25 Dec 2026): Back from a record finds the list as it was searched, while the name typed is never in the
 * address nor in the browser's storage. Evacuees, relief requests, evacuee lists and incident reports are in their own specs.
 */
describe('the search on the residents’ lists', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fakeResidents(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it.each([
    ['/residents/resident-registry', 'Name or resident number'],
    ['/residents/households', 'Family, any member or resident no.'],
    ['/residents/verification-queue', 'Name or resident number'],
    ['/residents/duplicate-accounts', 'Pair, name or resident number'],
    ['/residents/household-vulnerability', 'Search families or barangay'],
  ])('%s: comes back with Back, opens empty from the menu', async (url, placeholder) => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    // Started with the app (app.config.ts), so the first page is on the trail.
    TestBed.inject(NavHistory);
    const harness = await RouterTestingHarness.create(),
      router = TestBed.inject(Router);
    const box = () =>
      Array.from(harness.routeNativeElement!.ownerDocument.querySelectorAll<HTMLInputElement>('main input')).find(
        (x) => x.placeholder === placeholder,
      );
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const stored = () => JSON.stringify(Object.entries(sessionStorage)) + JSON.stringify(Object.entries(localStorage));
    await harness.navigateByUrl(url);
    await settle(() => !!box());
    box()!.value = 'Zzsample';
    box()!.dispatchEvent(new Event('input'));
    // The list is asked for it after a short pause in typing; the families are searched in what is loaded.
    if (!url.endsWith('vulnerability')) await settle(() => api.calls.some((c) => c.search.includes('q=Zzsample')));
    harness.detectChanges();
    expect(router.url).toBe(url);
    await harness.navigateByUrl('/chats');
    expect(TestBed.inject(NavHistory).back()).toBe(true);
    await settle(() => router.url === url && box()?.value === 'Zzsample');
    expect(stored()).not.toContain('Zzsample');
    await harness.navigateByUrl('/chats');
    await harness.navigateByUrl(url);
    await settle(() => !!box());
    expect(box()!.value).toBe('');
  });
});
