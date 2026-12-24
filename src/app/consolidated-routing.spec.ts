import { TestBed } from '@angular/core/testing';
import { UrlSegment } from '@angular/router';
import { routes } from './app.routes';
import { reliefNeedsMatcher } from './core/relief-needs-route';
import { AccessService, tabsFromSidebar } from './core/access';
import type { SidebarTab } from './core/access';
import { apiMode, authGuard, localMode, subGuard } from './core/guards';

describe('consolidated connected navigation boundaries', () => {
  const shell = routes.find((r) => r.path === '' && r.children)!;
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
