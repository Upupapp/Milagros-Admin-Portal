import {
  type FillResult,
  fillContactsFromRole,
  fillOfficesFromRole,
  fillWords,
  givesContacts,
  givesEveryContact,
  moveContacts,
  nothingFilled,
  officeFor,
  officeIdsFor,
  officesAfter,
  sectionsWithQueues,
  setUpFromRole,
  setUpRole,
} from './office-fill';
import { ApiError } from './api-client';
import type { CoordinationApi, CoordinationScope } from './coordination-api';
import { type DomainSpec, type Holding, type OfficeAccessApi, type OfficeDomain, domainSpec } from './office-access-api';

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
    const words = (r: Partial<FillResult>, office = 'MDRRMO') => fillWords({ ...nothingFilled(), ...r }, office);
    expect(words({ filled: ['Command & response', 'Damage & needs'] })).toBe(
      "Their offices for Command & response and Damage & needs are now the role's.",
    );
    expect(words({ filled: ['a', 'b', 'c'] })).toBe("Their offices on 3 Sakuna pages are now the role's.");
    expect(words({ needsSuperAdmin: ['Relief & logistics'] })).toBe('Ask the Super Admin to check their offices for Relief & logistics.');
    expect(words({ noOffice: true })).toContain("Their role's office isn't in the office list");
    expect(words({ noOffice: true }, '')).toContain('Their role has no office');
    expect(words({})).toBe('');
  });
  it('says one reason once, for every page it stopped', () => {
    const failed = ['Evacuees', 'Relief & logistics'].map((label) => ({ label, why: 'No connection.' }));
    expect(fillWords({ ...nothingFilled(), failed }, 'MDRRMO')).toBe(
      "Their offices for Evacuees and Relief & logistics couldn't be set (No connection). Set them on their page, under Offices.",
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
    expect(r).toMatchObject({
      filled: ['Advisories & alerts', 'Damage & needs'],
      kept: ['Incident reports'],
      byHand: [],
      needsSuperAdmin: [],
      noOffice: false,
      failed: [],
    });
  });
});

describe('Another role in place of the old one (U4, 26 Dec 2026): what came with the old role goes with it', () => {
  const MDRRMO = 'Municipal Disaster Risk Reduction Management Office',
    MSWDO = 'Municipal Social Welfare and Development Office',
    MENRO = 'Municipal Environment and Natural Resources Office';
  const offices = [
    { id: 'dr', name: MDRRMO },
    { id: 'sw', name: MSWDO },
    { id: 'en', name: MENRO },
  ];
  const own = { mode: 'own' as const, office_ids: [] },
    every = { mode: 'all' as const, office_ids: [] };
  const mdrrmo = {
    key: 'mdrrmo-staff',
    office: MDRRMO,
    offices: { command: own, alert: own, damage: every, report: own, evacuation: own, relief: own },
  };
  const menro = { key: 'menro', office: MENRO },
    mswdo = { key: 'relief-encoder', office: MSWDO };
  const opens = (...keys: OfficeDomain[]) => {
    const ds = keys.map((k) => domainSpec(k)!);
    return { sakuna: { subs: ds.map((d) => d.slug), items: Object.fromEntries(ds.map((d) => [d.item, ['View']])) } };
  };
  const all: OfficeDomain[] = ['command', 'alert', 'damage', 'report', 'evacuation', 'relief'];
  function world(rows: Partial<Record<OfficeDomain, { office_ids: string[]; extra?: string[] | null }>>, refused?: OfficeDomain) {
    const saved: Record<string, { ids: string[]; extra: string[] | null }> = {};
    const api = {
      holdings: async (d: DomainSpec) => {
        const row = rows[d.key],
          h: Holding = { person_id: 'p1', office_ids: [], extra: d.extra === 'events' ? null : [], version: 5, at: null, ...row };
        return { holdings: new Map(row ? [['p1', h]] : []), offices };
      },
      references: async () => ({
        offices,
        events: [],
        centres: [{ id: 'c1', name: 'Tawad Elementary School' }],
        warehouses: [
          { id: 'w-sw', name: 'MSWDO main store', office_id: 'sw' },
          { id: 'w-dr', name: 'MDRRMO store', office_id: 'dr' },
        ],
        missing: [],
        partial: [],
      }),
      save: async (d: DomainSpec, _p: string, _r: string | null, _v: number, x: { office_ids: string[]; extra: string[] | null }) => {
        if (d.key === refused) throw new ApiError(422, 'RELIEF_ACCESS_PARENT', 'Warehouse office must be assigned');
        saved[d.key] = { ids: x.office_ids, extra: x.extra };
        return 6;
      },
    } as unknown as OfficeAccessApi;
    return { api, saved };
  }
  /** Someone who got everything the MDRRMO's role gives. */
  const drRows = () => ({
    command: { office_ids: ['dr'] },
    alert: { office_ids: ['dr'] },
    damage: { office_ids: ['dr', 'en', 'sw'] },
    report: { office_ids: ['dr'] },
    evacuation: { office_ids: ['dr'] },
    relief: { office_ids: ['dr'] },
  });

  it("gives the new role's office where the new role opens the page, and takes the old office off everywhere else", async () => {
    const w = world(drRows()),
      r = await fillOfficesFromRole(w.api, { personId: 'p1', tabs: opens('alert') }, MENRO, true, null, { key: 'menro', from: mdrrmo });
    expect(w.saved['alert'].ids).toEqual(['en']);
    for (const key of all.filter((k) => k !== 'alert')) expect(w.saved[key].ids).toEqual([]);
    expect(fillWords(r, MENRO)).toBe("Their offices for Advisories & alerts are now the role's.");
  });
  it('says so when the new role needs no office at all', async () => {
    const w = world(drRows()),
      r = await fillOfficesFromRole(w.api, { personId: 'p1', tabs: {} }, 'Municipal Health Office', true, null, { from: mdrrmo });
    expect(Object.values(w.saved).every((x) => !x.ids.length)).toBe(true);
    expect(fillWords(r, 'Municipal Health Office')).toBe("Their old offices came off: this role doesn't need them.");
  });
  it('keeps an office that was chosen for this person, and names it', async () => {
    const w = world({ alert: { office_ids: ['dr', 'sw'] } }),
      r = await fillOfficesFromRole(w.api, { personId: 'p1', tabs: opens('alert') }, MENRO, true, null, { from: mdrrmo });
    expect(w.saved['alert'].ids).toEqual(['sw']);
    expect(fillWords(r, MENRO)).toBe('Kept, set for them only: Advisories & alerts.');
  });
  it('the question before it goes by the same rule: a chosen office stays, so the role’s is not promised there', () => {
    const alert = domainSpec('alert')!;
    expect(officesAfter(menro, mswdo, alert, offices, ['sw'])).toEqual({ ids: ['en'], asRole: true, chosen: [] });
    expect(officesAfter(menro, mswdo, alert, offices, ['dr', 'sw'])).toEqual({ ids: ['dr'], asRole: false, chosen: ['dr'] });
    // Offices set on the role replace whatever stood there; without a role before, all of it was chosen for them.
    expect(officesAfter(mdrrmo, mswdo, alert, offices, ['en'])).toEqual({ ids: ['dr'], asRole: true, chosen: ['en'] });
    expect(officesAfter(menro, null, alert, offices, ['sw'])).toEqual({ ids: ['sw'], asRole: false, chosen: ['sw'] });
    // The role's office isn't in the list, so it gives none.
    expect(officesAfter({ office: 'Municipal Health Office' }, mswdo, alert, offices, ['sw']).ids).toEqual([]);
  });
  it("names a choice of disasters that stays, as it hides the others' reports", async () => {
    const w = world({ command: { office_ids: ['sw'], extra: ['e1'] } }),
      r = await fillOfficesFromRole(w.api, { personId: 'p1', tabs: opens('command') }, MDRRMO, true, { command: own }, { from: mswdo });
    expect(w.saved['command']).toEqual({ ids: ['dr'], extra: ['e1'] });
    expect(fillWords(r, MDRRMO)).toBe("Their offices for Incident reports are now the role's. Kept, set for them only: Incident reports.");
  });
  it('takes a warehouse of the old office off with it (the server refuses it), and names the centers that stay', async () => {
    // The server adds the MDRRMO's office itself when the role is given, next to the old one.
    const w = world({ evacuation: { office_ids: ['dr', 'sw'], extra: ['c1'] }, relief: { office_ids: ['dr', 'sw'], extra: ['w-sw'] } }),
      who = { personId: 'p1', tabs: opens('evacuation', 'relief') },
      r = await fillOfficesFromRole(w.api, who, MDRRMO, true, mdrrmo.offices, { key: mdrrmo.key, from: mswdo });
    expect(w.saved).toEqual({ evacuation: { ids: ['dr'], extra: ['c1'] }, relief: { ids: ['dr'], extra: [] } });
    expect(fillWords(r, MDRRMO)).toBe(
      "Their offices for Evacuees and Relief & logistics are now the role's. MSWDO main store came off: it belongs to an office they no longer have. They still receive evacuees at Tawad Elementary School.",
    );
  });
  it('names only the page that could not be saved: the others are done', async () => {
    const w = world(drRows(), 'relief'),
      r = await fillOfficesFromRole(w.api, { personId: 'p1', tabs: opens('alert') }, MENRO, true, null, { from: mdrrmo });
    expect(w.saved['alert'].ids).toEqual(['en']);
    expect(r.failed.map((f) => f.label)).toEqual(['Relief & logistics']);
    expect(fillWords(r, MENRO)).toContain("Their offices for Relief & logistics couldn't be set (");
  });
  it('asks for the Super Admin only when there is something to check', async () => {
    const w = world({}),
      ask = async (from: Parameters<typeof fillOfficesFromRole>[5]) =>
        (
          await fillOfficesFromRole(w.api, { personId: 'p1', tabs: opens(...all) }, MDRRMO, false, mdrrmo.offices, {
            key: mdrrmo.key,
            ...from,
          })
        ).needsSuperAdmin;
    // The server gives the MDRRMO's office with its roles, whoever gives them.
    expect(await ask({})).toEqual([]);
    expect(await ask({ from: { ...mswdo, tabs: {} } })).toEqual([]);
    expect(await ask({ from: { ...mdrrmo, key: 'mdrrmo', tabs: opens(...all) } })).toEqual([]);
    // Their earlier role may have left another office there.
    expect(await ask({ from: { ...mswdo, tabs: opens('relief') } })).toEqual(['Relief & logistics']);
    // Any other role brings none.
    const other = await fillOfficesFromRole(w.api, { personId: 'p1', tabs: opens('relief') }, MSWDO, false, null, {
      key: 'relief-encoder',
    });
    expect(other.needsSuperAdmin).toEqual(['Relief & logistics']);
  });
  it("fills only what is empty with the role's own choices, for Give what the role gives", async () => {
    const w = world({ alert: { office_ids: ['sw'] } }),
      who = { personId: 'p1', tabs: opens('alert', 'damage', 'report') },
      offs = { ...mdrrmo.offices, report: { mode: 'none' as const, office_ids: [] } },
      r = await fillOfficesFromRole(w.api, who, MDRRMO, true, offs, { onlyEmpty: true });
    expect(w.saved).toEqual({ damage: { ids: ['dr', 'en', 'sw'], extra: [] } });
    expect(fillWords(r, MDRRMO)).toBe("Their offices for Damage & needs are now the role's.");
  });
  it('gives a turned-off account no office (the server refuses), takes the old one off, and says when the new one comes', async () => {
    const w = world(drRows()),
      who = { personId: 'p1', tabs: opens('alert'), disabled: true },
      r = await fillOfficesFromRole(w.api, who, MENRO, true, null, { from: mdrrmo });
    expect(Object.values(w.saved).every((x) => !x.ids.length)).toBe(true);
    expect(fillWords(r, MENRO)).toContain(
      'Their account is turned off, so their offices for Advisories & alerts are set when it is turned on.',
    );
  });
  it('takes a warehouse off a turned-off account together with its office, so the server accepts it', async () => {
    const w = world({ relief: { office_ids: ['sw'], extra: ['w-sw'] } }),
      who = { personId: 'p1', tabs: opens('relief'), disabled: true };
    await fillOfficesFromRole(w.api, who, MENRO, true, null, { from: mswdo });
    expect(w.saved).toEqual({ relief: { ids: [], extra: [] } });
  });
  it('Put back gives back exactly the offices, warehouses and centers they had', async () => {
    const before = { evacuation: { office_ids: ['sw'], extra: ['c1'] }, relief: { office_ids: ['sw'], extra: ['w-sw'] } },
      rows = structuredClone(before) as Parameters<typeof world>[0],
      w = world(rows),
      coord = {} as CoordinationApi;
    const given = await setUpRole({ offices: w.api, coord }, { personId: 'p1', tabs: {}, scope: 'lgu' }, menro, {
      superAdmin: true,
      from: mswdo,
    });
    expect(w.saved).toEqual({ evacuation: { ids: [], extra: [] }, relief: { ids: [], extra: [] } });
    for (const key of ['evacuation', 'relief'] as const) rows[key] = { office_ids: w.saved[key].ids, extra: w.saved[key].extra };
    await setUpRole({ offices: w.api, coord }, { personId: 'p1', tabs: opens('evacuation', 'relief'), scope: 'lgu' }, mswdo, {
      superAdmin: true,
      from: menro,
      remembered: given.before,
    });
    expect(w.saved).toEqual({ evacuation: { ids: ['sw'], extra: ['c1'] }, relief: { ids: ['sw'], extra: ['w-sw'] } });
  });
  it('for a new account, or without the role before, nothing is taken off', async () => {
    const w = world(drRows()),
      coord = {} as CoordinationApi;
    expect(await setUpFromRole({ offices: w.api, coord }, { personId: 'p1', tabs: {}, scope: 'lgu' }, menro, true)).toBe('');
    expect(w.saved).toEqual({});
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
  it('keeps the area they have when only filling (Back to the role)', async () => {
    const c = coord({ lgu: false, office_ids: ['o9'], barangay_ids: [] });
    expect(await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, false)).toBe('');
    expect(c.assigned).toEqual([]);
  });
  it('sends nothing for someone other than the Super Admin, and says only the Super Admin sets contacts (403 SUPER_ADMIN_ONLY)', async () => {
    const c = coord(null);
    const words = await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, true, false);
    expect(c.assigned).toEqual([]);
    expect(words).toBe('Ask the Super Admin to choose which emergency contacts they see.');
    // Their area cannot be read (that needs View on Permissions): the same words, no error.
    const denied = { ...c.api, assignment: async () => Promise.reject(new Error('403')) } as unknown as CoordinationApi;
    expect(await fillContactsFromRole(denied, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, true, false)).toBe(
      'Ask the Super Admin to choose which emergency contacts they see.',
    );
  });
});

describe('Emergency contacts after a move (26 Dec 2026)', () => {
  const tabs = { sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } };
  const barangays = [
    { id: 'b1', name: 'Tawad' },
    { id: 'b2', name: 'Bacolod' },
    { id: 'b3', name: 'Asid' },
  ];
  const area = (x: Partial<CoordinationScope>): CoordinationScope => ({
    lgu: false,
    office_ids: [],
    barangay_ids: [],
    event_ids: [],
    centre_ids: [],
    ...x,
  });
  const coord = (scope: CoordinationScope | null) => {
    const assigned: unknown[] = [];
    const api = {
      assignment: async () => ({ person_id: 'p1', scope, version: 4 }),
      context: async () => ({
        choices: {
          offices: [
            { id: 'o1', name: 'MDRRMO' },
            { id: 'o2', name: 'MSWDO' },
          ],
        },
      }),
      barangays: async () => ({ items: barangays }),
      assign: async (_p: string, body: unknown) => {
        assigned.push(body);
      },
    } as unknown as CoordinationApi;
    return { api, assigned };
  };
  const mdrrmo = { key: 'mdrrmo-staff', office: 'MDRRMO' };

  it('to another barangay: contacts that stood at the old one move along (U16)', async () => {
    const c = coord(area({ office_ids: ['o1'], barangay_ids: ['b1'] })),
      who = { personId: 'p1', tabs, scope: ['Bacolod'] };
    expect(await moveContacts(c.api, who, ['Tawad'], true)).toBe('Their emergency contacts moved along to Bacolod.');
    expect(c.assigned).toEqual([{ ...area({ office_ids: ['o1'], barangay_ids: ['b2'] }), expected_version: 4 }]);
  });
  it('only the Super Admin can move them, so anyone else is told whom to ask', async () => {
    const c = coord(area({ office_ids: ['o1'], barangay_ids: ['b1'] }));
    expect(await moveContacts(c.api, { personId: 'p1', tabs, scope: ['Bacolod'] }, ['Tawad'], false)).toBe(
      'Ask the Super Admin to move their emergency contacts to Bacolod: they see none there yet.',
    );
    expect(c.assigned).toEqual([]);
  });
  it('says nothing when their contacts already cover the new barangay, are not limited to one, or are not theirs to open', async () => {
    for (const s of [area({ lgu: true }), area({ barangay_ids: ['b1', 'b2'] }), area({ office_ids: ['o1'] }), null]) {
      const c = coord(s);
      expect(await moveContacts(c.api, { personId: 'p1', tabs, scope: ['Bacolod'] }, ['Tawad'], true)).toBe('');
      expect(c.assigned).toEqual([]);
    }
    expect(
      await moveContacts(coord(area({ barangay_ids: ['b1'] })).api, { personId: 'p1', tabs: {}, scope: ['Bacolod'] }, ['Tawad'], true),
    ).toBe('');
  });
  it('contacts chosen for another barangay stay, and the message says where they stand', async () => {
    const c = coord(area({ barangay_ids: ['b3'] }));
    expect(await moveContacts(c.api, { personId: 'p1', tabs, scope: ['Bacolod'] }, ['Tawad'], true)).toBe(
      'Their emergency contacts are still those of Asid. Change them under Emergency contacts.',
    );
    expect(c.assigned).toEqual([]);
  });
  it("to another office: contacts that came with the old role become the new role's, chosen ones stay", async () => {
    const who = { personId: 'p1', tabs, scope: ['Tawad'] },
      from = { office: 'MDRRMO', scope: ['Tawad'] };
    const came = coord(area({ office_ids: ['o1'], barangay_ids: ['b1'] }));
    expect(await fillContactsFromRole(came.api, who, 'MSWDO', null, true, true, { from })).toBe(
      'They see the emergency contacts of MSWDO in their barangays.',
    );
    expect(came.assigned).toEqual([{ ...area({ office_ids: ['o2'], barangay_ids: ['b1'] }), expected_version: 4 }]);
    const chosen = coord(area({ office_ids: ['o1', 'o2'], barangay_ids: ['b1'] }));
    expect(await fillContactsFromRole(chosen.api, who, 'MSWDO', null, true, true, { from })).toBe('');
    expect(chosen.assigned).toEqual([]);
  });
  it('an MDRRMO role brings every contact, as the server gives them, also in place of an earlier role’s', async () => {
    const c = coord(area({ office_ids: ['o2'], barangay_ids: ['b1', 'b2', 'b3'] })),
      from = { office: 'MSWDO', scope: 'lgu' as const };
    expect(
      await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', null, true, true, { key: mdrrmo.key, from }),
    ).toBe('They see every emergency contact.');
    expect(c.assigned).toEqual([{ ...area({ lgu: true }), expected_version: 4 }]);
  });
  it('knows whether what they see came with their role, so the question before it says what the save does', () => {
    const offices = [
        { id: 'o1', name: 'MDRRMO' },
        { id: 'o2', name: 'MSWDO' },
      ],
      sees = area({ office_ids: ['o2'], barangay_ids: ['b1'] });
    expect(givesContacts({ office: 'MSWDO' }, ['Tawad'], offices, barangays, sees)).toBe(true);
    expect(givesContacts({ office: 'MSWDO' }, ['Bacolod'], offices, barangays, sees)).toBe(false);
    expect(givesContacts({ office: 'MDRRMO' }, ['Tawad'], offices, barangays, sees)).toBe(false);
    expect(givesContacts({ office: 'MSWDO' }, ['Tawad'], offices, barangays, null)).toBe(false);
    expect(givesContacts(mdrrmo, 'lgu', offices, barangays, area({ lgu: true }))).toBe(true);
    // The MDRRMO's two built-in roles bring every contact, unless others are set on them.
    expect(givesEveryContact(mdrrmo)).toBe(true);
    expect(givesEveryContact({ ...mdrrmo, contacts: { lgu: false, office_ids: ['o1'], barangay_ids: [] } })).toBe(false);
    expect(givesEveryContact({ key: 'mswdo', office: 'MSWDO' })).toBe(false);
  });
  it('contacts of a role before the last one count again with a role that opens contacts: that is said, never silent', async () => {
    // MDRRMO staff first, then a role without contacts, now one of the MSWDO: every contact was still set for them.
    const c = coord(area({ lgu: true })),
      who = { personId: 'p1', tabs, scope: ['Tawad'] },
      from = { office: 'Municipal Treasurer', scope: ['Tawad'], tabs: {} };
    expect(await fillContactsFromRole(c.api, who, 'MSWDO', null, true, true, { from })).toBe(
      'They see the emergency contacts that were set for them earlier. Check those under Emergency contacts.',
    );
    expect(await fillContactsFromRole(c.api, who, 'MSWDO', null, true, false, { from })).toBe(
      'Ask the Super Admin to choose which emergency contacts they see.',
    );
    expect(c.assigned).toEqual([]);
    // They are what this role gives anyway: nothing to say.
    const right = coord(area({ office_ids: ['o2'], barangay_ids: ['b1'] }));
    expect(await fillContactsFromRole(right.api, who, 'MSWDO', null, true, true, { from })).toBe('');
  });
  it('nothing is asked of the Super Admin when they see the right contacts already', async () => {
    const c = coord(area({ lgu: true })),
      role = { lgu: true, office_ids: [], barangay_ids: [] };
    expect(await fillContactsFromRole(c.api, { personId: 'p1', tabs, scope: 'lgu' }, 'MDRRMO', role, true, false)).toBe('');
  });
});
