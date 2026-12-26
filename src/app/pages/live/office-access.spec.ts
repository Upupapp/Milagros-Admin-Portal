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
import { fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { OfficeAssignmentHint } from './office-access';

const spec = (k: string) => domainSpec(k)!;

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

const OFFICE = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample office A' };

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

describe("the old address of one person's offices", () => {
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    localStorage.clear();
  });
  // In the live portal it leads on to the Offices tab: permissions.spec.ts, "the old addresses all lead to this page".
  it('sample build: shows the same Offices for that person, saves them in this browser, and asks before it is left', async () => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/access/permissions/office-access?person=mdrrmo1');
    const body = harness.routeNativeElement!.ownerDocument.body,
      text = () => body.textContent!.replace(/\s+/g, ' '),
      settle = (ready: () => boolean) => until(ready, () => harness.detectChanges()),
      select = () => body.querySelector<HTMLSelectElement>('app-person-offices select');
    await settle(() => !!select());
    expect(body.querySelector('a.pback')!.textContent!.trim()).toBe('Admin users');
    select()!.value = 'all';
    select()!.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(() => text().includes('Not saved: offices for'));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(await TestBed.inject(Router).navigateByUrl('/access/admin-users')).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockRestore();
    Array.from(body.querySelectorAll<HTMLButtonElement>('app-save-bar button'))
      .find((x) => x.textContent!.trim() === 'Save')!
      .click();
    await settle(() => !text().includes('Not saved:'));
    expect(localStorage.length).toBeGreaterThan(0);
    // No Sakuna section reads the sample offices, so no change is promised for them (B26).
    expect(text()).not.toContain('sees the change');
  });
});
