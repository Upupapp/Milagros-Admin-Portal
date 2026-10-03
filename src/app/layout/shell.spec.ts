import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';

async function open(url: string) {
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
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
    access.viewAs('mswdo2');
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
    access.viewAs('mswdo2');
    await go('/tulong/payouts');
    expect(router.url).toBe('/no-access');
    await go('/access/permissions');
    expect(router.url).toBe('/no-access');
    await go('/app-content/home-banners');
    expect(router.url).toBe('/no-access');
  });

  it('narrows rows to the person’s barangays and granted items', async () => {
    const { harness, access, go } = await open('/');
    access.viewAs('mswdo2');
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
    access.viewAs('viewer');
    await go('/dokyu/request-queue');
    harness.detectChanges();
    const body = harness.routeNativeElement!.ownerDocument.body;
    expect(body.querySelectorAll('main tbody tr').length).toBeGreaterThan(0);
    expect(body.querySelectorAll('main tbody button')).toHaveLength(0);
    expect(body.querySelector('.banner .btn')).toBeNull();
  });
});
