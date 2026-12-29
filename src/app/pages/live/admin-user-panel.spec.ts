import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Toasts } from '../../core/toast';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';

const T0 = '2026-09-20T01:00:00.000Z';
const NAME = 'MSWDO Staff 2';
const VIEW_ONLY = { 'Admin users': ['View'] };
const PERMISSIONS = { ...VIEW_ONLY, Permissions: ['View', 'Grant', 'Revoke'] };
const TULONG = { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View'] } } };

/** A staff member (signed in as editor1) holding only these Access control subs and items. */
function adminMe(subs: string[], items: Record<string, string[]>) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}

describe('Admin users: one person (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });
  const calls = (path: string, method: string) => api.calls.filter((c) => c.path === path && c.method === method);
  const change = (more: Record<string, unknown>) => void Object.assign(fa.users[1], more);
  /** Giving a role as the server does it: the role's pages and its barangays (Milagros-Backend access/admin.ts `applyRole`). */
  function givesRoles() {
    api.on((c) => {
      if (c.method !== 'POST' || c.path !== '/staff/users/u-m2/apply-role') return undefined;
      const b = c.body as { role_key: string; barangays?: string[]; expected_version: number };
      const u = fa.users[1],
        role = fa.db['roles'].find((r) => r['key'] === b.role_key) as unknown as {
          title: string;
          scope: string;
          grant: Record<string, unknown>;
        };
      if (!role) return envelope(404, 'NOT_FOUND');
      if (b.expected_version !== u.version) return envelope(409, 'VERSION_CONFLICT');
      const scope = role.scope === 'lgu' ? 'lgu' : (b.barangays ?? (u.scope === 'lgu' ? [] : u.scope));
      change({ role_key: b.role_key, role: role.title, scope, person: { tabs: structuredClone(role.grant) }, version: u.version + 1 });
      return { status: 200, body: structuredClone(fa.users[1]) };
    }, true);
  }
  async function open(person = 'mswdo2', me?: ReturnType<typeof adminMe>) {
    if (me) api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: me } : undefined), true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword((me ? 'editor1' : 'sa') + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    TestBed.inject(Router).setUpLocationChangeListener();
    await harness.navigateByUrl('/access/admin-users?person=' + person);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const panel = () => body.querySelector<HTMLElement>('app-admin-user-panel [role=dialog]');
    const box = () => body.querySelector<HTMLElement>('[role=alertdialog]');
    const press = (el: HTMLElement | null | undefined) => {
      if (!el) throw new Error('Nothing to press');
      el.click();
      harness.detectChanges();
    };
    const labelled = (label: string) => panel()?.querySelector<HTMLElement>(`[aria-label="${label}"]`) ?? null;
    const button = (text: string) => Array.from(panel()?.querySelectorAll<HTMLElement>('button') ?? []).find((b) => words(b) === text);
    const confirm = () => press(box()?.querySelector<HTMLElement>('.btn.primary, .btn.danger'));
    const choose = (key: string) => {
      const s = box()!.querySelector('select')!;
      s.value = key;
      s.dispatchEvent(new Event('change', { bubbles: true }));
      harness.detectChanges();
    };
    /** What stands beside a label in the person's rows. */
    const row = (label: string) =>
      words(
        Array.from(panel()!.querySelectorAll('.rows > li'))
          .find((li) => words(li.querySelector('.k')) === label)
          ?.querySelector('.v'),
      );
    /** What a box says it changes, line by line: "Loses: Tulong". */
    const plan = () =>
      Array.from(box()!.querySelectorAll('.plan > div')).map((d) => words(d.querySelector('dt')) + ': ' + words(d.querySelector('dd')));
    await settle(() => !!panel()?.querySelector('#au-who') && !!body.querySelector('.people tbody tr'));
    return { harness, body, settle, words, panel, box, press, labelled, button, confirm, choose, row, plan };
  }
  /** Opened, with the roles read: what depends on their role stands there. */
  async function withRoles() {
    const x = await open();
    await x.settle(() => x.words(x.panel()).includes('Different from the role'));
    return x;
  }

  it('says what they have, one thing on each row, with the section and page names of the side menu', async () => {
    const x = await withRoles();
    expect(x.words(x.panel()!.querySelector('#au-who'))).toBe(NAME);
    expect(x.words(x.panel()!.querySelector('.mail'))).toBe('mswdo2@milagros-admin.test');
    expect(x.row('Role')).toContain('MSWDO staff');
    expect(x.row('Barangays')).toContain('Tawad and Bacolod');
    expect(x.row('What they can do')).toContain('Tulong');
    x.press(x.button('Show the pages'));
    expect(x.row('What they can do')).toContain('Applications');
    // Their role gives the page, not this program: that is more than the role, with the way back beside it.
    expect(x.words(x.panel()!.querySelector('.attn'))).toBe('Different from the role: more in Tulong. Back to the role');
    // Emergency contacts said the same thing twice.
    expect(x.row('Emergency contacts')).toContain("Their role doesn't open them.");
    // What a password reset would need isn't there yet: say who can do it, without a button that fails.
    expect(x.words(x.panel())).toContain("Forgot their password? It can't be reset here yet. The system administrator can do it.");
    expect(x.labelled('Change what ' + NAME + ' can do')!.getAttribute('href')).toBe('/access/permissions?person=mswdo2');
    expect(x.labelled('Change the offices of ' + NAME)!.getAttribute('href')).toBe('/access/permissions/office-access?person=mswdo2');
    // The person's id only: a name never stands in an address.
    expect(x.panel()!.querySelector('a.hist')!.getAttribute('href')).toMatch(/\/access\/audit-log\/history\?entity=staff_user&id=mswdo2$/);
  });

  it('gives another role in one save, and says before that what they lose, get and keep', async () => {
    givesRoles();
    const x = await withRoles();
    x.press(x.labelled('Change the role of ' + NAME));
    await x.settle(() => (x.box()?.querySelectorAll('option').length ?? 0) > 1);
    // The roles stand under their office.
    expect(x.box()!.querySelectorAll('optgroup').length).toBe(2);
    expect(x.box()!.querySelector<HTMLButtonElement>('.btn.primary')!.disabled).toBe(true);
    x.choose('desk-clerk');
    expect(x.plan()).toContain('Loses: Tulong');
    expect(x.plan()).toContain('Barangays: Whole LGU');
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes(NAME + ' now has the role Desk clerk.'));
    // B26: when they see it, as the portal really reads access again.
    expect(x.words(x.panel())).toContain('They see it within 5 minutes, or as soon as they come back to the portal.');
    expect(calls('/staff/users/u-m2/apply-role', 'POST').map((c) => c.body)).toEqual([{ role_key: 'desk-clerk', expected_version: 1 }]);
    expect(calls('/staff/users/u-m2/grants', 'PUT')).toEqual([]);
    expect(x.row('Role')).toContain('Desk clerk');
    expect(x.row('Barangays')).toContain('Whole LGU');
    // The list behind shows the same.
    expect(x.words(x.body.querySelector('.people'))).toContain('Desk clerk');
  });

  it('puts back the role, pages and barangays they had, after a look at what that changes', async () => {
    givesRoles();
    const x = await withRoles();
    expect(x.labelled('Put back what ' + NAME + ' had before')).toBeNull();
    x.press(x.labelled('Change the role of ' + NAME));
    await x.settle(() => (x.box()?.querySelectorAll('option').length ?? 0) > 1);
    x.choose('desk-clerk');
    x.confirm();
    await x.settle(() => !!x.labelled('Put back what ' + NAME + ' had before'));
    expect(x.row('Role')).toContain('Was MSWDO staff.');
    x.press(x.labelled('Put back what ' + NAME + ' had before'));
    // It was done at one press; now it says first what they get.
    expect(calls('/staff/users/u-m2/apply-role', 'POST').length).toBe(1);
    expect(x.words(x.box())).toContain('gets the role MSWDO staff again');
    expect(x.plan()).toContain('Gets: Tulong');
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes(NAME + ' has the role MSWDO staff again, with the pages and barangays they had.'));
    expect(calls('/staff/users/u-m2/apply-role', 'POST').at(-1)!.body).toEqual({
      role_key: 'mswdo-staff',
      barangays: ['Tawad', 'Bacolod'],
      expected_version: 2,
    });
    // The role alone gives less than they had: exactly their pages follow.
    expect(calls('/staff/users/u-m2/grants', 'PUT').map((c) => c.body)).toEqual([
      { scope: ['Tawad', 'Bacolod'], tabs: TULONG, expected_version: 3 },
    ]);
    expect(x.labelled('Put back what ' + NAME + ' had before')).toBeNull();
  });

  it('Put back goes on without a program that is no longer there, and names it (26 Dec 2026: it stopped halfway)', async () => {
    givesRoles();
    // The role was given back, then the pages were refused: the offices of the other role stayed, and Put back was gone.
    api.on((c) => {
      if (c.method !== 'PUT' || c.path !== '/staff/users/u-m2/grants') return undefined;
      const { tabs } = c.body as { tabs: typeof TULONG };
      return tabs.tulong.items['Medical AICS']
        ? envelope(400, 'INVALID_GRANT', 'Unknown item "Medical AICS" on Tulong', { details: { tab: 'tulong', item: 'Medical AICS' } })
        : undefined;
    }, true);
    const x = await withRoles();
    x.press(x.labelled('Change the role of ' + NAME));
    await x.settle(() => (x.box()?.querySelectorAll('option').length ?? 0) > 1);
    x.choose('desk-clerk');
    x.confirm();
    await x.settle(() => !!x.labelled('Put back what ' + NAME + ' had before'));
    x.press(x.labelled('Put back what ' + NAME + ' had before'));
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes(NAME + ' has the role MSWDO staff again'));
    expect(x.words(x.panel())).toContain(`Couldn't be given back, as the portal doesn't take it now: "Medical AICS" on Tulong.`);
    expect(calls('/staff/users/u-m2/grants', 'PUT').at(-1)!.body).toEqual({
      scope: ['Tawad', 'Bacolod'],
      tabs: { tulong: { subs: ['applications'], items: {} } },
      expected_version: 3,
    });
    expect(x.box()).toBeNull();
  });

  /**
   * Put back of a barangay role after a whole-LGU one, against this server (backend 1f26626: the barangays go with the
   * role), an older one that drops them, and one that refuses them as an unknown field. Returns what was sent.
   */
  it('What they did last goes past a page full of looks (the look, 26 Dec 2026)', async () => {
    const entry = (id: string, action: string) => ({
      id,
      at: '2026-12-26T03:00:00Z',
      action,
      entity: 'relief_intake',
      entity_id: 'r1',
      actor_person_id: 'mswdo2',
      actor_user_id: 'u-m2',
    });
    let changed = true;
    api.on((c) => {
      if (c.method !== 'GET' || c.path !== '/staff/audit-log' || !c.search.includes('actor_person_id=mswdo2')) return undefined;
      const older = c.search.includes('cursor=more');
      const items = older
        ? changed
          ? [entry('c1', 'relief_decision.make_up_approved')]
          : []
        : Array.from({ length: 100 }, (_, n) => entry('l' + n, 'file.url_issue'));
      return { status: 200, body: { items, next_cursor: older ? null : 'more' } };
    }, true);
    const x = await open();
    const last = () => x.words(x.panel()!.querySelector('.last'));
    await x.settle(() => last().includes('Approved a make-up pack'));
    // Someone who only looked lately: said as that, not as "nothing".
    changed = false;
    await TestBed.inject(Router).navigateByUrl('/access/admin-users');
    await x.settle(() => !x.panel());
    await TestBed.inject(Router).navigateByUrl('/access/admin-users?person=mswdo2');
    await x.settle(
      () => !!x.panel()?.querySelector('.last') && last().includes('They opened pages and records lately, and changed nothing.'),
    );
  });
  async function putBackAgainst(server: 'new' | 'older' | 'strict') {
    change({ role_key: 'desk-clerk', role: 'Desk clerk', scope: 'lgu' });
    const was = { roleKey: 'mswdo-staff', role: 'MSWDO staff', scope: ['Tawad', 'Bacolod'], tabs: TULONG };
    const now = { roleKey: 'desk-clerk', role: 'Desk clerk', scope: 'lgu', tabs: TULONG };
    const log = [
      // Newest first. "Back to the role" gives the same role again: it doesn't hide the change before it (19 Dec 2026).
      { id: 'a2', at: '2026-12-19T08:05:00Z', action: 'staff_user.role.apply', before: now, after: now },
      { id: 'a1', at: '2026-12-19T08:00:00Z', action: 'staff_user.role.apply', before: was, after: now },
    ];
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/audit-log')
        return { status: 200, body: { items: c.search.includes('staff_user.role.apply') ? log : [], next_cursor: null } };
      if (c.method !== 'POST' || c.path !== '/staff/users/u-m2/apply-role') return undefined;
      const b = c.body as { role_key: string; barangays?: string[]; expected_version: number };
      if (server === 'strict' && b.barangays)
        return envelope(400, 'VALIDATION_FAILED', 'Remove the unknown field "barangays"', {
          details: [{ path: '', message: 'Unrecognized key: "barangays"', params: { keys: ['barangays'] } }],
        });
      const u = fa.users[1];
      if (b.expected_version !== u.version) return envelope(409, 'VERSION_CONFLICT');
      // A barangay role keeps the barangays they had (none after the whole LGU); this server takes the ones sent instead.
      const scope = server === 'new' && b.barangays ? b.barangays : u.scope === 'lgu' ? [] : u.scope;
      change({ role_key: b.role_key, role: 'MSWDO staff', scope, version: u.version + 1 });
      return { status: 200, body: structuredClone(fa.users[1]) };
    }, true);
    const x = await open();
    await x.settle(() => !!x.labelled('Put back what ' + NAME + ' had before'));
    x.press(x.labelled('Put back what ' + NAME + ' had before'));
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes('has the role MSWDO staff again'));
    return {
      applied: calls('/staff/users/u-m2/apply-role', 'POST').map((c) => c.body),
      saved: calls('/staff/users/u-m2/grants', 'PUT').map((c) => c.body),
    };
  }
  it('Put back gives a barangay role its barangays with the role, in one write, on this server (backend 1f26626)', async () => {
    const r = await putBackAgainst('new');
    expect(r.applied).toEqual([{ role_key: 'mswdo-staff', barangays: ['Tawad', 'Bacolod'], expected_version: 1 }]);
    expect(r.saved).toEqual([]);
    expect(fa.users[1].scope).toEqual(['Tawad', 'Bacolod']);
  });
  it('Put back saves the barangays on their own when an older server drops them', async () => {
    const r = await putBackAgainst('older');
    expect(r.applied).toEqual([{ role_key: 'mswdo-staff', barangays: ['Tawad', 'Bacolod'], expected_version: 1 }]);
    expect(r.saved).toEqual([{ scope: ['Tawad', 'Bacolod'], tabs: TULONG, expected_version: 2 }]);
  });
  it('Put back asks again without the barangays when a server refuses them as unknown, then saves them on their own', async () => {
    const r = await putBackAgainst('strict');
    expect(r.applied).toEqual([
      { role_key: 'mswdo-staff', barangays: ['Tawad', 'Bacolod'], expected_version: 1 },
      { role_key: 'mswdo-staff', expected_version: 1 },
    ]);
    expect(r.saved).toEqual([{ scope: ['Tawad', 'Bacolod'], tabs: TULONG, expected_version: 2 }]);
  });

  /**
   * The question before a role change, for someone of the MSWDO who works on damage reports and sees emergency contacts, asked
   * about a role of the engineering office that opens the same: what it says about offices and contacts.
   */
  async function askedAbout(has: { offices: string[]; contacts: string[] | null }, me?: ReturnType<typeof adminMe>, to: object = {}) {
    const sw = { id: 'o-sw', name: 'Municipal Social Welfare and Development Office' },
      en = { id: 'o-en', name: 'Municipal Engineering Office' },
      dr = { id: 'o-dr', name: 'Municipal Disaster Risk Reduction Management Office' },
      ids = (names: string[]) => [sw, en, dr].filter((o) => names.includes(o.id)).map((o) => o.id);
    const sakuna = {
      sakuna: {
        subs: ['damage-and-needs', 'coordination-directory'],
        items: { 'Damage & needs': ['View'], 'Coordination directory': ['View'] },
      },
    };
    change({ person: { tabs: sakuna } });
    Object.assign(fa.db['roles'][0], { office: sw.name, grant: sakuna });
    Object.assign(fa.db['roles'][1], { office: en.name, grant: sakuna }, to);
    api.on((c) => {
      if (c.method !== 'GET') return undefined;
      const places = [
        { id: 'b1', name: 'Tawad' },
        { id: 'b2', name: 'Bacolod' },
      ];
      if (c.path === '/barangays') return { status: 200, body: { items: places } };
      if (c.path === '/staff/roles') return { status: 200, body: { items: fa.db['roles'], next_cursor: null } };
      if (c.path === '/staff/coordination-access/mswdo2') {
        const area = has.contacts && {
          lgu: false,
          office_ids: ids(has.contacts),
          barangay_ids: ['b1', 'b2'],
          event_ids: [],
          centre_ids: [],
        };
        return { status: 200, body: { person_id: 'mswdo2', version: 1, scope: area } };
      }
      if (!/^\/staff\/((command|alert|damage|report|evacuation)-office-access|relief-access)$/.test(c.path)) return undefined;
      const row = { person_id: 'mswdo2', office_ids: ids(has.offices), version: 1, updated_at: T0 };
      return { status: 200, body: { items: c.path.includes('/damage-') ? [row] : [], offices: [sw, en, dr], next_cursor: null } };
    }, true);
    const x = await open('mswdo2', me);
    await x.settle(() => x.row('Offices').includes('MSWDO') && x.row('Emergency contacts').includes(has.contacts ? 'MSWDO' : 'None yet'));
    x.press(x.labelled('Change the role of ' + NAME));
    await x.settle(() => (x.box()?.querySelectorAll('option').length ?? 0) > 1);
    x.choose((fa.db['roles'][1] as unknown as { key: string }).key);
    const said = (k: string) => x.plan().find((l) => l.startsWith(k + ': ')) ?? '';
    return { offices: said('Offices'), contacts: said('Contacts') };
  }
  it('says before a role change that the office and the contacts of the old role go with it', async () => {
    const said = await askedAbout({ offices: ['o-sw'], contacts: ['o-sw'] });
    expect(said.offices).toBe('Offices: MEO for Damage & needs.');
    // It said that the contacts they see now stay, and then they went.
    expect(said.contacts).toBe('Contacts: See contacts only (view only); the contacts of MEO.');
  });
  it('says before a role change which office and contacts stay, because they were chosen for this person', async () => {
    const said = await askedAbout({ offices: ['o-dr', 'o-sw'], contacts: ['o-dr', 'o-sw'] });
    // It promised the new role's office, and they never got it.
    expect(said.offices).toBe('Offices: Kept, set for them only: MDRRMO for Damage & needs.');
    expect(said.contacts).toContain('the contacts they see now stay: ');
    expect(said.contacts).toContain('MDRRMO');
  });
  /** Somebody else than the Super Admin gives a role of the MDRRMO that opens relief, whose office only the Super Admin sets. */
  const givesRelief = (key: string) =>
    askedAbout(
      { offices: ['o-sw'], contacts: null },
      adminMe(['admin-users', 'permissions', 'roles'], { ...PERMISSIONS, Roles: ['View'] }),
      {
        key,
        office: 'Municipal Disaster Risk Reduction Management Office',
        grant: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
      },
    );
  it('says before a role change that the Super Admin sets the office for relief', async () => {
    expect((await givesRelief('relief-clerk')).offices).toBe('Offices: The Super Admin sets Relief & logistics.');
  });
  it('sends nobody to the Super Admin for the office that the MDRRMO staff role brings by itself', async () => {
    expect((await givesRelief('mdrrmo-staff')).offices).toBe('Offices: MDRRMO for Relief & logistics.');
  });
  it('promises no contacts that only the Super Admin can give', async () => {
    const admin = adminMe(['admin-users', 'permissions', 'roles'], { ...PERMISSIONS, Roles: ['View'] });
    const said = await askedAbout({ offices: ['o-sw'], contacts: null }, admin);
    expect(said.contacts).toBe('Contacts: See contacts only (view only); the Super Admin chooses which ones.');
  });

  it('changes the barangays with what they can do left as it is', async () => {
    const x = await open();
    x.press(x.labelled('Change the barangays of ' + NAME));
    const lgu = x.box()!.querySelectorAll<HTMLInputElement>('input[type=radio]')[0];
    lgu.checked = true;
    lgu.dispatchEvent(new Event('change'));
    x.harness.detectChanges();
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes('Barangays saved: Whole LGU.'));
    expect(calls('/staff/users/u-m2/grants', 'PUT').map((c) => c.body)).toEqual([{ scope: 'lgu', tabs: TULONG, expected_version: 1 }]);
    expect(x.row('Barangays')).toContain('Whole LGU');
  });

  it('says plainly which leftover in their access stops a save, and how to take it off (live, 20 Dec 2026)', async () => {
    api.on(
      (c) =>
        c.method === 'PUT' && c.path === '/staff/users/u-m2/grants'
          ? envelope(400, 'INVALID_GRANT', 'Unknown item "SYNTHETIC Relief Rehearsal R2" on Tulong', {
              details: { tab: 'tulong', item: 'SYNTHETIC Relief Rehearsal R2' },
            })
          : undefined,
      true,
    );
    const x = await open();
    x.press(x.labelled('Change the barangays of ' + NAME));
    const lgu = x.box()!.querySelectorAll<HTMLInputElement>('input[type=radio]')[0];
    lgu.checked = true;
    lgu.dispatchEvent(new Event('change'));
    x.harness.detectChanges();
    x.confirm();
    await x.settle(() => x.words(x.box()).includes('no longer in the portal'));
    expect(x.words(x.box())).toContain('What they can do still includes "SYNTHETIC Relief Rehearsal R2" on Tulong');
    expect(x.words(x.box())).toContain('Press Cancel, then Back to the role');
    expect(x.words(x.box())).not.toContain('Unknown item');
  });

  it('changes a name, and says in the box when it is taken', async () => {
    let taken = true;
    api.on((c) => {
      const b = c.body as { name?: string } | undefined;
      if (c.method !== 'PATCH' || c.path !== '/staff/users/u-m2' || !b?.name) return undefined;
      if (taken) return envelope(409, 'NAME_TAKEN');
      change({ name: b.name, version: fa.users[1].version + 1 });
      return { status: 200, body: structuredClone(fa.users[1]) };
    }, true);
    const x = await open();
    x.press(x.labelled('Change the name of ' + NAME));
    expect(x.words(x.box())).toContain('Nothing changed yet.');
    const name = x.box()!.querySelector('input')!;
    name.value = 'MSWDO Officer';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    x.harness.detectChanges();
    x.confirm();
    await x.settle(() => x.words(x.box()).includes('That name is already in use. Choose another name.'));
    taken = false;
    x.confirm();
    await x.settle(() => !x.box());
    expect(x.words(x.panel())).toContain(NAME + ' is now called MSWDO Officer.');
    expect(TestBed.inject(Toasts).list()[0].text).toBe(NAME + ' is now called MSWDO Officer.');
    expect(x.words(x.panel()!.querySelector('#au-who'))).toBe('MSWDO Officer');
    expect(calls('/staff/users/u-m2', 'PATCH').at(-1)!.body).toEqual({ name: 'MSWDO Officer', expected_version: 1 });
  });

  it('turns an account off, gives back the requests they had started, and only then offers to delete it', async () => {
    const mine = { id: 'r1', reference_no: 'TLG-2026-0009', kind: 'tulong', claimed_by_user_id: 'u-m2' };
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/requests')
        return {
          status: 200,
          body: {
            items: c.search.includes('kind=tulong') ? [mine, { ...mine, id: 'r2', claimed_by_user_id: 'u-sa' }] : [],
            next_cursor: null,
          },
        };
      return c.method === 'POST' && c.path === '/staff/requests/r1/unclaim' ? { status: 200, body: mine } : undefined;
    }, true);
    const x = await open();
    expect(x.button('Delete the account')).toBeUndefined();
    x.press(x.button('Turn the account off'));
    await x.settle(() => x.words(x.box()).includes('They have one request started: TLG-2026-0009.'));
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes('is turned off, and they are signed out.'));
    expect(calls('/staff/users/u-m2', 'PATCH').map((c) => c.body)).toEqual([{ disabled: true, expected_version: 1 }]);
    expect(calls('/staff/requests/r1/unclaim', 'POST').map((c) => c.body)).toEqual([{ force: true }]);
    expect(x.words(x.panel())).toContain('One request they had started is back in the list.');
    // Deleting can't be undone: it asks once more, and says what a deleted account leaves behind.
    x.press(x.button('Delete the account'));
    expect(x.words(x.box())).toContain("Their email can't be used for a new account.");
    x.confirm();
    await x.settle(() => !x.panel());
    expect(calls('/staff/users/u-m2', 'DELETE')[0].search).toContain('expected_version=2');
    await x.settle(() => TestBed.inject(Location).path() === '/access/admin-users');
    // Nobody opens a deleted person again, and the list has them no more.
    expect(x.words(x.body.querySelector('.people'))).not.toContain(NAME);
  });

  it('says it too when the server gave their requests back by itself (server of 26 Dec 2026)', async () => {
    const mine = { id: 'r1', reference_no: 'TLG-2026-0009', kind: 'tulong', claimed_by_user_id: 'u-m2' };
    api.on((c) => {
      if (c.method !== 'GET' || c.path !== '/staff/requests') return undefined;
      const items = c.search.includes('kind=tulong') && !fa.users[1].disabled_at ? [mine] : [];
      return { status: 200, body: { items, next_cursor: null } };
    }, true);
    const x = await open();
    x.press(x.button('Turn the account off'));
    await x.settle(() => x.words(x.box()).includes('They have one request started: TLG-2026-0009.'));
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes('One request they had started is back in the list.'));
    expect(calls('/staff/requests/r1/unclaim', 'POST')).toEqual([]);
  });

  it('says what a colleague changed meanwhile, and saves on top of it only after another look', async () => {
    const x = await open();
    x.press(x.button('Turn the account off'));
    change({ scope: ['Tawad'], version: 5 });
    x.confirm();
    await x.settle(() => x.words(x.box()).includes('Someone else changed the barangays just now.'));
    expect(fa.users[1].disabled_at).toBeNull();
    expect(x.row('Barangays')).toContain('Updated');
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes('is turned off, and they are signed out.'));
    expect(calls('/staff/users/u-m2', 'PATCH').at(-1)!.body).toEqual({ disabled: true, expected_version: 5 });
  });

  it('looks up a save whose answer got lost, and never sends it twice', async () => {
    // It was saved, but the answer never came.
    api.on((c) => {
      if (c.method !== 'PATCH' || c.path !== '/staff/users/u-m2') return undefined;
      change({ disabled_at: T0, version: 2 });
      return envelope(500, 'INTERNAL');
    }, true);
    let down = true;
    api.on((c) => (down && c.method === 'GET' && c.path === '/staff/users/u-m2' ? envelope(500, 'INTERNAL') : undefined), true);
    const x = await open();
    x.press(x.button('Turn the account off'));
    x.confirm();
    await x.settle(() => x.words(x.box()).includes("We don't know if it was saved"));
    expect(x.words(x.box()!.querySelector('.btn.primary'))).toBe('Check again');
    down = false;
    x.confirm();
    await x.settle(() => x.words(x.panel()).includes('is turned off, and they are signed out.'));
    expect(calls('/staff/users/u-m2', 'PATCH').length).toBe(1);
  });

  it('says that nothing was saved when the server failed before it did', async () => {
    api.on((c) => (c.method === 'PATCH' && c.path === '/staff/users/u-m2' ? envelope(500, 'INTERNAL') : undefined), true);
    const x = await open();
    x.press(x.button('Turn the account off'));
    x.confirm();
    await x.settle(() => x.words(x.box()).includes("It wasn't saved. Try again."));
    expect(x.words(x.panel())).not.toContain('is turned off');
  });

  it('says that a role was deleted meanwhile, instead of "someone else changed"', async () => {
    api.on((c) => (c.method === 'POST' && c.path === '/staff/users/u-m2/apply-role' ? envelope(404, 'NOT_FOUND') : undefined), true);
    const x = await withRoles();
    x.press(x.labelled('Change the role of ' + NAME));
    await x.settle(() => (x.box()?.querySelectorAll('option').length ?? 0) > 1);
    x.choose('desk-clerk');
    x.confirm();
    await x.settle(() => x.words(x.box()).includes('That role no longer exists. Choose another role.'));
    expect(x.words(x.box())).not.toContain('Someone else');
  });

  it('someone who may only look sees everything without a button that fails', async () => {
    // The server looks for Grant and Revoke on Permissions, not on Admin users.
    const x = await open('mswdo2', adminMe(['admin-users'], { 'Admin users': ['View', 'Grant', 'Revoke'] }));
    expect(x.words(x.panel())).toContain('You can look only. Ask the Super Admin if you need to change this.');
    expect(x.row('Role')).toBe('MSWDO staff');
    expect(x.panel()!.querySelector('.foot')).toBeNull();
    expect(x.panel()!.querySelectorAll('.rows > li > .word').length).toBe(0);
  });

  it('changing a role needs Roles as well; barangays and the account need only Permissions', async () => {
    const x = await open('mswdo2', adminMe(['admin-users', 'permissions'], PERMISSIONS));
    expect(x.labelled('Change the barangays of ' + NAME)).not.toBeNull();
    expect(x.labelled('Change the role of ' + NAME)).toBeNull();
    expect(x.button('Turn the account off')).toBeDefined();
    // Without the list of roles nothing is said about a difference from the role.
    expect(x.words(x.panel())).not.toContain('Different from the role');
    // Only the Super Admin can give back what somebody else started.
    x.press(x.button('Turn the account off'));
    expect(x.words(x.box())).toContain('If a request they started stays in their name, the Super Admin can give it back to the list.');
  });

  it('nobody changes their own account; their offices can be seen, not changed (live test, 19 Dec 2026)', async () => {
    fa.users.push({ ...structuredClone(fa.users[1]), id: 'u-e1', person_id: 'editor1', name: 'Synthetic Administrator' });
    const x = await open('editor1', adminMe(['admin-users', 'permissions'], PERMISSIONS));
    await x.settle(() => x.words(x.panel()!.querySelector('#au-who')) === 'Synthetic Administrator');
    expect(x.words(x.panel())).toContain('This is your own account. Ask another administrator if something has to change.');
    expect(x.labelled('See the offices of Synthetic Administrator')).not.toBeNull();
    expect(x.panel()!.querySelector('.foot')).toBeNull();
  });

  it('26 Dec 2026: somebody limited to some barangays manages only the staff of these barangays, and is told whom to ask', async () => {
    const limited = (scope: 'lgu' | string[]) => {
      const me = adminMe(['admin-users', 'permissions'], PERMISSIONS);
      return { ...me, person: { ...me.person, scope } } as ReturnType<typeof adminMe>;
    };
    fa.users.find((u) => u.person_id === 'mswdo2')!.scope = ['Tawad', 'Bacolod'];
    const x = await open('mswdo2', limited(['Tawad']));
    expect(x.words(x.panel())).toContain('You manage only the staff of Tawad. Ask the Super Admin if something has to change here.');
    expect(x.labelled('Change the barangays of ' + NAME)).toBeNull();
    expect(x.panel()!.querySelector('.foot')).toBeNull();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    const both = await open('mswdo2', limited(['Bacolod', 'Tawad']));
    expect(both.words(both.panel())).not.toContain('You manage only');
    expect(both.button('Turn the account off')).toBeDefined();
  });

  it('says once that the Super Admin can’t be changed, and lets them set only their own relief reviews', async () => {
    const sa = await open('sa');
    await sa.settle(() => sa.words(sa.panel()!.querySelector('#au-who')) === 'Super Admin');
    const said = 'The Super Admin opens everything, for every barangay and office.';
    expect(sa.words(sa.panel()).split(said).length).toBe(2);
    expect(sa.labelled('Change the relief reviews of Super Admin')).not.toBeNull();
    expect(sa.panel()!.querySelector('.foot')).toBeNull();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    const other = await open('sa', adminMe(['admin-users', 'permissions'], PERMISSIONS));
    await other.settle(() => other.words(other.panel()!.querySelector('#au-who')) === 'Super Admin');
    expect(other.panel()!.querySelector('.rows')).toBeNull();
  });

  it('26 Dec 2026: a Super Admin turns off the account of another one and changes nothing else of it; an older server offers nothing', async () => {
    const second = { ...structuredClone(fa.users[0]), id: 'u-sa2', person_id: 'sa2', name: 'Synthetic second Super Admin' };
    fa.users.push({ ...second, last_in_at: T0 } as unknown as (typeof fa.users)[number]);
    const x = await open('sa2');
    await x.settle(() => x.words(x.panel()!.querySelector('#au-who')) === second.name);
    expect(x.words(x.panel())).toContain('When this person leaves, turn the account off below.');
    expect(x.words(x.panel())).toContain('Last in the portal ');
    expect(x.button('Delete the account')).toBeUndefined();
    x.press(x.button('Turn the account off'));
    x.confirm();
    await x.settle(() => !!fa.users.at(-1)!.disabled_at);
    await x.settle(() => x.words(x.panel()).includes('is turned off, and they are signed out.'));
    expect(x.button('Turn the account on')).toBeDefined();
    expect(x.button('Delete the account')).toBeUndefined();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    fa.users[fa.users.length - 1] = second;
    const old = await open('sa2');
    await old.settle(() => old.words(old.panel()!.querySelector('#au-who')) === second.name);
    expect(old.button('Turn the account off')).toBeUndefined();
    expect(old.words(old.panel())).not.toContain('in the portal yet');
  });

  it('names the offices of their emergency contacts without the Coordination directory (live test, 19 Dec 2026)', async () => {
    const office = { id: 'o-mswdo', name: 'Municipal Social Welfare and Development Office' };
    change({ person: { tabs: { sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } } } });
    api.on((c) => {
      if (c.method !== 'GET') return undefined;
      if (c.path === '/staff/coordination-access/mswdo2')
        return {
          status: 200,
          body: {
            person_id: 'mswdo2',
            version: 1,
            scope: { lgu: false, office_ids: [office.id], barangay_ids: [], event_ids: [], centre_ids: [] },
          },
        };
      return /^\/staff\/(command|alert|damage|report)-office-access$/.test(c.path)
        ? { status: 200, body: { items: [], offices: [office], next_cursor: null } }
        : undefined;
    }, true);
    const x = await open('mswdo2', adminMe(['admin-users', 'permissions'], PERMISSIONS));
    await x.settle(() => x.row('Emergency contacts').includes('MSWDO'));
    // The directory's context is not asked: it is refused to anyone who can't open the Coordination directory.
    expect(calls('/staff/coordination-context', 'GET').length).toBe(0);
  });

  it('says what stands in the way: no email, no role, a role that is gone', async () => {
    change({ email: null, role: 'Custom', role_key: null, person: { tabs: {} } });
    const x = await open();
    expect(x.words(x.panel()!.querySelector('.attn'))).toContain("No email yet, so they can't sign in.");
    expect(x.words(x.panel()!.querySelector('.attn'))).toContain('No role yet, so they open nothing. Give them one under Role.');
    expect(x.words(x.panel())).not.toContain('Forgot their password?');
    change({ email: 'm2@milagros-admin.test', role: 'Support Staff, Tawad', person: { tabs: TULONG } });
    x.press(x.labelled('Read this person again'));
    await x.settle(() => x.row('Role').includes('Support Staff, Tawad'));
    await x.settle(() =>
      x.row('What they can do').includes("Their role isn't in Roles any more. What they can do was set for them alone."),
    );
  });

  it('opens somebody who isn’t in the list that was read, by reading them on their own; one who is gone is said to be gone', async () => {
    const later = { ...structuredClone(fa.users[1]), id: 'u-m9', person_id: 'mswdo9', name: 'MSWDO Staff 9' };
    api.on((c) => (c.method === 'GET' && c.path === '/staff/users/mswdo9' ? { status: 200, body: later } : undefined), true);
    const x = await open('mswdo9');
    await x.settle(() => x.words(x.panel()!.querySelector('#au-who')) === 'MSWDO Staff 9');
    await x.harness.navigateByUrl('/access/admin-users?person=nobody');
    await x.settle(() => x.words(x.panel()).includes("That account isn't here any more. It may have been deleted."));
  });
});
