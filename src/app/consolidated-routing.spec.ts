import { TestBed } from '@angular/core/testing';
import { routes } from './app.routes';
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
      'sakuna/relief-and-logistics/needs/:id/physical',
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
