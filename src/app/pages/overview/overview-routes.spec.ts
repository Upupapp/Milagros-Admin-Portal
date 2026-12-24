import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';

/**
 * DB-03 and Q-55: each section's Overview has its own route before `:tab/:sub`, opens for anyone with any sub of the
 * tab (no new grant), and is listed first in the sidebar, where the section header now opens it. Display only: every
 * older route keeps working, and local (sample-data) builds are unchanged.
 */
describe('DB-03: section overview routes and the sidebar (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  async function start(who: string) {
    sessionStorage.clear();
    api = fakeBackend();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    return { harness, router: TestBed.inject(Router), body: document.body };
  }
  const side = (body: HTMLElement) => Array.from(body.querySelectorAll('nav.side ul a')).map((a) => a.textContent!.trim());
  const header = (body: HTMLElement, label: string) =>
    Array.from(body.querySelectorAll<HTMLAnchorElement>('nav.side a.tab')).find((a) => a.textContent!.trim() === label);

  it('opens all five overviews for the Super Admin, titled "<Tab> overview" and marked Overview in the sidebar', async () => {
    const { harness, router, body } = await start('sa');
    for (const tab of ['sakuna', 'tulong', 'dokyu', 'residents', 'payments']) {
      await harness.navigateByUrl('/' + tab + '/overview');
      harness.detectChanges();
      expect(router.url, tab).toBe('/' + tab + '/overview');
      expect(body.querySelector('h1')?.textContent?.trim().toLowerCase()).toBe(tab + ' overview');
      expect(side(body)[0]).toBe('Overview');
      expect(body.querySelector('nav.side ul a.active')?.textContent?.trim()).toBe('Overview');
      // Export (Q-56, decided): the Super Admin sees it on all five overviews.
      const exp = body.querySelector<HTMLButtonElement>('.banner button.btn.gold');
      expect(!!exp, tab).toBe(true);
      if (exp) {
        expect(exp.getAttribute('aria-expanded')).toBe('false');
        exp.click();
        harness.detectChanges();
        expect(exp.getAttribute('aria-expanded')).toBe('true');
        expect(document.activeElement?.id).toBe('ov-export-h');
        body.querySelector<HTMLButtonElement>('#ov-export button.btn:not(.primary)')!.click();
        harness.detectChanges();
        expect(body.querySelector('#ov-export')).toBeNull();
        await until(() => document.activeElement === exp);
      }
    }
    expect(document.title).toBe('Payments overview · Milagros Admin');
  });

  it('lists Overview first, then the same entries; the header opens the Overview; the Dashboard is unchanged', async () => {
    const { harness, body } = await start('sa');
    await harness.navigateByUrl('/tulong/applications');
    harness.detectChanges();
    // Payouts has no server page yet, so an API build does not list it (API_HIDDEN_SUBS, owner 23 Nov 2026).
    expect(side(body)).toEqual(['Overview', 'Applications', 'Programs', 'Windows & eligibility']);
    expect(header(body, 'Tulong')?.getAttribute('href')).toBe('/tulong/overview');
    expect(header(body, 'Sakuna')?.getAttribute('href')).toBe('/sakuna/overview');
    expect(header(body, 'Dashboard')?.getAttribute('href')).toBe('/dashboard/overview');
    // The sidebar marks the open entry, not the Overview (FE-17: the page has no row of sub-pills repeating it).
    const active = Array.from(body.querySelectorAll('nav.side ul a')).map((a) => [a.textContent!.trim(), a.classList.contains('active')]);
    expect(active[0]).toEqual(['Overview', false]);
    expect(active[1]).toEqual(['Applications', true]);
    expect(body.querySelector('main .subtabs')).toBeNull();
  });

  it('a scoped person reaches the overviews of the sections they hold, and nothing else (no new grant)', async () => {
    const { harness, router, body } = await start('mswdo2');
    await harness.navigateByUrl('/dokyu/overview');
    expect(router.url).toBe('/dokyu/overview');
    harness.detectChanges();
    // One barangay or several: the filter lists only theirs.
    const options = body.querySelector('form[role="search"] select[aria-label="Barangay"]')?.querySelectorAll('option');
    expect(Array.from(options ?? []).map((o) => o.textContent!.trim())).toEqual(['All my barangays', 'Tawad', 'Bacolod']);
    await harness.navigateByUrl('/payments/overview');
    expect(router.url).toBe('/no-access');
    await harness.navigateByUrl('/sakuna/overview');
    expect(router.url).toBe('/no-access');
  });

  it('a one-barangay person sees the barangay as fixed text; the Sakuna overview opens with Incident reports only', async () => {
    const { harness, router, body } = await start('tawad1');
    await harness.navigateByUrl('/sakuna/overview');
    expect(router.url).toBe('/sakuna/overview');
    harness.detectChanges();
    expect(body.querySelector('form[role="search"] .fixed')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Barangay: Tawad');
    // GF-03: "Open a section" is the board's section cards, one per page the person can open.
    expect(Array.from(body.querySelectorAll('.card-s .t')).map((a) => a.textContent!.trim())).toEqual(['Disasters', 'Incident reports']);
  });

  it('keeps the filters in the address; the analytics are asked for the same range', async () => {
    const { harness, router } = await start('sa');
    await harness.navigateByUrl('/sakuna/overview?from=2026-11-01&to=2026-11-03&type=sos');
    harness.detectChanges();
    await until(
      () => api.calls.some((c) => c.path.endsWith('/staff/sakuna-analytics/incidents')),
      () => harness.detectChanges(),
    );
    const call = api.calls.find((c) => c.path.endsWith('/staff/sakuna-analytics/incidents'))!;
    expect(call.search).toContain('from=2026-11-01');
    expect(call.search).toContain('to=2026-11-03');
    expect(call.search).toContain('type=sos');
    expect(call.search).toContain('compare=previous');
    // Advisories take no barangay and no type.
    const adv = api.calls.find((c) => c.path.endsWith('/staff/sakuna-analytics/advisories'));
    expect(adv?.search ?? '').not.toContain('type=');
    expect(router.url).toContain('type=sos');
  });

  it('§9: the list pages read the overview filters from the address, so a tile lands on the same records', async () => {
    const { harness, router } = await start('sa');
    const call = async (url: string, path: string) => {
      const before = api.calls.length;
      await harness.navigateByUrl(url);
      harness.detectChanges();
      await until(
        () => api.calls.slice(before).some((c) => c.path.endsWith(path)),
        () => harness.detectChanges(),
        4000,
      ).catch(() => {
        throw new Error(
          url +
            ' made: ' +
            api.calls
              .slice(before)
              .map((c) => c.path)
              .join(', '),
        );
      });
      return api.calls
        .slice(before)
        .filter((c) => c.path.endsWith(path))
        .at(-1)!.search;
    };
    const rq = await call(
      '/dokyu/request-queue?status=Waiting%20Requirements&barangay=Tawad&from=2026-11-04&to=2026-11-10',
      '/staff/requests',
    );
    expect(rq).toContain('status=Waiting+Requirements');
    expect(rq).toContain('barangay=Tawad');
    expect(document.body.textContent).toContain(
      'Opened from an overview for 4 to 10 Nov 2026. This list has no date filter, so it shows every matching record.',
    );
    // The fake backend has no /barangays, which the incident list needs for a barangay id: go back to all barangays.
    TestBed.inject(AccessService).scopeFilter.set('ALL');
    const ir = await call('/sakuna/incident-reports?from=2026-11-04&to=2026-11-10&type=sos', '/staff/incident-register');
    expect(ir).toContain('from=2026-11-04');
    expect(ir).toContain('to=2026-11-10');
    expect(ir).toContain('type=sos');
    const vq = await call('/residents/verification-queue?status=Approved', '/staff/verification-queue');
    expect(vq).toContain('status=Approved');
    const tx = await call('/payments/transactions?status=failed&method=GCash', '/staff/payments');
    expect(tx).toContain('status=failed');
    expect(tx).toContain('method=GCash');
    expect(router.url).toContain('/payments/transactions');
  });

  it('D-5: a link with barangay= sets the header, and the Barangay select on the page never does', async () => {
    const { harness, body } = await start('sa');
    const access = TestBed.inject(AccessService);
    await harness.navigateByUrl('/dokyu/overview?barangay=Tawad');
    harness.detectChanges();
    expect(access.scopeFilter()).toBe('Tawad');
    // Kim's boards: the dates are the banner's pill; the barangay is a pill filter in the row under it.
    expect(body.querySelector('.banner select[aria-label="Dates"]')).not.toBeNull();
    const select = body.querySelector<HTMLSelectElement>('form[role="search"] select[aria-label="Barangay"]')!;
    select.value = 'Bacolod';
    select.dispatchEvent(new Event('change'));
    await until(
      () => TestBed.inject(Router).url.includes('barangay=Bacolod'),
      () => harness.detectChanges(),
    );
    expect(access.scopeFilter()).toBe('Tawad');
    access.scopeFilter.set('ALL');
  });

  it('edge matrix M12 (24 Dec 2026): a link with barangay= filters that page only; the saved header choice stays and comes back', async () => {
    const { harness } = await start('sa');
    const access = TestBed.inject(AccessService);
    const saved = () => JSON.parse(localStorage.getItem('milagros-admin.scope-filter') ?? 'null');
    const tick = () => {
      harness.detectChanges();
      TestBed.tick();
    };
    access.scopeFilter.set('ALL');
    harness.detectChanges();
    await until(() => saved() === 'ALL', tick);
    await harness.navigateByUrl('/dokyu/overview?barangay=Tawad');
    harness.detectChanges();
    expect(access.scopeFilter()).toBe('Tawad');
    // A reload now would open the person's own choice, not the link's.
    tick();
    expect(saved()).toBe('ALL');
    // A list opened from a tile with the same barangay keeps it; leaving the list brings the header back.
    await harness.navigateByUrl('/dokyu/request-queue?barangay=Tawad');
    harness.detectChanges();
    expect(access.scopeFilter()).toBe('Tawad');
    await harness.navigateByUrl('/dashboard/overview');
    harness.detectChanges();
    await until(() => access.scopeFilter() === 'ALL', tick);
    expect(saved()).toBe('ALL');
    // A choice the person makes in the header is theirs, and is saved.
    await harness.navigateByUrl('/dokyu/overview?barangay=Tawad');
    access.scopeFilter.set('Bacolod');
    harness.detectChanges();
    await until(() => saved() === 'Bacolod', tick);
    await harness.navigateByUrl('/dashboard/overview');
    harness.detectChanges();
    expect(access.scopeFilter()).toBe('Bacolod');
    access.scopeFilter.set('ALL');
  });
  it('QA2-20 and QA2-22: unusable dates in a link are said; a section address with no page has no breadcrumb (FE-16: none anywhere)', async () => {
    const { harness, body } = await start('sa');
    await harness.navigateByUrl('/sakuna/overview?from=2026-02-31&to=2026-03-05');
    harness.detectChanges();
    expect(body.textContent).toContain(
      "The dates in this link can't be used, so the page shows Last 7 days. Choose a start and an end date.",
    );
    // Edge matrix M10 (25 Dec 2026): so is a barangay the page can't show.
    await harness.navigateByUrl('/sakuna/overview?barangay=Nowhere');
    harness.detectChanges();
    expect(body.textContent).toContain('The barangay in this link isn’t one in Milagros, so the page shows every barangay.');
    expect(body.textContent).not.toContain("The dates in this link can't be used");
    await harness.navigateByUrl('/dokyu');
    harness.detectChanges();
    expect(body.querySelector('.crumbs')).toBeNull();
  });

  it('QA3-P03: the page\u2019s own barangay choice, met again on reload or Back, never reaches the header', async () => {
    const { harness, router } = await start('sa');
    const access = TestBed.inject(AccessService);
    await harness.navigateByUrl('/dashboard/overview');
    // A history entry the page wrote itself (its Barangay select) carries ovOwn; reload and Back restore that state.
    await router.navigateByUrl('/dokyu/overview?barangay=Tawad', { state: { ovOwn: true } });
    harness.detectChanges();
    expect(access.scopeFilter()).toBe('ALL');
    await harness.navigateByUrl('/dashboard/overview');
    await router.navigateByUrl('/tulong/overview?barangay=Bacolod');
    expect(access.scopeFilter()).toBe('Bacolod');
    access.scopeFilter.set('ALL');
  });

  it('every older deep link still opens its own page', async () => {
    const { harness, router } = await start('sa');
    for (const url of [
      '/dashboard/overview',
      '/tulong/applications',
      '/dokyu/request-queue',
      '/residents/verification-queue',
      '/payments/transactions',
      '/sakuna/incident-reports',
      '/sakuna/relief-and-logistics',
    ]) {
      await harness.navigateByUrl(url);
      expect(router.url, url).toBe(url);
    }
  });
});

describe('DB-03: local (sample-data) builds keep their navigation', () => {
  it('has no overview route there', async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('sa');
    await harness.navigateByUrl('/tulong/overview');
    expect(TestBed.inject(Router).url).toBe('/not-found');
  });
});
