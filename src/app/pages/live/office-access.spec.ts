import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { AuditEntry, DOMAINS, assignmentChanges, domainSpec, hasFunction, holdingsFromAudit } from '../../core/office-access-api';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';
import { OfficeAssignmentHint } from './office-access';

const spec = (k: string) => domainSpec(k)!;
const entry = (action: string, after: unknown, at: string, entity_id = 'row-1'): AuditEntry => ({ id: at, at, actor_label: 'Super Admin', action, entity: 'x', entity_id, before: null, after });

describe('office assignments: reading who holds what', () => {
  it('takes the newest audit entry per person and its version', () => {
    const held = holdingsFromAudit([
      entry('command.office_access', { person_id: 'p1', office_ids: ['b', 'a'], event_ids: null, version: 2 }, '2026-11-09T02:00:00Z'),
      entry('command.office_access', { person_id: 'p1', office_ids: ['a'], event_ids: ['e1'], version: 1 }, '2026-11-09T01:00:00Z'),
      entry('command.office_access', { person_id: 'p2', office_ids: [], event_ids: ['e1'], version: 1 }, '2026-11-09T00:00:00Z', 'row-2'),
      entry('alert.office_access', { person_id: 'p3', office_ids: ['a'], version: 1 }, '2026-11-09T00:00:00Z', 'row-3'),
      entry('command.office_access', { nonsense: true }, '2026-11-08T00:00:00Z', 'row-4'),
    ], spec('command'));
    expect([...held.keys()]).toEqual(['p1', 'p2']);
    expect(held.get('p1')).toEqual(expect.objectContaining({ office_ids: ['a', 'b'], extra: null, version: 2 }));
    expect(held.get('p2')!.extra).toEqual(['e1']);
  });

  it('counts real changes for a row whose audit entry carries no version (evacuation, relief)', () => {
    const held = holdingsFromAudit([
      entry('evacuation.assign_scope', { person_id: 'p1', office_ids: ['a'], receiving_centre_ids: ['c1'] }, '3', 'row-9'),
      entry('evacuation.assign_scope', { person_id: 'p1', office_ids: [], receiving_centre_ids: [] }, '2', 'row-9'),
      entry('evacuation.assign_scope', { person_id: 'p1', office_ids: ['a'], receiving_centre_ids: [] }, '1', 'row-9'),
    ], spec('evacuation'));
    expect(held.get('p1')).toEqual(expect.objectContaining({ office_ids: ['a'], extra: ['c1'], version: 3 }));
  });

  it('lists what a save gives and takes away', () => {
    expect(assignmentChanges({ office_ids: ['a'], extra: null }, { office_ids: ['b'], extra: ['e1'] }, 'events')).toEqual([
      { kind: 'office', id: 'b', give: true }, { kind: 'office', id: 'a', give: false }, { kind: 'all-events', id: '', give: false }, { kind: 'events', id: 'e1', give: true },
    ]);
    expect(assignmentChanges({ office_ids: ['a'], extra: ['w1'] }, { office_ids: ['a'], extra: [] }, 'warehouses')).toEqual([{ kind: 'warehouses', id: 'w1', give: false }]);
  });

  it('knows who can open a function: the sub function and View', () => {
    const d = spec('command');
    expect(hasFunction({ superAdmin: false, tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } } }, d)).toBe(true);
    expect(hasFunction({ superAdmin: false, tabs: { sakuna: { subs: [], items: { 'Command & response': ['View'] } } } }, d)).toBe(false);
    expect(hasFunction({ superAdmin: true, tabs: {} }, d)).toBe(true);
    expect(DOMAINS.map((x) => x.key)).toEqual(['command', 'alert', 'damage', 'report', 'evacuation', 'relief']);
  });
});

/** A synthetic MDRRMO-type staff member with Command & response, Evacuee monitoring and Relief & logistics but no office. */
const MDR = {
  id: 'u-mdr', person_id: 'mdr-synthetic', name: 'Synthetic MDRRMO Staff', email: 'mdr.synthetic@milagros-admin.test', role: 'MDRRMO staff (synthetic)', super_admin: false, disabled_at: null,
  person: { superAdmin: false, tabs: { sakuna: { subs: ['command-and-response', 'evacuee-monitoring', 'relief-and-logistics'], items: { 'Command & response': ['View'], 'Evacuee monitoring': ['View'], 'Relief & logistics': ['View'] } } } },
};
const SA_ROW = { id: 'u-sa', person_id: 'sa', name: 'Super Admin', email: 'sa@milagros-admin.test', role: 'Super Admin', super_admin: true, disabled_at: null, person: { superAdmin: true, tabs: {} } };
const OFFICE = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample office A' };
const OFFICE_B = { id: '00000000-0000-4000-8000-000000000002', name: 'Sample office B' };
const CENTRE = { id: '00000000-0000-4000-8000-0000000000c1', state: { profile: { name: 'Sample centre' } } };
const WAREHOUSE = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Sample warehouse', office_id: OFFICE.id };

describe('office assignments page (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let audit: AuditEntry[];
  let conflictOnce: number | null;
  let auditDenied: boolean;
  let relief: { version: number; office_ids: string[]; warehouse_ids: string[] };
  const versions: Record<string, number> = {};
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    audit = [];
    conflictOnce = null;
    auditDenied = false;
    relief = { version: 0, office_ids: [], warehouse_ids: [] };
    for (const k of Object.keys(versions)) delete versions[k];
    api = fakeBackend();
    const record = (action: string, after: Record<string, unknown>, entity_id: string) =>
      audit.unshift({ id: 'a' + audit.length, at: '2026-11-09T0' + audit.length + ':00:00.000Z', actor_label: 'Super Admin', action, entity: action.split('.')[0], entity_id, before: null, after });
    const put = (c: Call, key: string, action: string, extra: Record<string, unknown>) => {
      const body = c.body as { expected_version: number; office_ids: string[] };
      const current = versions[key] ?? 0;
      if (conflictOnce !== null) { const actual = conflictOnce; conflictOnce = null; versions[key] = actual; return envelope(409, 'VERSION_CONFLICT', 'The record changed; reload and retry', { details: { expected: body.expected_version, actual } }); }
      if (body.expected_version !== current) return envelope(409, 'VERSION_CONFLICT', 'The record changed; reload and retry', { details: { expected: body.expected_version, actual: current } });
      versions[key] = current + 1;
      record(action, { person_id: MDR.person_id, office_ids: body.office_ids, ...extra, ...(action.startsWith('command') ? { version: versions[key] } : {}) }, 'row-' + key);
      return { status: 200, body: { person_id: MDR.person_id, version: versions[key] } };
    };
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/users') return { status: 200, body: { items: [SA_ROW, MDR], next_cursor: null } };
      if (c.method === 'GET' && c.path === '/staff/command-context') return { status: 200, body: { person_id: 'sa', offices: [OFFICE, OFFICE_B], barangays: [], event_ids: null } };
      if (c.method === 'GET' && c.path === '/staff/command-events') return { status: 200, body: { items: [], next_cursor: null } };
      if (c.method === 'GET' && c.path === '/staff/centre-profiles') return { status: 200, body: { items: [CENTRE], next_cursor: null } };
      if (c.method === 'GET' && c.path === '/staff/relief-context') return { status: 200, body: { inventory: { warehouses: [WAREHOUSE] }, office_ids: null, warehouse_ids: null } };
      if (c.method === 'GET' && c.path === '/staff/audit-log') {
        if (auditDenied) return envelope(403, 'NO_ACCESS');
        const action = new URLSearchParams(c.search).get('action');
        return { status: 200, body: { items: audit.filter((a) => a.action === action), next_cursor: null } };
      }
      if (c.method === 'GET' && c.path === '/staff/relief-access-targets/' + MDR.person_id)
        return { status: 200, body: { contract: 'S07-RELIEF-ACCESS-1', target: { user_id: MDR.id, person_id: MDR.person_id, profile_id: 'profile-mdr', disabled: false }, access: { id: null, ...relief }, capabilities: { assign: { allowed: true, reasons: [] } } } };
      if (c.method === 'PUT' && c.path === '/staff/command-office-access/' + MDR.person_id) return put(c, 'command', 'command.office_access', { event_ids: (c.body as { event_ids: unknown }).event_ids });
      if (c.method === 'PUT' && c.path === '/staff/evacuation-office-access/profile-mdr') return put(c, 'evacuation', 'evacuation.assign_scope', { receiving_centre_ids: (c.body as { receiving_centre_ids: unknown }).receiving_centre_ids });
      if (c.method === 'PUT' && c.path === '/staff/relief-access/profile-mdr') {
        const b = c.body as { expected_version: number; office_ids: string[]; warehouse_ids: string[] };
        if (b.expected_version !== relief.version) return envelope(409, 'VERSION_CONFLICT', 'x', { details: { expected: b.expected_version, actual: relief.version } });
        relief = { version: relief.version + 1, office_ids: b.office_ids, warehouse_ids: b.warehouse_ids };
        record('relief.assign_scope', { person_id: MDR.person_id, office_ids: b.office_ids, warehouse_ids: b.warehouse_ids }, 'row-relief');
        return { status: 200, body: { id: 'row-relief', version: relief.version } };
      }
      return undefined;
    });
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });

  async function open(url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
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
    const click = (label: string, sel = 'button') => { button(label, sel).click(); harness.detectChanges(); };
    const tick = (label: string) => {
      const box = Array.from(body.querySelectorAll<HTMLLabelElement>('aside label')).find((l) => l.textContent!.trim().startsWith(label))?.querySelector('input');
      if (!box) throw new Error('No choice ' + label);
      box.click();
      harness.detectChanges();
    };
    return { harness, body, settle, text, click, button, tick };
  }
  const puts = (path: string) => api.calls.filter((c) => c.method === 'PUT' && c.path === path);

  it('shows the empty queue, assigns a command office and shows who holds it', async () => {
    const { settle, text, click, tick, button } = await open('/access/permissions/office-access?domain=command');
    await settle(() => text().includes('Queue empty: has Command & response but no office'));
    expect(text()).toContain('Why is a queue empty?');
    expect(text()).toContain('Sees everything (Super Admin)');
    click('Synthetic MDRRMO Staff', 'td button');
    await settle(() => text().includes('Has Command & response'));
    expect(button('Save assignment').disabled).toBe(true);
    tick('Sample office A');
    expect(text()).toContain('Give Office: Sample office A');
    click('Save assignment');
    await settle(() => text().includes('Save Synthetic MDRRMO Staff\'s Command & response assignment?'));
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Command & response'));
    expect(puts('/staff/command-office-access/' + MDR.person_id)[0].body).toEqual({ expected_version: 0, office_ids: [OFFICE.id], event_ids: null });
    await settle(() => text().includes('Sees 1 office'));
    expect(text()).toContain('Sample office A');
    // Revoke: take every office away, with the version the audit log reports.
    click('Take away every office');
    expect(text()).toContain('Take away Office: Sample office A');
    click('Save assignment');
    await settle(() => text().includes('will be empty'));
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now has no office for Command & response'));
    expect(puts('/staff/command-office-access/' + MDR.person_id)[1].body).toEqual({ expected_version: 1, office_ids: [], event_ids: null });
  });

  it('keeps the changes on a version conflict and saves again with the server version', async () => {
    const { settle, text, click, tick } = await open('/access/permissions/office-access?domain=command&person=mdr-synthetic');
    await settle(() => text().includes('Has Command & response'));
    conflictOnce = 4;
    tick('Sample office B');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('Someone else changed Synthetic MDRRMO Staff'));
    expect(text()).toContain('Give Office: Sample office B');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office'));
    const sent = puts('/staff/command-office-access/' + MDR.person_id).map((c) => (c.body as { expected_version: number }).expected_version);
    expect(sent).toEqual([0, 4]);
  });

  it('assigns evacuation offices and receiving centres through the staff profile id', async () => {
    const { settle, text, click, tick } = await open('/access/permissions/office-access?domain=evacuation&person=mdr-synthetic');
    await settle(() => text().includes('Has Evacuee monitoring') && !text().includes('Loading'));
    tick('Sample office A');
    tick('Sample centre');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Evacuee monitoring'));
    expect(puts('/staff/evacuation-office-access/profile-mdr')[0].body).toEqual({ expected_version: 0, office_ids: [OFFICE.id], receiving_centre_ids: [CENTRE.id] });
    await settle(() => text().includes('Sees 1 office'));
  });

  it('offers warehouses only under a chosen relief office and links the relief review assignment', async () => {
    const { settle, text, click, tick, body } = await open('/access/permissions/office-access?domain=relief&person=mdr-synthetic');
    await settle(() => text().includes('Has Relief & logistics') && !text().includes('Loading'));
    expect(text()).toContain('No warehouses under the chosen offices.');
    expect(body.querySelector('a[href="/access/admin-users/mdr-synthetic/relief-intake-assignments"]')).not.toBeNull();
    tick('Sample office A');
    tick('Sample warehouse');
    click('Save assignment');
    click('Save assignment', '[role=alertdialog] button');
    await settle(() => text().includes('now works in 1 office for Relief & logistics'));
    expect(puts('/staff/relief-access/profile-mdr')[0].body).toEqual({ expected_version: 0, office_ids: [OFFICE.id], warehouse_ids: [WAREHOUSE.id] });
  });

  it('says current assignments are unavailable when the audit log cannot be read, and blocks changes', async () => {
    auditDenied = true;
    const { settle, text, button } = await open('/access/permissions/office-access?domain=command&person=mdr-synthetic');
    await settle(() => text().includes('cannot open'));
    expect(text()).not.toContain('Queue empty');
    expect(text()).toContain('Current assignments could not be read');
    expect(() => button('Save assignment')).toThrow();
  });
});

describe('the "why is this queue empty?" hint', () => {
  let api: ReturnType<typeof fakeBackend>;
  let offices: { id: string; name: string }[];
  beforeEach(() => {
    sessionStorage.clear();
    offices = [];
    api = fakeBackend();
    api.on((c) => (c.method === 'GET' && c.path === '/staff/command-context' ? { status: 200, body: { person_id: 'mswdo2', offices, barangays: [], event_ids: null } } : undefined));
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });
  async function render() {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    await TestBed.inject(AccessService).signInWithPassword('mswdo2@milagros-admin.test', 'demo');
    const f = TestBed.createComponent(OfficeAssignmentHint);
    f.componentRef.setInput('domain', 'command');
    const text = () => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    return { f, text };
  }

  it('explains an empty queue to staff with the function but no office', async () => {
    const { f, text } = await render();
    await until(() => text().includes('Why is this queue empty?'), () => f.detectChanges());
    expect(text()).toContain('shows only records from the offices assigned to you, and you have none yet');
    // mswdo2 cannot open Permissions, so no link to a page they cannot open.
    expect((f.nativeElement as HTMLElement).querySelector('a')).toBeNull();
    expect(text()).toContain('Ask an administrator');
  });

  it('stays hidden once an office is assigned', async () => {
    offices = [OFFICE];
    const { f, text } = await render();
    await until(() => api.calls.some((c) => c.path === '/staff/command-context'), () => f.detectChanges());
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
    await until(() => text().includes('MSWDO Staff 2'), () => harness.detectChanges());
    expect(text()).toContain('Sample data');
    expect(text()).toContain('Synthetic offices and assignments');
    Array.from(body.querySelectorAll<HTMLButtonElement>('td button')).find((b) => b.textContent!.trim() === 'MSWDO Staff 2')!.click();
    harness.detectChanges();
    Array.from(body.querySelectorAll<HTMLLabelElement>('aside label')).find((l) => l.textContent!.includes('Sample office 1'))!.querySelector('input')!.click();
    harness.detectChanges();
    Array.from(body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Save assignment')!.click();
    harness.detectChanges();
    Array.from(body.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')).find((b) => b.textContent!.trim() === 'Save assignment')!.click();
    await until(() => text().includes('Assigned, but cannot open Command & response yet'), () => harness.detectChanges());
    expect(localStorage.length).toBeGreaterThan(0);
  });
});
