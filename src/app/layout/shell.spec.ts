import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { until } from '../../testing/until';

async function open(url: string, keepStorage = false) {
  // These cases assert built-in sample grants, not another suite's saved role edits.
  TestBed.resetTestingModule();
  if (!keepStorage) {
    localStorage.clear();
    sessionStorage.clear();
  }
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn('sa');
  return {
    harness,
    router: TestBed.inject(Router),
    access: TestBed.inject(AccessService),
    go: (u: string) => harness.navigateByUrl(u),
    start: await harness.navigateByUrl(url),
  };
}
const tabs = (el: HTMLElement) => Array.from(el.querySelectorAll('nav.side a.tab')).map((a) => a.textContent!.trim());

describe('the portal shell', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  it('starts a fresh fixture after a previous fixture saved a different staff landing grant', async () => {
    const prior = await open('/');
    prior.access.update('mswdo2', (p) => {
      p.tabs['dashboard'] = { subs: ['my-work-queue'], items: { 'My work queue': ['View'] } };
      return p;
    });
    localStorage.setItem('milagros-admin.people.v1', JSON.stringify(prior.access.all()));
    expect(
      JSON.parse(localStorage.getItem('milagros-admin.people.v1')!).find((p: { id: string }) => p.id === 'mswdo2').tabs.dashboard.subs,
    ).toEqual(['my-work-queue']);
    const fresh = await open('/');
    fresh.access.signIn('mswdo2');
    await fresh.go('/');
    expect(fresh.router.url).toBe('/dashboard/overview');
  });
  it('shows the Super Admin all 14 tabs and lands on the dashboard', async () => {
    const { harness, router } = await open('/');
    harness.detectChanges();
    expect(router.url).toBe('/dashboard/overview');
    expect(tabs(harness.routeNativeElement!.ownerDocument.body)).toHaveLength(14);
  });

  it('shows a scoped person only their tabs and sub functions', async () => {
    const { harness, router, access, go } = await open('/');
    access.signIn('mswdo2');
    await go('/');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    expect(tabs(body)).toEqual(['Dashboard', 'Residents', 'Tulong']);
    // Everyone lands on their dashboard (Kim, 26 Dec 2026), which also names what is waiting for them.
    expect(router.url).toBe('/dashboard/overview');
    await go('/tulong/applications');
    harness.detectChanges();
    // FE-17: the sub functions are listed in the sidebar only; the page has no row of sub-pills repeating them.
    const subs = Array.from(body.querySelectorAll('nav.side ul a')).map((a) => a.textContent!.trim());
    expect(subs).toEqual(['Applications', 'Windows & eligibility']);
    expect(body.querySelector('main .subtabs')).toBeNull();
  });

  it('shows the sample build one Dokyu Services page and sends Requirements & forms there (owner, 7 Dec 2026)', async () => {
    const { harness, router, go } = await open('/');
    await go('/dokyu/requirements-and-forms?service=x');
    harness.detectChanges();
    expect(router.url).toBe('/dokyu/services-catalogue?service=x&tab=requirements');
    const body = harness.routeNativeElement!.ownerDocument.body;
    const dokyu = Array.from(body.querySelectorAll('nav.side a')).find((a) => a.getAttribute('href') === '/dokyu/services-catalogue')!;
    expect(dokyu.textContent!.trim()).toBe('Services');
    expect(dokyu.closest('ul')!.textContent).not.toContain('Requirements & forms');
    // Kim, 25 Dec 2026: Fees is gone too; Services shows each fee.
    expect(dokyu.closest('ul')!.textContent).not.toContain('Fees');
    await go('/dokyu/fees?service=x');
    expect(router.url).toBe('/dokyu/services-catalogue?service=x');
    harness.detectChanges();
    expect(body.querySelector('main h1')!.textContent!.trim()).toBe('Services');
  });

  it('blocks a typed address the person was not given', async () => {
    const { router, access, go } = await open('/');
    access.signIn('mswdo2');
    await go('/tulong/payouts');
    expect(router.url).toBe('/no-access');
    await go('/access/permissions');
    expect(router.url).toBe('/no-access');
    await go('/app-content/home-banners');
    expect(router.url).toBe('/no-access');
  });

  it('narrows rows to the person’s barangays and granted items', async () => {
    const { harness, access, go } = await open('/');
    access.signIn('mswdo2');
    await go('/tulong/applications');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    const rows = Array.from(body.querySelectorAll('main tbody tr')).map((r) => r.textContent!.replace(/\s+/g, ' ').trim());
    // Tawad and Bacolod only, and only Medical or Burial AICS (TUL-2026-0236, TUL-2026-0225, TUL-2026-0241 and the released TUL-2026-0198).
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => /Tawad|Bacolod/.test(r) && /Medical Assistance \(AICS\)|Burial Assistance \(AICS\)/.test(r))).toBe(true);
    expect(body.querySelector('.notice')!.textContent).toContain('Showing only Barangays Tawad and Bacolod.');
  });

  it('gives a view-only person no action buttons', async () => {
    const { harness, access, go } = await open('/');
    access.signIn('viewer');
    await go('/dokyu/request-queue');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    expect(body.querySelectorAll('main tbody tr').length).toBeGreaterThan(0);
    expect(body.querySelectorAll('main tbody .btn')).toHaveLength(0);
    expect(body.querySelector('.banner .btn')).toBeNull();
    // The queue never moves a record by itself: it leads to the record's own page, where only the steps they can take are shown.
    expect(body.querySelectorAll('[aria-labelledby="d-h"] button.btn')).toHaveLength(0);
    const full = body.querySelector<HTMLAnchorElement>('[aria-labelledby="d-h"] a.btn')!;
    expect(full.textContent).toContain('Open the full record');
    await go(full.getAttribute('href')!);
    harness.detectChanges();
    const steps = Array.from(body.querySelectorAll<HTMLButtonElement>('[aria-labelledby="n-h"] button.btn'));
    expect(steps).toHaveLength(0);
    expect(body.querySelector('[aria-labelledby="n-h"]')!.textContent).toMatch(/ is done by (an approver|staff|the Municipal)/);
  });

  it('gives every staff member the bell, and the work queue in it only to those who can open My work queue (live test, 19 Dec 2026)', async () => {
    const { harness, access, go } = await open('/');
    const body = harness.routeNativeElement!.ownerDocument.body;
    const openBell = async () => {
      body.querySelector<HTMLButtonElement>('header.top button.bell')!.click();
      harness.detectChanges();
      await until(
        () => !!body.querySelector('#bell-panel li'),
        () => harness.detectChanges(),
      );
      return body.querySelector<HTMLElement>('#bell-panel')!;
    };
    // Content Editor 1 has no Dashboard: their own notices, and nothing that leads to My work queue.
    access.signIn('editor1');
    await go('/');
    harness.detectChanges();
    let panel = await openBell();
    expect(panel.textContent).toContain('Your access changed (sample)');
    expect(panel.querySelector('.seg')).toBeNull();
    expect(panel.querySelector('footer')).toBeNull();
    expect(panel.querySelectorAll('a')).toHaveLength(0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    harness.detectChanges();
    // MSWDO Staff 2 has My work queue: the three views and both ways to it, as before.
    access.signIn('mswdo2');
    await go('/');
    harness.detectChanges();
    panel = await openBell();
    expect(Array.from(panel.querySelectorAll('.seg button')).map((b) => b.textContent!.trim())).toEqual(['All', 'Needs action', 'System']);
    expect(Array.from(panel.querySelectorAll('footer a')).map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/my-work-queue?tab=system',
      '/dashboard/my-work-queue',
    ]);
  });

  it('shows the person in view on the account pill, with no "view as" dropdown (owner, 17 Dec 2026)', async () => {
    const { harness, access } = await open('/');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    const pill = () => body.querySelector<HTMLElement>('header.top .me')!;
    expect(body.querySelector('header.top .viewas, header.top .me select')).toBeNull();
    expect(pill().querySelector('b')!.textContent).toBe('Super Admin');
    // A view set elsewhere still shows on the pill, with the way back to one's own view under the bar.
    await access.viewAs('mswdo2');
    harness.detectChanges();
    expect(pill().querySelector('b')!.textContent).toBe(access.current().name);
    expect(body.querySelector('.viewing')!.textContent).toContain('You are viewing the portal as');
    await access.viewAs('sa');
    harness.detectChanges();
    expect(pill().querySelector('b')!.textContent).toBe('Super Admin');
    expect(body.querySelector('.viewing')).toBeNull();
  });
});

describe('working a request', () => {
  beforeEach(() => localStorage.clear());

  it('lets staff take only the steps their access includes, and updates the status', async () => {
    const { harness, access, go } = await open('/');
    access.signIn('mswdo2');
    // TUL-2026-0236 Burial AICS, Tawad: Pending Review. MSWDO Staff 2 holds View, Process and Approve.
    await go('/requests/tulong/TUL-2026-0236');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    const buttons = () => Array.from(body.querySelectorAll<HTMLButtonElement>('[aria-labelledby="n-h"] button.btn'));
    const press = (label: string) => {
      buttons()
        .find((b) => b.textContent!.trim().startsWith(label))!
        .click();
      harness.detectChanges();
    };
    expect(body.querySelector('main .banner h1')!.textContent).toContain('Burial AICS');
    expect(buttons().map((b) => b.textContent!.trim())).toEqual(['Start verification', 'Reject']);
    expect(buttons().every((b) => !b.disabled)).toBe(true);
    press('Start verification');
    expect(body.querySelector('main .banner .pill')!.textContent).toContain('Under Verification');
    press('Approve');
    // FE-13: an approval is confirmed in a dialog first.
    body.querySelector<HTMLButtonElement>('[role=dialog] button.go')!.click();
    harness.detectChanges();
    press('Mark to release');
    // Release is not in their access.
    expect(buttons().some((b) => b.textContent!.trim() === 'Release')).toBe(false);
    expect(body.querySelector('[aria-labelledby="n-h"]')!.textContent).toContain(
      'Releasing is done by staff at the Municipal Social Welfare and Development Office.',
    );
    // The queue shows the same status.
    await go('/tulong/applications');
    harness.detectChanges();
    expect(Array.from(body.querySelectorAll('main tbody tr')).find((r) => r.textContent!.includes('TUL-2026-0236'))!.textContent).toContain(
      'Ready for pickup',
    );
  });

  it('keeps access edits after a reload, and can reset them', async () => {
    const first = await open('/');
    first.access.update('editor1', (p) => ({ ...p, scope: ['Tawad'] }));
    TestBed.tick();
    TestBed.resetTestingModule();
    const second = await open('/', true);
    expect(second.access.person('editor1')!.scope).toEqual(['Tawad']);
    second.access.reset();
    expect(second.access.person('editor1')!.scope).toBe('lgu');
  });
});
