import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import { ReliefIntakeAssignmentModel } from '../../core/relief-intake-assignment-model';
import { ReliefIntakeAssignmentsPage } from './relief-intake-assignments';

const admin = (permissions = ['Grant', 'Revoke'], adminUsers = ['View']): Person => ({
  id: 'admin-person',
  name: 'Synthetic administrator',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs: ['admin-users'], items: { 'Admin users': adminUsers, Permissions: permissions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; target?: string } = {}) {
  const who = opts.who ?? admin(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefIntakeAssignmentModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  const change = vi.spyOn(ReliefIntakeAssignmentModel.prototype, 'change').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'access/admin-users/:personId/relief-intake-assignments', component: ReliefIntakeAssignmentsPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefIntakeAssignmentApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(
    '/access/admin-users/' + (opts.target ?? 'staff-target') + '/relief-intake-assignments',
    ReliefIntakeAssignmentsPage,
  );
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, change, current, render };
}

describe('ReliefIntakeAssignmentsPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('loads the routed staff account for an administrator with Grant or Revoke', async () => {
    const x = await setup();
    expect(x.init).toHaveBeenCalledWith('admin-person', 'staff-target');
    expect(x.render()).toContain('Relief review assignments');
  });

  it('keeps the controls closed without Admin users View, without Grant or Revoke, or while viewing as someone else', async () => {
    for (const opts of [{ who: admin(['Grant'], []) }, { who: admin([]) }, { viewingAs: 'other-person' }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Assignment controls unavailable');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
    const local = await setup({ mode: 'local' });
    expect(local.init).not.toHaveBeenCalled();
  });

  it('changes an assignment only after review, and only with the matching action', async () => {
    const x = await setup({ who: admin(['Grant']) });
    x.page.change(true);
    expect(x.change).not.toHaveBeenCalled();
    x.page.reviewed.set(true);
    x.page.change(true);
    expect(x.change).toHaveBeenCalledWith(true);
    x.page.change(false);
    expect(x.change).toHaveBeenCalledTimes(1);
    expect(x.page.may('Revoke')).toBe(false);
  });

  it('clears the review when the selection or the pending state changes', async () => {
    const x = await setup();
    x.render();
    x.page.reviewed.set(true);
    x.page.model.selected.set('program:sample' as never);
    x.render();
    expect(x.page.reviewed()).toBe(false);
  });

  it('sends an administrator with a pending change on another account to that account', async () => {
    const x = await setup();
    x.page.model.pending.set({ target_person_id: 'other-target' } as never);
    expect(x.page.pendingElsewhere()).toBe(true);
    expect(x.render()).toContain('Open the account with the pending change');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/access/admin-users/other-target/relief-intake-assignments"]'),
    ).not.toBeNull();
  });
});
