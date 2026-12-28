import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService, PEOPLE, Person } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { TABS } from '../core/nav';
import { RESIDENT_GROUPS, residentEntries, residentGroupOfUrl, residentTabOfUrl, sidebarPlace } from '../core/resident-groups';
import { fakeBackend } from '../../testing/fake-api';
import { fakeResidents } from '../../testing/fake-residents';
import { QUEUE } from '../../testing/residents.fixtures';
import { until } from '../../testing/until';

/**
 * Residents in four sidebar entries (owner, 23 Nov 2026): Resident registry, Verification (To review, Rejected & appeals,
 * Duplicates), Households (All households, Vulnerability) and Barangay updates. Display only: the seven sub functions in
 * nav.ts stay the permission units, every page keeps its address, and a tab shows only when its sub opens.
 */
const RESIDENT_SUBS = TABS.find((t) => t.key === 'residents')!.subs;
const person = (subs: string[]): Person => ({
  id: 'x',
  name: 'Synthetic',
  role: 'r',
  superAdmin: false,
  scope: 'lgu',
  tabs: { residents: { subs, items: {} } },
});
const entries = (p: Person, mode: 'api' | 'local' = 'local') => residentEntries(p, mode, RESIDENT_SUBS).map((e) => e.label + ' ' + e.path);

describe('the Residents sidebar groups', () => {
  it('keeps the seven permission sub functions, and places each in exactly one group', () => {
    expect(RESIDENT_SUBS.map((s) => s.slug)).toEqual([
      'resident-registry',
      'verification-queue',
      'duplicate-accounts',
      'households',
      'barangay-updates',
      'rejected-and-appeals',
      'household-vulnerability',
    ]);
    // "Waiting for the resident" reads the queue, so it shares the queue's sub function.
    const placed = RESIDENT_GROUPS.flatMap((g) => g.tabs.filter((t) => t.label !== 'Waiting for the resident').flatMap((t) => t.subs));
    expect([...placed].sort()).toEqual(RESIDENT_SUBS.map((s) => s.slug).sort());
  });

  it('gives a person one entry per group they can open, opening the first tab they can', () => {
    expect(entries(PEOPLE.find((p) => p.id === 'sa')!)).toEqual([
      'Resident registry /residents/resident-registry',
      'Verification /residents/verification-queue',
      'Households /residents/households',
      'Barangay updates /residents/barangay-updates',
    ]);
    // Without the queue, Verification opens on the first tab the person has.
    expect(entries(person(['duplicate-accounts']))).toEqual(['Verification /residents/duplicate-accounts']);
    expect(entries(person(['rejected-and-appeals', 'duplicate-accounts', 'household-vulnerability']))).toEqual([
      'Verification /residents/rejected-and-appeals',
      'Households /residents/household-vulnerability',
    ]);
    expect(entries(person([]))).toEqual([]);
  });

  it('knows which entry and tab every Residents address belongs to, records included', () => {
    const at = (url: string) => (residentGroupOfUrl(url)?.key ?? '-') + ' › ' + (residentTabOfUrl(url)?.label ?? '-');
    expect(at('/residents/resident-registry?imported=true')).toBe('resident-registry › Resident registry');
    expect(at('/residents/resident/R-1')).toBe('resident-registry › Resident registry');
    expect(at('/residents/imports/abc')).toBe('resident-registry › Resident registry');
    expect(at('/residents/verification-queue')).toBe('verification › To review');
    expect(at('/residents/verification/R-1')).toBe('verification › To review');
    expect(at('/residents/resident/R-1/review')).toBe('verification › To review');
    expect(at('/residents/rejected-and-appeals')).toBe('verification › Rejected & appeals');
    expect(at('/residents/duplicate-accounts')).toBe('verification › Duplicates');
    expect(at('/residents/households')).toBe('households › All households');
    expect(at('/residents/household/H-1')).toBe('households › All households');
    expect(at('/residents/household-vulnerability/profile/F-1')).toBe('households › Vulnerability');
    expect(at('/residents/barangay-updates/U-1')).toBe('barangay-updates › Barangay updates');
    expect(at('/residents/overview')).toBe('- › -');
  });

  it('tells Access control where a sub function sits in the sidebar, only where it differs from its name', () => {
    expect(sidebarPlace('residents', 'duplicate-accounts')).toBe('Verification › Duplicates');
    expect(sidebarPlace('residents', 'household-vulnerability')).toBe('Households › Vulnerability');
    expect(sidebarPlace('residents', 'resident-registry')).toBe('');
    expect(sidebarPlace('residents', 'barangay-updates')).toBe('');
    expect(sidebarPlace('dokyu', 'request-queue')).toBe('');
  });
});

describe('the Residents pages in the shell', () => {
  let api: ReturnType<typeof fakeBackend> | null = null;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api?.restore();
    api = null;
    sessionStorage.clear();
    localStorage.clear();
  });

  async function harness(as: string, mode: 'api' | 'local') {
    localStorage.clear();
    sessionStorage.clear();
    if (mode === 'api') {
      api = fakeBackend();
      fakeResidents(api);
      TestBed.configureTestingModule({
        providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
      });
      await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
    } else {
      TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
      TestBed.inject(AccessService).signIn(as);
    }
    const h = await RouterTestingHarness.create();
    const body = document.body;
    const router = TestBed.inject(Router);
    const go = async (url: string) => {
      await h.navigateByUrl(url);
      h.detectChanges();
    };
    const side = () =>
      Array.from(body.querySelectorAll('nav.side ul a')).map((a) => a.textContent!.trim() + (a.classList.contains('active') ? '*' : ''));
    const tabs = () =>
      Array.from(body.querySelectorAll('main nav.grouptabs a')).map(
        (a) => a.textContent!.trim() + (a.getAttribute('aria-current') === 'page' ? '*' : ''),
      );
    const tabLinks = () => Array.from(body.querySelectorAll('main nav.grouptabs a')).map((a) => a.getAttribute('href'));
    /** Waits for a condition, drawing the page between tries. */
    const settle = (ready: () => boolean) => until(ready, () => h.detectChanges());
    return { go, side, tabs, tabLinks, router, body, settle };
  }

  it('API build: a decided verification sits under To review, in the queue filtered to its status; one waiting is there too (E2E 10 Dec 2026)', async () => {
    const t = await harness('sa', 'api');
    const h1 = () => t.body.querySelector('main h1')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const back = () => t.body.querySelector('main a.back')?.getAttribute('href') ?? '';
    // An approved attempt: To review stays current, since the queue's status filter lives there, and the back link opens
    // the queue filtered to Approved. (A latest rejection belongs to Rejected & appeals instead.)
    const approved = QUEUE.find((r) => r.status === 'Approved')!;
    const waiting = QUEUE.find((r) => r.status === 'Pending Review')!;
    await t.go('/residents/verification/' + approved.id);
    await t.settle(() => h1().startsWith('Verification of') && back().includes('status=Approved'));
    expect(t.tabs()).toEqual(['To review*', 'Waiting for the resident', 'Rejected & appeals', 'Duplicates']);
    expect(back()).toBe('/residents/verification-queue?status=Approved');
    await t.go('/residents/verification/' + waiting.id);
    await t.settle(() => h1().startsWith('Verify '));
    expect(t.tabs()).toEqual(['To review*', 'Waiting for the resident', 'Rejected & appeals', 'Duplicates']);
    expect(back()).toBe('/residents/verification-queue');
  });

  for (const mode of ['local', 'api'] as const) {
    it(mode + ' build, Super Admin: four entries; Verification and Households show their tabs on every old address', async () => {
      const t = await harness('sa', mode);
      const own = mode === 'api' ? ['Overview'] : [];
      // The tab of those asked for more information exists in the API build only.
      const waiting = mode === 'api' ? ['Waiting for the resident'] : [];
      await t.go('/residents/resident-registry');
      expect(t.side()).toEqual([...own, 'Resident registry*', 'Verification', 'Households', 'Barangay updates']);
      expect(t.tabs()).toEqual([]);
      const cases: [string, string, string[]][] = [
        ['/residents/verification-queue', 'Verification*', ['To review*', ...waiting, 'Rejected & appeals', 'Duplicates']],
        ['/residents/rejected-and-appeals', 'Verification*', ['To review', ...waiting, 'Rejected & appeals*', 'Duplicates']],
        ['/residents/duplicate-accounts', 'Verification*', ['To review', ...waiting, 'Rejected & appeals', 'Duplicates*']],
        ['/residents/households', 'Households*', ['All households*', 'Vulnerability']],
        ['/residents/household-vulnerability', 'Households*', ['All households', 'Vulnerability*']],
      ];
      for (const [url, entry, tabs] of cases) {
        await t.go(url);
        expect(t.router.url, url).toBe(url);
        expect(t.side(), url).toContain(entry);
        expect(t.tabs(), url).toEqual(tabs);
        // Look check P2 (25 Dec 2026): on a phone the row moves to the chosen tab (ChipRow in core/ui.ts).
        expect(t.body.querySelector('main nav.grouptabs')!.classList.contains('chiprow'), url).toBe(true);
        expect(t.body.querySelector('main h1'), url).not.toBeNull();
      }
      expect(t.tabLinks()).toEqual(['/residents/households', '/residents/household-vulnerability']);
    });
  }

  it('a barangay secretary with one tab per entry gets the page without a tab row (sample build)', async () => {
    const t = await harness('tawad1', 'local');
    await t.go('/residents/verification-queue');
    expect(t.side()).toEqual(['Resident registry', 'Verification*', 'Households', 'Barangay updates']);
    expect(t.tabs()).toEqual([]);
    await t.go('/residents/households');
    expect(t.side()).toContain('Households*');
    expect(t.tabs()).toEqual([]);
    // The sub functions they were not given stay closed by typed address, as before.
    await t.go('/residents/duplicate-accounts');
    expect(t.router.url).toBe('/no-access');
  });

  it('API build: the server’s sidebar decides the tabs (Brgy. Tawad Staff 1 and the auditor)', async () => {
    let t = await harness('tawad1', 'api');
    await t.go('/residents/verification-queue');
    expect(t.side()).toEqual(['Overview', 'Resident registry', 'Verification*', 'Households']);
    expect(t.tabs()).toEqual(['To review*', 'Waiting for the resident']);
    TestBed.inject(AccessService).signOut();
    api!.restore();
    api = null;
    TestBed.resetTestingModule();
    t = await harness('viewer', 'api');
    await t.go('/residents/duplicate-accounts');
    expect(t.tabs()).toEqual(['To review', 'Waiting for the resident', 'Rejected & appeals', 'Duplicates*']);
    await t.go('/residents/households');
    // The auditor holds Households but not Household vulnerability: one tab, no row.
    expect(t.side()).toContain('Households*');
    expect(t.tabs()).toEqual([]);
  });
});
