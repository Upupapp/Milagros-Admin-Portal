import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import { AuditEntry } from '../../core/audit-labels';
import { until } from '../../../testing/until';
import { LiveAuditLog } from './audit-log';
import { RecordHistoryPage, historyItems } from './record-history';

const reader = (tabs: Person['tabs'] = {}): Person => ({
  id: 'synthetic-admin',
  name: 'Synthetic administrator',
  role: 'Descriptive title',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs: ['audit-log', 'roles'], items: { 'Audit log': ['View'], Roles: ['View'] } }, ...tabs },
});
const entry = (id: string, action: string, entity: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id,
  at: '2026-12-19T08:05:00Z',
  actor_user_id: 'u-sa',
  actor_person_id: 'sa',
  actor_name: 'Super Admin',
  viewing_as_person_id: null,
  viewing_as_name: null,
  actor_label: null,
  action,
  entity,
  entity_id: 'r-1',
  request_id: null,
  ...extra,
});
const words = (x: Element) => x.textContent!.replace(/\s+/g, ' ').trim();
@Component({ template: 'Another page' })
class AnotherPage {}

type Get = ReturnType<typeof vi.fn>;
/** The history at its address, with what `get` answers for the log. */
async function visit(get: Get, url: string, person = reader()) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'access/audit-log/history', component: RecordHistoryPage },
        { path: 'access/audit-log', component: LiveAuditLog },
        { path: '**', component: AnotherPage },
      ]),
      { provide: ApiClient, useValue: { get } },
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const el = () => harness.routeNativeElement as HTMLElement;
  return {
    el,
    go: (to: string) => harness.navigateByUrl(to),
    settle: (ready: () => boolean) => until(ready, () => harness.detectChanges()),
    text: () => words(el()),
    title: () => words(el().querySelector('h1')!),
    rows: () => Array.from(el().querySelectorAll('.log > li')).map(words),
    /** "Label: value" of each detail under a line. */
    details: () => Array.from(el().querySelectorAll('.more dl > div')).map((d) => Array.from(d.children).map(words).join(': ')),
    href: (at: string) => el().querySelector(at)?.getAttribute('href') ?? null,
    button: (name: string) => Array.from(el().querySelectorAll('button')).find((b) => words(b) === name || b.title === name),
  };
}
const asked = (get: Get) => get.mock.calls.filter((c) => c[0] === '/staff/audit-log').map((c) => c[1].query);
/** Answers one after another, the last one again and again; other reads get an empty list. */
function log(...answers: unknown[]): Get {
  return vi.fn().mockImplementation(async (path: string) => {
    if (path !== '/staff/audit-log') return { items: [] };
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    return { next_cursor: null, ...(a as object) };
  });
}
const HISTORY = '/access/audit-log/history';

describe('Record history page: a role', () => {
  async function open(roles: string[], deleted?: boolean) {
    const edit = entry('e1', 'role.update', 'role', {
      entity_id: 'qa-test-role-1604',
      before: { title: 'QA Test Role 1604', note: 'a' },
      after: { title: 'QA Test Role 1604', note: 'b' },
      // Backend 1f26626 says whether the role is gone; an older one leaves it out.
      ...(deleted === undefined ? {} : { entity_deleted: deleted }),
    });
    const get = vi
      .fn()
      .mockImplementation(async (path: string) =>
        path === '/staff/roles' ? { items: roles.map((key) => ({ key })) } : { items: [edit], next_cursor: null },
      );
    const s = await visit(get, HISTORY + '?entity=role&id=qa-test-role-1604&name=QA%20Test%20Role%201604');
    await s.settle(() => s.text().includes('Changed the role QA Test Role 1604') && get.mock.calls.some((c) => c[0] === '/staff/roles'));
    return s;
  }
  it('offers Open the role only while the role is still there (live test, 19 Dec 2026)', async () => {
    const gone = await open(['tourism']);
    await gone.settle(() => !gone.text().includes('Open the role'));
    expect(gone.href('a[href^="/access/roles"]')).toBeNull();
    TestBed.resetTestingModule();
    const here = await open(['tourism', 'qa-test-role-1604']);
    // An older link's name leaves the address; the page still says whose history it is.
    await here.settle(() => TestBed.inject(Router).url === HISTORY + '?entity=role&id=qa-test-role-1604');
    expect(here.title()).toBe('History of QA Test Role 1604');
    await here.settle(() => !!here.href('a[href="/access/roles?id=qa-test-role-1604"]'));
    expect(here.text()).toContain('Open the role');
    expect(here.details()).toEqual(['Note: a→, now b']);
  });
  it("follows the server's word on whether the role is gone over the roles list (backend 1f26626, 19 Dec 2026)", async () => {
    const back = await open(['tourism'], false);
    await back.settle(() => !!back.href('a[href="/access/roles?id=qa-test-role-1604"]'));
    expect(back.text()).toContain('Open the role');
    TestBed.resetTestingModule();
    const gone = await open(['tourism', 'qa-test-role-1604'], true);
    await gone.settle(() => !gone.text().includes('Open the role'));
    expect(gone.href('a[href^="/access/roles"]')).toBeNull();
  });
});

describe('Record history page: one record', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-19T12:00:00Z') }));
  afterEach(() => void vi.useRealTimers());
  const filters = ['from', 'to', 'kind', 'actor', 'entities', 'related', 'number'];
  const RESIDENT = { entity: 'resident', id: 'r-1', label: 'MM-RES-2026-0001', exists: true };
  const role = (n: number, extra: Partial<AuditEntry> = {}) =>
    entry('c' + n, 'role.update', 'role', { after: { title: 'Role ' + n }, ...extra });
  const opens = {
    residents: { subs: ['resident-registry'], items: {} },
    dokyu: { subs: ['request-queue'], items: {} },
  } as unknown as Person['tabs'];

  it('holds everything about a resident, names the other records, and never a private value (L4, L6)', async () => {
    const get = log({
      items: [
        entry('q', 'request.transition', 'request', {
          entity_id: 'q-1',
          before: { status: 'Submitted' },
          after: { status: 'Under Review' },
          record: { entity: 'request', id: 'q-1', label: 'DOK-2026-1188', exists: true, tab: 'dokyu' },
        }),
        entry('a', 'resident.update', 'resident', {
          at: '2026-12-18T08:05:00Z',
          actor_name: 'Ana Cruz',
          actor_role: 'MSWDO staff',
          before: { complete_address: '[withheld]' },
          after: { complete_address: '[withheld]' },
          changed: ['complete_address'],
          record: RESIDENT,
        }),
      ],
      about: RESIDENT,
      filters,
    });
    const s = await visit(get, HISTORY + '?entity=resident&id=r-1', reader(opens));
    await s.settle(() => s.rows().length === 2);
    expect(asked(get)[0]).toMatchObject({ entity: 'resident', entity_id: 'r-1', related: '1' });
    expect(s.title()).toBe('History of MM-RES-2026-0001');
    expect(Array.from(s.el().querySelectorAll('.day')).map(words)).toEqual(['Today, 19 Dec 2026', 'Yesterday, 18 Dec 2026']);
    expect(s.rows()[0]).toContain('Changed a request from Submitted to Under Review');
    expect(s.href('.log a.rec')).toBe('/requests/dokyu/q-1');
    expect(s.rows()[1]).toMatch(/Changed a resident’s address.*Ana Cruz ?MSWDO staff/);
    expect(s.details()).toEqual(['Private, not shown here: Address']);
    expect(s.text()).not.toContain('withheld');
    expect(s.href('a.btn')).toBe('/residents/resident/r-1');
  });

  it('is found by the number, and says so when no record has it', async () => {
    const found = await visit(log({ items: [role(1)], about: RESIDENT, filters }), HISTORY + '?number=MM-RES-2026-0001', reader(opens));
    await found.settle(() => found.rows().length === 1);
    expect(found.title()).toBe('History of MM-RES-2026-0001');
    TestBed.resetTestingModule();
    const none = await visit(log({ items: [], about: null, filters }), HISTORY + '?number=MM-RES-2026-9999');
    await none.settle(() => none.text().includes('No record has the number MM-RES-2026-9999.'));
    expect(none.title()).toBe('History');
    expect(none.text()).toContain('Check the number, or look for the record in the Audit log.');
    TestBed.resetTestingModule();
    // An older server answers with the whole log: that is nobody's history.
    const old = await visit(log({ items: [role(1)] }), HISTORY + '?number=MM-RES-2026-0001');
    await old.settle(() => old.text().includes('Records can’t be found by their number yet.'));
    expect(old.rows()).toEqual([]);
  });

  it('folds who only looked into one line, which opens and closes again (W54)', async () => {
    const look = (minute: number) =>
      entry('v' + minute, 'view_as.start', 'staff_user', {
        at: `2026-12-19T11:${String(minute).padStart(2, '0')}:00Z`,
        entity_id: 'p-3',
        viewing_as_name: 'Content Editor',
      });
    const get = log({
      items: [
        look(13),
        look(12),
        look(10),
        look(7),
        entry('e', 'staff_user.update', 'staff_user', { entity_id: 'p-3', after: { name: 'Content Editor' } }),
      ],
    });
    const s = await visit(get, HISTORY + '?entity=staff_user&id=p-3');
    await s.settle(() => s.rows().length === 2);
    expect(s.title()).toBe('History of Content Editor');
    expect(s.rows()[0]).toMatch(/^7:13 PM ?4 views hidden ?7:07–7:13 PM ?Show ?Super Admin$/);
    s.button('Show')!.click();
    await s.settle(() => s.rows().length === 3);
    expect(s.rows()[1]).toMatch(/Looked at the portal as Content Editor ?4 times, 7:07–7:13 PM/);
    s.button('Hide')!.click();
    await s.settle(() => s.rows().length === 2);
    // The switch takes the fold away altogether.
    s.el().querySelector<HTMLInputElement>('input[role="switch"]')!.click();
    await s.settle(() => s.rows()[0].includes('Looked at the portal as Content Editor'));
    expect(s.rows()).toHaveLength(2);
  });
  it('folds looks only between two changes and within one day; shown, each kind of look is a line', () => {
    const rows = [
      entry('a', 'resident.read', 'resident'),
      entry('b', 'household.read', 'household'),
      role(1),
      entry('c', 'resident.read', 'resident', { at: '2026-12-19T07:05:00Z' }),
      entry('d', 'resident.read', 'resident', { at: '2026-12-18T08:05:00Z' }),
    ];
    expect(historyItems(rows, true).map((x) => (x.kind === 'views' ? x.lines.length : x.line.e.id))).toEqual([2, 'c1', 1, 1]);
    expect(historyItems(rows, false).map((x) => x.kind)).toEqual(['entry', 'entry', 'entry', 'entry', 'entry']);
  });

  it('reads past a long run of looks to the changes behind it', async () => {
    const looks = Array.from({ length: 100 }, (_, i) =>
      i === 5 ? entry('photo', 'file.url_issue', 'file', { after: { purpose: 'id_scan' } }) : entry('v' + i, 'resident.read', 'resident'),
    );
    const get = log({ items: looks, next_cursor: 'c1' }, { items: [entry('a', 'resident.export', 'resident')] });
    const s = await visit(get, HISTORY + '?entity=resident&id=r-1');
    await s.settle(() => s.rows().length === 2);
    expect(s.rows()[0]).toContain('100 views hidden, 1 of a personal file');
    expect(asked(get).map((q) => q['cursor'])).toEqual([undefined, 'c1']);
  });

  it('never says "nothing recorded" when it could not be read, and keeps its lines when the next page fails (L9, L17)', async () => {
    const no = new ApiError(503, 'UNAVAILABLE', 'no', undefined);
    const get = log(no, { items: Array.from({ length: 12 }, (_, i) => role(i)), next_cursor: 'c1' }, no, { items: [role(12)] });
    const s = await visit(get, HISTORY + '?entity=role&id=r-1');
    await s.settle(() => !!s.el().querySelector('[role="alert"]'));
    expect(s.text()).not.toContain('Nothing recorded yet.');
    s.button('Try again')!.click();
    await s.settle(() => s.rows().length === 10);
    s.button('Next page')!.click();
    await s.settle(() => !!s.el().querySelector('[role="alert"]'));
    expect(s.rows()).toHaveLength(2);
    expect(s.el().querySelector('[role="alert"]')!.textContent).toContain('What you see is from');
    s.button('Try again')!.click();
    await s.settle(() => s.rows().length === 3);
    // Views shown or hidden: the lines are made anew, so from the first page.
    s.el().querySelector<HTMLInputElement>('input[role="switch"]')!.click();
    await s.settle(() => s.rows().length === 10);
  });

  it('shows six details of a change and the rest on request', async () => {
    const after = {
      title: 'Role 1',
      ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k) => ['detail_' + k, 'new ' + k])),
    };
    const before = {
      title: 'Role 1',
      ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k) => ['detail_' + k, 'old ' + k])),
    };
    const s = await visit(log({ items: [role(1, { before, after })] }), HISTORY + '?entity=role&id=r-1');
    await s.settle(() => s.details().length === 6);
    s.button('Show all')!.click();
    await s.settle(() => s.details().length === 8);
    expect(s.details()[7]).toBe('Detail h: old h→, now new h');
    s.button('Show less')!.click();
    await s.settle(() => s.details().length === 6);
  });

  it('offers no page of a record that was deleted, though its older lines know one', async () => {
    const post = (action: string, before: unknown, after: unknown) => entry(action, action, 'post', { before, after });
    const balita = { balita: { subs: ['balita-posts'], items: {} } } as unknown as Person['tabs'];
    const gone = [post('post.delete', { title: 'Coastal cleanup' }, null), post('post.publish', null, { title: 'Coastal cleanup' })];
    const s = await visit(log({ items: gone }), HISTORY + '?entity=post&id=r-1', reader(balita));
    await s.settle(() => s.rows().length === 2);
    expect(s.title()).toBe('History of Coastal cleanup');
    expect(s.href('a.btn')).toBeNull();
    TestBed.resetTestingModule();
    const here = await visit(log({ items: gone.slice(1) }), HISTORY + '?entity=post&id=r-1', reader(balita));
    await here.settle(() => here.href('a.btn') === '/balita/balita-posts/r-1');
  });

  it('says what to do when the address names no record, and asks for nothing', async () => {
    const get = log({ items: [role(1)] });
    const s = await visit(get, HISTORY);
    await s.settle(() => s.text().includes('Open a record from the Audit log to see its history.'));
    expect(asked(get)).toEqual([]);
    expect(s.text()).not.toContain('Nothing recorded yet.');
    // Nothing to hide or to read again; the way back is there (L36).
    expect(s.el().querySelector('[role=switch]')).toBeNull();
    expect(s.text()).not.toContain('Refresh');
    expect(s.href('a.pback')).toBe('/access/audit-log');
  });

  it('leads back to the log as it was, when it was opened from there', async () => {
    const get = log({ items: [role(1)] });
    const s = await visit(get, '/access/audit-log?who=sa');
    await s.settle(() => s.rows().length === 1);
    await s.go(HISTORY + '?entity=role&id=r-1');
    await s.settle(() => s.rows().length === 1);
    expect(s.href('a.pback')).toBe('/access/audit-log?who=sa');
    await s.go('/somewhere-else');
    await s.go(HISTORY + '?entity=role&id=r-1');
    await s.settle(() => s.rows().length === 1);
    expect(s.href('a.pback')).toBe('/access/audit-log');
  });
});
