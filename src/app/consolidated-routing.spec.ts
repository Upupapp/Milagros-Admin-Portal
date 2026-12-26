import { TestBed } from '@angular/core/testing';
import { UrlSegment } from '@angular/router';
import { routes } from './app.routes';
import { reliefNeedsMatcher } from './core/relief-needs-route';
import { AccessService, tabsFromSidebar } from './core/access';
import type { SidebarTab } from './core/access';
import { apiMode, authGuard, localMode, subGuard } from './core/guards';
import { leaveTyped } from './core/typed-work';

describe('consolidated connected navigation boundaries', () => {
  const shell = routes.find((r) => r.path === '' && r.children)!;
  const asks = (r: (typeof routes)[number] | undefined, name: string) => {
    expect(r, `Missing page ${name}`).toBeDefined();
    expect(r!.canDeactivate, `Leaving ${name} asks nothing`).toContain(leaveTyped);
  };
  it('keeps each accepted module connected before its historical sample route', () => {
    expect(shell.canActivate).toContain(authGuard);
    for (const path of [
      'residents/household-vulnerability',
      'sakuna/barangay-preparedness',
      'sakuna/command-and-response',
      'sakuna/advisories-and-alerts',
      'sakuna/centre-profiles',
      'sakuna/evacuee-monitoring',
      'sakuna/evacuee-monitoring/checkin',
      'sakuna/evacuee-monitoring/:id/arrival',
      'sakuna/evacuee-monitoring/checkout/:id',
      'sakuna/evacuee-monitoring/transfer/:id',
      'sakuna/evacuee-monitoring/receiving',
      'sakuna/damage-and-needs',
      'sakuna/reports-and-executive',
      'sakuna/coordination-directory',
      'access/permissions',
    ]) {
      const first = shell.children!.find((r) => r.path === path);
      expect(first, `Missing connected entry ${path}`).toBeDefined();
      expect(first!.canMatch, `Sample route shadows connected entry ${path}`).toContain(apiMode);
      expect(first!.canActivate, `Missing current access check ${path}`).toContain(subGuard);
    }
  });
  it('Redesign A: one connected route serves a relief request and each of its steps', () => {
    const route = shell.children!.find((r) => r.matcher === reliefNeedsMatcher);
    expect(route, 'Missing connected relief request route').toBeDefined();
    expect(route!.canMatch).toContain(apiMode);
    expect(route!.canActivate).toContain(subGuard);
    const seg = (...p: string[]) => p.map((path) => new UrlSegment(path, {}));
    const at = (...p: string[]) => reliefNeedsMatcher(seg('sakuna', 'relief-and-logistics', 'needs', ...p));
    expect(at()?.posParams).toBeUndefined();
    expect(at('i1')?.posParams?.['id'].path).toBe('i1');
    for (const step of ['request', 'assessment', 'coverage', 'decision', 'physical'])
      expect(at('i1', step)?.posParams?.['step'].path).toBe(step);
    // Matrix G: an unknown step still opens the request's page, which says the step is not here and leads back.
    expect(at('i1', 'other')?.posParams?.['step'].path).toBe('other');
    expect(at('i1', 'physical', 'more')).toBeNull();
    expect(reliefNeedsMatcher(seg('sakuna', 'relief-and-logistics', 'inventory'))).toBeNull();
  });
  it('every Sakuna form that someone types on asks before it is left (live run L2.18, 25 Dec 2026)', () => {
    for (const path of [
      'sakuna/advisories-and-alerts/compose',
      'sakuna/advisories-and-alerts/compose/:id',
      'sakuna/advisories-and-alerts/review/:id',
      'sakuna/advisories-and-alerts/coverage/:id',
      'sakuna/advisories-and-alerts/audiences',
      'sakuna/relief-and-logistics/operations/:id',
      'sakuna/relief-and-logistics/stock-move',
      'sakuna/relief-and-logistics/stock-adjust',
      'sakuna/relief-and-logistics/batch-create',
      'sakuna/relief-and-logistics/stock-receive',
      'sakuna/relief-and-logistics/items',
      'sakuna/relief-and-logistics/warehouses',
      'sakuna/relief-and-logistics/operations',
      'sakuna/relief-and-logistics/program-rules/:programKey',
      'sakuna/damage-and-needs',
      'sakuna/damage-and-needs/capture',
      'sakuna/damage-and-needs/review/:id',
      'sakuna/reports-and-executive/library',
      'sakuna/evacuee-monitoring/checkin',
      'sakuna/evacuee-monitoring/:id/arrival',
      'sakuna/evacuee-monitoring/transfer/:id',
      'sakuna/evacuee-monitoring/family/:id',
      'sakuna/evacuee-monitoring/preparation/:id',
      'residents/household-vulnerability/registry',
      'residents/household-vulnerability/edit/:id',
    ])
      asks(
        shell.children!.find((r) => r.path === path && !r.canMatch?.includes(localMode)),
        path,
      );
    asks(
      shell.children!.find((r) => r.matcher === reliefNeedsMatcher),
      'a relief request',
    );
  });
  it('every Administration form that someone types on asks before it is left; a page that asks nothing only shows (B5, 26 Dec 2026)', () => {
    for (const path of [
      'access/admin-users',
      'access/admin-users/create',
      'access/admin-users/:personId/relief-intake-assignments',
      'access/roles',
      'access/roles/new',
      'access/permissions',
      'access/permissions/office-access',
      'access/permissions/operational',
      'settings/data-retention',
    ])
      asks(
        shell.children!.find((r) => r.path === path && !r.canMatch?.includes(localMode)),
        path,
      );
    // A new page of this area belongs in one of the two lists.
    const onlyShows = [
      'access/audit-log',
      'access/audit-log/history',
      'access/audit-log/operational',
      'settings/barangays',
      'settings/status-labels',
      'settings/branding',
    ];
    const asksNothing = shell.children!.filter(
      (r) => /^(access|settings)\//.test(r.path ?? '') && r.canMatch?.includes(apiMode) && !r.canDeactivate?.includes(leaveTyped),
    );
    expect(asksNothing.map((r) => r.path).filter((path) => !onlyShows.includes(path!))).toEqual([]);
  });
  it('refuses historical prototype entry points in API mode', () => {
    TestBed.configureTestingModule({ providers: [{ provide: AccessService, useValue: { mode: 'api' } }] });
    const prototypes = routes.filter((r) => r.path?.startsWith('prototype/'));
    expect(prototypes.length).toBeGreaterThan(0);
    for (const route of prototypes) {
      expect(route.canMatch).toContain(localMode);
      expect(TestBed.runInInjectionContext(() => localMode(route, [], {} as Parameters<typeof localMode>[2]))).toBe(false);
    }
  });
  it('shows canonical coordination navigation only when actually supplied by the server', () => {
    const side = (subs: SidebarTab['subs']): SidebarTab => ({
      key: 'sakuna',
      label: 'Sakuna',
      cluster: 'Services',
      lgu_only: false,
      actions: ['View'],
      subs,
      visible_barangays: null,
    });
    const granted = tabsFromSidebar([
      side([
        { slug: 'coordination-directory', label: 'Coordination directory' },
        { slug: 'unknown-role-shortcut', label: 'Unrecognized' },
      ]),
    ]);
    expect(granted[0].subs.some((s) => s.slug === 'coordination-directory')).toBe(true);
    expect(granted[0].subs.some((s) => s.slug === 'unknown-role-shortcut')).toBe(false);
    expect(
      tabsFromSidebar([side([{ slug: 'hotlines', label: 'Hotlines' }])])[0].subs.some((s) => s.slug === 'coordination-directory'),
    ).toBe(false);
  });
});
