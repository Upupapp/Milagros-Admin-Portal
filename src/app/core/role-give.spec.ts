import { TestBed } from '@angular/core/testing';
import { AccessService } from './access';
import { ApiError } from './api-client';
import { CoordinationApi } from './coordination-api';
import { OfficeAccessApi } from './office-access-api';
import { RoleGiving } from './role-give';
import type { RoleRecord } from './roles-api';
import { StaffCreateApi } from './staff-create-api';

/** Giving one role to several people, one after the other (R4, R5, R15, 26 Dec 2026): nothing twice, nobody hidden. */
describe('Giving a role to several people', () => {
  /** No office and no contacts: only the role itself is saved for each of them. */
  const role = {
    key: 'clerk',
    title: 'Records clerk',
    office: '',
    scope: 'lgu',
    grant: { dokyu: { subs: ['requests'], items: {} } },
    holders: [],
  } as unknown as RoleRecord;
  type Staff = {
    person_id: string;
    name: string;
    role: string;
    role_key: string;
    version: number;
    scope: 'lgu';
    disabled_at: null;
    person: { tabs: object };
  };
  let staff: Record<string, Staff>;
  let sent: string[];
  /** What goes wrong when this person is given the role: before or after it was saved. */
  let fault: Record<string, (save: () => Staff) => Staff>;
  /** Whose account isn't there any more. */
  let gone: string[];
  let giving: RoleGiving;

  beforeEach(() => {
    const person = (id: string, name: string, role_key = ''): Staff => ({
      person_id: id,
      name,
      role: role_key ? 'Another role' : '',
      role_key,
      version: 1,
      scope: 'lgu',
      disabled_at: null,
      person: { tabs: {} },
    });
    staff = { a: person('a', 'Ana Cruz'), b: person('b', 'Ben Reyes'), c: person('c', 'Carla Diaz') };
    sent = [];
    fault = {};
    gone = [];
    TestBed.configureTestingModule({
      providers: [
        RoleGiving,
        { provide: OfficeAccessApi, useValue: {} },
        { provide: CoordinationApi, useValue: {} },
        {
          provide: AccessService,
          useValue: { signedIn: () => ({ id: 'sa', superAdmin: true }), viewingAs: () => null, current: () => ({}) },
        },
        {
          provide: StaffCreateApi,
          useValue: {
            current: async (id: string) => {
              if (gone.includes(id)) throw new ApiError(404, 'NOT_FOUND', 'No account');
              return structuredClone(staff[id]);
            },
            applyRole: async (id: string, key: string) => {
              sent.push(id);
              const save = () => {
                Object.assign(staff[id], {
                  role_key: key,
                  role: role.title,
                  version: staff[id].version + 1,
                  person: { tabs: structuredClone(role.grant) },
                });
                return structuredClone(staff[id]);
              };
              return fault[id] ? fault[id](save) : save();
            },
          },
        },
      ],
    });
    giving = TestBed.inject(RoleGiving);
  });
  const all = () => Object.values(staff).map((p) => ({ id: p.person_id, name: p.name, had: '' }));
  const states = () => giving.rows().map((r) => r.state);

  it('gives it to each of them once', async () => {
    await giving.start(role, all());
    expect(sent).toEqual(['a', 'b', 'c']);
    expect(states()).toEqual(['done', 'done', 'done']);
    expect(giving.left()).toEqual([]);
  });
  it('someone who was given another role meanwhile is left as they are, and it is said', async () => {
    const people = all();
    Object.assign(staff['b'], { role_key: 'nurse', role: 'Nurse' });
    await giving.start(role, people);
    expect(sent).toEqual(['a', 'c']);
    expect(giving.rows()[1]).toMatchObject({
      state: 'other',
      words: 'Somebody gave them the role Nurse meanwhile, so they were left as they are.',
    });
  });
  it('an answer that got lost is looked up, not sent again', async () => {
    fault['a'] = (save) => {
      save();
      throw new ApiError(504, 'TIMEOUT', 'No answer');
    };
    await giving.start(role, all());
    expect(sent).toEqual(['a', 'b', 'c']);
    expect(states()).toEqual(['done', 'done', 'done']);
  });
  it('one refusal is said with its reason and the others still get it; "again" does only who is left', async () => {
    fault['b'] = () => {
      throw new ApiError(409, 'SELF_EDIT', 'Own account');
    };
    await giving.start(role, all());
    expect(states()).toEqual(['done', 'no', 'done']);
    expect(giving.rows()[1].words).toContain('This is your own account');
    delete fault['b'];
    expect(giving.rounds()).toBe(1);
    await giving.goOn();
    expect(sent).toEqual(['a', 'b', 'c', 'b']);
    expect(states()).toEqual(['done', 'done', 'done']);
    // The page reads again who has it after each round.
    expect(giving.rounds()).toBe(2);
  });
  it('a role that was deleted meanwhile is said once, and nobody is told that their account is gone', async () => {
    fault['b'] = fault['c'] = () => {
      throw new ApiError(404, 'NOT_FOUND', 'No role');
    };
    await giving.start(role, all());
    expect(states()).toEqual(['done', 'waiting', 'waiting']);
    expect(giving.stopped()).toContain('The role Records clerk was deleted meanwhile, so nobody can get it any more.');
    expect(giving.rows().map((r) => r.words)).toEqual(['', '', '']);
  });
  it('an account that was deleted meanwhile is said, and the others still get it', async () => {
    const people = all();
    gone.push('b');
    await giving.start(role, people);
    expect(states()).toEqual(['done', 'other', 'done']);
    expect(giving.rows()[1].words).toBe('This account was deleted meanwhile.');
  });
  it('without a connection it stops and says who is left, so nobody is told a wrong thing', async () => {
    fault['b'] = () => {
      throw new ApiError(0, 'NETWORK', 'Offline');
    };
    await giving.start(role, all());
    expect(states()).toEqual(['done', 'unsure', 'waiting']);
    expect(giving.stopped()).toContain('The server gives no answer.');
    expect(giving.left().map((r) => r.name)).toEqual(['Ben Reyes', 'Carla Diaz']);
  });
});
