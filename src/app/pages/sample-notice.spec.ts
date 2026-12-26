import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { fakeBackend } from '../../testing/fake-api';
import { fakeResidents } from '../../testing/fake-residents';
import { until } from '../../testing/until';

/**
 * Pages that only have a sample version (PENDING.md item 1 lists the same). Owner, 23 Nov 2026: an API build never passes
 * sample data off as live, so in an API build each of these is Not found, and nothing links to it.
 */
const SAMPLE_ONLY = [
  // Sub functions with no server page yet (API_HIDDEN_SUBS; their page was the generic list, `:tab/:sub`).
  '/dashboard/reports-and-exports',
  '/digital-id/government-id-wallet',
  '/digital-id/id-card-templates',
  '/tulong/payouts',
  '/payments/payment-methods',
  '/payments/reconciliation',
  '/access/scopes',
  '/app-content/app-text-and-labels',
  // Their own sample pages (`sampleOnly`).
  '/dokyu/add-service',
  '/tulong/add-program',
  '/access/roles/mayor',
  '/residents/resident/R-0001/review',
  '/digital-id/issue',
  '/digital-id/card/x',
  '/digital-id/wallet/philsys',
  '/digital-id/scan/1',
  // Balita posts open live pages (BL-10, BALITA-SPEC §4); the events preview and any record address with no live page are samples.
  '/balita/events/x',
  '/sakuna/hotlines/x',
  '/tulong/payouts/x',
];
const DEAD = /^\/(not-found|no-access)/;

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
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    return harnessFor();
  }
  async function harnessFor() {
    const harness = await RouterTestingHarness.create();
    const body = document.body;
    const go = async (url: string) => {
      await harness.navigateByUrl(url);
      harness.detectChanges();
    };
    const notice = () => body.querySelector('main .sample-notice')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    return { harness, body, go, notice };
  }

  it('is not needed in an API build: every page with only a sample version is Not found there', async () => {
    const { go, notice } = await openApi();
    const router = TestBed.inject(Router);
    for (const url of SAMPLE_ONLY) {
      await go(url);
      expect(router.url, url).toBe('/not-found');
      expect(notice(), url).toBeNull();
    }
    // Access control › Audit log is live (the server's audit log), and its grant still opens the live contact history
    // of the Coordination directory.
    await go('/access/audit-log');
    expect(router.url).toBe('/access/audit-log');
    expect(notice()).toBeNull();
    await go('/access/audit-log/operational');
    expect(router.url).toBe('/access/audit-log/operational');
    expect(notice()).toBeNull();
    // Digital ID › QR scan log is live (14 Dec 2026): it checks a Resident ID's QR and reads the server's log. Each
    // check's own sample page (`/digital-id/scan/<n>`) stays sample only.
    await go('/digital-id/qr-scan-log');
    expect(router.url).toBe('/digital-id/qr-scan-log');
    expect(notice()).toBeNull();
  });

  it('API build: search finds only what is live, with no sample records and no notice', async () => {
    const { go, notice, body } = await openApi();
    await go('/search?q=cedula');
    expect(notice()).toBeNull();
    const text = body.querySelector('main')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Services and programs');
    expect(text).not.toContain('Records');
    expect(
      Array.from(body.querySelectorAll('main a[href]'))
        .map((a) => a.getAttribute('href')!)
        .filter((h) => !h.startsWith('/search')),
    ).toEqual(['/dokyu/services-catalogue?q=Cedula']);
    await go('/search?q=payouts');
    // The page says so only after the server has answered too.
    await vi.waitFor(() => expect(body.querySelector('main')!.textContent).toContain('Nothing matches'), { timeout: 3000 });
  });

  // A bounded crawl, like the link walk (src/testing/walk.ts): its time limit only stops a hang on a busy machine.
  it('API build: the sidebar, and every page it lists, link to no page that is not there', async () => {
    const { go, body, harness } = await openApi();
    const router = TestBed.inject(Router);
    await go('/dashboard/overview');
    // The sidebar lists the open tab's pages: open each tab to see them all.
    const side: string[] = [];
    const sideLinks = () =>
      Array.from(body.querySelectorAll('nav.side a[href]'))
        .map((a) => a.getAttribute('href')!)
        .filter((h) => !side.includes(h));
    side.push(...sideLinks());
    const links = new Map<string, string>();
    for (let i = 0; i < side.length; i++) {
      const url = side[i];
      await go(url);
      expect(router.url.split('?')[0], url).not.toMatch(DEAD);
      expect(body.querySelector('main .sample-notice'), url).toBeNull();
      harness.detectChanges();
      side.push(...new Set(sideLinks()));
      for (const a of Array.from(body.querySelectorAll('main a[href], header a[href]'))) {
        const href = a.getAttribute('href')!;
        if (href.startsWith('/') && !links.has(href)) links.set(href, url);
      }
    }
    expect(side.length).toBeGreaterThan(40);
    for (const url of SAMPLE_ONLY) expect(side, url).not.toContain(url);
    const dead: string[] = [];
    for (const [href, from] of links) {
      await go(href);
      if (DEAD.test(router.url)) dead.push(href + ' (on ' + from + ') -> ' + router.url);
    }
    expect(dead).toEqual([]);
  }, 600_000);

  it('does not show on a page that reads the server', async () => {
    const { go, notice, body, harness } = await openApi();
    await go('/residents/resident-registry');
    await until(
      () => body.textContent!.includes('Sample Resident 20'),
      () => harness.detectChanges(),
    );
    expect(body.textContent).not.toMatch(/(Live|Sample) data/);
    expect(notice()).toBeNull();
    // FE-24: Advisories › Audiences reads and writes the server's communities.
    await go('/sakuna/advisories-and-alerts/audiences');
    expect(body.querySelector('main h1')?.textContent).toContain('Advisory audiences');
    expect(body.textContent).not.toMatch(/(Live|Sample) data/);
    expect(notice()).toBeNull();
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
    expect(text).toContain('Sample wording residents read across the app.');
  });
});
