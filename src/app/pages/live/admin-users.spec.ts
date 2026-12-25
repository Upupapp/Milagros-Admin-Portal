import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService, scopeAfterRole, scopeChange } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';
import { changedRole, contactsFrom, roleDifference, sectionsFrom, undidTheOneBefore } from './admin-users';

/** A staff member (signed in as editor1) holding only these Access control subs and items. */
function adminMe(subs: string[], items: Record<string, string[]>) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}

describe('A5 admin users (API mode)', () => {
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
  async function open(url = '/access/admin-users', me?: ReturnType<typeof adminMe>) {
    if (me) api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: me } : undefined), true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword((me ? 'editor1' : 'sa') + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const click = (label: string, sel = 'button') => {
      const b = Array.from(body.querySelectorAll<HTMLElement>(sel)).find((x) => x.textContent!.trim() === label);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    const confirm = () =>
      click(
        body.querySelector('[role=alertdialog] .btn.danger, [role=alertdialog] .btn.primary')!.textContent!.trim(),
        '[role=alertdialog] button',
      );
    return { harness, body, settle, text, click, confirm };
  }
  const calls = (path: string, method: string) => api.calls.filter((c) => c.path === path && c.method === method);

  it('locks the Super Admin, gives a role and changes barangays with expected_version', async () => {
    const { harness, body, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('Super Admin', 'td button');
    expect(text()).toContain("The Super Admin's access cannot be changed here.");
    click('MSWDO Staff 2', 'td button');
    expect(text()).toContain('Brgy. Tawad, Bacolod');
    // Redesign A: one row per thing they can do, each with what they have now and one Change.
    expect(body.querySelector('a[href="/access/permissions/office-access?person=mswdo2"]')?.getAttribute('aria-label')).toBe(
      'Change the offices of MSWDO Staff 2 for this person only',
    );
    click('Change', 'button[aria-label="Change the role of MSWDO Staff 2"]');
    await settle(() => body.querySelectorAll('[role=alertdialog] option').length > 1);
    const sel = body.querySelector<HTMLSelectElement>('[role=alertdialog] select')!;
    sel.value = 'desk-clerk';
    sel.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('now has the role Desk clerk.'));
    expect(calls('/staff/users/u-m2/apply-role', 'POST')[0].body).toEqual({ role_key: 'desk-clerk', expected_version: 1 });
    click('Change', 'button[aria-label="Change the barangays of MSWDO Staff 2"]');
    const lgu = Array.from(body.querySelectorAll<HTMLInputElement>('[role=alertdialog] input[type=radio]'))[0];
    lgu.checked = true;
    lgu.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('Barangays saved.'));
    // B26: when they see it, as the portal really re-reads access (every 5 minutes, and on coming back to the tab).
    expect(text()).toContain(
      'Barangays saved. MSWDO Staff 2 sees the change within 5 minutes, or as soon as they come back to the portal.',
    );
    expect(calls('/staff/users/u-m2/grants', 'PUT')[0].body).toEqual({
      scope: 'lgu',
      tabs: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View'] } } },
      expected_version: 2,
    });
    expect(text()).toContain('Whole LGU');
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
    const { body, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    click('Change', 'button[aria-label="Change the barangays of MSWDO Staff 2"]');
    const lgu = Array.from(body.querySelectorAll<HTMLInputElement>('[role=alertdialog] input[type=radio]'))[0];
    lgu.checked = true;
    lgu.dispatchEvent(new Event('change'));
    confirm();
    await settle(() => text().includes('no longer in the portal'));
    expect(text()).toContain(
      'MSWDO Staff 2\'s access still includes "SYNTHETIC Relief Rehearsal R2" on Tulong, which is no longer in the portal. ' +
        'Under What they can do, press Change, then Save: that takes it off. Then try again.',
    );
    expect(text()).not.toContain('Unknown item');
  });

  it('Flow 4: after giving a role, Put back gives back the old role with exactly the access they had', async () => {
    const { body, harness, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    expect(body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]')).toBeNull();
    click('Change', 'button[aria-label="Change the role of MSWDO Staff 2"]');
    await settle(() => body.querySelectorAll('[role=alertdialog] option').length > 1);
    // The roles are grouped by office, so a role is found under its office.
    expect(body.querySelectorAll('[role=alertdialog] optgroup').length).toBeGreaterThan(0);
    const sel = body.querySelector<HTMLSelectElement>('[role=alertdialog] select')!;
    sel.value = 'desk-clerk';
    sel.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('now has the role Desk clerk.'));
    await settle(() => !!body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]'));
    expect(text()).toContain('Was MSWDO staff before the last change.');
    body.querySelector<HTMLButtonElement>('button[aria-label="Put back the old role of MSWDO Staff 2"]')!.click();
    harness.detectChanges();
    await settle(() =>
      text().includes(
        'MSWDO Staff 2 has the role MSWDO staff again, with the pages and barangays they had. Their offices and emergency contacts stay as they are now.',
      ),
    );
    expect(calls('/staff/users/u-m2/apply-role', 'POST').at(-1)!.body).toEqual({ role_key: 'mswdo-staff', expected_version: 2 });
    expect(body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]')).toBeNull();
  });

  it("keeps Put back after Back to the role's access, which gives the same role again (live test, 19 Dec 2026)", async () => {
    Object.assign(fa.users[1], { role_key: 'desk-clerk', role: 'Desk clerk' });
    const was = { roleKey: 'mswdo-staff', role: 'MSWDO staff', scope: ['Tawad', 'Bacolod'], tabs: fa.users[1].person.tabs };
    const now = { roleKey: 'desk-clerk', role: 'Desk clerk', scope: ['Tawad', 'Bacolod'], tabs: {} };
    const log = [
      // Newest first: "Back to the role's access" (Desk clerk → Desk clerk), then the role change it followed.
      { at: '2026-12-19T08:05:00Z', before: now, after: now },
      { at: '2026-12-19T08:00:00Z', before: was, after: now },
    ];
    api.on(
      (c) => (c.method === 'GET' && c.path === '/staff/audit-log' ? { status: 200, body: { items: log, next_cursor: null } } : undefined),
      true,
    );
    const { body, settle, text, click } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    await settle(() => !!body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]'));
    expect(text()).toContain('Was MSWDO staff before the last change.');
    expect(changedRole(log[0])).toBe(false);
    expect(changedRole(log[1])).toBe(true);
  });

  /**
   * Put back of a barangay role after a whole-LGU one, against this server (backend 1f26626: the barangays go with the
   * role), an older one that drops them, and one that refuses them as an unknown field. Returns what was sent.
   */
  async function putBackAgainst(server: 'new' | 'older' | 'strict') {
    const catalog = {
      schema_version: 1,
      server_time: '2026-12-19T00:00:00Z',
      capabilities: { grant: true, revoke: true },
      tabs: [],
      barangays: [
        { id: 'bg1', name: 'Tawad' },
        { id: 'bg2', name: 'Bacolod' },
      ],
    };
    const tabs = fa.users[1].person.tabs;
    Object.assign(fa.users[1], { role_key: 'desk-clerk', role: 'Desk clerk', scope: 'lgu' });
    const was = { roleKey: 'mswdo-staff', role: 'MSWDO staff', scope: ['Tawad', 'Bacolod'], tabs };
    const now = { roleKey: 'desk-clerk', role: 'Desk clerk', scope: 'lgu', tabs };
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/audit-log')
        return { status: 200, body: { items: [{ at: '2026-12-19T08:00:00Z', before: was, after: now }], next_cursor: null } };
      if (c.method === 'GET' && c.path === '/staff/access/catalog') return { status: 200, body: catalog };
      if (c.method !== 'POST' || c.path !== '/staff/users/u-m2/apply-role') return undefined;
      const b = c.body as { role_key: string; barangays?: string[]; expected_version: number };
      if (server === 'strict' && b.barangays)
        return envelope(400, 'VALIDATION_FAILED', 'Remove the unknown field "barangays"', {
          details: [{ path: '', message: 'Unrecognized key: "barangays"', params: { keys: ['barangays'] } }],
        });
      const u = fa.users[1];
      if (b.expected_version !== u.version) return envelope(409, 'VERSION_CONFLICT');
      const names = new Map(catalog.barangays.map((x) => [x.id, x.name] as const));
      // A barangay role keeps the barangays they had (none after the whole LGU); this server takes the ones sent instead.
      const scope = server === 'new' && b.barangays ? b.barangays.map((id) => names.get(id)!) : u.scope === 'lgu' ? [] : u.scope;
      Object.assign(u, { role_key: b.role_key, role: 'MSWDO staff', scope, version: u.version + 1 });
      return { status: 200, body: structuredClone(u) };
    }, true);
    const { body, settle, text, click } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    // The roles are read (Back to the role's access needs the role), so Put back knows MSWDO staff is a barangay role.
    await settle(
      () => !!body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]') && !!body.querySelector('button.reset'),
    );
    body.querySelector<HTMLButtonElement>('button[aria-label="Put back the old role of MSWDO Staff 2"]')!.click();
    await settle(() => text().includes('MSWDO Staff 2 has the role MSWDO staff again, with the pages and barangays they had.'));
    return {
      applied: calls('/staff/users/u-m2/apply-role', 'POST').map((c) => c.body),
      saved: calls('/staff/users/u-m2/grants', 'PUT').map((c) => c.body as { scope: unknown }),
      tabs,
    };
  }

  it('Put back gives a barangay role its barangays with the role, in one write, on this server (backend 1f26626)', async () => {
    const r = await putBackAgainst('new');
    expect(r.applied).toEqual([{ role_key: 'mswdo-staff', barangays: ['bg1', 'bg2'], expected_version: 1 }]);
    expect(r.saved).toEqual([]);
    expect(fa.users[1].scope).toEqual(['Tawad', 'Bacolod']);
  });

  it('Put back saves the barangays on their own, as before, when an older server drops them', async () => {
    const r = await putBackAgainst('older');
    expect(r.applied).toEqual([{ role_key: 'mswdo-staff', barangays: ['bg1', 'bg2'], expected_version: 1 }]);
    expect(r.saved).toEqual([{ scope: ['Tawad', 'Bacolod'], tabs: r.tabs, expected_version: 2 }]);
  });

  it('Put back asks again without the barangays when a server refuses them as unknown, then saves them on their own', async () => {
    const r = await putBackAgainst('strict');
    expect(r.applied).toEqual([
      { role_key: 'mswdo-staff', barangays: ['bg1', 'bg2'], expected_version: 1 },
      { role_key: 'mswdo-staff', expected_version: 1 },
    ]);
    expect(r.saved).toEqual([{ scope: ['Tawad', 'Bacolod'], tabs: r.tabs, expected_version: 2 }]);
  });

  it('names the offices in the Emergency contacts row without the Coordination directory (live test, 19 Dec 2026)', async () => {
    const me = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'] });
    const office = { id: 'o-mswdo', name: 'Municipal Social Welfare and Development Office' };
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
      if (/^\/staff\/(command|alert|damage|report)-office-access$/.test(c.path))
        return { status: 200, body: { items: [], offices: [office], next_cursor: null } };
      return undefined;
    }, true);
    const { body, settle, text, click } = await open('/access/admin-users', me);
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    const area = () =>
      Array.from(body.querySelectorAll('ul.acc > li'))
        .find((li) => li.querySelector('.lbl')?.textContent === 'Emergency contacts')
        ?.querySelector('b')?.textContent;
    await settle(() => area() === office.name);
    // The directory's context is not asked: it is refused to anyone who can't open the Coordination directory.
    expect(calls('/staff/coordination-context', 'GET').length).toBe(0);
  });

  it('offers See, not Change, for offices the Offices page would not let them change (live test, 19 Dec 2026)', async () => {
    const me = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'] });
    fa.users.push({
      ...structuredClone(fa.users[1]),
      id: 'u-e1',
      person_id: 'editor1',
      name: 'Synthetic Administrator',
      email: 'e1@milagros-admin.test',
    });
    const { body, settle, text, click } = await open('/access/admin-users', me);
    await settle(() => text().includes('e1@milagros-admin.test'));
    click('Synthetic Administrator', 'td button');
    expect(text()).toContain('You cannot change your own access.');
    const own = body.querySelector('a[href="/access/permissions/office-access?person=editor1"]')!;
    expect(own.textContent!.trim()).toBe('See');
    expect(own.getAttribute('aria-label')).toBe('See the offices of Synthetic Administrator');
    click('MSWDO Staff 2', 'td button');
    expect(body.querySelector('a[href="/access/permissions/office-access?person=mswdo2"]')!.textContent!.trim()).toBe('Change');
  });

  it('on a phone each person is a card: the shared card table, and every value has its label (live check, 26 Dec 2026)', async () => {
    const { body, settle } = await open();
    await settle(() => !!body.querySelector('.tablewrap tbody tr'));
    const table = body.querySelector('.tablewrap table')!,
      labels = ['Name', 'Role', 'Barangays', 'Sections', 'Status'];
    expect(table.classList.contains('as-cards')).toBe(true);
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent!.trim())).toEqual(labels);
    for (const row of Array.from(table.querySelectorAll('tbody tr')))
      expect(Array.from(row.querySelectorAll('td')).map((td) => td.getAttribute('data-label'))).toEqual(labels);
  });

  it('turns an account off only after the red confirm; a conflict shows the yellow warning with Updated', async () => {
    const { body, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    click('Turn the account off');
    expect(body.querySelector('[role=alertdialog] .btn.danger')).not.toBeNull();
    expect(calls('/staff/users/u-m2', 'PATCH').length).toBe(0);
    fa.users[1].scope = ['Tawad'];
    fa.users[1].version = 5;
    confirm();
    await settle(() => !!body.querySelector('.note.warn'));
    expect(text()).toContain('Someone else changed MSWDO Staff 2');
    expect(text()).toContain('Brgy. Tawad');
    expect(body.querySelectorAll('.pill.tone-gold').length).toBeGreaterThan(0);
    click('Turn the account off');
    confirm();
    await settle(() => text().includes('turned off and signed out'));
    expect(calls('/staff/users/u-m2', 'PATCH').at(-1)!.body).toEqual({ disabled: true, expected_version: 5 });
  });

  it('shows no change buttons to someone with Admin users but no Grant or Revoke on Permissions (the server checks Permissions)', async () => {
    const me = adminMe(['admin-users', 'roles'], { 'Admin users': ['View', 'Grant', 'Revoke'], Roles: ['View', 'Grant', 'Revoke'] });
    const { body, settle, text, click } = await open('/access/admin-users', me);
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    expect(text()).toContain('Changing people needs the Grant or Revoke action on Permissions.');
    expect(body.querySelector('button[aria-label="Change the role of MSWDO Staff 2"]')).toBeNull();
    expect(body.querySelector('button[aria-label="Change the barangays of MSWDO Staff 2"]')).toBeNull();
    expect(body.querySelector('[role=group][aria-label=Account]')).toBeNull();
  });

  it('changing a role needs Roles as well (apply-role is a Roles route); barangays need only Permissions', async () => {
    const me = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'] });
    const { body, settle, text, click } = await open('/access/admin-users', me);
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    expect(body.querySelector('button[aria-label="Change the barangays of MSWDO Staff 2"]')).not.toBeNull();
    expect(body.querySelector('button[aria-label="Change the role of MSWDO Staff 2"]')).toBeNull();
    // Without the list of roles, no "comes with the role" claim is made.
    expect(text()).not.toContain('Comes with the role.');
    expect(text()).toContain('Turn the account off');
  });

  it('says a role that was deleted meanwhile no longer exists, instead of "someone else changed"', async () => {
    api.on((c) => (c.method === 'POST' && c.path === '/staff/users/u-m2/apply-role' ? envelope(404, 'NOT_FOUND') : undefined), true);
    const { harness, body, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    click('Change', 'button[aria-label="Change the role of MSWDO Staff 2"]');
    await settle(() => body.querySelectorAll('[role=alertdialog] option').length > 1);
    const sel = body.querySelector<HTMLSelectElement>('[role=alertdialog] select')!;
    sel.value = 'desk-clerk';
    sel.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('That role no longer exists. Choose another role.'));
    expect(text()).not.toContain('Someone else changed MSWDO Staff 2');
  });

  it('opens a person past the first page of the list by reading them on their own', async () => {
    const extra = {
      ...structuredClone(fa.users[1]),
      id: 'u-m9',
      person_id: 'mswdo9',
      name: 'MSWDO Staff 9',
      email: 'mswdo9@milagros-admin.test',
    };
    api.on((c) => (c.method === 'GET' && c.path === '/staff/users/mswdo9' ? { status: 200, body: extra } : undefined), true);
    const { settle, text } = await open('/access/admin-users?person=mswdo9');
    await settle(() => text().includes('mswdo9@milagros-admin.test'));
    expect(calls('/staff/users/mswdo9', 'GET').length).toBe(1);
  });

  it('lets the Super Admin set their own relief reviews (the server allows it), and no one else theirs', async () => {
    const sa = await open();
    await sa.settle(() => sa.text().includes('MSWDO Staff 2'));
    sa.click('Super Admin', 'td button');
    expect(sa.body.querySelector('a[aria-label="Change the relief reviews of Super Admin"]')).not.toBeNull();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    const me = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'] });
    const other = await open('/access/admin-users', me);
    await other.settle(() => other.text().includes('MSWDO Staff 2'));
    other.click('Super Admin', 'td button');
    expect(other.body.querySelector('a[aria-label="Change the relief reviews of Super Admin"]')).toBeNull();
    other.click('MSWDO Staff 2', 'td button');
    expect(other.body.querySelector('a[aria-label="Change the relief reviews of MSWDO Staff 2"]')).not.toBeNull();
  });

  it('knows what a role does to barangays and which changes add or take away (Milagros-Backend grants.ts)', () => {
    expect(scopeAfterRole(['Tawad'], 'lgu')).toBe('lgu');
    expect(scopeAfterRole(['Tawad'], 'barangay')).toEqual(['Tawad']);
    expect(scopeAfterRole('lgu', 'barangay')).toEqual([]);
    expect(scopeChange('lgu', ['Tawad'])).toEqual({ adds: false, removes: true });
    expect(scopeChange(['Tawad'], 'lgu')).toEqual({ adds: true, removes: false });
    expect(scopeChange(['Tawad'], ['Tawad', 'Bacolod'])).toEqual({ adds: true, removes: false });
    expect(scopeChange(['Tawad', 'Bacolod'], ['Bacolod'])).toEqual({ adds: false, removes: true });
  });

  it('counts a role change as a Put back only when it undoes the change just before it', () => {
    const gave = { at: '2026-12-15T09:23:00Z', before: { roleKey: 'content-editor' }, after: { roleKey: 'mdrrmo-staff' } };
    const back = { at: '2026-12-15T09:30:00Z', before: { roleKey: 'mdrrmo-staff' }, after: { roleKey: 'content-editor' } };
    expect(undidTheOneBefore(back, gave)).toBe(true);
    // Two days later the role is given again: a new change, which Put back may undo.
    const again = { at: '2026-12-17T02:38:00Z', before: { roleKey: 'content-editor' }, after: { roleKey: 'mdrrmo-staff' } };
    expect(undidTheOneBefore(again, back)).toBe(false);
    expect(undidTheOneBefore(again, undefined)).toBe(false);
    expect(undidTheOneBefore({ ...back, at: undefined }, gave)).toBe(false);
  });

  it("says where a person's sections come from: the role alone, or changed on their page", () => {
    const role = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } } };
    expect(sectionsFrom(role, role)).toBe('Comes with the role.');
    const more = {
      sakuna: { subs: ['hotlines', 'coordination-directory'], items: { Hotlines: ['View'], 'Coordination directory': ['View'] } },
    };
    expect(sectionsFrom(more, role)).toBe('Their role, plus extra access given here.');
    expect(sectionsFrom({}, role)).toBe('Their role, with some access taken away here.');
    expect(sectionsFrom(more, undefined)).toBe('Set by their role, and any changes made here.');
  });

  it('lists how a person differs from their role, by section (owner, 18 Dec 2026)', () => {
    const role = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } }, payments: { subs: ['p'], items: { P: ['View'] } } };
    const label = (t: string) => ({ sakuna: 'Sakuna', payments: 'Payments', balita: 'Balita & Events' })[t] ?? t;
    expect(roleDifference(structuredClone(role), role, label)).toEqual({ extra: [], missing: [], inside: [] });
    const have = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View', 'Edit'] } }, balita: { subs: ['b'], items: { B: ['View'] } } };
    expect(roleDifference(have, role, label)).toEqual({ extra: ['Balita & Events'], missing: ['Payments'], inside: ['Sakuna'] });
  });

  it('says whether emergency-contact access comes from the role or was given on their page', () => {
    const view = ['View'];
    const edit = ['View', 'Edit coordination contacts'];
    expect(contactsFrom(view, view)).toBe('Their role lets them see contacts only (view only).');
    expect(contactsFrom(view, [])).toBe('Given here: they can see contacts only (view only).');
    expect(contactsFrom(edit, view)).toBe('Changed here: they can see contacts and add and change contacts.');
    expect(contactsFrom([], view)).toBe('Taken away here: they can’t open emergency contacts.');
    expect(contactsFrom([], [])).toBe('Their role doesn’t open emergency contacts.');
  });
});
