import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';

async function start(as = 'sa') {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  access.signIn(as);
  await harness.navigateByUrl('/dashboard/overview');
  harness.detectChanges();
  const body = harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body.querySelectorAll<T>('main ' + sel));
  const click = (el: Element) => {
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  return {
    harness,
    q,
    click,
    access,
    router: TestBed.inject(Router),
    go: async (u: string) => {
      await harness.navigateByUrl(u);
      harness.detectChanges();
    },
  };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('the dashboard: nothing is a dead end', () => {
  it('links every key figure to the page behind it', async () => {
    const { q } = await start();
    expect(q('.kpi a').map((a) => a.getAttribute('href'))).toEqual([
      '/residents/resident-registry',
      '/residents/verification-queue',
      '/dokyu/request-queue',
      '/tulong/applications',
      '/dokyu/release-and-pickup',
      '/sakuna/incident-reports',
    ]);
  });

  it('links each waiting record to that record, and the list to the full queue', async () => {
    const { q } = await start();
    const recs = q('a.rec');
    expect(recs).toHaveLength(5);
    // Each goes straight to the record's own page: a request, a resident, or an incident.
    expect(
      recs.every((a) => /^\/(requests\/(dokyu|tulong)\/|residents\/resident\/|sakuna\/incident-reports\/)/.test(a.getAttribute('href')!)),
    ).toBe(true);
    expect(q('a.more')[0].getAttribute('href')).toBe('/dashboard/my-work-queue');
  });

  it('links each pipeline stage to the queue filtered to that status', async () => {
    const { q, go } = await start();
    const stage = q('a.stage').find((a) => text(a).startsWith('Under Verification'))!;
    expect(stage.getAttribute('href')).toBe('/dokyu/request-queue?status=Under%20Verification');
    await go(stage.getAttribute('href')!);
    expect(text(q('.filter.on')[0])).toBe('Under Verification');
    expect(q('tbody tr').every((r) => text(r).includes('Under Verification'))).toBe(true);
  });

  it('keeps barangays in their own view, and choosing one filters the summary', async () => {
    const { q, click, access } = await start();
    expect(q('.brgy')).toHaveLength(0); // not on the summary
    click(q('.views button')[1]);
    expect(q('.brgy')).toHaveLength(27);
    click(q('.brgy').find((b) => text(b).startsWith('Tawad'))!);
    expect(access.scopeFilter()).toBe('Tawad');
    expect(text(q('.hero h1')[0])).toBe('Barangay Tawad');
    expect(q('.brgy')).toHaveLength(0); // back on the summary
  });

  it('gives a person without a page no link to it', async () => {
    const { q, access, go } = await start('sa');
    access.update('mswdo2', (p) => ({ ...p, tabs: { ...p.tabs, dashboard: { subs: ['overview'], items: { Overview: ['View'] } } } }));
    access.signIn('mswdo2');
    await go('/dashboard/overview');
    const hrefs = q('.kpi a').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/tulong/applications');
    expect(hrefs).not.toContain('/sakuna/incident-reports');
    expect(q('a.more')).toHaveLength(0);
  });
});
