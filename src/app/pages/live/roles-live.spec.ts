import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import type { ContentItem } from '../../core/content-api';
import { Toasts } from '../../core/toast';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { permissionCatalog } from '../../../testing/permission-catalog';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';

/**
 * Roles: the list and one role (owner's polish of Administration, 26 Dec 2026). What the person sees, and what goes to the
 * server: nothing typed is lost, a lost answer is looked up, and the people who hold a role can be given it from its page.
 */
describe('Roles (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;
  /** The one person who holds MSWDO staff, as the server has them. */
  let holder: Record<string, unknown> & { version: number };

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
    fa.db['roles'][0]['holders'] = ['mswdo2'];
    fa.db['roles'].push({
      key: 'health-staff',
      title: 'Health staff',
      office: 'Municipal Health Office',
      group: 'Health',
      level: 'Staff',
      basis: '',
      listed: true,
      scope: 'lgu',
      note: 'Looks after the health records.',
      grant: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View'] } } },
      holders: [],
      version: 1,
      built_in: true,
      customized_at: null,
    } as unknown as ContentItem);
    holder = {
      id: 'u-m2',
      person_id: 'mswdo2',
      name: 'MSWDO Staff 2',
      email: 'mswdo2@milagros-admin.test',
      role: 'MSWDO staff',
      role_key: 'mswdo-staff',
      super_admin: false,
      scope: ['Tawad'],
      tab_count: 1,
      disabled_at: null,
      version: 1,
      person: { tabs: { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View'] } } } },
    };
    const roleOf = (key: unknown) =>
      fa.db['roles'].find((r) => (r as unknown as { key: string })['key'] === key)! as unknown as Record<string, unknown>;
    api.on((c) => {
      if (c.path === '/staff/access/catalog') return { status: 200, body: permissionCatalog() };
      if (c.path === '/staff/users' && c.method === 'GET')
        return { status: 200, body: { items: [structuredClone(holder)], next_cursor: null } };
      if (c.path === '/staff/users/mswdo2' && c.method === 'GET') return { status: 200, body: structuredClone(holder) };
      if (c.path === '/staff/users/mswdo2/apply-role' && c.method === 'POST') {
        const b = c.body as { role_key: string; expected_version: number };
        if (b.expected_version !== holder.version) return envelope(409, 'VERSION_CONFLICT');
        const was = roleOf(holder['role_key']),
          role = roleOf(b.role_key);
        if (was) was['holders'] = [];
        role['holders'] = ['mswdo2'];
        Object.assign(holder, {
          role_key: b.role_key,
          role: role['title'],
          scope: role['scope'] === 'lgu' ? 'lgu' : holder['scope'],
          version: holder.version + 1,
          person: { tabs: structuredClone(role['grant']) },
        });
        return { status: 200, body: structuredClone(holder) };
      }
      return undefined;
    }, true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(AccessService).signOut();
    api.restore();
  });

  async function open(url: string, as = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const names = () => Array.from(body.querySelectorAll('app-roles-list tbody .t')).map((n) => n.textContent!.trim());
    const title = () => body.querySelector('h1')?.textContent!.trim();
    const button = (label: string, within = '') =>
      Array.from(body.querySelectorAll<HTMLButtonElement>(within + ' button')).find((b) => b.textContent!.trim() === label);
    const press = (label: string, within = '') => {
      const b = button(label, within);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    /** Typed or chosen by the person, so the page knows it is theirs. */
    const put = (selector: string, value: string) => {
      const el = body.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
      el.value = value;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      harness.detectChanges();
    };
    return { body, settle, text, names, title, button, press, put };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);
  /** What stands in the corner now. */
  const corner = () =>
    TestBed.inject(Toasts)
      .list()
      .map((t) => t.text);
  const GROUP = 'input[name=role-group]';

  it('says nothing about the roles before they were read, and a failed read has Try again (R13)', async () => {
    let down = true;
    api.on((c) => (down && c.path === '/staff/roles' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const p = await open('/access/roles');
    await p.settle(() => p.text().includes("The roles couldn't be read."));
    expect(p.text()).not.toContain('No roles match');
    expect(p.text()).not.toContain('0 roles');
    down = false;
    p.press('Try again');
    await p.settle(() => p.names().length === 3);
    expect(p.text()).not.toContain("couldn't be read");
  });

  it('finds a role by what it opens, and says what was found (R27)', async () => {
    const p = await open('/access/roles');
    await p.settle(() => p.names().length === 3);
    p.put('app-roles-list input[type=search]', 'medical');
    await p.settle(() => p.names().join() === 'Health staff');
    expect(p.text()).toContain('Medical Assistance (AICS)');
  });

  it('leaving a role with something typed asks first; staying keeps it and the address (R2)', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const p = await open('/access/roles?id=health-staff');
    await p.settle(() => !!p.body.querySelector(GROUP));
    p.put(GROUP, 'Health and sanitation');
    await p.settle(() => !!p.body.querySelector('.bar'));
    p.body.querySelector<HTMLAnchorElement>('a.pback')!.click();
    await p.settle(() => ask.mock.calls.length === 1);
    expect(String(ask.mock.calls[0][0])).toContain('What you changed on the role Health staff');
    await p.settle(() => TestBed.inject(Router).url.includes('id=health-staff'));
    expect(p.title()).toBe('Health staff');
    expect(p.body.querySelector<HTMLInputElement>(GROUP)!.value).toBe('Health and sanitation');
    ask.mockReturnValue(true);
    p.body.querySelector<HTMLAnchorElement>('a.pback')!.click();
    await p.settle(() => p.names().length === 3);
    expect(p.title()).toBe('Roles');
    // Opened again it is as it was saved.
    p.body.querySelector<HTMLAnchorElement>('#role-health-staff')!.click();
    await p.settle(() => p.body.querySelector<HTMLInputElement>(GROUP)?.value === 'Health');
  });

  it('a save whose answer got lost is looked up: it arrived, so it counts and is not sent twice (R3)', async () => {
    const p = await open('/access/roles?id=health-staff');
    await p.settle(() => !!p.body.querySelector(GROUP));
    api.on((c) => {
      if (c.method !== 'PATCH') return undefined;
      const { expected_version, ...change } = c.body as Record<string, unknown>;
      expect(expected_version).toBe(1);
      fa.touch('roles', 'health-staff', change);
      return envelope(504, 'TIMEOUT');
    }, true);
    p.put(GROUP, 'Sanitation');
    p.press('Save role');
    await p.settle(() => calls('/staff/roles/health-staff', 'PATCH').length === 1 && !p.body.querySelector('.bar'));
    expect(p.body.querySelector<HTMLInputElement>(GROUP)!.value).toBe('Sanitation');
    expect(p.text()).not.toContain('Someone else changed');
  });

  it('a save that never arrived says so and keeps every change, to be saved again (R1, R3)', async () => {
    const p = await open('/access/roles?id=health-staff');
    await p.settle(() => !!p.body.querySelector(GROUP));
    let lost = true;
    api.on((c) => {
      if (c.method !== 'PATCH' || !lost) return undefined;
      lost = false;
      return envelope(503, 'UNAVAILABLE');
    }, true);
    p.put(GROUP, 'Sanitation');
    p.press('Save role');
    await p.settle(() => p.text().includes("This isn't saved yet: no answer came back."));
    expect(p.body.querySelector<HTMLInputElement>(GROUP)!.value).toBe('Sanitation');
    p.press('Save role');
    await p.settle(() => !p.body.querySelector('.bar'));
    expect(calls('/staff/roles/health-staff', 'PATCH').map((c) => c.body)).toEqual([
      { group: 'Sanitation', expected_version: 1 },
      { group: 'Sanitation', expected_version: 1 },
    ]);
  });

  it('a title another role has is refused under the field, whatever its capitals and spaces (R12, R47)', async () => {
    const p = await open('/access/roles?id=health-staff');
    await p.settle(() => !!p.body.querySelector('input[name=role-title]'));
    p.put('input[name=role-title]', ' mswdo  STAFF');
    await p.settle(() => p.text().includes('There is already a role named “MSWDO staff”.'));
    expect(p.button('Save role', '.bar')!.disabled).toBe(true);
  });

  it('says before saving that the person who holds it keeps what they have, and offers it to them afterwards (R19)', async () => {
    // They have exactly what the role gives until now.
    holder['person'] = { tabs: { tulong: { subs: ['applications'], items: {} } } };
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    await p.settle(() => p.text().includes('Not saved: Details. The person who holds it keeps what they have now.'));
    p.press('Save role');
    await p.settle(() => !!p.button('Give it to MSWDO Staff 2 now'));
    // Said beside the button that comes next, never in the corner over it (practice run, 26 Dec 2026).
    expect(p.body.querySelector('.offer')!.textContent).toContain(
      'Saved. Whoever gets the role MSWDO staff from now on gets this. MSWDO Staff 2 still has what this role gave before.',
    );
    expect(corner()).toEqual([]);
    // A note that is saved after it reaches nobody: what was asked here still waits for an answer.
    p.put('textarea[name=role-note]', 'For whoever starts in January');
    await p.settle(() => !p.body.querySelector('.offer'));
    p.press('Save role');
    await p.settle(() => !!p.button('Give it to MSWDO Staff 2 now'));
    // Only saving the role gives nobody anything.
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').length).toBe(0);
    p.press('Give it to MSWDO Staff 2 now');
    await p.settle(() => p.text().includes('MSWDO Staff 2 has the role MSWDO staff now.'));
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').map((c) => c.body)).toEqual([{ role_key: 'mswdo-staff', expected_version: 1 }]);
  });

  it('after a save it says that it looks up who still has what the role gave, and offers nothing before it knows (R19)', async () => {
    // A role with an office of its own to look up: whose damage reports they see.
    const opens = { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } };
    fa.db['roles'][0]['grant'] = structuredClone(opens);
    holder['person'] = { tabs: structuredClone(opens) };
    let known = () => {};
    const read = new Promise<void>((done) => (known = done));
    api.on(
      (c) =>
        c.path === '/staff/damage-office-access' && c.method === 'GET'
          ? { status: 200, body: { items: [], offices: [], next_cursor: null }, after: read }
          : undefined,
      true,
    );
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    p.press('Save role');
    await p.settle(() => p.text().includes('from now on gets this. Looking up who still has what it gave before…'));
    expect(p.button('Choose who')).toBeUndefined();
    expect(p.button('Give it to MSWDO Staff 2 now')).toBeUndefined();
    // Nor OK: a finger on its way there would press the button that gives it, which comes in that place.
    expect(p.body.querySelector('.offer button')).toBeNull();
    known();
    await p.settle(() => !!p.button('Give it to MSWDO Staff 2 now'));
    expect(p.text()).not.toContain('Looking up who still has');
    expect(corner()).toEqual([]);
  });

  it('nobody it can be given to after a save: they keep what they have, and there is only OK (R19)', async () => {
    holder['disabled_at'] = '2026-12-20T02:00:00.000Z';
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    p.press('Save role');
    await p.settle(() => p.text().includes('from now on gets this. The person who holds it keeps what they have now.'));
    expect(p.button('Choose who')).toBeUndefined();
    expect(p.button('Not now')).toBeUndefined();
    p.press('OK');
    expect(p.body.querySelector('.offer')).toBeNull();
    expect(corner()).toEqual([]);
  });

  it('someone who was given something by hand is named after a save, and never loses it in one press (R19)', async () => {
    // Burial AICS was ticked for them only: the role never gave it.
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    p.press('Save role');
    await p.settle(() => p.text().includes('MSWDO Staff 2 still has what this role gave before, but would lose something of their own'));
    expect(p.button('Give it to MSWDO Staff 2 now')).toBeUndefined();
    p.press('Choose who');
    // Nor are they ticked where it is given again: that is done on purpose or not at all.
    await p.settle(() => !!p.button('Tick someone first'));
    expect(p.body.querySelector<HTMLInputElement>('.folk input[type=checkbox]')!.checked).toBe(false);
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').length).toBe(0);
  });

  it('a role that goes by barangay from now on: who covers the whole LGU needs their barangays first, and is told where (R19)', async () => {
    // Nothing of their own: only the whole LGU, which the role itself gave.
    fa.db['roles'][0]['scope'] = 'lgu';
    Object.assign(holder, { scope: 'lgu', person: { tabs: { tulong: { subs: ['applications'], items: {} } } } });
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'barangay');
    p.press('Save role');
    await p.settle(() => p.text().includes('MSWDO Staff 2 still has what this role gave before, and would have no barangay if you give'));
    expect(p.text()).toContain('Choose their barangays first: press their name under People.');
    expect(p.text()).not.toContain('something of their own');
    expect(p.button('Give it to MSWDO Staff 2 now')).toBeUndefined();
    p.press('Choose who');
    // Nor are they ticked there; the name leads to their page, the only place where barangays are set.
    await p.settle(() => !!p.button('Tick someone first'));
    expect(p.text()).toContain('Covers the whole LGU');
    expect(p.body.querySelector('.folk a.rowpick')!.getAttribute('href')).toBe('/access/admin-users?person=mswdo2');
    // Ticked all the same: what it leaves them with is said before it is given, not only afterwards.
    expect(p.text()).not.toContain('would then have no barangay');
    p.body.querySelector<HTMLInputElement>('.folk input[type=checkbox]')!.click();
    await p.settle(() =>
      p.text().includes('goes. MSWDO Staff 2 would then have no barangay and see nothing. Choose their barangays first'),
    );
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').length).toBe(0);
  });

  it('what was taken off for one person never comes back in one press after a save: it is said first (R19)', async () => {
    // The role approves burial help; for this person Approve was taken off by hand.
    fa.db['roles'][0]['grant'] = { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Approve'] } } };
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    p.press('Save role');
    await p.settle(() => p.text().includes('MSWDO Staff 2 has less than this role gave before, and would get all of it'));
    expect(p.button('Give it to MSWDO Staff 2 now')).toBeUndefined();
    p.press('Choose who');
    await p.settle(() => !!p.button('Tick someone first'));
    expect(p.text()).toContain('Less than the role gave before');
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').length).toBe(0);
  });

  it('offices that could not be read after a save: no one press, and People says so until they are read (R19)', async () => {
    const opens = { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } };
    fa.db['roles'][0]['grant'] = structuredClone(opens);
    holder['person'] = { tabs: structuredClone(opens) };
    let down = true;
    api.on((c) => {
      if (c.path !== '/staff/damage-office-access' || c.method !== 'GET') return undefined;
      return down ? envelope(503, 'UNAVAILABLE') : { status: 200, body: { items: [], offices: [], next_cursor: null } };
    }, true);
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    p.press('Save role');
    await p.settle(() => p.text().includes("Their offices or emergency contacts couldn't be read: look under People"));
    expect(p.button('Give it to MSWDO Staff 2 now')).toBeUndefined();
    p.press('Choose who');
    const unread = () => p.text().includes("couldn't be read, so a difference there isn't shown here.");
    await p.settle(unread);
    down = false;
    p.press('Try again', 'app-role-people');
    await p.settle(() => !unread() && p.button('Give it to MSWDO Staff 2 again')?.disabled === false);
  });

  it('saved and given under People: the bar of that save is not left standing on the next tab (R19)', async () => {
    holder['person'] = { tabs: { tulong: { subs: ['applications'], items: {} } } };
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    p.put('select[name=role-scope]', 'lgu');
    p.body.querySelector<HTMLButtonElement>('#rt-people')!.click();
    await p.settle(() => !!p.body.querySelector('.folk') && p.button('Save role')?.disabled === false);
    p.press('Save role');
    await p.settle(() => p.button('Give it to MSWDO Staff 2 again')?.disabled === false);
    p.press('Give it to MSWDO Staff 2 again');
    await p.settle(() => p.text().includes('MSWDO Staff 2 has the role MSWDO staff now.') && p.text().includes('As the role'));
    p.body.querySelector<HTMLButtonElement>('#rt-details')!.click();
    await p.settle(() => !!p.body.querySelector('select[name=role-scope]'));
    // It said "The person who holds it keeps what they have now", though they had just been given it.
    expect(p.body.querySelector('.offer')).toBeNull();
  });

  it('People says who has something else than the role gives now, and gives it again in one press (R5, R28)', async () => {
    const p = await open('/access/roles?id=mswdo-staff&tab=people');
    await p.settle(() => p.text().includes('Other pages or actions in Tulong'));
    expect(p.text()).toContain('1 person holds it. They have something else than it gives now.');
    // Not before their offices and contacts were looked up as well.
    await p.settle(() => p.button('Give it to MSWDO Staff 2 again')?.disabled === false);
    p.press('Give it to MSWDO Staff 2 again');
    await p.settle(() => p.text().includes('MSWDO Staff 2 has the role MSWDO staff now.') && p.text().includes('As the role'));
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').length).toBe(1);
  });

  it('right after a role is made its People asks who gets it, and says what goes (R15)', async () => {
    const p = await open('/access/roles?id=health-staff&tab=people&give=new');
    await p.settle(() => !!p.body.querySelector('app-role-give-to .who input'));
    expect(p.text()).toContain('Give this role to');
    expect(p.text()).toContain('Choose someone first.');
    p.body.querySelector<HTMLInputElement>('app-role-give-to .who input')!.click();
    await p.settle(() => p.text().includes('They get the whole LGU.'));
    // Both roles open Tulong, and what they do there now is not in this one.
    expect(p.text()).toContain('They lose some pages or actions in Tulong.');
    p.press('Give it to MSWDO Staff 2');
    await p.settle(() => p.text().includes('MSWDO Staff 2 has the role Health staff now.'));
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').map((c) => c.body)).toEqual([{ role_key: 'health-staff', expected_version: 1 }]);
  });

  it('a role with something not saved yet is given to nobody, also when the form was open already (R15)', async () => {
    const p = await open('/access/roles?id=health-staff&tab=people&give=new');
    await p.settle(() => !!p.body.querySelector('app-role-give-to .who input'));
    p.body.querySelector<HTMLButtonElement>('#rt-details')!.click();
    await p.settle(() => !!p.body.querySelector(GROUP));
    p.put(GROUP, 'Sanitation');
    p.body.querySelector<HTMLButtonElement>('#rt-people')!.click();
    await p.settle(() => !!p.body.querySelector('app-role-give-to .who input'));
    p.body.querySelector<HTMLInputElement>('app-role-give-to .who input')!.click();
    await p.settle(() => p.text().includes('People get the role as it is saved. Save or discard the changes first.'));
    expect(p.button('Give it to MSWDO Staff 2')!.disabled).toBe(true);
    p.press('Save role');
    await p.settle(() => p.button('Give it to MSWDO Staff 2')?.disabled === false);
  });

  it('after "Try again" the list of its people is the new one too (R5)', async () => {
    let lost = true;
    api.on((c) => {
      if (!c.path.endsWith('/apply-role') || !lost) return undefined;
      lost = false;
      return envelope(422, 'VALIDATION_FAILED');
    }, true);
    const p = await open('/access/roles?id=health-staff&tab=people&give=new');
    await p.settle(() => !!p.body.querySelector('app-role-give-to .who input'));
    p.body.querySelector<HTMLInputElement>('app-role-give-to .who input')!.click();
    await p.settle(() => p.button('Give it to MSWDO Staff 2')?.disabled === false);
    p.press('Give it to MSWDO Staff 2');
    await p.settle(() => !!p.button('Try MSWDO Staff 2 again') && p.text().includes('Nobody holds this role yet.'));
    p.press('Try MSWDO Staff 2 again');
    await p.settle(() => p.text().includes('MSWDO Staff 2 has the role Health staff now.'));
    await p.settle(() => p.text().includes('1 person holds it, as it is now.') && !!p.body.querySelector('.folk tbody tr'));
  });

  it('deleting a role people hold: they get another one first, and the list says who has what now (R4)', async () => {
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => !!p.body.querySelector('.del button'));
    p.press('Delete this role');
    await p.settle(() => p.text().includes('1 person holds it: MSWDO Staff 2.'));
    expect(p.button('Move them and delete')!.disabled).toBe(true);
    p.put('[role=alertdialog] select', 'health-staff');
    // What the other role changes for them is said first.
    await p.settle(() => p.text().includes('MSWDO Staff 2 gets the whole LGU with it, not only their own barangays.'));
    p.press('Move them and delete');
    await p.settle(() => p.text().includes('The role MSWDO staff is deleted'));
    expect(p.text()).toContain('MSWDO Staff 2 has the role Health staff now.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .some((t) => t.text.startsWith('The role MSWDO staff is deleted. MSWDO Staff 2 has the role Health staff now.')),
    ).toBe(true);
    expect(calls('/staff/users/mswdo2/apply-role', 'POST').length).toBe(1);
    expect(calls('/staff/roles/mswdo-staff', 'DELETE').length).toBe(1);
    expect(p.names()).not.toContain('MSWDO staff');
  });

  it('a deleted built-in role can be put back, and opens (R52)', async () => {
    const gone = {
      ...structuredClone(fa.db['roles'][2]),
      key: 'tourism',
      title: 'Tourism officer',
      holders: [],
      deleted_at: '2026-12-20T02:00:00.000Z',
    };
    let back = false;
    api.on((c) => {
      if (c.path === '/staff/roles' && c.method === 'GET' && c.search.includes('removed=true'))
        return { status: 200, body: { items: back ? [] : [gone] } };
      if (c.path === '/staff/roles/tourism/restore' && c.method === 'POST') {
        back = true;
        const role = { ...gone, deleted_at: null, version: 2 };
        fa.db['roles'].push(role as unknown as ContentItem);
        return { status: 200, body: role };
      }
      return undefined;
    }, true);
    const p = await open('/access/roles');
    const chip = () =>
      Array.from(p.body.querySelectorAll<HTMLButtonElement>('.views button')).find((b) => b.textContent!.includes('Deleted'));
    await p.settle(() => !!chip());
    chip()!.click();
    await p.settle(() => p.names().join() === 'Tourism officer');
    p.press('Put back');
    await p.settle(() => p.title() === 'Tourism officer' && !!p.body.querySelector(GROUP));
    expect(calls('/staff/roles/tourism/restore', 'POST').length).toBe(1);
  });

  it('a built-in role that was changed here shows what differs, and goes back to how it came (R18)', async () => {
    const role = fa.db['roles'][2] as unknown as Record<string, unknown>;
    Object.assign(role, {
      customized_at: '2026-12-12T02:00:00.000Z',
      shipped: {
        title: 'Health staff',
        office: 'Municipal Health Office',
        group: 'Health',
        level: 'Staff',
        basis: '',
        listed: true,
        scope: 'lgu',
        note: null,
        grant: {},
      },
    });
    api.on((c) => {
      if (c.path !== '/staff/roles/health-staff/reset') return undefined;
      Object.assign(role, { ...(role['shipped'] as object), customized_at: null, shipped: null, version: 2 });
      return { status: 200, body: role };
    }, true);
    const p = await open('/access/roles?id=health-staff');
    await p.settle(() => p.text().includes('See what was changed'));
    p.body.querySelector<HTMLButtonElement>('#ch-open')!.click();
    await p.settle(() => !!p.body.querySelector('app-role-changes .cols'));
    expect(p.body.querySelector('app-role-changes')!.textContent).toContain('Added');
    expect(p.body.querySelector('app-role-changes')!.textContent).toContain('Medical Assistance (AICS)');
    p.press('Put back to how it came');
    await p.settle(() => !!p.button('Put it back'));
    expect(calls('/staff/roles/health-staff/reset', 'POST').length).toBe(0);
    p.press('Put it back');
    await p.settle(() => !p.body.querySelector('app-role-changes') && !p.text().includes('See what was changed'));
    expect(calls('/staff/roles/health-staff/reset', 'POST')[0].body).toEqual({ expected_version: 1 });
    // Nobody holds it, so there is no offer to say it in.
    expect(corner()).toEqual(['The role Health staff is back to how it came.']);
  });

  it('back to how it came with someone who holds it: said where they are offered it, not in the corner (R18, R19)', async () => {
    const role = fa.db['roles'][0] as unknown as Record<string, unknown>;
    const came = { ...role, scope: 'lgu' };
    Object.assign(role, {
      customized_at: '2026-12-12T02:00:00.000Z',
      shipped: Object.fromEntries(
        ['title', 'office', 'group', 'level', 'basis', 'listed', 'scope', 'note', 'grant'].map((k) => [k, came[k as keyof typeof came]]),
      ),
    });
    holder['person'] = { tabs: structuredClone(role['grant']) as object };
    api.on((c) => {
      if (c.path !== '/staff/roles/mswdo-staff/reset') return undefined;
      Object.assign(role, { ...(role['shipped'] as object), customized_at: null, shipped: null, version: 2 });
      return { status: 200, body: role };
    }, true);
    const p = await open('/access/roles?id=mswdo-staff');
    await p.settle(() => p.text().includes('See what was changed'));
    p.body.querySelector<HTMLButtonElement>('#ch-open')!.click();
    await p.settle(() => !!p.button('Put back to how it came'));
    p.press('Put back to how it came');
    await p.settle(() => !!p.button('Put it back'));
    p.press('Put it back');
    await p.settle(() => p.body.querySelector('.offer')?.textContent?.includes('still has what this role gave before') === true);
    expect(p.body.querySelector('.offer')!.textContent).toContain('The role MSWDO staff is back to how it came. MSWDO Staff 2 still has');
    expect(corner()).toEqual([]);
  });

  it('a link to a role that is not there says so, with the way to all roles (R29)', async () => {
    const p = await open('/access/roles?id=nobody-knows');
    await p.settle(() => p.text().includes('That role is not here'));
    expect(p.text()).toContain('See all roles');
  });

  it('someone who may only look is told once whom to ask, and sees no button that changes anything (R26)', async () => {
    const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
    const subs = ['roles'];
    const me = {
      ...STAFF_ME.editor1,
      person: { ...STAFF_ME.editor1.person, superAdmin: false, tabs: { access: { subs, items: { Roles: ['View'] } } } },
      sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
    };
    api.on((c) => {
      if (c.path === '/staff/me' && c.method === 'GET') return { status: 200, body: me };
      if (c.path === '/staff/roles' && c.method === 'GET') return { status: 200, body: { items: fa.db['roles'] } };
      if (c.path === '/staff/access/catalog' || c.path === '/staff/users') return envelope(403, 'NO_ACCESS');
      return undefined;
    }, true);
    const p = await open('/access/roles?id=mswdo-staff', 'editor1');
    await p.settle(() => p.text().includes('You can look only. Ask the Super Admin if you need to change this.'));
    expect(p.body.querySelector('.del')).toBeNull();
    expect(p.text()).not.toContain('Make a copy');
    expect(p.text()).not.toMatch(/Needs the|Grant action/);
    // Nobody's names are asked for, and how many hold it is still said.
    expect(calls('/staff/users').length).toBe(0);
    expect(p.text()).toContain('Held by 1 person');
  });
});
