import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import { StaffCreateApi } from '../../core/staff-create-api';
import { StaffCreatePage, validStaffCreatePending } from './staff-create';
import { until } from '../../../testing/until';
const person: Person = {
  id: 'actor',
  name: 'Synthetic creator',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs: ['admin-users', 'permissions'], items: { 'Admin users': ['View'], Permissions: ['View', 'Grant'] } } },
};
const catalog = {
  schema_version: 1,
  server_time: '2026-10-24T00:00:00Z',
  capabilities: { grant: true, revoke: false },
  tabs: [],
  barangays: [{ id: 'b1', name: 'Synthetic barangay' }],
};
const detail = () => ({
  id: 'u1',
  person_id: 'p1',
  name: 'Synthetic new staff',
  email: 'new@example.test',
  role: 'Descriptive manager',
  role_key: null,
  super_admin: false,
  scope: [],
  tab_count: 0,
  disabled_at: null,
  demo: false,
  version: 1,
  person: { ...person, id: 'p1', name: 'Synthetic new staff', role: 'Descriptive manager', scope: [], tabs: {} },
});
type Extra = Partial<Record<'roles' | 'applyRole' | 'setScope', ReturnType<typeof vi.fn>>>;
function setup(over: { person?: Person; api?: Extra } = {}) {
  const actor = signal(structuredClone(over.person ?? person)),
    viewAs = signal(false);
  const api = {
    catalog: vi.fn(async () => catalog),
    create: vi.fn(async (_body?: unknown) => detail()),
    current: vi.fn(async (_id?: string, _signal?: AbortSignal) => detail()),
    lookup: vi.fn(async (_body?: unknown, _signal?: AbortSignal) => ({ account: detail(), pages: 1, complete: true })),
    ...over.api,
  };
  TestBed.configureTestingModule({
    imports: [StaffCreatePage],
    providers: [
      provideRouter([]),
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } },
      { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: viewAs } },
      { provide: StaffCreateApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(StaffCreatePage);
  return { fixture, page: fixture.componentInstance, api, actor, viewAs };
}
async function ready(s: ReturnType<typeof setup>) {
  s.fixture.detectChanges();
  await until(
    () => !!s.page.catalog() && !s.page.busy(),
    () => s.fixture.detectChanges(),
  );
  s.page.set('name', 'Synthetic new staff');
  s.page.set('email', 'new@example.test');
  s.page.set('role_title', 'Descriptive manager');
  s.page.setScope('none');
  s.page.prepareReview();
  expect(s.page.canSubmit()).toBe(true);
}
describe('staff creation command and identity boundary', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  it('says in one line that the role gives what they can do, and explains barangays in the "i"', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.catalog() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    const el = s.fixture.nativeElement as HTMLElement;
    // Owner, 18 Dec 2026: name, email and role; the role gives what they can do.
    expect(el.textContent).toContain('Name, email and role. The role gives what they can do');
    const tip = el.querySelector('app-info .tip')!.textContent!;
    expect(tip).toContain('A whole-LGU role starts with Whole LGU');
  });
  it('sends only supported no-grant fields, then reads canonical returned person separately', async () => {
    const s = setup();
    await ready(s);
    await s.page.submit();
    expect(s.api.create).toHaveBeenCalledExactlyOnceWith({
      name: 'Synthetic new staff',
      email: 'new@example.test',
      role_title: 'Descriptive manager',
      scope: [],
    });
    expect(s.api.current.mock.calls[0][0]).toBe('p1');
    expect(s.page.creationResponse()).toBe(true);
    expect(s.page.accessGroupCount(s.page.account()!)).toBe(0);
    expect(s.page.pending()?.person_id).toBe('p1');
    expect(s.page.canSubmit()).toBe(false);
    s.page.finish();
    expect(s.page.pending()).toBeNull();
    expect(s.page.confirmedPersonId()).toBe('');
  });
  it('never repeats an uncertain POST and labels lookup as current existence rather than creation proof', async () => {
    const s = setup();
    await ready(s);
    s.api.create.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await s.page.submit();
    await s.page.submit();
    expect(s.api.create).toHaveBeenCalledTimes(1);
    expect(s.page.pending()).not.toBeNull();
    await s.page.readCurrent();
    expect(s.api.lookup).toHaveBeenCalledTimes(1);
    expect(s.page.creationResponse()).toBe(false);
    expect(s.page.notice()).toContain('does not prove');
    expect(s.page.account()?.person_id).toBe('p1');
    expect(s.api.create).toHaveBeenCalledTimes(1);
  });
  it('retains confirmed identity and creation response when current read fails, without another create', async () => {
    const s = setup();
    await ready(s);
    s.api.current.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'read failed'));
    await s.page.submit();
    expect(s.page.creationResponse()).toBe(true);
    expect(s.page.pending()?.person_id).toBe('p1');
    expect(s.page.account()).toBeNull();
    await s.page.readCurrent();
    expect(s.page.account()?.person_id).toBe('p1');
    expect(s.api.create).toHaveBeenCalledTimes(1);
    expect(s.api.lookup).not.toHaveBeenCalled();
  });
  it('does not overwrite an earlier retained request that appeared after review', async () => {
    const s = setup();
    await ready(s);
    sessionStorage.setItem(
      'milagros.staff-create.pending.v1:' + encodeURIComponent('http://api.test/api/v1') + ':' + encodeURIComponent(s.page.actor()),
      JSON.stringify({ earlier: true }),
    );
    await s.page.submit();
    expect(s.api.create).not.toHaveBeenCalled();
    expect(s.page.storageError()).toBe(true);
  });
  it('clears protected visible identity after current authority denial', async () => {
    const s = setup();
    await ready(s);
    s.api.create.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await s.page.submit();
    s.api.lookup.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'revoked'));
    await s.page.readCurrent();
    s.fixture.detectChanges();
    expect(s.page.authorityLost()).toBe(true);
    expect(s.page.account()).toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('new@example.test');
    expect(s.page.canSubmit()).toBe(false);
  });
  it('blocks creation while viewing as another person', async () => {
    const s = setup();
    await ready(s);
    s.viewAs.set(true);
    s.fixture.detectChanges();
    await s.page.submit();
    expect(s.api.create).not.toHaveBeenCalled();
    expect(s.page.canRead()).toBe(false);
  });
  it('does not expose a late creation response after changing the actual account', async () => {
    const s = setup();
    await ready(s);
    let resolve!: (v: ReturnType<typeof detail>) => void;
    s.api.create.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = s.page.submit();
    s.actor.set({ ...person, id: 'another-actor', name: 'Another synthetic actor' });
    s.fixture.detectChanges();
    resolve(detail());
    await task;
    s.fixture.detectChanges();
    expect(s.page.account()).toBeNull();
    expect(s.page.pending()).toBeNull();
    expect(s.page.creationResponse()).toBe(false);
    expect(s.api.current).not.toHaveBeenCalled();
    expect(s.fixture.nativeElement.textContent).not.toContain('new@example.test');
  });
  it('does not convert provider501 into success or an invitation claim', async () => {
    const s = setup();
    await ready(s);
    s.api.create.mockRejectedValue(new ApiError(501, 'NOT_SUPPORTED', 'provider'));
    await s.page.submit();
    expect(s.page.account()).toBeNull();
    expect(s.page.creationResponse()).toBe(false);
    expect(s.page.error()).toBe("This server can't make sign-in accounts, so no account was created and no email was sent.");
  });
  it('never says "couldn\'t tell whether it was created" while sending, nor beside the account it made', async () => {
    const s = setup();
    await ready(s);
    let resolve!: (v: ReturnType<typeof detail>) => void;
    s.api.create.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = s.page.submit();
    s.fixture.detectChanges();
    const text = () => (s.fixture.nativeElement as HTMLElement).textContent!;
    expect(s.page.pending()).not.toBeNull();
    expect(text()).not.toContain('Your entries are kept');
    resolve(detail());
    await task;
    await until(
      () => !!s.page.account(),
      () => s.fixture.detectChanges(),
    );
    expect(s.page.pending()?.person_id).toBe('p1');
    expect(text()).not.toContain('Your entries are kept');
    expect(text()).toContain("Synthetic new staff's account is ready");
  });
  it('says why there is no role to choose: giving a role needs Roles, and Grant and Revoke on Permissions', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => !!s.page.catalog() && !s.page.busy(),
      () => s.fixture.detectChanges(),
    );
    expect(s.page.mayApplyRole()).toBe(false);
    expect((s.fixture.nativeElement as HTMLElement).textContent).toContain("You can't give roles, so the account starts with no access.");
  });
  it('a missing permission reads as such, not as "sign in with your own account"', async () => {
    const s = setup();
    await ready(s);
    s.api.create.mockRejectedValue(new ApiError(403, 'MISSING_ACTION', 'no'));
    await s.page.submit();
    s.fixture.detectChanges();
    const text = (s.fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain("You can't create accounts");
    expect(text).not.toContain('Sign in with your own staff account');
    expect(s.page.error()).toBe('Your access does not include this action.');
  });
  it('keeps the barangays chosen on the form when the role gives others (apply-role sets them)', async () => {
    const giver: Person = {
      ...person,
      tabs: {
        access: {
          subs: ['admin-users', 'permissions', 'roles'],
          items: { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'], Roles: ['View'] },
        },
      },
    };
    const role = { key: 'synthetic-lgu-role', title: 'Synthetic whole-LGU role', scope: 'lgu', office: '', grant: {} };
    const s = setup({
      person: giver,
      api: {
        roles: vi.fn(async () => ({ items: [role] })),
        applyRole: vi.fn(async () => ({ ...detail(), role_key: role.key, role: role.title, scope: 'lgu', version: 2 })),
        setScope: vi.fn(async () => ({ ...detail(), role_key: role.key, scope: ['Synthetic barangay'], version: 3 })),
      },
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    s.fixture.detectChanges();
    await until(
      () => !!s.page.catalog() && !s.page.busy() && s.page.roles().length === 1,
      () => s.fixture.detectChanges(),
    );
    s.page.set('name', 'Synthetic new staff');
    s.page.set('email', 'new@example.test');
    s.page.chooseRole(role.key);
    s.page.setScope('barangays');
    s.page.toggle('b1', true);
    await s.page.create();
    await until(
      () => s.api.setScope!.mock.calls.length === 1,
      () => s.fixture.detectChanges(),
    );
    expect(s.api.create.mock.calls[0][0]).toMatchObject({ scope: ['b1'] });
    // A whole-LGU role never takes barangays with it (the server would refuse them on the barangays field).
    expect(s.api.applyRole).toHaveBeenCalledExactlyOnceWith('u1', role.key, 1, undefined);
    expect(s.api.setScope).toHaveBeenCalledWith('u1', ['Synthetic barangay'], {}, 2);
  });
  it('rejects malformed retained payloads and cross-actor markers', () => {
    const p = { schema: 1, actor: 'a', person_id: null, body: { name: 'Synthetic', email: 'x@example.test', role_title: '', scope: [] } };
    expect(validStaffCreatePending(p, 'a')).toBe(true);
    expect(validStaffCreatePending(p, 'b')).toBe(false);
    expect(validStaffCreatePending({ ...p, body: { ...p.body, password: 'not-allowed' } }, 'a')).toBe(false);
  });
});

describe('Create staff account: a barangay role gets its barangays in the same write (backend 1f26626, 19 Dec 2026)', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  const items = { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'], Roles: ['View'] };
  const giver: Person = { ...person, tabs: { access: { subs: ['admin-users', 'permissions', 'roles'], items } } };
  const role = { key: 'synthetic-brgy-role', title: 'Synthetic barangay role', scope: 'barangay', office: '', grant: {} };
  const given = (scope: string[]) => ({ ...detail(), role_key: role.key, role: role.title, scope, version: 2 });
  async function createWith(applyRole: ReturnType<typeof vi.fn>, actor: Person = giver, opens = () => Promise.resolve(true)) {
    const setScope = vi.fn(async () => ({ ...given(['Synthetic barangay']), version: 3 }));
    const s = setup({ person: actor, api: { roles: vi.fn(async () => ({ items: [role] })), applyRole, setScope } });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(opens);
    s.fixture.detectChanges();
    await until(
      () => !!s.page.catalog() && !s.page.busy() && s.page.roles().length === 1,
      () => s.fixture.detectChanges(),
    );
    s.page.set('name', 'Synthetic new staff');
    s.page.set('email', 'new@example.test');
    s.page.chooseRole(role.key);
    s.page.toggle('b1', true);
    void s.page.create();
    return { ...s, setScope, navigate };
  }

  it('sends the chosen barangays with the role and nothing else when this server saves them', async () => {
    const s = await createWith(vi.fn(async () => given(['Synthetic barangay'])));
    await until(
      () => s.navigate.mock.calls.length === 1,
      () => s.fixture.detectChanges(),
    );
    expect(s.api.applyRole).toHaveBeenCalledExactlyOnceWith('u1', role.key, 1, ['b1']);
    expect(s.setScope).not.toHaveBeenCalled();
  });

  it('an account that has its role reads as made when the next page can’t be loaded, and isn’t sent again (25 Dec 2026)', async () => {
    const s = await createWith(
      vi.fn(async () => given(['Synthetic barangay'])),
      giver,
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
    );
    await until(
      () => s.page.notice().includes('The next page didn’t open'),
      () => s.fixture.detectChanges(),
    );
    expect(s.page.notice()).toBe(
      'Account created with the role Synthetic barangay role. The next page didn’t open: press Open Synthetic new staff in Admin users to go on.',
    );
    expect(s.page.roleProblem()).toBe('');
    s.fixture.detectChanges();
    const links = [...(s.fixture.nativeElement as HTMLElement).querySelectorAll('a')].map((a) => a.textContent!.trim());
    expect(links).toContain('Open Synthetic new staff in Admin users');
    // The form is empty again, so the same person isn't sent a second time.
    expect(s.page.form()).toEqual({ name: '', email: '', role_title: '' });
    expect(s.page.roleKey()).toBe('');
    expect(s.page.canSubmit()).toBe(false);
    expect(s.api.create).toHaveBeenCalledTimes(1);
    expect(s.api.applyRole).toHaveBeenCalledTimes(1);
  });

  it('saves them on their own afterwards, as before, when an older server leaves them out', async () => {
    const s = await createWith(vi.fn(async () => given([])));
    await until(
      () => s.setScope.mock.calls.length === 1,
      () => s.fixture.detectChanges(),
    );
    expect(s.api.applyRole).toHaveBeenCalledExactlyOnceWith('u1', role.key, 1, ['b1']);
    expect(s.setScope).toHaveBeenCalledWith('u1', ['Synthetic barangay'], {}, 2);
  });

  it('without Permissions, gives the role alone, as before, and says the barangays were not set', async () => {
    const noPermissions: Person = { ...person, tabs: { access: { subs: ['admin-users', 'roles'], items } } };
    const s = await createWith(
      vi.fn(async () => given([])),
      noPermissions,
    );
    await until(
      () => s.navigate.mock.calls.length === 1,
      () => s.fixture.detectChanges(),
    );
    expect(s.api.applyRole).toHaveBeenCalledExactlyOnceWith('u1', role.key, 1, undefined);
    expect(s.setScope).not.toHaveBeenCalled();
  });

  it('names the Barangays field when the server refuses the barangays, and sends nothing more', async () => {
    const refused = new ApiError(400, 'VALIDATION_FAILED', 'x', [
      { path: '/barangays', message: 'Unknown barangay: Synthetic place.', field: 'barangays' },
    ]);
    const s = await createWith(vi.fn().mockRejectedValue(refused));
    await until(
      () => !!s.page.roleProblem(),
      () => s.fixture.detectChanges(),
    );
    expect(s.page.roleProblem()).toBe(
      "The account was created, but the role Synthetic barangay role couldn't be given (Some details need fixing. Barangays: Unknown barangay: Synthetic place.). Give it on their page.",
    );
    expect(s.setScope).not.toHaveBeenCalled();
    expect(s.navigate).not.toHaveBeenCalled();
  });
});

describe('Create staff account: place names for the role preview (live test, 19 Dec 2026)', () => {
  const paths: string[] = [];
  beforeEach(() => {
    paths.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClient,
          useValue: {
            get: vi.fn(async (path: string) => {
              paths.push(path);
              if (path === '/barangays') return { items: [{ id: 'b1', name: 'Synthetic barangay' }] };
              if (path === '/staff/coordination-context')
                return { choices: { offices: [{ id: 'o2', name: 'Directory office' }], events: [] } };
              return { items: [], offices: [{ id: 'o1', name: 'Synthetic office' }], next_cursor: null };
            }),
          },
        },
      ],
    });
  });
  const places = (s: ReturnType<typeof setup>) => (s.page as unknown as { places: () => Map<string, string> }).places();

  it('names offices from the office lists for someone without the Coordination directory, and never asks it', async () => {
    const s = setup();
    s.fixture.detectChanges();
    await until(
      () => places(s).size === 2,
      () => s.fixture.detectChanges(),
    );
    expect(places(s).get('o1')).toBe('Synthetic office');
    expect(places(s).get('b1')).toBe('Synthetic barangay');
    expect(paths).not.toContain('/staff/coordination-context');
  });

  it("names them from the Coordination directory's choices, as before, for someone who may open it", async () => {
    const reader: Person = {
      ...person,
      tabs: { ...person.tabs, sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } },
    };
    const s = setup({ person: reader });
    s.fixture.detectChanges();
    await until(
      () => places(s).size === 2,
      () => s.fixture.detectChanges(),
    );
    expect(places(s).get('o2')).toBe('Directory office');
    expect(paths).toContain('/staff/coordination-context');
  });
});
