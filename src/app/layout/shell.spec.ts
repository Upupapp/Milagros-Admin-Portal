import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';

async function open(url: string) {
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn('sa');
  return { harness, router: TestBed.inject(Router), access: TestBed.inject(AccessService), go: (u: string) => harness.navigateByUrl(u), start: await harness.navigateByUrl(url) };
}
const tabs = (el: HTMLElement) => Array.from(el.querySelectorAll('nav.side a.tab')).map((a) => a.textContent!.trim());

describe('the portal shell', () => {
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
    expect(tabs(body)).toEqual(['Residents', 'Dokyu', 'Tulong']);
    expect(router.url).toBe('/residents/resident-registry');
    await go('/tulong/applications');
    harness.detectChanges();
    const pills = Array.from(body.querySelectorAll('.subtabs a')).map((a) => a.textContent!.trim());
    expect(pills).toEqual(['Applications', 'Windows & eligibility']);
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
    // Tawad and Bacolod only, and only Medical or Burial AICS.
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => /Tawad|Bacolod/.test(r) && /Medical AICS|Burial AICS/.test(r))).toBe(true);
    expect(body.querySelector('.notice')!.textContent).toContain('Tawad, Bacolod');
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
    // They can open a record, but every step on it is disabled.
    const steps = Array.from(body.querySelectorAll<HTMLButtonElement>('[aria-labelledby="d-h"] .btn'));
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((b) => b.disabled)).toBe(true);
  });
});

describe('working a request', () => {
  beforeEach(() => localStorage.clear());

  it('lets staff take only the steps their access includes, and updates the status', async () => {
    const { harness, access, go } = await open('/');
    access.signIn('mswdo2');
    await go('/tulong/applications');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    const buttons = () => Array.from(body.querySelectorAll<HTMLButtonElement>('[aria-labelledby="d-h"] .btn'));
    // TUL-0236 Burial AICS, Tawad: Pending review. MSWDO Staff 2 holds View, Process and Approve.
    expect(body.querySelector('#d-h')!.textContent).toContain('Burial AICS');
    expect(buttons().map((b) => b.textContent!.trim())).toEqual(['Start processing', 'Ask for requirements', 'Reject']);
    expect(buttons().every((b) => !b.disabled)).toBe(true);
    buttons()[0].click();
    harness.detectChanges();
    expect(body.querySelector('[aria-labelledby="d-h"] .pill')!.textContent).toContain('Processing');
    buttons().find((b) => b.textContent!.includes('Approve'))!.click();
    harness.detectChanges();
    buttons()[0].click(); // Mark ready for release (Process)
    harness.detectChanges();
    // Release is not in their access.
    const release = buttons()[0];
    expect(release.textContent).toContain('Release');
    expect(release.disabled).toBe(true);
    expect(body.querySelector('[aria-labelledby="d-h"]')!.textContent).toContain('does not include: Release');
  });

  it('keeps access edits after a reload, and can reset them', async () => {
    const first = await open('/');
    first.access.update('editor1', (p) => ({ ...p, scope: ['Tawad'] }));
    TestBed.tick();
    TestBed.resetTestingModule();
    const second = await open('/');
    expect(second.access.person('editor1')!.scope).toEqual(['Tawad']);
    second.access.reset();
    expect(second.access.person('editor1')!.scope).toBe('lgu');
  });
});
