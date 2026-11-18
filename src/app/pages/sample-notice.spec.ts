import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { fakeBackend } from '../../testing/fake-api';
import { fakeResidents } from '../../testing/fake-residents';
import { until } from '../../testing/until';

/** Pages that still open their sample version in an API build (PENDING.md item 1 lists the same). */
const SAMPLE_IN_API = [
  // `:tab/:sub` (ConfigPage): sub functions with no server page yet.
  '/dashboard/reports-and-exports', '/digital-id/government-id-wallet', '/digital-id/qr-scan-log', '/tulong/payouts', '/payments/payment-methods', '/payments/reconciliation',
  '/access/scopes', '/access/audit-log',
  // Their own sample pages.
  '/search?q=cedula', '/digital-id/id-card-templates', '/dokyu/add-service', '/tulong/add-program', '/access/roles/mayor',
  '/residents/resident/R-0001/review', '/digital-id/issue', '/digital-id/card/x', '/digital-id/wallet/philsys', '/digital-id/scan/1',
  // Balita posts open live pages (BL-10, BALITA-SPEC §4); the events preview is still the sample one.
  '/balita/events/x', '/sakuna/hotlines/x',
];

describe('the sample-data notice', () => {
  let api: ReturnType<typeof fakeBackend> | null = null;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api?.restore();
    api = null;
    sessionStorage.clear();
    localStorage.clear();
  });

  async function openApi() {
    sessionStorage.clear();
    api = fakeBackend();
    fakeResidents(api);
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    return harnessFor();
  }
  async function harnessFor() {
    const harness = await RouterTestingHarness.create();
    const body = document.body;
    const go = async (url: string) => { await harness.navigateByUrl(url); harness.detectChanges(); };
    const notice = () => body.querySelector('main .sample-notice')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    return { harness, body, go, notice };
  }

  it('shows on every page that still opens sample data in an API build', async () => {
    const { go, notice } = await openApi();
    const router = TestBed.inject(Router);
    for (const url of SAMPLE_IN_API) {
      await go(url);
      expect(router.url, url).toBe(url);
      expect(notice(), url).toContain('Sample data, not live LGU records.');
    }
    await go('/access/scopes');
    expect(notice()).toContain('staff counts are live');
  });

  it('does not show on a page that reads the server', async () => {
    const { go, notice, body, harness } = await openApi();
    await go('/residents/resident-registry');
    await until(() => body.textContent!.includes('Nicanor Sarmiento'), () => harness.detectChanges());
    expect(body.textContent).toContain('Live data');
    expect(notice()).toBeNull();
    // FE-24: Advisories › Audiences reads and writes the server's communities.
    await go('/sakuna/advisories-and-alerts/audiences');
    expect(body.querySelector('main h1')?.textContent).toContain('Advisory audiences');
    expect(body.textContent).toContain('Live data');
    expect(notice()).toBeNull();
    await go('/tulong/payouts');
    expect(notice()).not.toBeNull();
  });

  it('does not show in the sample-data build, where every banner already says Sample data', async () => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const h = await harnessFor();
    TestBed.inject(AccessService).signIn('sa');
    for (const url of ['/dokyu/fees', '/access/roles/mayor', '/search?q=cedula']) {
      await h.go(url);
      expect(h.notice(), url).toBeNull();
    }
    await h.go('/dokyu/fees');
    expect(h.body.querySelector('main .banner')!.textContent).toContain('Sample data');
  });

  // FE-21 (QA-03 H3): the app never reads App text & labels, so API builds do not show the page at all.
  it('App content › App text & labels is not in an API build, and is a sample with the real bottom bar in the sample build', async () => {
    const { go, body } = await openApi();
    const router = TestBed.inject(Router);
    await go('/app-content/app-text-and-labels');
    expect(router.url).toBe('/not-found');
    await go('/app-content/home-banners');
    expect(Array.from(body.querySelectorAll('a')).some((a) => a.getAttribute('href') === '/app-content/app-text-and-labels')).toBe(false);
    expect(body.querySelector('nav.side')!.textContent).toContain('Welcome screens');
    expect(body.querySelector('nav.side')!.textContent).not.toContain('App text & labels');
    TestBed.inject(AccessService).signOut();
    api!.restore();
    api = null;
    TestBed.resetTestingModule();
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const h = await harnessFor();
    TestBed.inject(AccessService).signIn('sa');
    await h.go('/app-content/app-text-and-labels');
    expect(TestBed.inject(Router).url).toBe('/app-content/app-text-and-labels');
    const text = h.body.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Home, Tulong, Balita, Events, Menu');
    expect(text).not.toContain('Home, Services');
    expect(text).toContain('The app does not read these labels yet.');
  });
});
