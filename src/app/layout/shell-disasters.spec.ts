import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { fakeBackend } from '../../testing/fake-api';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { Clock } from '../core/clock';
import { PinnedDisasters } from '../core/disasters-api';
import { Shell } from './shell';

@Component({ template: 'page' })
class AnyPage {}

const sample = (id: string, name: string) => ({ disaster: { id, name, state: 'active', started_on: '2026-12-20' } });

describe('the open disasters in the side menu', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('show the one a colleague starts while the portal stays open, without a reload (desk check O3)', async () => {
    const open = [sample('d1', 'Sample typhoon')];
    api.on((c) => (c.method === 'GET' && c.path === '/staff/disasters' ? { status: 200, body: { items: open } } : undefined));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', component: Shell, children: [{ path: '**', component: AnyPage }] }]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
      ],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/disasters');
    const sees = (name: string) =>
      until(
        () => Array.from(harness.routeNativeElement!.querySelectorAll('li.pin')).some((p) => p.textContent!.includes(name)),
        () => harness.detectChanges(),
      );
    await sees('Sample typhoon');
    open.push(sample('d2', 'Sample flood'));
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + PinnedDisasters.FRESH_MS);
    TestBed.inject(Clock).tick();
    await sees('Sample flood');
  });
});
