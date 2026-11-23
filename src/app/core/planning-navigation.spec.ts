import { canOpenSub, Person, SidebarTab, tabsFromSidebar } from './access';
describe('server-provided planning navigation', () => {
  const sidebar = (slug: string): SidebarTab[] => [
    {
      key: 'sakuna',
      label: 'Sakuna',
      cluster: 'Services',
      lgu_only: false,
      actions: ['View'],
      visible_barangays: null,
      subs: [{ label: 'Evacuation planning', slug }],
    },
  ];
  it('exposes the exact server-provided planning link so the working route is discoverable', () => {
    expect(tabsFromSidebar(sidebar('evacuation-planning')).find((t) => t.key === 'sakuna')?.subs).toContainEqual({
      label: 'Evacuation planning',
      slug: 'evacuation-planning',
    });
  });
  it('does not manufacture a planning menu entry when server omits it', () => {
    expect(
      tabsFromSidebar(sidebar('evacuation-centres'))
        .flatMap((t) => t.subs)
        .some((s) => s.slug === 'evacuation-planning'),
    ).toBe(false);
  });
  it('does not accept arbitrary unknown server slugs as portal routes', () => {
    expect(
      tabsFromSidebar(sidebar('unknown-operation'))
        .flatMap((t) => t.subs)
        .some((s) => s.slug === 'unknown-operation'),
    ).toBe(false);
  });
  it('display metadata cannot grant a person the planning submenu', () => {
    const p: Person = {
      id: 'staff',
      name: 'Synthetic staff',
      role: 'Staff',
      superAdmin: false,
      scope: 'lgu',
      tabs: { sakuna: { subs: [], items: {} } },
    };
    expect(canOpenSub(p, 'sakuna', 'evacuation-planning')).toBe(false);
  });
});
