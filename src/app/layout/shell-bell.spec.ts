import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { PageData } from '../core/page-data';
import { fakeBackend } from '../../testing/fake-api';

describe('work queue bell data boundary', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  it('uses a truthful uncounted label in API mode, never the sample queue', async () => {
    const api = fakeBackend();
    try {
      TestBed.configureTestingModule({
        providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
      });
      const access = TestBed.inject(AccessService);
      await access.signInWithPassword('mswdo2@milagros-admin.test', 'demo');
      const sampleQueue = vi.spyOn(TestBed.inject(PageData), 'workQueue');
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/dashboard/my-work-queue');
      harness.detectChanges();
      const bell = harness.routeNativeElement!.ownerDocument.body.querySelector('header.top .bell')!;
      expect(bell.getAttribute('aria-label')).toMatch(/^(Notifications|\d+ new notifications)$/);
      expect(bell.getAttribute('title')).toMatch(/^(Notifications|\d+ new)$/);
      expect(bell.tagName).toBe('BUTTON');
      expect(sampleQueue).not.toHaveBeenCalled();
    } finally {
      api.restore();
    }
  });
  it('retains the existing explicit local-mode sample count', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('mswdo2');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dashboard/my-work-queue');
    harness.detectChanges();
    const bell = harness.routeNativeElement!.ownerDocument.body.querySelector('header.top .bell')!;
    expect(bell.getAttribute('aria-label')).toMatch(/^\d+ new notifications$/);
    expect(bell.getAttribute('title')).toMatch(/^\d+ new$/);
  });
});
