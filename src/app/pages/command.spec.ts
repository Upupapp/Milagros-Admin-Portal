import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { CommandReviewStore } from '../core/command-review';
import { until } from '../../testing/until';
import { CommandPage } from './command';

describe('command form evidence rendering', () => {
  it('clears domain and rendered handoff confirmation when checking and editing occur in one render batch', async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('sa');
    await harness.navigateByUrl('/sakuna/command-and-response/closure/INC-EX-003');
    harness.detectChanges();
    await harness.fixture.whenStable();
    const root = harness.routeNativeElement!.ownerDocument.body;
    const confirmed = root.querySelector<HTMLInputElement>('input[name="handoff-confirmed"]')!;
    const destination = root.querySelector<HTMLInputElement>('input[name="closure-destination"]')!;
    confirmed.click();
    destination.value = 'Changed exercise destination';
    destination.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
    harness.detectChanges();
    const page = harness.fixture.debugElement.query(By.directive(CommandPage)).componentInstance as CommandPage;
    expect(page.draft()!.closure.handoffConfirmed).toBe(false);
    expect(confirmed.checked).toBe(false);
    destination.value = '';
    destination.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(confirmed.checked).toBe(false);
  });
});

describe('archived evidence images open in a pop-up, not a new tab (tester, 14 Dec 2026)', () => {
  it('opens an archived image in the pop-up on the page; a video stays a link', async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('sa');
    const items = [
      { name: 'archived.png', type: 'image/png', size: 2048, url: 'blob:http://localhost/archived' },
      { name: 'archived.mp4', type: 'video/mp4', size: 4096, url: 'blob:http://localhost/archived-video' },
    ];
    TestBed.inject(CommandReviewStore).incidents.update((list) =>
      list.map((i) =>
        i.id === 'INC-EX-003'
          ? {
              ...i,
              evidenceArchive: [
                { at: '2026-12-14T08:00:00.000Z', reason: 'Superseded closure-proposal evidence retained read-only', items },
              ],
            }
          : i,
      ),
    );
    await harness.navigateByUrl('/sakuna/command-and-response/closure/INC-EX-003');
    harness.detectChanges();
    await harness.fixture.whenStable();
    const root = harness.routeNativeElement!.ownerDocument.body;
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]')).map((a) => a.textContent);
    expect(links).toContain('Review archived archived.mp4');
    expect(links).not.toContain('Review archived archived.png');
    Array.from(root.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Review archived archived.png'))!
      .click();
    await until(
      () => !!root.querySelector('[role="dialog"] img'),
      () => harness.detectChanges(),
    );
    expect(root.querySelector('[role="dialog"] img')!.getAttribute('src')).toBe('blob:http://localhost/archived');
    expect(root.querySelector('[role="dialog"] h2')!.textContent).toBe('archived.png');
    root.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click();
    await until(
      () => !root.querySelector('[role="dialog"]'),
      () => harness.detectChanges(),
    );
    document.documentElement.style.overflow = '';
  });
});
