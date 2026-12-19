import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import { ReliefIntakeAssignmentModel } from '../../core/relief-intake-assignment-model';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { until } from '../../../testing/until';
import { ReliefIntakeAssignmentsPage } from './relief-intake-assignments';

const admin = (permissions = ['Grant', 'Revoke'], adminUsers = ['View']): Person => ({
  id: 'admin-person',
  name: 'Synthetic administrator',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs: ['admin-users'], items: { 'Admin users': adminUsers, Permissions: permissions } } },
});
/** An administrator who can also open Relief & logistics, so the relief rules can be read (relief-rules/service.ts `staff`). */
const reliefAdmin = (): Person => ({
  ...admin(),
  tabs: { ...admin().tabs, sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
});
const control = (keys: string[]) =>
  ({
    programs: keys.map((key) => ({ key, label: key, label_source: 'current_lookup' })),
    assignments: [],
    target: { label: 'Synthetic staff', active: true },
    capabilities: { grant: { allowed: true, reasons: [] }, revoke: { allowed: true, reasons: [] } },
    server_time: '2026-12-19T00:00:00Z',
  }) as never;
async function setup(
  opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; target?: string; operations?: unknown } = {},
) {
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
      ...(opts.operations ? [{ provide: ReliefOperationsApi, useValue: opts.operations }] : []),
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
    expect(x.render()).toContain('Relief reviews');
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

  it('offers only relief programs, and asks only about the programs this person may open (live test, 19 Dec 2026)', async () => {
    const asked: string[] = [];
    const operations = {
      programs: async () => ({
        items: [
          { program: { key: 'tulong_food', label: 'Food / Relief Assistance' }, can_open: { allowed: true } },
          { program: { key: 'tulong_pension', label: 'Social Pension' }, can_open: { allowed: true } },
          { program: { key: 'tulong_burial', label: 'Burial Assistance' }, can_open: { allowed: false } },
        ],
        next_cursor: null,
      }),
      rules: async (key: string) => {
        asked.push(key);
        return key === 'tulong_food'
          ? { head: { active: null, draft: { id: 'd' }, last_revocation: null }, options: {} }
          : { head: null, options: {} };
      },
    };
    const x = await setup({ operations, who: reliefAdmin() });
    x.page.model.control.set({
      programs: ['tulong_food', 'tulong_pension', 'tulong_burial', 'tulong_medical'].map((key) => ({
        key,
        label: key,
        label_source: 'current_lookup',
      })),
      assignments: [],
      target: { label: 'Synthetic staff', active: true },
      capabilities: { grant: { allowed: true, reason: null }, revoke: { allowed: true, reason: null } },
      server_time: '2026-12-19T00:00:00Z',
    } as never);
    await until(() => x.page.reliefPrograms().length > 0);
    expect(asked.sort()).toEqual(['tulong_food', 'tulong_pension']);
    expect(x.page.reliefPrograms().map((p) => p.key)).toEqual(['tulong_food']);
    x.render();
    expect([...(x.harness.routeNativeElement as HTMLElement).querySelectorAll('option')].map((o) => o.textContent!.trim())).toEqual([
      'Choose what they review',
      'Every relief request, new ones included',
      'Only tulong_food',
    ]);
    expect(x.page.programsWhy()).toBe('');
  });

  it("says why only every relief request is offered to someone who can't open Relief & logistics (live test, 19 Dec 2026)", async () => {
    const programs = vi.fn();
    const x = await setup({ operations: { programs, rules: vi.fn() } });
    x.page.model.control.set(control(['tulong_food', 'tulong_pension']));
    await until(
      () => !!x.page.programsWhy(),
      () => x.render(),
    );
    // The relief rules are not asked for: the server refuses them without Relief & logistics.
    expect(programs).not.toHaveBeenCalled();
    const text = x.render();
    expect(text).toContain("Your account can't open Relief & logistics, so it can't see which programs give relief.");
    expect([...(x.harness.routeNativeElement as HTMLElement).querySelectorAll('option')].map((o) => o.textContent!.trim())).toEqual([
      'Choose what they review',
      'Every relief request, new ones included',
    ]);
  });

  it('says so too when the relief rules are refused', async () => {
    const operations = { programs: vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'denied')), rules: vi.fn() };
    const x = await setup({ operations, who: reliefAdmin() });
    x.page.model.control.set(control(['tulong_food']));
    await until(
      () => !!x.page.programsWhy(),
      () => x.render(),
    );
    expect(x.render()).toContain("Your account can't open Relief & logistics");
    expect(operations.rules).not.toHaveBeenCalled();
  });
});
