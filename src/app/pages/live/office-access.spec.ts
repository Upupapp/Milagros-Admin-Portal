import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import {
  AccessItem,
  DOMAINS,
  assignmentChanges,
  domainSpec,
  hasFunction,
  holdingFromItem,
  officeAccessGate,
} from '../../core/office-access-api';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { OfficeAssignmentHint } from './office-access';

const spec = (k: string) => domainSpec(k)!;

/** Office assignments: choose a Sakuna section in the dropdown on the tabs row. */
function section(body: HTMLElement, key: string) {
  const pick = body.querySelector<HTMLSelectElement>('select[aria-label="Sakuna section"]')!;
  pick.value = key;
  pick.dispatchEvent(new Event('change'));
}

describe('office assignments: reading who holds what', () => {
  it("reads each row of the function's list with its version and when it changed", () => {
    const row: AccessItem = {
      person_id: 'p1',
      office_ids: ['b', 'a'],
      event_ids: null,
      version: 2,
      updated_at: '2026-11-09T02:00:00.000Z',
    };
    expect(holdingFromItem(row, spec('command'))).toEqual({
      person_id: 'p1',
      office_ids: ['a', 'b'],
      extra: null,
      version: 2,
      at: '2026-11-09T02:00:00.000Z',
    });
    expect(holdingFromItem({ ...row, event_ids: ['e2', 'e1'] }, spec('command')).extra).toEqual(['e1', 'e2']);
    expect(holdingFromItem({ ...row, receiving_centre_ids: ['c1'] }, spec('evacuation')).extra).toEqual(['c1']);
    expect(holdingFromItem({ ...row, warehouse_ids: ['w1'] }, spec('relief')).extra).toEqual(['w1']);
    expect(holdingFromItem(row, spec('alert')).extra).toEqual([]);
    expect(DOMAINS.map((d) => d.listPath)).toEqual([
      '/staff/command-office-access',
      '/staff/alert-office-access',
      '/staff/damage-office-access',
      '/staff/report-office-access',
      '/staff/evacuation-office-access',
      '/staff/relief-access',
    ]);
  });

  it('needs Permissions (View) for the rows and Admin users for the staff list', () => {
    const person = (subs: string[], items: Record<string, string[]>) => ({
      ...STAFF_ME.editor1.person,
      superAdmin: false,
      tabs: { access: { subs, items } },
    });
    expect(officeAccessGate(person(['admin-users', 'permissions'], { Permissions: ['View', 'Grant', 'Revoke'] }))).toBe('ok');
    expect(officeAccessGate(person(['permissions'], { Permissions: ['View', 'Grant', 'Revoke'] }))).toBe('admin-users');
    expect(officeAccessGate(person(['admin-users'], { 'Admin users': ['View'] }))).toBe('permissions');
    expect(officeAccessGate(STAFF_ME.sa.person)).toBe('ok');
  });

  it('lists what a save gives and takes away', () => {
    expect(assignmentChanges({ office_ids: ['a'], extra: null }, { office_ids: ['b'], extra: ['e1'] }, 'events')).toEqual([
      { kind: 'office', id: 'b', give: true },
      { kind: 'office', id: 'a', give: false },
      { kind: 'all-events', id: '', give: false },
      { kind: 'events', id: 'e1', give: true },
    ]);
    expect(assignmentChanges({ office_ids: ['a'], extra: ['w1'] }, { office_ids: ['a'], extra: [] }, 'warehouses')).toEqual([
      { kind: 'warehouses', id: 'w1', give: false },
    ]);
  });

  it('knows who can open a function: the sub function and View', () => {
    const d = spec('command');
    expect(
      hasFunction(
        { superAdmin: false, tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } } },
        d,
      ),
    ).toBe(true);
    expect(hasFunction({ superAdmin: false, tabs: { sakuna: { subs: [], items: { 'Command & response': ['View'] } } } }, d)).toBe(false);
    expect(hasFunction({ superAdmin: true, tabs: {} }, d)).toBe(true);
    expect(DOMAINS.map((x) => x.key)).toEqual(['command', 'alert', 'damage', 'report', 'evacuation', 'relief']);
  });
});

/** A synthetic MDRRMO-type staff member with Command & response, Evacuee monitoring and Relief & logistics but no office. */
const MDR = {
  id: 'u-mdr',
  person_id: 'mdr-synthetic',
  name: 'Synthetic MDRRMO Staff',
  email: 'mdr.synthetic@milagros-admin.test',
  role: 'MDRRMO staff (synthetic)',
  super_admin: false,
  disabled_at: null,
  person: {
    superAdmin: false,
    tabs: {
      sakuna: {
        subs: ['command-and-response', 'evacuee-monitoring', 'relief-and-logistics'],
        items: { 'Command & response': ['View'], 'Evacuee monitoring': ['View'], 'Relief & logistics': ['View'] },
      },
    },
  },
};
const SA_ROW = {
  id: 'u-sa',
  person_id: 'sa',
  name: 'Super Admin',
  email: 'sa@milagros-admin.test',
  role: 'Super Admin',
  super_admin: true,
  disabled_at: null,
  person: { superAdmin: true, tabs: {} },
};
const OFFICE = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample office A' };
const OFFICE_B = { id: '00000000-0000-4000-8000-000000000002', name: 'Sample office B' };
const CENTRE = { id: '00000000-0000-4000-8000-0000000000c1', state: { profile: { name: 'Sample center' } } };
const WAREHOUSE = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Sample warehouse', office_id: OFFICE.id };

/** A synthetic non-Super Admin administrator (as editor1's session) with only the given Access control grants. */
function adminMe(subs: string[], items: Record<string, string[]>) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}
/** Admin users, and Grant, Revoke and View on Permissions only. No Sakuna function. */
const ADMIN_ME = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'] });

describe('office assignments page (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let conflictOnce: number | null;
  let readDenied: boolean;
  let eventsEndless: boolean;
  let rows: Record<string, AccessItem>;
  let relief: { version: number; office_ids: string[]; warehouse_ids: string[] };
  let clock: number;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    conflictOnce = null;
    readDenied = false;
    eventsEndless = false;
    rows = {};
    clock = 0;
    relief = { version: 0, office_ids: [], warehouse_ids: [] };
    api = fakeBackend();
    const superAdmin = (c: Call) => (c.headers['authorization'] ?? '').startsWith('Bearer tok-sa-');
    const put = (c: Call, key: string, extra: Partial<AccessItem>) => {
      const body = c.body as { expected_version: number; office_ids: string[] };
      const current = rows[key]?.version ?? 0;
      if (conflictOnce !== null) {
        const actual = conflictOnce;
        conflictOnce = null;
        rows[key] = { ...(rows[key] ?? { person_id: MDR.person_id, office_ids: [], updated_at: '' }), version: actual };
        return envelope(409, 'VERSION_CONFLICT', 'The record changed; reload and retry', {
          details: { expected: body.expected_version, actual },
        });
      }
      if (body.expected_version !== current)
        return envelope(409, 'VERSION_CONFLICT', 'The record changed; reload and retry', {
          details: { expected: body.expected_version, actual: current },
        });
      rows[key] = {
        person_id: MDR.person_id,
        office_ids: body.office_ids,
        ...extra,
        version: current + 1,
        updated_at: '2026-11-09T0' + clock++ + ':07:32.000Z',
      };
      return { status: 200, body: { person_id: MDR.person_id, version: current + 1 } };
    };
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/me' && (c.headers['authorization'] ?? '').startsWith('Bearer tok-editor1-'))
        return { status: 200, body: ADMIN_ME };
      if (c.method === 'GET' && c.path === '/staff/users') return { status: 200, body: { items: [SA_ROW, MDR], next_cursor: null } };
      // The Sakuna references are for the function's staff; the synthetic administrator has none.
      if (
        c.method === 'GET' &&
        [
          '/staff/command-context',
          '/staff/command-events',
          '/staff/centre-profiles',
          '/staff/relief-context',
          '/staff/evacuation-offices',
          '/staff/alert-context',
          '/staff/disaster-report-context',
        ].includes(c.path) &&
        !superAdmin(c)
      )
        return envelope(403, 'NO_ACCESS');
      if (c.method === 'GET' && c.path === '/staff/command-context')
        return { status: 200, body: { person_id: 'sa', offices: [OFFICE, OFFICE_B], barangays: [], event_ids: null } };
      if (c.method === 'GET' && c.path === '/staff/command-events')
        return {
          status: 200,
          body: {
            items: eventsEndless ? [{ id: 'ev-' + api.calls.length, name: 'Sample event' }] : [],
            next_cursor: eventsEndless ? 'more' : null,
          },
        };
      if (c.method === 'GET' && c.path === '/staff/centre-profiles') return { status: 200, body: { items: [CENTRE], next_cursor: null } };
      if (c.method === 'GET' && c.path === '/staff/relief-context')
        return { status: 200, body: { inventory: { warehouses: [WAREHOUSE] }, office_ids: null, warehouse_ids: null } };
      const d = DOMAINS.find((x) => x.listPath === c.path);
      if (c.method === 'GET' && d) {
        if (readDenied || (d.superAdminOnly && !superAdmin(c)))
          return envelope(403, d.superAdminOnly ? 'SUPER_ADMIN_ONLY' : 'MISSING_ACTION');
        return { status: 200, body: { items: rows[d.key] ? [rows[d.key]] : [], offices: [OFFICE_B, OFFICE], next_cursor: null } };
      }
      if (c.method === 'GET' && c.path === '/staff/relief-access-targets/' + MDR.person_id)
        return {
          status: 200,
          body: {
            contract: 'S07-RELIEF-ACCESS-1',
            target: { user_id: MDR.id, person_id: MDR.person_id, profile_id: 'profile-mdr', disabled: false },
            access: { id: null, ...relief },
            capabilities: { assign: { allowed: true, reasons: [] } },
          },
        };
      if (c.method === 'PUT' && c.path === '/staff/command-office-access/' + MDR.person_id)
        return put(c, 'command', { event_ids: (c.body as { event_ids: string[] | null }).event_ids });
      if (c.method === 'PUT' && c.path === '/staff/alert-office-access/' + MDR.person_id) return put(c, 'alert', {});
      if (c.method === 'PUT' && c.path === '/staff/evacuation-office-access/profile-mdr')
        return put(c, 'evacuation', { receiving_centre_ids: (c.body as { receiving_centre_ids: string[] }).receiving_centre_ids });
      if (c.method === 'PUT' && c.path === '/staff/relief-access/profile-mdr') {
        const r = put(c, 'relief', { warehouse_ids: (c.body as { warehouse_ids: string[] }).warehouse_ids });
        if (r.status === 200)
          relief = {
            version: rows['relief']!.version,
            office_ids: rows['relief']!.office_ids,
            warehouse_ids: rows['relief']!.warehouse_ids ?? [],
          };
        return r;
      }
      return undefined;
    });
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });

  async function open(url: string, as = 'sa', viewAs?: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
    if (viewAs) await TestBed.inject(AccessService).viewAs(viewAs);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const button = (label: string, sel = 'button') => {
      const b = Array.from(body.querySelectorAll<HTMLButtonElement>(sel)).find((x) => x.textContent!.trim() === label);
      if (!b) throw new Error('No button ' + label);
      return b;
    };
    const click = (label: string, sel = 'button') => {
      button(label, sel).click();
      harness.detectChanges();
    };
    const tick = (label: string) => {
      const box = Array.from(body.querySelectorAll<HTMLLabelElement>('aside label'))
        .find((l) => l.textContent!.trim().startsWith(label))
        ?.querySelector('input');
      if (!box) throw new Error('No choice ' + label);
      box.click();
      harness.detectChanges();
    };
    return { harness, body, settle, text, click, button, tick };
  }
  const puts = (path: string) => api.calls.filter((c) => c.method === 'PUT' && c.path === path);
  const reads = (path: string) => api.calls.filter((c) => c.method === 'GET' && c.path === path);

  it('shows the empty queue, assigns a command office and shows who holds it', async () => {
    const { settle, text, click, tick, button } = await open('/access/permissions/office-access?domain=command&person=mdr-synthetic');
    await settle(() => text().includes('Needs an office: their incident queue is empty'));
    // One person page (owner, 18 Dec 2026): opened from the person in Admin users, only they show, with a way back to them
    // and no tab row or staff list.
    expect(document.querySelector('app-access-tabs nav.segbar')).toBeNull();
    expect(document.querySelector('a.pback')!.textContent!.trim()).toBe('Synthetic MDRRMO Staff');
    expect(document.querySelector('a.pback')!.getAttribute('href')).toBe('/access/admin-users?person=mdr-synthetic');
    expect(document.querySelector('td button')).toBeNull();
    expect(text()).not.toContain('Sees everything (Super Admin)');
    await settle(() => text().includes('Can open Incident reports'));
    expect(button('Save assignment').disabled).toBe(true);
    tick('Sample office A');
    expect(text()).toContain('Give the office Sample office A');
    click('Save assignment');
    await settle(() => text().includes("Save Synthetic MDRRMO Staff's Incident reports assignment?"));
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Incident reports'));
    // B26: the section's list is read from the server each time they open it.
    expect(text()).toContain('now works in 1 office for Incident reports. They see the change the next time they open Incident reports.');
    expect(text()).not.toContain('their queue loads');
    expect(puts('/staff/command-office-access/' + MDR.person_id)[0].body).toEqual({
      expected_version: 0,
      office_ids: [OFFICE.id],
      event_ids: null,
    });
    await settle(() => text().includes('Sees 1 office'));
    expect(text()).toContain('Sample office A');
    // When it last changed, in Manila time (never the raw timestamp).
    expect(text()).toContain('Last changed 9 Nov 2026, 8:07:32 AM.');
    expect(text()).not.toContain('2026-11-09T00:07:32');
    // Revoke: take every office away, with the version the read reports.
    click('Take away every office');
    expect(text()).toContain('Take away the office Sample office A');
    click('Save assignment');
    await settle(() => text().includes('will be empty'));
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now has no office for Incident reports'));
    expect(puts('/staff/command-office-access/' + MDR.person_id)[1].body).toEqual({ expected_version: 1, office_ids: [], event_ids: null });
    // Current rows come from the function's own read; the audit log is never read.
    expect(reads('/staff/command-office-access').length).toBeGreaterThan(0);
    expect(reads('/staff/audit-log')).toEqual([]);
  });

  it('opens the overview of everyone without a person, under Admin users (owner, 18 Dec 2026: nothing needed removed)', async () => {
    const { settle, text, click } = await open('/access/permissions/office-access?domain=command');
    await settle(() => text().includes('Needs an office: their incident queue is empty'));
    // Not sent to Admin users: this is the one page that shows who holds which offices for every staff member.
    expect(TestBed.inject(Router).url).toBe('/access/permissions/office-access?domain=command');
    expect(text()).toContain('Why is a queue empty?');
    expect(text()).toContain('Sees everything (Super Admin)');
    // Option A (owner, 19 Dec 2026): offices are on the role and on a person's page, so Admin users has no Office
    // assignments tab, and this page shows no tab row for someone who can open Admin users.
    expect(document.querySelector('app-access-tabs nav.segbar')).toBeNull();
    // Choosing someone in the list opens them in the side panel, as before.
    click('Synthetic MDRRMO Staff', 'td button');
    await settle(() => text().includes('Can open Incident reports'));
  });

  it('keeps the chosen Show filter when another section is chosen', async () => {
    const { harness, body, settle, text } = await open('/access/permissions/office-access?domain=command');
    await settle(() => text().includes('Needs an office: their incident queue is empty'));
    const show = () => body.querySelector<HTMLSelectElement>('select[aria-label=Show]')!;
    show().value = 'empty';
    show().dispatchEvent(new Event('change'));
    harness.detectChanges();
    expect(show().value).toBe('empty');
    await harness.navigateByUrl('/access/permissions/office-access?domain=alert');
    await settle(() => TestBed.inject(Router).url.endsWith('domain=alert') && !!show());
    expect(show().value).toBe('empty');
  });

  it('keeps the changes on a version conflict and saves again with the server version', async () => {
    const { settle, text, click, tick } = await open('/access/permissions/office-access?domain=command&person=mdr-synthetic');
    await settle(() => text().includes('Can open Incident reports'));
    conflictOnce = 4;
    tick('Sample office B');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('Someone else changed Synthetic MDRRMO Staff'));
    expect(text()).toContain('Give the office Sample office B');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office'));
    const sent = puts('/staff/command-office-access/' + MDR.person_id).map(
      (c) => (c.body as { expected_version: number }).expected_version,
    );
    expect(sent).toEqual([0, 4]);
  });

  it('assigns evacuation offices and receiving centers through the staff profile id', async () => {
    const { settle, text, click, tick } = await open('/access/permissions/office-access?domain=evacuation&person=mdr-synthetic');
    await settle(() => text().includes('Can open Evacuees') && !text().includes('Loading'));
    tick('Sample office A');
    tick('Sample center');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Evacuees'));
    expect(puts('/staff/evacuation-office-access/profile-mdr')[0].body).toEqual({
      expected_version: 0,
      office_ids: [OFFICE.id],
      receiving_centre_ids: [CENTRE.id],
    });
    await settle(() => text().includes('Sees 1 office'));
  });

  it('offers warehouses only under a chosen relief office and links the relief review assignment', async () => {
    const { settle, text, click, tick, body } = await open('/access/permissions/office-access?domain=relief&person=mdr-synthetic');
    await settle(() => text().includes('Can open Relief & logistics') && !text().includes('Loading'));
    expect(text()).toContain('No warehouses under the chosen offices.');
    expect(body.querySelector('a[href="/access/admin-users/mdr-synthetic/relief-intake-assignments"]')).not.toBeNull();
    tick('Sample office A');
    tick('Sample warehouse');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Relief & logistics'));
    expect(puts('/staff/relief-access/profile-mdr')[0].body).toEqual({
      expected_version: 0,
      office_ids: [OFFICE.id],
      warehouse_ids: [WAREHOUSE.id],
    });
  });

  it('says current assignments are unavailable when they cannot be read, and blocks changes', async () => {
    readDenied = true;
    const { settle, text, button } = await open('/access/permissions/office-access?domain=command&person=mdr-synthetic');
    await settle(() => text().includes('cannot read Incident reports assignments'));
    expect(text()).not.toContain('Needs an office');
    expect(text()).toContain('Ask for View on Access control › Permissions');
    expect(() => button('Save assignment')).toThrow();
  });

  it('lets an administrator without the Super Admin or any Sakuna function choose offices and assign them', async () => {
    const { settle, text, click, tick, button, body } = await open(
      '/access/permissions/office-access?domain=alert&person=mdr-synthetic',
      'editor1',
    );
    await settle(() => text().includes('Advisories & alerts') && text().includes('Sample office B') && !text().includes('Loading'));
    expect(text()).not.toContain('No offices to choose from');
    // Advisories use offices only, so the unreadable Sakuna lists (events, centres, warehouses) are not mentioned.
    expect(text()).not.toContain('cannot read the list');
    tick('Sample office A');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Advisories & alerts'));
    expect(puts('/staff/alert-office-access/' + MDR.person_id)[0].body).toEqual({ expected_version: 0, office_ids: [OFFICE.id] });
    // Evacuation and relief stay with the actual Super Admin, as the backend enforces.
    section(body, 'evacuation');
    await settle(() => text().includes('Only the Super Admin, signed in as themselves, can see and change Evacuees assignments.'));
    // A rule, not a failure: nothing to retry, and the panel says who may change it.
    expect(() => button('Try again')).toThrow();
    expect(text()).toContain('Only the Super Admin, signed in as themselves, can change Evacuees assignments.');
    expect(text()).toContain('cannot read the list of receiving centers');
    expect(reads('/staff/audit-log')).toEqual([]);
  });

  it('says so when there are more events than it reads, instead of stopping silently', async () => {
    eventsEndless = true;
    const { settle, text } = await open('/access/permissions/office-access?domain=command&person=mdr-synthetic');
    await settle(() => text().includes('There are more than 1,000 events'));
    expect(reads('/staff/command-events').length).toBe(20);
  });

  /** The synthetic administrator's own row in the staff list, as the server lists every staff member. */
  const ME_ROW = {
    id: 'u-editor1',
    person_id: 'editor1',
    name: 'Synthetic Administrator',
    email: 'editor1@milagros-admin.test',
    role: 'Content editor',
    super_admin: false,
    disabled_at: null,
    person: ADMIN_ME.person,
  };
  const ownOffice = () => {
    rows['command'] = {
      person_id: 'editor1',
      office_ids: [OFFICE.id],
      event_ids: null,
      version: 1,
      updated_at: '2026-11-09T02:00:00.000Z',
    };
  };
  /** Their own page shows what they hold, read-only, with no tick box or Save (the server refuses SELF_EDIT). */
  async function expectOwnOffices(o: Awaited<ReturnType<typeof open>>) {
    await o.settle(() => o.text().includes('You cannot change your own assignments. Ask another administrator.'));
    const kv = o.body.querySelector('aside dl.kv')!;
    expect(Array.from(kv.querySelectorAll('dt')).map((x) => x.textContent!.trim())).toEqual(['Offices', 'Events']);
    expect(Array.from(kv.querySelectorAll('dd')).map((x) => x.textContent!.trim())).toEqual(['Sample office A', 'Every event']);
    expect(o.body.querySelectorAll('aside input').length).toBe(0);
    expect(() => o.button('Save assignment')).toThrow();
    expect(o.text()).not.toContain('Choose a staff member');
    // They can't open Incident reports themselves: said, with no "Change … sections" link to a page that won't let them.
    expect(o.text()).toContain("They can't open Incident reports yet. Their offices below count once they can.");
    expect(o.body.querySelector('aside a[href^="/access/permissions?"]')).toBeNull();
    expect(puts('/staff/command-office-access/editor1')).toEqual([]);
  }

  it("shows the administrator's own offices, read-only, from Admin users' See (live test, 19 Dec 2026)", async () => {
    ownOffice();
    api.on(
      (c) =>
        c.method === 'GET' && c.path === '/staff/users'
          ? { status: 200, body: { items: [SA_ROW, MDR, ME_ROW], next_cursor: null } }
          : undefined,
      true,
    );
    const o = await open('/access/permissions/office-access?domain=command&person=editor1', 'editor1');
    await expectOwnOffices(o);
    expect(document.querySelector('a.pback')!.getAttribute('href')).toBe('/access/admin-users?person=editor1');
  });

  it('shows them from their own access when the staff list does not have them, and the same while the Super Admin views as them', async () => {
    ownOffice();
    // While viewing as someone, the server answers as that person (here the synthetic administrator).
    const viewed = {
      ...ADMIN_ME,
      viewing_as: { person_id: 'editor1', name: ADMIN_ME.person.name },
      actor: { person_id: 'sa', name: 'Super Admin' },
    };
    api.on((c) => {
      if (c.method === 'POST' && c.path === '/staff/view-as/editor1') return { status: 200, body: viewed };
      if (c.method === 'GET' && c.path === '/staff/me' && c.headers['x-view-as'] === 'editor1') return { status: 200, body: viewed };
      return undefined;
    }, true);
    const o = await open('/access/permissions/office-access?domain=command&person=editor1', 'sa', 'editor1');
    expect(TestBed.inject(AccessService).viewingAs()).toBe(true);
    await expectOwnOffices(o);
  });
});

describe('office assignments page: who may open it', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });
  it('names the missing Admin users access instead of failing on the staff list', async () => {
    sessionStorage.clear();
    api = fakeBackend();
    const me = adminMe(['permissions'], { Permissions: ['View', 'Grant', 'Revoke'] });
    api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: me } : undefined), true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('editor1@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/access/permissions/office-access');
    const body = harness.routeNativeElement!.ownerDocument.body;
    await until(
      () => body.textContent!.includes('Admin users access required'),
      () => harness.detectChanges(),
    );
    expect(api.calls.some((c) => c.path === '/staff/users')).toBe(false);
  });
});

describe('the "why is this queue empty?" hint', () => {
  let api: ReturnType<typeof fakeBackend>;
  let offices: { id: string; name: string }[];
  beforeEach(() => {
    sessionStorage.clear();
    offices = [];
    api = fakeBackend();
    api.on((c) =>
      c.method === 'GET' && c.path === '/staff/command-context'
        ? { status: 200, body: { person_id: 'mswdo2', offices, barangays: [], event_ids: null } }
        : undefined,
    );
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });
  async function render() {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    const f = TestBed.createComponent(OfficeAssignmentHint);
    f.componentRef.setInput('domain', 'command');
    const text = () => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    return { f, text };
  }

  it('explains an empty queue to staff with the function but no office', async () => {
    const { f, text } = await render();
    await until(
      () => text().includes('Why is this queue empty?'),
      () => f.detectChanges(),
    );
    expect(text()).toContain('shows only records from the offices assigned to you, and you have none yet');
    // mswdo2 cannot open Permissions, so no link to a page they cannot open.
    expect((f.nativeElement as HTMLElement).querySelector('a')).toBeNull();
    expect(text()).toContain('Ask an administrator');
  });

  it('stays hidden once an office is assigned', async () => {
    offices = [OFFICE];
    const { f, text } = await render();
    await until(
      () => api.calls.some((c) => c.path === '/staff/command-context'),
      () => f.detectChanges(),
    );
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(text()).toBe('');
  });
});

describe('office assignments page (sample mode)', () => {
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    localStorage.clear();
  });
  it('says it is sample data and keeps a sample assignment in this browser', async () => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/access/permissions/office-access');
    const body = harness.routeNativeElement!.ownerDocument.body;
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    // The list starts with the people this section concerns; MSWDO Staff 2 is under Everyone.
    await until(
      () => !!body.querySelector('select[aria-label=Show]'),
      () => harness.detectChanges(),
    );
    const show = body.querySelector<HTMLSelectElement>('select[aria-label=Show]')!;
    expect(show.selectedOptions[0].textContent).toContain('Can open it or has an office');
    show.value = 'all';
    show.dispatchEvent(new Event('change'));
    await until(
      () => text().includes('MSWDO Staff 2'),
      () => harness.detectChanges(),
    );
    expect(text()).toContain('Sample data');
    expect(text()).toContain('Sample offices and assignments');
    Array.from(body.querySelectorAll<HTMLButtonElement>('td button'))
      .find((b) => b.textContent!.trim() === 'MSWDO Staff 2')!
      .click();
    harness.detectChanges();
    Array.from(body.querySelectorAll<HTMLLabelElement>('aside label'))
      .find((l) => l.textContent!.includes('Sample office 1'))!
      .querySelector('input')!
      .click();
    harness.detectChanges();
    Array.from(body.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Save assignment')!
      .click();
    harness.detectChanges();
    Array.from(body.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button'))
      .find((b) => b.textContent!.trim() === 'Save assignment')!
      .click();
    await until(
      () => text().includes("Has an office, but can't open Incident reports"),
      () => harness.detectChanges(),
    );
    expect(localStorage.length).toBeGreaterThan(0);
    // B26: no Sakuna section reads the sample assignments, so the sample promises no change for them.
    expect(text()).toContain('MSWDO Staff 2 now works in 1 office for Incident reports.');
    expect(text()).not.toContain('They see the change');
  });
});
