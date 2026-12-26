import { TestBed } from '@angular/core/testing';
import { AccessService } from './access';
import { CoordinationApi } from './coordination-api';
import { type DomainSpec, OfficeAccessApi } from './office-access-api';
import { RoleBehind } from './role-behind';
import { type RoleRecord, RolesApi } from './roles-api';

/**
 * Who of a role's people would lose something of their own when it is given to them again (R19, 26 Dec 2026): what the role gave
 * before it was changed goes in one press, what was chosen for one person never does.
 */
describe('What is somebody’s own, beside their role', () => {
  const offices = [
    { id: 'o1', name: 'Municipal Engineering Office' },
    { id: 'o2', name: 'Municipal Planning Office' },
    { id: 'o3', name: 'Municipal Health Office' },
  ];
  const tabs = {
    sakuna: {
      subs: ['damage-and-needs', 'coordination-directory'],
      items: { 'Damage & needs': ['View'], 'Coordination directory': ['View'] },
    },
  };
  /** Its people see the reports and the contacts of its own office. */
  const before = {
    key: 'damage-clerk',
    title: 'Damage clerk',
    office: 'Municipal Engineering Office',
    scope: 'lgu',
    grant: tabs,
    holders: ['ana', 'ben', 'carla', 'dan', 'eva'],
    version: 1,
    offices: { damage: { mode: 'own', office_ids: [] } },
    contacts: null,
  } as unknown as RoleRecord;
  /** Then the Planning Office was chosen for both. */
  const now = {
    ...before,
    version: 2,
    offices: { damage: { mode: 'list', office_ids: ['o2'] } },
    contacts: { lgu: false, office_ids: ['o2'], barangay_ids: [] },
  } as unknown as RoleRecord;

  const person = (person_id: string, name: string, more: object = {}) => ({
    person_id,
    name,
    email: null,
    role: 'Damage clerk',
    role_key: 'damage-clerk',
    super_admin: false,
    scope: 'lgu',
    disabled_at: null,
    version: 1,
    person: { tabs },
    ...more,
  });
  const area = (office_id: string) => ({ lgu: false, office_ids: [office_id], barangay_ids: ['b1'], event_ids: [], centre_ids: [] });
  let contacts: Record<string, ReturnType<typeof area>>;
  let damage: Record<string, string[]>;
  let behind: RoleBehind;

  beforeEach(async () => {
    // Everybody has what the role gave before; Ben has a second office, Carla the contacts of another one.
    damage = { ana: ['o1'], ben: ['o1', 'o3'], carla: ['o1'], dan: ['o1'], eva: ['o1'] };
    contacts = { ana: area('o1'), ben: area('o1'), carla: area('o3'), dan: area('o1'), eva: area('o1') };
    const everyone = [
      person('ana', 'Ana Cruz'),
      person('ben', 'Ben Reyes'),
      person('carla', 'Carla Diaz'),
      // An action ticked for Dan only; Eva's account is turned off.
      person('dan', 'Dan Lim', {
        person: {
          tabs: { sakuna: { ...tabs.sakuna, items: { ...tabs.sakuna.items, 'Damage & needs': ['View', 'Validate assessment'] } } },
        },
      }),
      person('eva', 'Eva Santos', { disabled_at: '2026-12-01T00:00:00.000Z' }),
    ];
    TestBed.configureTestingModule({
      providers: [
        RoleBehind,
        { provide: RolesApi, useValue: { everyone: async () => everyone } },
        {
          provide: OfficeAccessApi,
          useValue: {
            holdings: async (d: DomainSpec) => ({
              holdings: new Map(d.key === 'damage' ? Object.entries(damage).map(([id, office_ids]) => [id, { office_ids }] as const) : []),
              offices,
            }),
          },
        },
        {
          provide: CoordinationApi,
          useValue: { assignment: async (id: string) => ({ person_id: id, version: 1, scope: contacts[id] }) },
        },
        { provide: AccessService, useValue: { signedIn: () => ({ id: 'sa', superAdmin: true }), viewingAs: () => null } },
      ],
    });
    behind = TestBed.inject(RoleBehind);
    await behind.readEveryone();
    await behind.readSetup(now);
  });
  const own = (known: readonly RoleRecord[]) =>
    behind
      .holders(now, offices, known)
      .filter((h) => h.own)
      .map((h) => h.name)
      .sort();

  it('a tick, an office or contacts chosen for one person are theirs; what the role gave before is not', () => {
    expect(behind.comparing()).toBe(false);
    expect(behind.holders(now, offices, [before]).every((h) => h.can)).toBe(true);
    expect(own([before])).toEqual(['Ben Reyes', 'Carla Diaz', 'Dan Lim', 'Eva Santos']);
  });
  it('a section the role no longer opens was the role’s, as long as this visit saw it change', () => {
    const less = { ...now, version: 3, grant: {}, offices: null, contacts: null } as unknown as RoleRecord,
      names = (known: readonly RoleRecord[]) =>
        behind
          .holders(less, offices, known)
          .filter((h) => h.own)
          .map((h) => h.name)
          .sort();
    expect(names([before, now])).toEqual(['Dan Lim', 'Eva Santos']);
    // Changed on another day: nobody knows any more where it came from, so it is asked on purpose.
    expect(names([])).toEqual(['Ana Cruz', 'Ben Reyes', 'Carla Diaz', 'Dan Lim', 'Eva Santos']);
  });
});
