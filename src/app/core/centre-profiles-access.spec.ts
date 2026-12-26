import { TestBed } from '@angular/core/testing';
import { RedirectCommand, provideRouter } from '@angular/router';
import { AccessService, SidebarTab, tabsFromSidebar } from './access';
import { TABS } from './nav';
import { homeRedirect, subGuard } from './guards';
describe('S05 canonical API navigation', () => {
  const sidebar = [{ key: 'sakuna', subs: [{ label: 'Centre profiles', slug: 'centre-profiles' }] }] as SidebarTab[];
  it('exposes the supported canonical server sub without mutating historical local grants/navigation', () => {
    const before = JSON.stringify(TABS),
      tabs = tabsFromSidebar(sidebar);
    expect(tabs[0].subs.some((s) => s.slug === 'centre-profiles')).toBe(true);
    expect(JSON.stringify(TABS)).toBe(before);
    expect(
      tabsFromSidebar([{ key: 'sakuna', subs: [{ label: 'Hotlines', slug: 'hotlines' }] }] as SidebarTab[])[0].subs.some(
        (s) => s.slug === 'centre-profiles',
      ),
    ).toBe(false);
  });
  it('routes centre-only staff to their actual authorized API entry', () => {
    const person = { superAdmin: false, tabs: { sakuna: { subs: ['centre-profiles'], items: { 'Centre profiles': ['View'] } } } };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { mode: 'api', current: () => person, tabs: () => tabsFromSidebar(sidebar) } },
      ],
    });
    const result = TestBed.runInInjectionContext(() => homeRedirect({} as never, {} as never));
    expect(String(result)).toBe('/sakuna/centre-profiles');
  });
  it('does not open the new sub with only historical evacuation-centre permission', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: { mode: 'api', current: () => ({ superAdmin: false, tabs: { sakuna: { subs: ['evacuation-centres'], items: {} } } }) },
        },
      ],
    });
    const result = TestBed.runInInjectionContext(() =>
      subGuard({ paramMap: new Map(), data: { tab: 'sakuna', sub: 'centre-profiles' } } as never, {} as never),
    );
    // No access is told which page was refused, so the guard sends more than the address (26 Dec 2026).
    expect(String((result as RedirectCommand).redirectTo)).toBe('/no-access');
  });
});
