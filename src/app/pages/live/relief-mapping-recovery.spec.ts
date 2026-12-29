import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient } from '../../core/api-client';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefMappingRecoveryModel } from '../../core/relief-mapping-recovery';
import { ReliefMappingRecoveryPage } from './relief-mapping-recovery';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local' } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefMappingRecoveryModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/mapping-recovery', component: ReliefMappingRecoveryPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefIntakeApi, useValue: {} },
      { provide: ApiClient, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/mapping-recovery', ReliefMappingRecoveryPage);
  const el = () => harness.routeNativeElement as HTMLElement;
  const render = () => {
    harness.fixture.detectChanges();
    return el().textContent ?? '';
  };
  return { harness, page, init, render, el };
}
const result = (stage: string) => ({
  original: {
    recorded_at: '2026-11-09T02:00:00Z',
    operation_version: 3,
    mapping_version: 1,
    publication_revision: 2,
    client_uuid: '00000000-0000-4000-8000-000000000003',
  },
  current: {
    intake: { id: 'intake-5', stage, version: 4, family_label: 'Sample family (synthetic)', need: 'Sample need' },
    operation: { version: 4 },
  },
});

describe('ReliefMappingRecoveryPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('checks for an unconfirmed mapping of the actual staff member and says when there is none', async () => {
    const x = await setup();
    expect(x.init).toHaveBeenCalledWith('staff-person');
    expect(x.render()).toContain('No program choice is waiting to be checked in this browser.');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Sign in with your own relief staff account to check it.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('offers one check of a pending mapping, which reads and never resends', async () => {
    const x = await setup();
    const recover = vi.spyOn(x.page.model, 'recover').mockResolvedValue(undefined as never);
    x.page.model.pending.set({ uuid: '00000000-0000-4000-8000-000000000004' } as never);
    expect(x.render()).toContain('Your last program choice may not have saved');
    (x.el().querySelector('section button.btn') as HTMLButtonElement).click();
    expect(recover).toHaveBeenCalledOnce();
    x.page.model.storageError.set(true);
    x.render();
    expect((x.el().querySelector('section button.btn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a choice that never arrived says so and leads to the request, which may have moved on (30 Dec 2026)', async () => {
    const x = await setup();
    x.page.model.notSaved.set('intake-5');
    const t = x.render();
    expect(t).toContain('Your program choice was not saved');
    expect(t).not.toContain('Nothing to check');
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/needs/intake-5"]')!.textContent).toContain('Open the request');
  });

  it('goes back to the request, which opens at the step to do (relief plan 5.13: no versions or IDs on screen)', async () => {
    const x = await setup();
    x.page.model.result.set(result('under_review') as never);
    const t = x.render();
    expect(t).toContain('Your program choice was saved');
    expect(t).not.toContain('version');
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/needs/intake-5"]')).not.toBeNull();
  });

  it('refreshes access on request and shows a read failure', async () => {
    const x = await setup();
    x.init.mockClear();
    x.page.model.error.set('Synthetic read failure');
    const text = x.render();
    expect(text).toContain('Synthetic read failure');
    x.page.initialize();
    expect(x.init).toHaveBeenCalledWith('staff-person');
  });
});
