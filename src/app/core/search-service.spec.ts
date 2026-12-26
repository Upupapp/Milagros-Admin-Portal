import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { fakeBackend } from '../../testing/fake-api';
import { STAFF_ME } from '../../testing/staff-me.fixtures';
import { until } from '../../testing/until';
import { AccessService, StaffMe } from './access';
import { API_CONFIG } from './api-config';
import { SearchService } from './search-service';
import { StaffPassword } from './staff-password';

/** What staff look for can be a person's name, and the municipality's computers are shared (25 Dec 2026). A sample name only. */
describe('recent searches', () => {
  const NAME = 'Sample Resident';
  const forget = () => {
    localStorage.clear();
    sessionStorage.clear();
  };
  beforeEach(forget);
  afterEach(forget);

  function signedInAs(id: string) {
    const access = TestBed.inject(AccessService);
    access.signIn(id);
    return { access, searches: TestBed.inject(SearchService) };
  }
  const stored = () => JSON.stringify([...Object.entries(localStorage), ...Object.entries(sessionStorage)]);

  it('are offered while the person works, and never kept in the browser', () => {
    const { access, searches } = signedInAs('sa');
    searches.remember(NAME);
    searches.remember('ayuda');
    expect(searches.recent()).toEqual(['ayuda', NAME]);
    // Their access checked again, as the portal does every few minutes: still the same person.
    access.update('sa', (p) => ({ ...p }));
    TestBed.tick();
    expect(searches.recent()).toEqual(['ayuda', NAME]);
    expect(stored()).not.toContain(NAME);
  });

  it('are forgotten at sign-out, whoever signs in next', () => {
    const { access, searches } = signedInAs('sa');
    for (const next of ['sa', 'mswdo2']) {
      searches.remember(NAME);
      access.signOut();
      TestBed.tick();
      access.signIn(next);
      expect(searches.recent()).toEqual([]);
    }
  });

  it('what the Super Admin looks for while viewing the portal as someone is not offered to that person', async () => {
    const { access, searches } = signedInAs('sa');
    await access.viewAs('mswdo2');
    searches.remember(NAME);
    expect(searches.recent()).toEqual([NAME]);
    access.signOut();
    access.signIn('mswdo2');
    expect(searches.recent()).toEqual([]);
  });

  it('those an earlier version kept in the browser are taken away', () => {
    localStorage.setItem('milagros-admin.searches.v1', JSON.stringify([NAME]));
    localStorage.setItem('milagros-admin.searches.v2', JSON.stringify({ sa: [NAME] }));
    const { searches } = signedInAs('sa');
    expect(searches.recent()).toEqual([]);
    expect(stored()).not.toContain(NAME);
  });
});

/** B12 and B24, 26 Dec 2026. The staff names are made up. */
describe('staff and tasks in the live search', () => {
  let api: ReturnType<typeof fakeBackend>;
  const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    person_id: id,
    name,
    role: 'Barangay staff',
    role_key: null,
    super_admin: false,
    scope: ['Tawad'] as string[] | 'lgu',
    disabled_at: null as string | null,
    ...over,
  });
  /** Everyone the server knows; it sends two at a time. */
  let staff: ReturnType<typeof row>[];
  let down: boolean;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    down = false;
    staff = [
      row('sa', 'Super Admin', { role: 'Super Admin', super_admin: true, scope: 'lgu' }),
      row('clerk1', 'Sample Clerk One'),
      row('clerk2', 'Sample Clerk Two', { disabled_at: '2026-12-01T00:00:00Z' }),
      row('clerk3', 'Sample Clerk Three', { scope: [] }),
    ];
    api = fakeBackend();
    api.on((c) => {
      if (c.path === '/auth/methods') return { status: 200, body: { provider: 'mock', password: true, password_change: true } };
      if (c.path === '/staff/search') return { status: 200, body: { items: [] } };
      if (c.method !== 'GET' || c.path !== '/staff/users') return undefined;
      if (down) return { status: 503, body: { error: { code: 'UNAVAILABLE', message: 'down' } } };
      const from = Number(new URLSearchParams(c.search).get('cursor') ?? 0);
      return {
        status: 200,
        body: { items: staff.slice(from, from + 2), next_cursor: from + 2 < staff.length ? String(from + 2) : null },
      };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
    localStorage.clear();
  });

  async function signedIn(as = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(as + '@milagros-admin.test', 'demo');
    const searches = TestBed.inject(SearchService);
    const found = (query: string, type: 'person' | 'action') => searches.search(query).filter((h) => h.type === type);
    return {
      access,
      searches,
      people: (query: string) => found(query, 'person'),
      tasks: (query: string) => found(query, 'action').map((h) => h.title + ' ' + h.link.join('/')),
      lists: () => api.calls.filter((c) => c.path === '/staff/users').length,
    };
  }

  it("a name opens that person's page in Admin users, also one's own", async () => {
    const t = await signedIn();
    for (const [name, id] of [
      ['Sample Clerk One', 'clerk1'],
      ['Super Admin', 'sa'],
    ]) {
      const hit = t.people(name).find((h) => h.title === name)!;
      expect(hit.link.join('/')).toBe('//access/admin-users');
      expect(hit.params).toEqual({ person: id });
    }
  });

  it('using the search reads everyone: past the first page, turned off, and without barangays', async () => {
    const t = await signedIn();
    // Signing in reads one page, so the first screen doesn't wait for the rest.
    expect(t.lists()).toBe(1);
    expect(t.people('Sample Clerk')).toHaveLength(1);
    t.searches.askRecords('sample clerk');
    await until(() => t.people('Sample Clerk').length === 3);
    const line = (name: string) => t.people(name).find((h) => h.title === name)!.subtitle;
    expect(line('Sample Clerk One')).toBe('Barangay staff · Brgy. Tawad');
    expect(line('Sample Clerk Two')).toBe('Barangay staff · Brgy. Tawad · Turned off');
    expect(line('Sample Clerk Three')).toBe('Barangay staff · No barangays yet');
  });

  it('an account made meanwhile is found; the list is not read again at every letter; no answer keeps it', async () => {
    const started = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: started });
    const t = await signedIn();
    t.searches.askRecords('sample');
    await until(() => t.people('Sample Clerk').length === 3);
    const read = t.lists();
    staff.push(row('clerk4', 'Sample Clerk Four'));
    t.searches.askRecords('sample c');
    t.searches.askRecords('sample cl');
    expect(t.lists()).toBe(read);
    // A minute later, on a dropped line.
    vi.setSystemTime(started + 61_000);
    down = true;
    t.searches.askRecords('sample cle');
    await until(() => t.lists() > read);
    expect(t.people('Sample Clerk')).toHaveLength(3);
    // The line is back: asked again some seconds later. The clock goes on, since the refused answer can still be on its way.
    down = false;
    let now = started + 61_000;
    await until(
      () => t.people('Sample Clerk Four').some((h) => h.title === 'Sample Clerk Four'),
      () => {
        vi.setSystemTime((now += 1_000));
        t.searches.askRecords('sample clerk');
      },
    );
  });

  it('finds the three tasks that have a page, each only for whoever can finish it there', async () => {
    const t = await signedIn();
    await TestBed.inject(StaffPassword).ask();
    expect(t.tasks('create account')).toContain('Create staff account /access/admin-users/create');
    expect(t.tasks('new role')).toContain('New role /access/roles/new');
    expect(t.tasks('change password')).toEqual(['Change password /account/password']);
    // Seeing the portal as someone, none of them can be done.
    await t.access.viewAs('mswdo2');
    for (const words of ['create account', 'new role', 'change password']) expect(t.tasks(words)).toEqual([]);
  });

  it('Grant on Admin users alone makes no account: the task goes by Grant on Permissions, as its page does', async () => {
    const holds = (items: Record<string, string[]>) => {
      const me = structuredClone(STAFF_ME.mswdo2) as StaffMe;
      me.sidebar.push({
        key: 'access',
        label: 'Access control',
        cluster: 'Administration',
        lgu_only: true,
        actions: ['View', 'Grant', 'Revoke'],
        subs: [
          { label: 'Admin users', slug: 'admin-users' },
          { label: 'Roles', slug: 'roles' },
        ],
        visible_barangays: null,
      });
      me.person.tabs['access'] = { subs: ['admin-users', 'roles'], items };
      return me;
    };
    let me = holds({ 'Admin users': ['View', 'Grant'], Roles: ['View', 'Grant'] });
    api.on((c) => (c.path === '/staff/me' ? { status: 200, body: me } : undefined));
    const t = await signedIn('mswdo2');
    expect(t.tasks('create account')).toEqual([]);
    expect(t.tasks('new role')).toEqual([]);
    me = holds({ 'Admin users': ['View'], Roles: ['View'], Permissions: ['View', 'Grant'] });
    await t.access.refresh();
    expect(t.tasks('create account')).toHaveLength(1);
    // First of all: words that mean the same find other tasks too, further down.
    expect(t.tasks('new role')[0]).toBe('New role /access/roles/new');
  });

  it('"status labels" finds Status labels, not Barangays', async () => {
    const t = await signedIn();
    expect(
      t.searches
        .search('status labels')
        .filter((h) => h.type === 'page')
        .map((h) => h.title),
    ).toEqual(['Status labels']);
  });
});
