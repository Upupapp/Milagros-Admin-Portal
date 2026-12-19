import { fillContactsFromRole, fillOfficesFromRole, fillWords, officeFor, officeIdsFor, sectionsWithQueues } from './office-fill';
import type { CoordinationApi } from './coordination-api';
import type { DomainSpec, Holding, OfficeAccessApi } from './office-access-api';

describe('Offices from the role (owner, 18 Dec 2026)', () => {
  const offices = [
    { id: 'o1', name: 'Municipal Disaster Risk Reduction Management Office' },
    { id: 'o2', name: 'Municipal Social Welfare and Development Office' },
  ];
  it("finds the role's office in the office list by name, whatever the case", () => {
    expect(officeFor('municipal disaster risk reduction management office ', offices)?.id).toBe('o1');
    expect(officeFor('', offices)).toBeNull();
    expect(officeFor('Office of the Mayor', offices)).toBeNull();
  });
  it('knows which Sakuna sections have a queue that needs an office', () => {
    const tabs = { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } };
    expect(sectionsWithQueues(tabs).map((d) => d.key)).toEqual(['command']);
    expect(sectionsWithQueues({})).toEqual([]);
  });
  it('says what was filled in one line', () => {
    expect(fillWords({ filled: ['Command & response', 'Damage & needs'], kept: [], needsSuperAdmin: [], noOffice: false }, 'MDRRMO')).toBe(
      "Their offices for Command & response and Damage & needs are now the role's.",
    );
    expect(fillWords({ filled: ['a', 'b', 'c'], kept: [], needsSuperAdmin: [], noOffice: false }, 'MDRRMO')).toBe(
      "Their offices in 3 Sakuna sections are now the role's.",
    );
    expect(fillWords({ filled: [], kept: [], needsSuperAdmin: ['Relief & logistics'], noOffice: false }, 'MDRRMO')).toBe(
      'Only the Super Admin can set their office for Relief & logistics.',
    );
  });
});

describe('Offices set on the role (owner, 19 Dec 2026, option A)', () => {
  const offices = [
    { id: 'o2', name: 'Municipal Social Welfare and Development Office' },
    { id: 'o1', name: 'Municipal Disaster Risk Reduction Management Office' },
  ];
  it('turns each choice into office ids', () => {
    expect(officeIdsFor({ mode: 'own', office_ids: [] }, offices[1], offices)).toEqual(['o1']);
    expect(officeIdsFor({ mode: 'own', office_ids: [] }, null, offices)).toBeNull();
    expect(officeIdsFor({ mode: 'all', office_ids: [] }, null, offices)).toEqual(['o1', 'o2']);
    expect(officeIdsFor({ mode: 'none', office_ids: ['o1'] }, null, offices)).toEqual([]);
    expect(officeIdsFor({ mode: 'list', office_ids: ['o2', 'o1'] }, null, offices)).toEqual(['o1', 'o2']);
  });
  it("replaces the person's offices in the sections the role sets, and fills the rest only where empty", async () => {
    const saved: { key: string; ids: string[] }[] = [];
    const rows: Record<string, Holding> = {
      command: { person_id: 'p1', office_ids: ['o2'], extra: null, version: 3, at: null },
      damage: { person_id: 'p1', office_ids: ['o2'], extra: [], version: 2, at: null },
    };
    const api = {
      holdings: async (d: DomainSpec) => ({ holdings: new Map(rows[d.key] ? [['p1', rows[d.key]!]] : []), offices }),
      save: async (d: DomainSpec, _p: string, _r: string | null, _v: number, draft: { office_ids: string[] }) => {
        saved.push({ key: d.key, ids: draft.office_ids });
        return 1;
      },
    } as unknown as OfficeAccessApi;
    const tabs = {
      sakuna: {
        subs: ['command-and-response', 'damage-and-needs', 'advisories-and-alerts'],
        items: { 'Command & response': ['View'], 'Damage & needs': ['View'], 'Advisories & alerts': ['View'] },
      },
    };
    const r = await fillOfficesFromRole(api, { personId: 'p1', tabs }, 'Municipal Disaster Risk Reduction Management Office', false, {
      damage: { mode: 'all', office_ids: [] },
    });
    // Damage is set on the role (every office); Command keeps the office set by hand; Advisories had none, so it gets the role's office.
    expect(saved).toEqual([
      { key: 'alert', ids: ['o1'] },
      { key: 'damage', ids: ['o1', 'o2'] },
    ]);
    expect(r).toEqual({
      filled: ['Advisories & alerts', 'Damage & needs'],
      kept: ['Incident reports'],
      needsSuperAdmin: [],
      noOffice: false,
    });
  });
});

describe('Contacts from the role (owner, 19 Dec 2026)', () => {
  const tabs = { sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } };
  const coord = (scope: unknown) => {
    const assigned: unknown[] = [];
    const api = {
      assignment: async () => ({ scope, version: 4 }),
      context: async () => ({ choices: { offices: [{ id: 'o1', name: 'MDRRMO' }] } }),
      barangays: async () => ({ items: [{ id: 'b1', name: 'Tawad' }] }),
      assign: async (_p: string, body: unknown) => {
        assigned.push(body);
      },
    } as unknown as CoordinationApi;
    return { api, assigned };
  };
  const role = { lgu: true, office_ids: [], barangay_ids: [] };
  it('replaces the area they have with the contacts the role sets when giving the role', async () => {
    const c = coord({ lgu: false, office_ids: ['o9'], barangay_ids: [] });
    const words = await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, true);
    expect(c.assigned).toEqual([{ lgu: true, office_ids: [], barangay_ids: [], event_ids: [], centre_ids: [], expected_version: 4 }]);
    expect(words).toBe('They see every emergency contact, as their role sets.');
  });
  it("keeps the area they have when only filling (Back to the role's access)", async () => {
    const c = coord({ lgu: false, office_ids: ['o9'], barangay_ids: [] });
    expect(await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, false)).toBe('');
    expect(c.assigned).toEqual([]);
  });
  it('sends nothing for someone other than the Super Admin, and says only the Super Admin sets contacts (403 SUPER_ADMIN_ONLY)', async () => {
    const c = coord(null);
    const words = await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, true, false);
    expect(c.assigned).toEqual([]);
    expect(words).toBe('Only the Super Admin can choose which emergency contacts they see.');
    // Their area cannot be read (that needs View on Permissions): the same words, no error.
    const denied = { ...c.api, assignment: async () => Promise.reject(new Error('403')) } as unknown as CoordinationApi;
    expect(await fillContactsFromRole(denied, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, true, false)).toBe(
      'Only the Super Admin can choose which emergency contacts they see.',
    );
  });
});
