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
  '/dashboard/reports-and-exports', '/digital-id/government-id-wallet', '/digital-id/qr-scan-log', '/dokyu/requirements-and-forms',
  '/dokyu/fees', '/dokyu/release-and-pickup', '/tulong/payouts', '/payments/payment-methods', '/payments/reconciliation',
  '/balita/categories-and-tags', '/app-content/app-text-and-labels', '/access/scopes', '/access/audit-log',
  // Their own sample pages.
  '/search?q=cedula', '/digital-id/id-card-templates', '/dokyu/add-service', '/tulong/add-program', '/access/roles/mayor',
  '/residents/resident/R-0001/review', '/digital-id/issue', '/digital-id/card/x', '/digital-id/wallet/philsys', '/digital-id/scan/1',
  '/balita/balita-posts/x', '/sakuna/incident-reports/x',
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
    expect(notice()).toContain("staff counts read the server's admin users");
  });

  it('does not show on a page that reads the server', async () => {
    const { go, notice, body, harness } = await openApi();
    await go('/residents/resident-registry');
    await until(() => body.textContent!.includes('Nicanor Sarmiento'), () => harness.detectChanges());
    expect(body.textContent).toContain('Live data');
    expect(notice()).toBeNull();
    await go('/dokyu/fees');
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
});
