import { TestBed } from '@angular/core/testing';
import { RedirectCommand, provideRouter } from '@angular/router';
import { AccessService, SidebarTab, tabsFromSidebar } from './access';
import { TABS } from './nav';
import { subGuard } from './guards';

describe('normal registry API navigation isolation', () => {
  const sidebar = [{ key: 'sakuna', subs: [{ label: 'Evacuee monitoring', slug: 'evacuee-monitoring' }] }] as SidebarTab[];
  it('retains canonical navigation metadata without mutating the local catalog', () => {
    const before = JSON.stringify(TABS);
    expect(tabsFromSidebar(sidebar)[0].subs.some((s) => s.slug === 'evacuee-monitoring')).toBe(true);
    expect(JSON.stringify(TABS)).toBe(before);
    expect(TABS.find((t) => t.key === 'sakuna')!.subs.some((s) => s.slug === 'evacuee-monitoring')).toBe(true);
    // The merged catalog also supports explicitly local exercises. Catalog presence grants no authority.
    expect(tabsFromSidebar([])).toEqual([]);
  });
  for (const [mode, granted, expected] of [
    ['api', true, 'true'],
    ['api', false, '/no-access'],
    ['local', true, 'true'],
    ['local', false, '/no-access'],
  ] as const) {
    it(`requires the current grant in either configured mode: ${mode}/${granted}`, () => {
      const person = {
        superAdmin: false,
        tabs: { sakuna: { subs: granted ? ['evacuee-monitoring'] : ['evacuation-centres'], items: {} } },
      };
      TestBed.configureTestingModule({
        providers: [provideRouter([]), { provide: AccessService, useValue: { mode, current: () => person } }],
      });
      const result = TestBed.runInInjectionContext(() =>
        subGuard({ paramMap: new Map(), data: { tab: 'sakuna', sub: 'evacuee-monitoring' } } as never, {} as never),
      );
      expect(String(result instanceof RedirectCommand ? result.redirectTo : result)).toBe(expected);
    });
  }
});
