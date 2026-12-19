import { TestBed } from '@angular/core/testing';
import type { Person } from './access';
import { ApiClient } from './api-client';
import { DOMAINS, OfficeAccessApi, readsDirectory, readsOfficeLists } from './office-access-api';

describe('OfficeAccessApi.references: only the lists the server lets the person read (live test, 19 Dec 2026)', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClient,
          useValue: {
            get: async (path: string) => {
              calls.push(path);
              if (path === '/staff/relief-context')
                return { inventory: { warehouses: [{ id: 'w1', name: 'Warehouse 1', office_id: 'o1' }] } };
              return { items: [], offices: [{ id: 'o1', name: 'Office 1' }], next_cursor: null };
            },
          },
        },
      ],
    });
  });
  const clerk: Person = {
    id: 'clerk',
    name: 'Permissions clerk',
    role: 'Sample',
    superAdmin: false,
    scope: 'lgu',
    tabs: { access: { subs: ['permissions'], items: { Permissions: ['View'] } } },
  };

  it('names a Sakuna list as missing without asking for it when the person cannot read it', async () => {
    const refs = await TestBed.inject(OfficeAccessApi).references(undefined, clerk);
    expect(calls).toEqual(['/staff/command-office-access']);
    expect(refs.offices).toEqual([{ id: 'o1', name: 'Office 1' }]);
    expect(refs.missing).toEqual(['events', 'receiving centers', 'warehouses']);
  });

  it('asks for every list for a person who can read them, and without a person, as before', async () => {
    const reader: Person = {
      ...clerk,
      tabs: {
        ...clerk.tabs,
        sakuna: {
          subs: ['command-and-response', 'centre-profiles', 'relief-and-logistics'],
          items: { 'Command & response': ['View'], 'Centre profiles': ['View'], 'Relief & logistics': ['View'] },
        },
      },
    };
    const lists = ['/staff/command-office-access', '/staff/command-events', '/staff/centre-profiles', '/staff/relief-context'];
    expect((await TestBed.inject(OfficeAccessApi).references(undefined, reader)).missing).toEqual([]);
    expect(calls).toEqual(lists);
    calls.length = 0;
    expect((await TestBed.inject(OfficeAccessApi).references()).missing).toEqual([]);
    expect(calls).toEqual(lists);
  });
});

describe('OfficeAccessApi.save: the staff profile id (live test, 19 Dec 2026)', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClient,
          useValue: {
            get: async (path: string) => {
              calls.push('GET ' + path);
              return { target: { user_id: 'user-1', person_id: 'p1', profile_id: 'profile-1', disabled: false } };
            },
            put: async (path: string) => {
              calls.push('PUT ' + path);
              return { id: 'x', version: 2 };
            },
          },
        },
      ],
    });
  });
  const domain = (key: string) => DOMAINS.find((d) => d.key === key)!;

  it('reads the profile id when none is given, so a staff user id is never sent to the evacuation or relief routes', async () => {
    const api = TestBed.inject(OfficeAccessApi);
    await api.save(domain('evacuation'), 'p1', null, 1, { office_ids: ['o1'], extra: [] });
    await api.save(domain('relief'), 'p1', null, 1, { office_ids: ['o1'], extra: [] });
    expect(calls).toEqual([
      'GET /staff/relief-access-targets/p1',
      'PUT /staff/evacuation-office-access/profile-1',
      'GET /staff/relief-access-targets/p1',
      'PUT /staff/relief-access/profile-1',
    ]);
  });

  it('uses the profile id the Offices page read, and the person id for the other sections', async () => {
    const api = TestBed.inject(OfficeAccessApi);
    await api.save(domain('evacuation'), 'p1', 'profile-9', 1, { office_ids: ['o1'], extra: [] });
    await api.save(domain('damage'), 'p1', null, 1, { office_ids: ['o1'], extra: null });
    expect(calls).toEqual(['PUT /staff/evacuation-office-access/profile-9', 'PUT /staff/damage-office-access/p1']);
  });
});

describe('OfficeAccessApi.officeChoices: office names from a list the person can read (live test, 19 Dec 2026)', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClient,
          useValue: {
            get: async (path: string) => {
              calls.push(path);
              if (path === '/staff/coordination-context') return { choices: { offices: [{ id: 'o2', name: 'Office 2' }], events: [] } };
              return { items: [], offices: [{ id: 'o1', name: 'Office 1' }], next_cursor: null };
            },
          },
        },
      ],
    });
  });
  const person = (tabs: Person['tabs'], superAdmin = false): Person => ({
    id: 'p',
    name: 'Sample person',
    role: 'Sample',
    superAdmin,
    scope: 'lgu',
    tabs,
  });
  /** The Municipal Administrator: every Access control page with full rights, no Sakuna › Coordination directory. */
  const administrator = person({
    access: {
      subs: ['admin-users', 'permissions', 'roles', 'audit-log'],
      items: { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'], Roles: ['View'], 'Audit log': ['View'] },
    },
  });
  const directory = person({ sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } });

  it('takes the office lists for someone without the Coordination directory, and never asks the directory', async () => {
    expect(readsDirectory(administrator)).toBe(false);
    expect(readsOfficeLists(administrator)).toBe(true);
    expect(await TestBed.inject(OfficeAccessApi).officeChoices(administrator)).toEqual([{ id: 'o1', name: 'Office 1' }]);
    expect(calls).toEqual(['/staff/command-office-access']);
  });

  it("takes the directory's choices for the Super Admin and anyone who may open the directory, as before", async () => {
    const api = TestBed.inject(OfficeAccessApi);
    expect(await api.officeChoices(person({}, true))).toEqual([{ id: 'o2', name: 'Office 2' }]);
    expect(await api.officeChoices(directory)).toEqual([{ id: 'o2', name: 'Office 2' }]);
    expect(calls).toEqual(['/staff/coordination-context', '/staff/coordination-context']);
  });

  it('asks nothing when the server would refuse every list (the directory needs its page and View)', async () => {
    const noView = person({ sakuna: { subs: ['coordination-directory'], items: {} } });
    expect(readsDirectory(noView)).toBe(false);
    expect(await TestBed.inject(OfficeAccessApi).officeChoices(noView)).toEqual([]);
    expect(calls).toEqual([]);
  });
});
