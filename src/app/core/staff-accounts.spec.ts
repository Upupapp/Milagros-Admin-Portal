import { DOMAINS, type Holding } from './office-access-api';
import {
  accessChange,
  accountChanges,
  accountHas,
  changeWords,
  changedRole,
  differenceText,
  initials,
  noRole,
  nothingChanges,
  officeSum,
  opensRelief,
  opensText,
  pagesOf,
  roleName,
  roleToPutBack,
  sameScope,
  scopeShort,
  sectionText,
  undidTheOneBefore,
  withoutRefused,
  type SectionOffices,
  type StaffAccount,
  type StaffRole,
  type Tabs,
} from './staff-accounts';

const HOTLINES: Tabs = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } } };
const person = (more: Partial<StaffAccount> = {}): StaffAccount => ({
  id: 'u-1',
  person_id: 'p-1',
  name: 'MSWDO Staff 2',
  email: 'mswdo2@milagros-admin.test',
  role: 'MSWDO staff',
  role_key: 'mswdo-staff',
  super_admin: false,
  scope: ['Tawad'],
  tab_count: 1,
  disabled_at: null,
  version: 1,
  person: { tabs: HOTLINES },
  ...more,
});
const role = (more: Partial<StaffRole> = {}): StaffRole => ({
  key: 'mswdo-staff',
  title: 'MSWDO staff',
  scope: 'barangay',
  office: 'MSWDO',
  grant: HOTLINES,
  ...more,
});

describe('a staff account in words (core/staff-accounts.ts)', () => {
  it('calls a role what Roles calls it today, and says when nobody has a role yet', () => {
    expect(roleName(person(), role({ title: 'Social worker' }))).toBe('Social worker');
    expect(roleName(person(), null)).toBe('MSWDO staff');
    // A new account made without a role is stored under the title "Custom".
    const none = person({ role: 'Custom', role_key: null });
    expect(noRole(none)).toBe(true);
    expect(roleName(none, null)).toBe('No role yet');
    // A title that isn't in Roles any more is still their role.
    const gone = person({ role: 'Support Staff, Tawad', role_key: null });
    expect(noRole(gone)).toBe(false);
    expect(roleName(gone, null)).toBe('Support Staff, Tawad');
    expect(noRole(person({ role: '', role_key: null, super_admin: true }))).toBe(false);
  });

  it('writes the badge from letters of any alphabet', () => {
    expect(initials('MSWDO Staff 2')).toBe('MS');
    expect(initials('Ñora Élise')).toBe('ÑÉ');
    expect(initials('2 3')).toBe('·');
  });

  it('shortens barangays and compares them whatever their order', () => {
    expect(scopeShort('lgu')).toBe('Whole LGU');
    expect(scopeShort([])).toBe('No barangay yet');
    expect(scopeShort(['Tawad', 'Bacolod'])).toBe('Tawad and Bacolod');
    expect(scopeShort(['Tawad', 'Bacolod', 'Bara', 'Calasuche'])).toBe('Tawad, Bacolod and 2 more');
    expect(sameScope(['Tawad', 'Bacolod'], ['Bacolod', 'Tawad'])).toBe(true);
    expect(sameScope(['Tawad'], 'lgu')).toBe(false);
    expect(sameScope('lgu', 'lgu')).toBe(true);
  });

  it('finds a person by every word typed, in the name, the email or the role', () => {
    const u = person({ name: 'José Ramos' });
    expect(accountHas(u, 'MSWDO staff', 'jose')).toBe(true);
    expect(accountHas(u, 'MSWDO staff', 'ramos mswdo')).toBe(true);
    expect(accountHas(u, 'MSWDO staff', 'mswdo2@')).toBe(true);
    expect(accountHas(u, 'MSWDO staff', 'ramos treasurer')).toBe(false);
    expect(accountHas(person({ email: null }), 'MSWDO staff', '')).toBe(true);
  });

  it("lists the pages by the side menu's names and order, without ticks that open nothing", () => {
    const tabs: Tabs = {
      // Kept in the order they were ticked, as the server does.
      tulong: { subs: ['applications', 'payouts'], items: { 'Medical AICS': ['View'] } },
      dashboard: { subs: ['overview'], items: {} },
      dokyu: { subs: ['services-catalogue', 'fees'], items: {} },
      settings: { subs: [], items: {} },
    };
    expect(pagesOf(tabs).map((s) => s.label)).toEqual(['Dashboard', 'Dokyu', 'Tulong']);
    // Payouts has no page in the portal, and Fees stands on the Services page for someone who opens that.
    expect(pagesOf(tabs).find((s) => s.key === 'tulong')!.pages).toEqual(['Applications']);
    expect(pagesOf(tabs).find((s) => s.key === 'dokyu')!.pages).toEqual(['Services']);
    expect(opensText(person({ person: { tabs } }))).toBe('Dashboard, Dokyu and Tulong');
    expect(opensText(person({ person: { tabs: {} } }))).toBe('');
    expect(opensText(person({ super_admin: true }))).toBe('Everything');
    const five: Tabs = { ...tabs, support: { subs: ['help-and-faq'], items: {} }, payments: { subs: ['transactions'], items: {} } };
    expect(opensText(person({ person: { tabs: five } }))).toBe('Dashboard, Dokyu and 3 more');
  });

  it('knows who can open Relief & logistics, which relief reviews need first', () => {
    const relief = (actions: string[]) =>
      person({ person: { tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } } } });
    expect(opensRelief(relief(['View']))).toBe(true);
    // Something to do there without the right to look at it opens nothing.
    expect(opensRelief(relief(['Approve relief']))).toBe(false);
    expect(opensRelief(person({ person: { tabs: HOTLINES } }))).toBe(false);
    expect(opensRelief(person({ super_admin: true, person: null }))).toBe(true);
  });

  it('says what a change gives, takes and leaves: sections, pages, programs and what they can do', () => {
    const before: Tabs = {
      tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Process'], 'Solo Parent': ['View'] } },
      payments: { subs: ['transactions'], items: { Transactions: ['View'] } },
      support: { subs: ['help-and-faq'], items: { 'Help & FAQ': ['View'] } },
    };
    const after: Tabs = {
      tulong: { subs: ['applications', 'programs'], items: { 'Medical AICS': ['View'] } },
      support: { subs: ['help-and-faq'], items: { 'Help & FAQ': ['View'] } },
      balita: { subs: ['events'], items: { Events: ['View'] } },
    };
    const c = accessChange(before, after);
    expect(c.gets.map((s) => sectionText(s))).toEqual(['Tulong: Programs', 'Balita & Events']);
    expect(c.loses.map((s) => sectionText(s))).toEqual(['Tulong: Solo Parent Cash Assistance', 'Payments']);
    expect(c.inside).toEqual(['Tulong']);
    expect(c.stays).toEqual(['Support']);
    expect(nothingChanges(c)).toBe(false);
    expect(nothingChanges(accessChange(before, structuredClone(before)))).toBe(true);
  });

  it('does not count a tick without a page as a difference', () => {
    const more: Tabs = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'], 'Damage & needs': ['View'] } } };
    expect(nothingChanges(accessChange(HOTLINES, more))).toBe(true);
    const payouts: Tabs = { tulong: { subs: ['applications', 'payouts'], items: {} } };
    expect(nothingChanges(accessChange({ tulong: { subs: ['applications'], items: {} } }, payouts))).toBe(true);
  });

  it('puts a person against their role in one line', () => {
    const grant: Tabs = { ...HOTLINES, payments: { subs: ['transactions'], items: {} } };
    const have: Tabs = {
      sakuna: { subs: ['hotlines'], items: { Hotlines: ['View', 'Edit'] } },
      balita: { subs: ['events'], items: { Events: ['View'] } },
    };
    expect(differenceText(accessChange(grant, have))).toBe('also Balita & Events, without Payments, other actions in Sakuna');
    expect(differenceText(accessChange(grant, structuredClone(grant)))).toBe('');
  });

  describe('offices', () => {
    const office = (id: string, name: string) => ({ id, name });
    const MSWDO = office('o1', 'MSWDO'),
      MDRRMO = office('o2', 'MDRRMO');
    const list = (key: string, ids: string[]): SectionOffices => ({
      d: DOMAINS.find((d) => d.key === key)!,
      offices: [MSWDO, MDRRMO],
      holdings: new Map<string, Holding>(
        ids.length ? [['p-1', { person_id: 'p-1', office_ids: ids, extra: [], version: 1, at: null }]] : [],
      ),
    });
    const both: Tabs = {
      sakuna: {
        subs: ['damage-and-needs', 'reports-and-executive'],
        items: { 'Damage & needs': ['View'], 'Reports & executive': ['View'] },
      },
    };
    const u = person({ person: { tabs: both } });

    it('names them with their sections, and the sections where a list is empty', () => {
      const s = officeSum(u, [list('damage', ['o1']), list('report', []), list('alert', ['o2'])], role());
      expect(s.held).toEqual([{ name: 'MSWDO', sections: ['Damage & needs'] }]);
      expect(s.needs.map((d) => d.label)).toEqual(['Reports']);
      // An office where they can't open the section is not one they work with.
      expect(s.waiting).toEqual(['Advisories & alerts']);
      expect(s.asRole).toBe(false);
    });

    it("knows the role's own offices from chosen ones, and every office at once", () => {
      expect(officeSum(u, [list('damage', ['o1']), list('report', ['o1'])], role()).asRole).toBe(true);
      expect(officeSum(u, [list('damage', ['o2']), list('report', ['o1'])], role()).asRole).toBe(false);
      expect(officeSum(u, [list('damage', ['o1'])], null).asRole).toBeNull();
      expect(officeSum(u, [list('damage', ['o1', 'o2'])], role()).every).toEqual(['Damage & needs']);
    });

    it('leaves out a section where the role gives no office on purpose, and works for an account that is off', () => {
      const none = role({ offices: { report: { mode: 'none', office_ids: [] } } });
      const s = officeSum(u, [list('report', [])], none);
      expect(s.needs).toEqual([]);
      expect(s.byRole).toEqual(['Reports']);
      const off = officeSum({ ...u, disabled_at: '2026-12-20T00:00:00Z' }, [list('damage', ['o1'])], role());
      expect(off.held.map((h) => h.name)).toEqual(['MSWDO']);
    });
  });

  it('sees that other pages were given even when their number stays the same', () => {
    const other: Tabs = { payments: { subs: ['transactions'], items: {} } };
    expect(accountChanges(person(), person({ person: { tabs: other } }))).toEqual(['pages']);
    expect(accountChanges(person(), person({ scope: ['Tawad'], version: 9 }))).toEqual([]);
    const parts = accountChanges(person(), person({ role_key: 'x', role: 'X', scope: 'lgu', disabled_at: '2026-12-20T00:00:00Z' }));
    expect(changeWords(parts)).toBe('the role, the barangays and whether the account is on');
  });

  describe('Put back', () => {
    it('leaves out only what the server refuses, so the rest can be given back', () => {
      const had = {
        tulong: { subs: ['applications', 'old-page'], items: { 'Food AICS': ['View', 'Approve'], 'Typhoon Relief': ['View'] } },
        dokyu: { subs: ['request-queue'], items: {} },
      };
      expect(withoutRefused(had, { tab: 'tulong', item: 'Typhoon Relief' })).toEqual({
        ...had,
        tulong: { subs: ['applications', 'old-page'], items: { 'Food AICS': ['View', 'Approve'] } },
      });
      expect(withoutRefused(had, { tab: 'tulong', item: 'Food AICS', action: 'Approve' })!['tulong'].items['Food AICS']).toEqual(['View']);
      expect(withoutRefused(had, { tab: 'tulong', sub: 'old-page' })!['tulong'].subs).toEqual(['applications']);
      expect(Object.keys(withoutRefused(had, { tab: 'dokyu' })!)).toEqual(['tulong']);
      // Nothing to leave out: the save isn't sent again for nothing.
      expect(withoutRefused(had, { tab: 'tulong', item: 'Medical AICS' })).toBeNull();
      expect(withoutRefused(had, { tab: 'sakuna' })).toBeNull();
      expect(withoutRefused(had, undefined)).toBeNull();
    });

    const clerk = person({ role: 'Desk clerk', role_key: 'desk-clerk' });
    const old = { roleKey: 'mswdo-staff', role: 'MSWDO staff', scope: ['Tawad'], tabs: HOTLINES };
    const now = { roleKey: 'desk-clerk', role: 'Desk clerk', scope: ['Tawad'], tabs: {} };

    it('offers the role before the last change, not the entry that gave the same role again', () => {
      const log = [
        { at: '2026-12-19T08:05:00Z', before: now, after: now },
        { at: '2026-12-19T08:00:00Z', before: old, after: now },
      ];
      expect(changedRole(log[0])).toBe(false);
      expect(roleToPutBack(log, clerk)).toEqual({
        at: '2026-12-19T08:00:00Z',
        key: 'mswdo-staff',
        title: 'MSWDO staff',
        scope: ['Tawad'],
        tabs: HOTLINES,
      });
    });

    it('offers nothing for an account that had neither a role nor a page before, and nothing once the role is another', () => {
      const first = [{ at: '2026-12-19T08:00:00Z', before: { role: 'Custom', roleKey: null, scope: [], tabs: {} }, after: now }];
      expect(roleToPutBack(first, clerk)).toBeNull();
      // With pages of their own and no role, those pages can be given back.
      const own = [{ ...first[0], before: { ...first[0].before, tabs: HOTLINES } }];
      expect(roleToPutBack(own, clerk)?.key).toBeNull();
      expect(roleToPutBack([{ before: old, after: now }], person())).toBeNull();
      expect(roleToPutBack([], clerk)).toBeNull();
    });

    it('counts a role change as a Put back only when it undoes the change just before it', () => {
      const gave = { at: '2026-12-15T09:23:00Z', before: { roleKey: 'content-editor' }, after: { roleKey: 'mdrrmo-staff' } };
      const back = { at: '2026-12-15T09:30:00Z', before: { roleKey: 'mdrrmo-staff' }, after: { roleKey: 'content-editor' } };
      expect(undidTheOneBefore(back, gave)).toBe(true);
      // Two days later the role is given again: a new change, which Put back may undo.
      const again = { at: '2026-12-17T02:38:00Z', before: { roleKey: 'content-editor' }, after: { roleKey: 'mdrrmo-staff' } };
      expect(undidTheOneBefore(again, back)).toBe(false);
      expect(undidTheOneBefore(again, undefined)).toBe(false);
      expect(undidTheOneBefore({ ...back, at: undefined }, gave)).toBe(false);
    });

    it('never offers back what was put back on this visit, however long ago the change was made', () => {
      const editor = person({ role: 'Content editor', role_key: 'content-editor' });
      const snap = (roleKey: string) => ({ roleKey, role: roleKey, scope: 'lgu' as const, tabs: HOTLINES });
      const log = [
        { at: '2026-12-19T09:00:00Z', before: snap('mdrrmo-staff'), after: snap('content-editor') },
        { at: '2026-12-15T09:00:00Z', before: snap('content-editor'), after: snap('mdrrmo-staff') },
        { at: '2026-12-01T09:00:00Z', before: snap('desk-clerk'), after: snap('content-editor') },
      ];
      expect(roleToPutBack(log, editor)?.key).toBe('mdrrmo-staff');
      expect(roleToPutBack(log, editor, new Set(['2026-12-15T09:00:00Z']))?.key).toBe('desk-clerk');
    });
  });
});
