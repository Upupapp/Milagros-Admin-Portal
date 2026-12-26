import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService, TabGrant } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { DOMAINS, OfficeDomain } from '../../core/office-access-api';
import { Toasts } from '../../core/toast';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { permissionCatalog } from '../../../testing/permission-catalog';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';

const MDRRMO = { id: '00000000-0000-4000-8000-000000000001', name: 'MDRRMO' };
const MSWDO = { id: '00000000-0000-4000-8000-000000000002', name: 'MSWDO' };
const WAREHOUSE = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Sample warehouse', office_id: MDRRMO.id };
const OTHER_WAREHOUSE = { id: '00000000-0000-4000-8000-0000000000a2', name: 'Second warehouse', office_id: MSWDO.id };
const CENTRE = { id: '00000000-0000-4000-8000-0000000000c1', state: { profile: { name: 'Sample center' } } };
const EVENT = { id: '00000000-0000-4000-8000-0000000000e1', name: 'Sample disaster' };
const EXTRA: Partial<Record<OfficeDomain, string>> = {
  command: 'event_ids',
  evacuation: 'receiving_centre_ids',
  relief: 'warehouse_ids',
};
const RELIEF: TabGrant = { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } };
const PERSON = '/access/permissions?person=rosa';

/** Someone other than the Super Admin who may set what people can do. */
function administrator(actions = ['View', 'Grant', 'Revoke'], subs = ['admin-users', 'permissions', 'roles']) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!,
    items = { 'Admin users': ['View'], Roles: ['View'], Permissions: actions };
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Municipal Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}
interface Holder {
  version: number;
  office_ids: string[];
  extra: string[] | null;
}

describe("one staff member's page", () => {
  let api: ReturnType<typeof fakeBackend>;
  let me: ReturnType<typeof administrator>;
  let may: { grant: boolean; revoke: boolean };
  let user: Record<string, unknown> & {
    version: number;
    person_id: string;
    role_key: string | null;
    person: { tabs: Record<string, TabGrant> };
  };
  let role: Record<string, unknown> | null;
  let held: Partial<Record<OfficeDomain, Holder>>;
  let area: { version: number; scope: Record<string, unknown> | null };
  let reviews: { id: string; version: number; active: boolean }[];
  /** Answers before the rest: a refusal, a lost answer, or a colleague who saves first. */
  let first: ((c: Call) => ReturnType<typeof envelope> | undefined) | null;

  /** What this person can open, and their role gives the same. */
  function gives(tabs: Record<string, TabGrant>, also: Record<string, unknown> = {}) {
    user = {
      id: 'u-rosa',
      person_id: 'rosa',
      name: 'Rosa Sample',
      email: null,
      role: 'Desk Staff',
      role_key: 'desk',
      super_admin: false,
      scope: 'lgu',
      tab_count: 1,
      disabled_at: null,
      demo: false,
      version: 4,
      ...also,
      person: {
        id: 'rosa',
        name: 'Rosa Sample',
        role: 'Desk Staff',
        superAdmin: false,
        scope: 'lgu',
        tabs: structuredClone(tabs),
      } as never,
    };
    role = {
      key: 'desk',
      title: 'Desk Staff',
      office: 'MDRRMO',
      scope: 'lgu',
      grant: structuredClone(tabs),
      contacts: null,
      offices: null,
    };
  }

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    me = administrator();
    may = { grant: true, revoke: true };
    gives({ sakuna: RELIEF });
    held = { relief: { version: 1, office_ids: [MDRRMO.id], extra: [WAREHOUSE.id] } };
    area = { version: 0, scope: null };
    reviews = [];
    first = null;
    api = fakeBackend();
    const conflict = () => envelope(409, 'VERSION_CONFLICT', 'The record changed; reload and retry');
    const control = () => ({
      contract: 'S07-INTAKE-ASSIGNMENTS-1',
      target: { user_id: 'u-rosa', person_id: 'rosa', label: 'Rosa Sample', active: true },
      capabilities: { grant: { allowed: true, reasons: [] }, revoke: { allowed: true, reasons: [] } },
      assignments: reviews.map((r) => ({
        ...r,
        person_id: 'rosa',
        scope: { kind: 'tulong_overall' },
        recorded_at: '2026-12-26T00:00:00Z',
      })),
      programs: [],
      server_time: '2026-12-26T00:00:00Z',
    });
    api.on((c) => {
      const said = first?.(c);
      if (said) return said;
      const auth = c.headers['authorization'] ?? '',
        sa = auth.startsWith('Bearer tok-sa-'),
        is = (method: string, path: string) => c.method === method && c.path === path,
        body = c.body as Record<string, never> & { expected_version: number };
      if (is('GET', '/staff/me') && auth.startsWith('Bearer tok-editor1-')) return { status: 200, body: me };
      if (is('GET', '/staff/access/catalog')) return { status: 200, body: permissionCatalog(may.grant, may.revoke) };
      if (c.method === 'GET' && ['/staff/users/rosa', '/staff/users/u-rosa'].includes(c.path)) return { status: 200, body: user };
      if (is('PUT', '/staff/users/u-rosa/grants')) {
        if (body.expected_version !== user.version) return conflict();
        user = { ...user, version: user.version + 1, scope: body['scope'], person: { ...user.person, tabs: body['tabs'] } };
        return { status: 200, body: user };
      }
      if (is('GET', '/staff/roles/desk')) return role ? { status: 200, body: role } : envelope(404, 'NOT_FOUND');
      const list = DOMAINS.find((d) => d.listPath === c.path);
      if (c.method === 'GET' && list) {
        if (list.superAdminOnly && !sa) return envelope(403, 'SUPER_ADMIN_ONLY');
        const h = held[list.key],
          key = EXTRA[list.key];
        const row = h && {
          person_id: 'rosa',
          office_ids: h.office_ids,
          version: h.version,
          updated_at: null,
          ...(key ? { [key]: h.extra } : {}),
        };
        return { status: 200, body: { items: row ? [row] : [], offices: [MDRRMO, MSWDO], next_cursor: null } };
      }
      const one = DOMAINS.find((d) => c.path === d.listPath + (d.superAdminOnly ? '/profile-rosa' : '/rosa'));
      if (c.method === 'PUT' && one) {
        const now = held[one.key]?.version ?? 0,
          key = EXTRA[one.key];
        if (body.expected_version !== now) return conflict();
        held[one.key] = { version: now + 1, office_ids: body['office_ids'], extra: key ? body[key] : [] };
        return { status: 200, body: { person_id: 'rosa', version: now + 1 } };
      }
      if (is('GET', '/staff/relief-access-targets/rosa'))
        return { status: 200, body: { target: { user_id: 'u-rosa', person_id: 'rosa', profile_id: 'profile-rosa', disabled: false } } };
      if (is('GET', '/staff/coordination-access/rosa')) return { status: 200, body: { person_id: 'rosa', ...area } };
      if (is('PUT', '/staff/coordination-access/rosa')) {
        if (body.expected_version !== area.version) return conflict();
        const { expected_version, ...scope } = body;
        area = { version: expected_version + 1, scope };
        return { status: 200, body: { person_id: 'rosa', ...area } };
      }
      if (is('GET', '/staff/coordination-context'))
        return {
          status: 200,
          body: { person_id: 'sa', super_admin: true, scope: null, actions: [], choices: { offices: [MDRRMO, MSWDO], events: [EVENT] } },
        };
      if (is('GET', '/barangays'))
        return {
          status: 200,
          body: {
            items: [
              { id: 'tawad', name: 'Tawad' },
              { id: 'bacolod', name: 'Bacolod' },
            ],
          },
        };
      if (is('GET', '/staff/relief-intake-assignments/rosa')) return { status: 200, body: control() };
      if (is('PUT', '/staff/relief-intake-assignments/rosa')) {
        reviews = reviews.map((r) => ({ ...r, active: false, version: r.version + 1 }));
        return { status: 200, body: { original: {}, current: control() } };
      }
      if (is('GET', '/staff/command-context'))
        return { status: 200, body: { person_id: 'sa', offices: [MDRRMO, MSWDO], barangays: [], event_ids: null } };
      if (is('GET', '/staff/command-events')) return { status: 200, body: { items: [EVENT], next_cursor: null } };
      if (is('GET', '/staff/centre-profiles')) return { status: 200, body: { items: [CENTRE], next_cursor: null } };
      if (is('GET', '/staff/relief-context'))
        return { status: 200, body: { inventory: { warehouses: [WAREHOUSE, OTHER_WAREHOUSE] }, office_ids: null, warehouse_ids: null } };
      return undefined;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(AccessService).signOut();
    api.restore();
  });

  async function open(url = PERSON, as = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const router = TestBed.inject(Router),
      body = harness.routeNativeElement!.ownerDocument.body,
      settle = (ready: () => boolean) => until(ready, () => harness.detectChanges()),
      text = (sel = '') => ((sel ? body.querySelector(sel) : body)?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      press = (label: string, sel = 'button') => {
        const b = Array.from(body.querySelectorAll<HTMLElement>(sel)).find((x) => x.textContent!.replace(/\s+/g, ' ').trim() === label);
        if (!b) throw new Error('No button ' + label + ' in ' + sel);
        b.click();
        harness.detectChanges();
      },
      /** Opens a section of the tick list. */
      section = (name: string) => {
        Array.from(body.querySelectorAll<HTMLButtonElement>('button.pick'))
          .find((b) => b.querySelector('.nm')!.textContent!.trim() === name)!
          .click();
        harness.detectChanges();
      },
      page = (key: string) => body.querySelector<HTMLInputElement>(`[data-page="sakuna/${key}"] .ph input`)!,
      tick = (box: HTMLInputElement) => {
        box.click();
        harness.detectChanges();
      },
      box = (label: string) =>
        Array.from(body.querySelectorAll<HTMLLabelElement>('app-tick-list label'))
          .find((l) => l.textContent!.trim() === label)!
          .querySelector('input')!,
      /** Compared as it stands: this test browser finds nothing for a selector with an "&" in it. */
      list = (label: string) => [...body.querySelectorAll('select')].find((x) => x.getAttribute('aria-label') === label),
      choose = (label: string, value: string) => {
        const s = list(label)!;
        s.value = value;
        s.dispatchEvent(new Event('change', { bubbles: true }));
        harness.detectChanges();
      },
      bar = () => text('[aria-label="Not saved yet"]'),
      said = vi.spyOn(TestBed.inject(Toasts), 'success'),
      ready = () => settle(() => !!body.querySelector('button.pick'));
    return { harness, router, body, settle, text, press, section, page, tick, box, list, choose, bar, said, ready };
  }
  const puts = (path: string) => api.calls.filter((c) => c.method === 'PUT' && c.path === path).map((c) => c.body);
  const reads = (path: string) => api.calls.filter((c) => c.method === 'GET' && c.path === path).length;
  const GRANTS = '/staff/users/u-rosa/grants';

  it('names the person, their role and barangays in the green top, with the tabs beside the way back, and nothing waits', async () => {
    const { ready, text, body, bar } = await open();
    await ready();
    expect(text('h1')).toBe('Rosa Sample');
    expect(text('.banner')).toContain('Desk Staff · Whole LGU');
    expect(text('a.pback')).toBe('Admin users');
    expect(body.querySelector('a.pback')!.getAttribute('href')).toBe('/access/admin-users?person=rosa');
    expect(Array.from(body.querySelectorAll('app-person-tabs a')).map((a) => a.textContent!.trim())).toEqual([
      'What they can do',
      'Offices',
      'Emergency contacts',
      'Relief reviews',
    ]);
    expect(bar()).toBe('');
    // Nothing is missing and nothing differs from the role, so nothing else stands above the list.
    expect(body.querySelector('.needs')).toBeNull();
    // One person is read, not everybody (signing in asks for the first hundred, for the search at the top); the audit log never.
    expect(api.calls.filter((c) => c.path === '/staff/users' && !c.search.includes('limit=100'))).toEqual([]);
    expect(api.calls.some((c) => c.path.includes('audit'))).toBe(false);
  });

  it("gives a page with their role's office in one Save, then goes back to the person (owner, 18 Dec 2026)", async () => {
    const { ready, section, page, tick, bar, press, settle, router, said } = await open();
    await ready();
    section('Sakuna');
    tick(page('command-and-response'));
    await settle(() => bar().includes('offices for Incident reports'));
    expect(bar()).toContain('Not saved: 1 to give, offices for Incident reports.');
    expect(puts(GRANTS)).toEqual([]);
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(router.url).toBe('/access/admin-users?person=rosa');
    expect(puts(GRANTS)).toEqual([
      {
        scope: 'lgu',
        tabs: {
          sakuna: {
            subs: ['relief-and-logistics', 'command-and-response'],
            items: { 'Relief & logistics': ['View'], 'Command & response': ['View'] },
          },
        },
        expected_version: 4,
      },
    ]);
    expect(puts('/staff/command-office-access/rosa')).toEqual([{ expected_version: 0, office_ids: [MDRRMO.id], event_ids: null }]);
    // What was there already is not sent again.
    expect(puts('/staff/relief-access/profile-rosa')).toEqual([]);
    expect(said.mock.calls[0][0]).toMatch(/^Saved\. Rosa Sample sees the change within 5 minutes/);
  });

  it('leaves an office that was set for them alone when another page is ticked', async () => {
    held.command = { version: 3, office_ids: [MSWDO.id], extra: null };
    const { ready, section, page, tick, bar, settle } = await open();
    await ready();
    section('Sakuna');
    tick(page('command-and-response'));
    await settle(() => reads('/staff/command-office-access') > 0 && bar().includes('1 to give'));
    expect(bar()).not.toContain('offices for');
  });

  it('a section that is taken away takes its office and the relief review along, unless that is unticked', async () => {
    const work = {
      subs: ['relief-and-logistics', 'command-and-response'],
      items: { 'Relief & logistics': ['View', 'Release relief'], 'Command & response': ['View'] },
    };
    gives({ sakuna: work, tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Approve'] } } });
    held.command = { version: 1, office_ids: [MDRRMO.id], extra: null };
    reviews = [{ id: 'r1', version: 2, active: true }];
    const { ready, section, page, tick, bar, press, settle, router, body, text } = await open();
    await ready();
    await settle(() => reads('/staff/relief-intake-assignments/rosa') > 0);
    section('Sakuna');
    tick(page('relief-and-logistics'));
    await settle(() => bar().includes('1 relief review to take off'));
    expect(bar()).toContain('1 to take away, offices for Relief & logistics, 1 relief review to take off');
    expect(text('.needs')).toContain('Also take off their offices for Relief & logistics and 1 relief review');
    const along = body.querySelector<HTMLInputElement>('.needs input')!;
    tick(along);
    expect(bar()).toContain('Not saved: 1 to take away.');
    tick(along);
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts('/staff/relief-access/profile-rosa')).toEqual([{ expected_version: 1, office_ids: [], warehouse_ids: [] }]);
    expect(puts('/staff/relief-intake-assignments/rosa')).toMatchObject([
      { expected_version: 2, scope: { kind: 'tulong_overall' }, active: false },
    ]);
  });

  it('a refused save holds on to nothing: with the tick back, neither its office nor the relief review waits any more', async () => {
    gives({
      sakuna: {
        subs: ['relief-and-logistics', 'command-and-response'],
        items: { 'Relief & logistics': ['View', 'Release relief'], 'Command & response': ['View'] },
      },
    });
    held.command = { version: 1, office_ids: [MDRRMO.id], extra: null };
    reviews = [{ id: 'r1', version: 2, active: true }];
    const { ready, section, page, tick, bar, press, settle, text } = await open();
    await ready();
    await settle(() => reads('/staff/relief-intake-assignments/rosa') > 0);
    section('Sakuna');
    tick(page('relief-and-logistics'));
    await settle(() => bar().includes('1 to take away, offices for Relief & logistics, 1 relief review to take off'));
    first = (c) => (c.method === 'PUT' ? envelope(403, 'MISSING_ACTION', 'You need Revoke') : undefined);
    press('Save');
    await settle(() => bar().includes('Not saved: what they can do.'));
    // What goes along is still a choice, and it goes back with the tick.
    expect(text('.needs')).toContain('Also take off their offices for Relief & logistics and 1 relief review');
    tick(page('relief-and-logistics'));
    expect(bar()).toBe('');
    expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('someone else saved first: my ticks stand on top of theirs, theirs is named and kept, and Save goes on', async () => {
    const { ready, section, page, tick, bar, press, settle, router } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    const theirs = {
      subs: ['relief-and-logistics', 'damage-and-needs'],
      items: { 'Relief & logistics': ['View'], 'Damage & needs': ['View'] },
    };
    held.damage = { version: 1, office_ids: [MSWDO.id], extra: [] };
    user = { ...user, version: 9, person: { ...user.person, tabs: { sakuna: theirs } } };
    press('Save');
    await settle(() => bar().includes('Someone else saved this staff member meanwhile'));
    expect(bar()).toContain('gave Sakuna › Damage & needs: View');
    expect(page('hotlines').checked).toBe(true);
    expect(page('damage-and-needs').checked).toBe(true);
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts(GRANTS).at(-1)).toMatchObject({ expected_version: 9, tabs: { sakuna: { subs: [...theirs.subs, 'hotlines'] } } });
  });

  it('someone else saved the same and more: nothing is left to save, and the page says so', async () => {
    const { ready, section, page, tick, bar, press, settle, text } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    held.damage = { version: 1, office_ids: [MSWDO.id], extra: [] };
    first = (c) => {
      if (c.method !== 'PUT') return undefined;
      first = null;
      const { subs, items } = (c.body as { tabs: Record<string, TabGrant> }).tabs['sakuna'],
        theirs = { subs: [...subs, 'damage-and-needs'], items: { ...items, 'Damage & needs': ['View'] } };
      user = { ...user, version: 9, person: { ...user.person, tabs: { sakuna: theirs } } };
      return undefined;
    };
    press('Save');
    await settle(() => text().includes('Someone else saved the same meanwhile, so nothing is left to save.'));
    expect(bar()).toBe('');
    expect(page('hotlines').checked).toBe(true);
    expect(page('damage-and-needs').checked).toBe(true);
    expect(puts(GRANTS)).toHaveLength(1);
  });

  it('"No office" stays chosen when a colleague set another office meanwhile; theirs is named, and Save goes on', async () => {
    const { ready, press, settle, bar, list, choose } = await open();
    await ready();
    press('Offices', 'app-person-tabs a');
    await settle(() => !!list('Offices for Relief & logistics'));
    choose('Offices for Relief & logistics', 'none');
    // Since the page was opened a second Super Admin put the MSWDO there, with its warehouse.
    held.relief = { version: 2, office_ids: [MSWDO.id], extra: [OTHER_WAREHOUSE.id] };
    press('Save');
    press('Save anyway', '[role=alertdialog] button');
    await settle(() => bar().includes('Someone else changed the offices for Relief & logistics meanwhile (now MSWDO'));
    expect(bar()).toContain('What you chose is still here. Look at it, then press Save again.');
    expect(list('Offices for Relief & logistics')!.value).toBe('none');
    press('Save');
    press('Save anyway', '[role=alertdialog] button');
    await settle(() => puts('/staff/relief-access/profile-rosa').length === 2);
    expect(puts('/staff/relief-access/profile-rosa').at(-1)).toEqual({ expected_version: 2, office_ids: [], warehouse_ids: [] });
  });

  it('who only changed the disasters leaves the office alone that a colleague set meanwhile', async () => {
    gives({ sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } });
    held = { command: { version: 1, office_ids: [MDRRMO.id], extra: null } };
    const { press, settle, bar, list, choose } = await open(PERSON + '&tab=offices');
    await settle(() => !!list('Disasters for Incident reports'));
    choose('Disasters for Incident reports', 'list');
    held.command = { version: 2, office_ids: [MSWDO.id], extra: null };
    press('Save');
    await settle(() => bar().includes('Someone else changed the offices for Incident reports meanwhile (now MSWDO'));
    expect(bar()).toContain('What you changed is on top of that.');
    press('Save');
    await settle(() => puts('/staff/command-office-access/rosa').length === 2);
    expect(puts('/staff/command-office-access/rosa').at(-1)).toEqual({ expected_version: 2, office_ids: [MSWDO.id], event_ids: [] });
  });

  it('an office ticked off that a colleague exchanged meanwhile: nothing is left to save, and the page says what is set now', async () => {
    const { ready, press, settle, bar, list, choose, box, tick, text } = await open();
    await ready();
    press('Offices', 'app-person-tabs a');
    await settle(() => !!list('Offices for Relief & logistics'));
    choose('Offices for Relief & logistics', 'list');
    tick(box('MDRRMO'));
    held.relief = { version: 2, office_ids: [MSWDO.id], extra: [OTHER_WAREHOUSE.id] };
    press('Save');
    press('Save anyway', '[role=alertdialog] button');
    await settle(() => text().includes('so nothing is left to save. The offices for Relief & logistics are now: MSWDO'));
    expect(bar()).toBe('');
  });

  it('only their number moved on (their name was changed): saved without a word about it', async () => {
    const { ready, section, page, tick, press, settle, router } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    user = { ...user, version: 9 };
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts(GRANTS)).toMatchObject([{ expected_version: 4 }, { expected_version: 9 }]);
  });

  it('no answer came: what is saved is read, and says that it arrived', async () => {
    const { ready, section, page, tick, press, settle, router } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    first = (c) => {
      if (c.method !== 'PUT') return undefined;
      first = null;
      user = { ...user, version: 5, person: { ...user.person, tabs: (c.body as { tabs: Record<string, TabGrant> }).tabs } };
      return envelope(503, 'UNAVAILABLE');
    };
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts(GRANTS)).toHaveLength(1);
  });

  it('no answer came and nothing can be read either: it says so, and Check now looks again before anything is sent twice', async () => {
    const { ready, section, page, tick, press, settle, bar, body } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    first = (c) => (c.path.startsWith('/staff/users/') ? envelope(503, 'UNAVAILABLE') : undefined);
    press('Save');
    await settle(() => bar().includes("we don't know if it was saved"));
    const save = body.querySelector<HTMLButtonElement>('[aria-label="Not saved yet"] .btn.primary')!;
    expect(save.disabled).toBe(true);
    expect(bar()).toContain('First see whether the last save arrived.');
    first = null;
    press('Check now');
    await settle(() => bar().includes("it wasn't saved"));
    expect(save.disabled).toBe(false);
    expect(page('hotlines').checked).toBe(true);
    expect(puts(GRANTS)).toHaveLength(1);
  });

  it('while nobody knows whether it was saved nothing else can be changed, so the bar with Check now stays', async () => {
    const { ready, section, page, tick, press, settle, bar, list } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    first = (c) => (c.path.startsWith('/staff/users/') ? envelope(503, 'UNAVAILABLE') : undefined);
    press('Save');
    await settle(() => bar().includes("we don't know if it was saved"));
    expect(page('hotlines').disabled).toBe(true);
    expect(page('damage-and-needs').disabled).toBe(true);
    press('Offices', 'app-person-tabs a');
    const offices = () => list('Offices for Relief & logistics');
    await settle(() => !!offices());
    expect(offices()!.disabled).toBe(true);
    expect(bar()).toContain('Check now');
    first = null;
    press('Check now');
    await settle(() => bar().includes("it wasn't saved"));
    expect(offices()!.disabled).toBe(false);
  });

  it('a save that is refused says why beside Save, and what was ticked stays', async () => {
    const { ready, section, page, tick, press, settle, bar, text } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    first = (c) => (c.method === 'PUT' ? envelope(403, 'MISSING_ACTION', 'You need Grant') : undefined);
    press('Save');
    await settle(() => !!text('[aria-label="Not saved yet"] [role=alert]'));
    expect(bar()).toContain('Not saved: 1 to give.');
    expect(page('hotlines').checked).toBe(true);
  });

  it('asks before it is left with a tick, an office or an emergency contact that is not saved', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { ready, section, page, tick, press, router, settle, choose, body, list } = await open();
    await ready();
    const leave = () => router.navigateByUrl('/access/audit-log');
    section('Sakuna');
    tick(page('hotlines'));
    expect(await leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith('Leave without saving? For Rosa Sample 1 to give would be lost.');
    press('Discard');

    press('Offices', 'app-person-tabs a');
    await settle(() => !!list('Offices for Relief & logistics'));
    choose('Offices for Relief & logistics', 'all');
    expect(await leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith(expect.stringContaining('offices for Relief & logistics'));
    press('Discard');

    press('Emergency contacts', 'app-person-tabs a');
    await settle(() => !!body.querySelector('app-person-contacts input[type=radio]'));
    body.querySelector<HTMLInputElement>('app-person-contacts input[type=radio]')!.click();
    expect(await leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith(expect.stringContaining('emergency contacts'));
    // From tab to tab of the same person nothing is lost, so nothing is asked.
    ask.mockClear();
    press('What they can do', 'app-person-tabs a');
    await ready();
    expect(ask).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    expect(await leave()).toBe(true);
  });

  it('someone else in the address asks too; who stays keeps the page and its address', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { ready, section, page, tick, router, settle, text } = await open();
    await ready();
    section('Sakuna');
    tick(page('hotlines'));
    await router.navigateByUrl('/access/permissions?person=other');
    await settle(() => ask.mock.calls.length > 0 && router.url === PERSON);
    expect(text('h1')).toBe('Rosa Sample');
    expect(page('hotlines').checked).toBe(true);
  });

  it('their last page or last office is taken away only after a question', async () => {
    const { ready, section, page, tick, press, settle, text, bar } = await open();
    await ready();
    section('Sakuna');
    tick(page('relief-and-logistics'));
    await settle(() => bar().includes('1 to take away'));
    press('Save');
    expect(text('[role=alertdialog]')).toContain('Rosa Sample keeps no page: they can still sign in, but see nothing.');
    expect(puts(GRANTS)).toEqual([]);
    press('Save anyway', '[role=alertdialog] button');
    await settle(() => puts(GRANTS).length === 1);
    expect(puts(GRANTS)[0]).toMatchObject({ tabs: {} });
  });

  it('someone who may only look reads one line why, and a plain list without one box', async () => {
    may = { grant: false, revoke: false };
    me = administrator(['View']);
    const look = await open(PERSON, 'editor1');
    await look.settle(() => look.text().includes('You can look only.'));
    expect(look.text()).toContain('You can look only. Ask the Super Admin if you need to change this.');
    expect(look.body.querySelector('input[type=checkbox], select')).toBeNull();
    expect(look.text('app-grant-editor')).toContain('Relief & logistics');
    expect(look.bar()).toBe('');
  });
  it('their own account, and the Super Admin: the true reason, and no boxes', async () => {
    gives(
      { access: { subs: ['permissions'], items: { Permissions: ['View', 'Grant', 'Revoke'] } } },
      { person_id: STAFF_ME.editor1.person.id },
    );
    const own = await open(PERSON, 'editor1');
    await own.settle(() => own.text().includes('This is your own account. Another administrator changes it.'));
    expect(own.body.querySelector('input[type=checkbox]')).toBeNull();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    gives({}, { super_admin: true });
    const top = await open(PERSON, 'editor1');
    await top.settle(() => top.text().includes('The Super Admin can do everything; there is nothing to set.'));
    expect(top.body.querySelector('app-grant-editor')).toBeNull();
  });

  it('a deleted person, a read that failed, and someone without Admin users each read their own reason and way out', async () => {
    first = (c) => (c.path === '/staff/users/rosa' ? envelope(503, 'UNAVAILABLE') : undefined);
    const x = await open();
    await x.settle(() => x.text().includes('This staff member couldn’t be read.'));
    first = null;
    x.press('Try again');
    await x.ready();
    expect(x.text('h1')).toBe('Rosa Sample');
    await x.router.navigateByUrl('/access/permissions?person=nobody');
    await x.settle(() => x.text().includes('This person is no longer in the list.'));
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    me = administrator(['View', 'Grant', 'Revoke'], ['permissions']);
    const y = await open(PERSON, 'editor1');
    await y.settle(() => y.text().includes('It needs "Admin users" among what you can do'));
    expect(y.text()).not.toContain('Try again');
  });

  it('marks what is extra and what was taken away against their role, with Take off and Give back', async () => {
    gives({ sakuna: RELIEF });
    user.person.tabs = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } } };
    held = {};
    const { ready, text, press, bar, settle } = await open();
    await ready();
    await settle(() => text('.needs').includes('Different from their role'));
    expect(text('.needs')).toContain('Different from their role, Desk Staff: 1 extra, 1 taken away');
    press('See them');
    press('Take off');
    press('Give back');
    await settle(() => bar().includes('1 to give, 1 to take away'));
    expect(text('.needs')).not.toContain('Different from their role');
    press('Discard');
    expect(bar()).toBe('');
    expect(text('.needs')).toContain('1 extra, 1 taken away');
  });

  it('Grant alone gives but takes nothing away; a tick of one’s own can be taken back', async () => {
    may = { grant: true, revoke: false };
    me = administrator(['View', 'Grant']);
    const { ready, section, page, tick, bar } = await open(PERSON, 'editor1');
    await ready();
    section('Sakuna');
    expect(page('relief-and-logistics').disabled).toBe(true);
    tick(page('hotlines'));
    expect(bar()).toContain('1 to give');
    expect(page('hotlines').disabled).toBe(false);
    tick(page('hotlines'));
    expect(bar()).toBe('');
  });

  it('Revoke alone takes away but gives nothing; what was just taken away can be put back', async () => {
    may = { grant: false, revoke: true };
    me = administrator(['View', 'Revoke']);
    const { ready, section, page, tick, bar } = await open(PERSON, 'editor1');
    await ready();
    section('Sakuna');
    expect(page('hotlines').disabled).toBe(true);
    tick(page('relief-and-logistics'));
    expect(bar()).toContain('1 to take away');
    expect(page('relief-and-logistics').disabled).toBe(false);
    tick(page('relief-and-logistics'));
    expect(bar()).toBe('');
  });

  it('what a tick still needs stands above the list: an office to give with one press, a program, a warehouse, a relief review', async () => {
    gives({
      sakuna: {
        subs: ['relief-and-logistics', 'command-and-response'],
        items: { 'Relief & logistics': ['View', 'Release relief'], 'Command & response': ['View'] },
      },
    });
    held = { relief: { version: 1, office_ids: [MDRRMO.id], extra: [] } };
    const { ready, text, press, bar, settle, router } = await open();
    await ready();
    await settle(() => text('.needs').includes('No relief review is set for them') && text('.needs').includes('Give them MDRRMO'));
    expect(text('.needs')).toContain('Incident reports: no office yet, so its list stays empty.');
    expect(text('.needs')).toContain('they also need View and Approve on a program, under Tulong.');
    expect(text('.needs')).toContain('No warehouse is chosen for them');
    press('Give them MDRRMO');
    expect(bar()).toContain('Not saved: offices for Incident reports.');
    press('Choose a warehouse');
    await settle(() => router.url.includes('tab=offices&domain=relief'));
  });

  it('while an office list is still being read, and when it failed, nobody is said to need an office', async () => {
    gives({ sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } });
    first = (c) => (c.path === '/staff/command-office-access' ? envelope(503, 'UNAVAILABLE') : undefined);
    const { ready, text, press, settle } = await open();
    await ready();
    expect(text()).not.toContain('no office yet');
    await settle(() => text('.needs').includes("Their offices for Incident reports couldn't be read."));
    expect(text()).not.toContain('no office yet');
    first = null;
    press('Try again');
    await settle(() => text('.needs').includes('Incident reports: no office yet'));
  });

  it('tells anyone but the Super Admin who sets the offices for relief, when they give that page (P21)', async () => {
    gives({ sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } } });
    const { ready, section, page, tick, text } = await open(PERSON, 'editor1');
    await ready();
    expect(text()).not.toContain('Only the Super Admin sets');
    section('Sakuna');
    tick(page('relief-and-logistics'));
    expect(text('.needs')).toContain('Only the Super Admin sets the offices for Relief & logistics. Ask them to, or its list stays empty.');
    expect(reads('/staff/relief-access')).toBe(0);
  });

  it('tells anyone but the Super Admin that the offices for relief stay, when they take that page away', async () => {
    gives({
      sakuna: { subs: ['hotlines', 'relief-and-logistics'], items: { Hotlines: ['View'], 'Relief & logistics': ['View'] } },
    });
    const { ready, section, page, tick, press, settle, router, said } = await open(PERSON, 'editor1');
    await ready();
    section('Sakuna');
    tick(page('relief-and-logistics'));
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(said.mock.calls.at(-1)![0]).toContain(
      'Any offices they have for Relief & logistics stay set until the Super Admin takes them off.',
    );
  });

  it('Offices: every section they can open at once, saved exactly as chosen, a warehouse only under its office', async () => {
    gives({
      sakuna: {
        subs: ['relief-and-logistics', 'command-and-response'],
        items: { 'Relief & logistics': ['View'], 'Command & response': ['View'] },
      },
    });
    held.command = { version: 7, office_ids: [MDRRMO.id], extra: null };
    held.alert = { version: 2, office_ids: [MSWDO.id], extra: [] };
    const { settle, body, text, choose, box, tick, press, bar } = await open(PERSON + '&tab=offices');
    await settle(() => !!body.querySelector('[data-section="alert"] select') && !!body.querySelector('[data-section="command"] select'));
    expect(text('app-person-offices')).toContain("Sections they can't open yet");
    expect(text('[data-section="alert"]')).toContain("Set, but they can't open it");
    choose('Offices for Incident reports', 'list');
    tick(box('MSWDO'));
    choose('Disasters for Incident reports', 'list');
    await settle(() => !!body.querySelector('[data-section="command"] app-tick-list'));
    tick(box('Sample disaster'));
    choose('Offices for Relief & logistics', 'list');
    tick(box('MSWDO'));
    tick(box('MDRRMO'));
    // Its warehouse goes with the office that was taken off.
    expect(text('[data-section="relief"]')).toContain('No warehouse');
    press('Choose warehouses');
    await settle(() => text('[data-section="relief"] app-tick-list').includes('Second warehouse'));
    expect(text('[data-section="relief"] app-tick-list')).not.toContain('Sample warehouse');
    tick(box('Second warehouse'));
    expect(bar()).toContain('offices for Incident reports and Relief & logistics');
    press('Save');
    await settle(() => puts('/staff/relief-access/profile-rosa').length === 1);
    expect(puts('/staff/command-office-access/rosa')).toEqual([
      { expected_version: 7, office_ids: [MDRRMO.id, MSWDO.id], event_ids: [EVENT.id] },
    ]);
    expect(puts('/staff/relief-access/profile-rosa')).toEqual([
      { expected_version: 1, office_ids: [MSWDO.id], warehouse_ids: [OTHER_WAREHOUSE.id] },
    ]);
    // Only what was changed is sent.
    expect(puts(GRANTS)).toEqual([]);
    expect(puts('/staff/alert-office-access/rosa')).toEqual([]);
  });

  it('Offices: when one part cannot be saved, the page says what is saved and what still waits', async () => {
    const { ready, section, page, tick, bar, press, settle } = await open();
    await ready();
    section('Sakuna');
    tick(page('command-and-response'));
    await settle(() => bar().includes('offices for Incident reports'));
    first = (c) =>
      c.method === 'PUT' && c.path.startsWith('/staff/command-office') ? envelope(409, 'ASSIGNMENT_TARGET_DISABLED') : undefined;
    press('Save');
    await settle(() => bar().includes('Saved: what they can do. Not saved: the offices for Incident reports.'));
    expect(bar()).toContain('Not saved: offices for Incident reports.');
    first = null;
    press('Save');
    await settle(() => puts('/staff/command-office-access/rosa').length === 2);
    expect(puts(GRANTS)).toHaveLength(1);
  });

  it('Offices: no answer for one section is one message with one button, and Check now finds that it was saved', async () => {
    const { ready, section, page, tick, bar, press, settle, text, router } = await open();
    await ready();
    section('Sakuna');
    tick(page('command-and-response'));
    await settle(() => bar().includes('offices for Incident reports'));
    first = (c) => {
      if (!c.path.startsWith('/staff/command-office-access')) return undefined;
      if (c.method === 'PUT') held.command = { version: 1, office_ids: [MDRRMO.id], extra: null };
      return envelope(503, 'UNAVAILABLE');
    };
    press('Save');
    await settle(() => bar().includes("we don't know if it was saved"));
    expect(bar()).toContain('Saved: what they can do. Not known yet: the offices for Incident reports.');
    expect(text()).not.toContain("couldn't be read");
    first = null;
    press('Check now');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts('/staff/command-office-access/rosa')).toHaveLength(1);
  });

  it('Emergency contacts: read when the tab opens, chosen by name, and saved with the page', async () => {
    gives({ sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } });
    held = {};
    const { ready, press, settle, body, text, box, tick, bar } = await open();
    await ready();
    expect(reads('/staff/coordination-access/rosa')).toBe(0);
    press('Emergency contacts', 'app-person-tabs a');
    await settle(() => !!body.querySelector('app-person-contacts input[type=radio]'));
    expect(text('app-person-contacts')).toContain('What they can do there: See contacts only (view only).');
    expect(text('app-person-contacts')).toContain('They see no contacts yet. Choose which ones.');
    const [all, some] = Array.from(body.querySelectorAll<HTMLInputElement>('app-person-contacts input[type=radio]'));
    tick(some);
    await settle(() => text('app-person-contacts').includes('Tawad'));
    // Nothing ticked is still nothing: no bar, and nothing to lose.
    expect(bar()).toBe('');
    tick(box('Tawad'));
    expect(bar()).toContain('Emergency contacts: tick at least one office first.');
    tick(box('MDRRMO'));
    tick(all);
    tick(some);
    // "All contacts" pressed by mistake: the ticks come back.
    expect(box('MDRRMO').checked).toBe(true);
    press('See the list');
    expect(text('[role=alertdialog]')).toContain('They see contacts of MDRRMO, in Tawad (until now no contacts yet)');
    press('Save', '[role=alertdialog] button');
    await settle(() => puts('/staff/coordination-access/rosa').length === 1);
    expect(puts('/staff/coordination-access/rosa')).toEqual([
      { lgu: false, office_ids: [MDRRMO.id], barangay_ids: ['tawad'], event_ids: [], centre_ids: [], expected_version: 0 },
    ]);
  });

  it('Emergency contacts: anyone but the Super Admin reads which ones, and is told who changes it', async () => {
    gives({ sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } });
    area = { version: 2, scope: { lgu: true, office_ids: [], barangay_ids: [], event_ids: [], centre_ids: [] } };
    const { settle, text, body } = await open(PERSON + '&tab=contacts', 'editor1');
    await settle(() => text('app-person-contacts').includes('all contacts in the LGU'));
    expect(text('app-person-contacts')).toContain('Only the Super Admin, signed in as themselves, can change which contacts someone sees.');
    expect(body.querySelector('app-person-contacts input')).toBeNull();
  });

  it("Emergency contacts given just now come with their role's contacts, and the message says so", async () => {
    const { ready, section, page, tick, press, settle, router, said } = await open();
    await ready();
    section('Sakuna');
    tick(page('coordination-directory'));
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts('/staff/coordination-access/rosa')).toMatchObject([
      { lgu: false, office_ids: [MDRRMO.id], barangay_ids: ['tawad', 'bacolod'] },
    ]);
    expect(said.mock.calls[0][0]).toContain('They see the emergency contacts of MDRRMO.');
  });

  it('Emergency contacts given just now: they come along right after the ticks, also when the save stops there', async () => {
    const { ready, section, page, tick, press, settle, bar } = await open();
    await ready();
    section('Sakuna');
    tick(page('coordination-directory'));
    tick(page('command-and-response'));
    await settle(() => bar().includes('offices for Incident reports'));
    first = (c) =>
      c.method === 'PUT' && c.path.startsWith('/staff/command-office') ? envelope(409, 'ASSIGNMENT_TARGET_DISABLED') : undefined;
    press('Save');
    await settle(() => bar().includes('Not saved: the offices for Incident reports.'));
    expect(bar()).toContain(
      'Saved: what they can do. They see the emergency contacts of MDRRMO. Not saved: the offices for Incident reports.',
    );
    expect(puts('/staff/coordination-access/rosa')).toHaveLength(1);
  });

  it('Emergency contacts given just now: they come along too when only Check now finds that the ticks were saved', async () => {
    const { ready, section, page, tick, press, settle, bar, router } = await open();
    await ready();
    section('Sakuna');
    tick(page('coordination-directory'));
    tick(page('command-and-response'));
    await settle(() => bar().includes('offices for Incident reports'));
    first = (c) => {
      if (!c.path.startsWith('/staff/users/')) return undefined;
      if (c.method === 'PUT')
        user = { ...user, version: 5, person: { ...user.person, tabs: (c.body as { tabs: Record<string, TabGrant> }).tabs } };
      return envelope(503, 'UNAVAILABLE');
    };
    press('Save');
    await settle(() => bar().includes("we don't know if it was saved"));
    // Not called "not saved" while nobody knows it.
    expect(bar()).toContain('Not known yet: what they can do.');
    expect(bar()).not.toContain('Not saved: what they can do.');
    first = null;
    press('Check now');
    await settle(() => bar().includes('The rest still waits: press Save.'));
    expect(bar()).toContain('That was saved after all. They see the emergency contacts of MDRRMO.');
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts('/staff/coordination-access/rosa')).toHaveLength(1);
    expect(puts('/staff/command-office-access/rosa')).toHaveLength(1);
    expect(puts(GRANTS)).toHaveLength(1);
  });

  it('Emergency contacts given after their tab was looked at: the page never says that no contacts are chosen', async () => {
    const { ready, section, page, tick, press, settle, router, body, bar, text } = await open();
    await ready();
    press('Emergency contacts', 'app-person-tabs a');
    await settle(() => !!body.querySelector('app-person-contacts input[type=radio]'));
    press('What they can do', 'app-person-tabs a');
    await ready();
    section('Sakuna');
    tick(page('coordination-directory'));
    expect(bar()).toContain('1 to give');
    expect(text()).not.toContain('No emergency contacts are chosen for them');
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(puts('/staff/coordination-access/rosa')).toHaveLength(1);
  });

  it('something that is no longer in the portal is named, and goes with the next save; a server that refuses it gets a way out', async () => {
    user.person.tabs = { ...user.person.tabs, tulong: { subs: ['old-page'], items: { 'Old program': ['View'] } } };
    const { ready, text, section, page, tick, press, bar, settle, router } = await open();
    await ready();
    expect(text('.needs')).toContain('No longer in the portal:');
    expect(text('.needs')).toContain('Old program');
    expect(bar()).toBe('');
    section('Sakuna');
    tick(page('hotlines'));
    first = (c) => (c.method === 'PUT' ? envelope(422, 'INVALID_GRANT') : undefined);
    press('Save');
    await settle(() => bar().includes('press Back to the role, then tick here again'));
    first = null;
    press('Save');
    await settle(() => router.url.startsWith('/access/admin-users'));
    expect(JSON.stringify(puts(GRANTS).at(-1))).not.toContain('Old program');
  });

  it("the account's own number and the old addresses all lead to this page", async () => {
    const { ready, router, settle, text } = await open('/access/permissions?person=u-rosa');
    await ready();
    await settle(() => router.url === PERSON);
    await router.navigateByUrl('/access/permissions/office-access?person=rosa&domain=relief');
    await settle(() => router.url === PERSON + '&tab=offices&domain=relief');
    await settle(() => text().includes('In Sakuna, they see only the records of the offices set here.'));
    await router.navigateByUrl('/access/permissions/operational?person=rosa');
    await settle(() => router.url === PERSON + '&tab=contacts');
    await settle(() => text().includes("They can't open Emergency contacts yet, so what is set here doesn't count until then."));
    // One line about that, not a second one below it that asks to choose contacts now.
    expect(text()).not.toContain('They see no contacts yet.');
  });
});
