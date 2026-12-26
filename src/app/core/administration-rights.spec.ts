import { describe, expect, it } from 'vitest';
import { AccessService, Person, SidebarTab, apiHidden, can, canOpenSub, tabsFromSidebar } from './access';
import { menuSections } from './menu';
import { tabByKey } from './nav';
import { ROLES } from './roles';

/**
 * Who sees what under ADMINISTRATION, for every built-in role (26 Dec 2026). The server decides; its own list of roles
 * (Milagros-Backend, access/portal/roles.ts) has the same lines as core/roles.ts. A role, a page or an action changed there
 * has to be changed here too, so nobody gets more, or less, of this area by accident.
 */
type Rights = Record<string, string[]>;
type Area = 'access' | 'settings';

const LOOK = ['View'];
const GIVE = ['View', 'Grant', 'Revoke'];
const ALL_SETTINGS: Rights = { Barangays: LOOK, 'Status labels': LOOK, Branding: LOOK, 'Data retention': LOOK };

/** The built-in roles that open anything here. The other forty, the five barangay roles among them, open nothing. */
const TABLE: Record<string, Record<Area, Rights>> = {
  mayor: { access: { 'Admin users': LOOK, Roles: LOOK, 'Audit log': LOOK }, settings: ALL_SETTINGS },
  administrator: { access: { 'Admin users': GIVE, Roles: GIVE, Permissions: GIVE, 'Audit log': GIVE }, settings: ALL_SETTINGS },
  mpdc: { access: {}, settings: { Barangays: LOOK } },
  'mpdc-staff': { access: {}, settings: { Barangays: LOOK } },
  hrmo: { access: { 'Admin users': LOOK, Roles: LOOK, 'Audit log': LOOK }, settings: {} },
  dpo: { access: { 'Audit log': LOOK }, settings: { 'Data retention': ['View', 'Edit'] } },
  auditor: { access: {}, settings: ALL_SETTINGS },
};

const holder = (key: string): Person => {
  const r = ROLES.find((x) => x.key === key)!;
  return {
    id: key,
    name: r.title,
    role: r.title,
    superAdmin: false,
    scope: r.scope === 'lgu' ? 'lgu' : ['Tawad'],
    tabs: r.grant,
  } as Person;
};
const superAdmin = { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} } as Person;

/** The pages of one section that this person can open in the live portal, each with what they may do there. */
function rights(p: Person, area: Area): Rights {
  const tab = tabByKey(area)!;
  return Object.fromEntries(
    tab.subs
      .filter((s) => canOpenSub(p, area, s.slug) && !apiHidden(area, s.slug))
      .map((s) => [s.label, tab.actions.filter((a) => can(p, area, s.label, a))]),
  );
}

/** Administration in this person's side menu, from what the server would send them. */
function menu(p: Person): string[] {
  const sidebar = (['access', 'settings'] as const)
    .map((key): SidebarTab => {
      const tab = tabByKey(key)!;
      return {
        key,
        label: tab.label,
        cluster: tab.cluster,
        lgu_only: true,
        actions: [],
        subs: tab.subs.filter((s) => canOpenSub(p, key, s.slug)).map((s) => ({ label: s.label, slug: s.slug })),
        visible_barangays: null,
      };
    })
    .filter((t) => t.subs.length);
  const access = { mode: 'api', current: () => p, tabs: () => tabsFromSidebar(sidebar) };
  return menuSections(access as unknown as AccessService).flatMap((t) => t.links.map((l) => t.label + ' › ' + l.label));
}

describe('who sees what under Administration', () => {
  it('every built-in role opens these pages with these actions, and no role opens any other', () => {
    const seen = Object.fromEntries(
      ROLES.map((r) => [r.key, { access: rights(holder(r.key), 'access'), settings: rights(holder(r.key), 'settings') }] as const).filter(
        ([, x]) => Object.keys(x.access).length || Object.keys(x.settings).length,
      ),
    );
    expect(seen).toEqual(TABLE);
  });

  it('the Super Admin opens every page with every action', () => {
    expect(rights(superAdmin, 'access')).toEqual({ 'Admin users': GIVE, Roles: GIVE, Permissions: GIVE, 'Audit log': GIVE });
    const change = ['View', 'Edit'];
    expect(rights(superAdmin, 'settings')).toEqual({
      Barangays: change,
      'Status labels': change,
      Branding: change,
      'Data retention': change,
    });
  });

  it('only the Municipal Administrator can give or take away access, and no barangay role opens this area', () => {
    const gives = ROLES.filter((r) => ['Grant', 'Revoke'].some((a) => can(holder(r.key), 'access', 'Permissions', a)));
    expect(gives.map((r) => r.key)).toEqual(['administrator']);
    const barangay = ROLES.filter((r) => r.scope === 'barangay');
    expect(barangay.length).toBeGreaterThan(0);
    for (const r of barangay) expect(menu(holder(r.key)), r.key).toEqual([]);
  });

  it('the side menu shows the same pages; what one person can do opens from that person, so Permissions is no entry of its own', () => {
    const settings = ['Barangays', 'Status labels', 'Branding', 'Data retention'].map((x) => 'System settings › ' + x);
    const people = ['Admin users', 'Roles', 'Audit log'].map((x) => 'Access control › ' + x);
    expect(menu(superAdmin)).toEqual([...people, ...settings]);
    expect(Object.fromEntries(Object.keys(TABLE).map((key) => [key, menu(holder(key))]))).toEqual({
      mayor: [...people, ...settings],
      administrator: [...people, ...settings],
      mpdc: ['System settings › Barangays'],
      'mpdc-staff': ['System settings › Barangays'],
      hrmo: people,
      dpo: ['Access control › Audit log', 'System settings › Data retention'],
      auditor: settings,
    });
  });
});
