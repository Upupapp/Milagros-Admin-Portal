import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService, scopeAfterRole, scopeChange } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';

const T0 = '2026-09-20T01:00:00.000Z';
const MSWDO = { id: 'o-mswdo', name: 'MSWDO' },
  MHO = { id: 'o-mho', name: 'Municipal Health Office' };
const DAMAGE = { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } };

/** A staff member (signed in as editor1) holding only these Access control subs and items. */
function adminMe(subs: string[], items: Record<string, string[]>) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}

describe('Admin users: the list (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(AccessService).signOut();
    api.restore();
  });
  /** Somebody else with an account: a copy of MSWDO Staff 2 with these changes. */
  function add(n: string, more: Record<string, unknown> = {}) {
    const own = { id: 'u-' + n, person_id: 'p-' + n, name: 'Staff ' + n, email: 'staff' + n + '@milagros-admin.test' };
    const u = { ...structuredClone(fa.users[1]), ...own, ...more } as (typeof fa.users)[number];
    fa.users.push(u);
    return u;
  }
  /** Who has which offices, the same in every Sakuna section. */
  function officeLists(held: Record<string, string[]> = {}) {
    const items = Object.entries(held).map(([person_id, office_ids]) => ({
      person_id,
      office_ids,
      event_ids: null,
      receiving_centre_ids: [],
      warehouse_ids: [],
      version: 1,
      updated_at: T0,
    }));
    api.on(
      (c) =>
        c.method === 'GET' && /^\/staff\/((command|alert|damage|report|evacuation)-office-access|relief-access)$/.test(c.path)
          ? { status: 200, body: { items, offices: [MSWDO, MHO], next_cursor: null } }
          : undefined,
      true,
    );
  }
  async function open(url = '/access/admin-users', me?: ReturnType<typeof adminMe>) {
    if (me) api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: me } : undefined), true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword((me ? 'editor1' : 'sa') + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    TestBed.inject(Router).setUpLocationChangeListener();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const page = () => body.querySelector<HTMLElement>('app-live-admin-users')!;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const rows = () => Array.from(page().querySelectorAll<HTMLElement>('.people tbody tr'));
    const names = () => rows().map((r) => words(r.querySelector('.nm')));
    const row = (name: string) => rows().find((r) => words(r.querySelector('.nm')) === name)!;
    const chips = () => Array.from(page().querySelectorAll<HTMLButtonElement>('.quick .filter'));
    const press = (el: HTMLElement | null | undefined) => {
      if (!el) throw new Error('Nothing to press');
      el.click();
      harness.detectChanges();
    };
    const chip = (label: string) => press(chips().find((c) => words(c).startsWith(label)));
    const pick = (label: string, value: string) => {
      const s = page().querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
      s.value = value;
      s.dispatchEvent(new Event('change', { bubbles: true }));
      harness.detectChanges();
    };
    const type = (text: string) => {
      const box = page().querySelector<HTMLInputElement>('app-table-search input')!;
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      harness.detectChanges();
    };
    const panel = () => body.querySelector<HTMLElement>('app-admin-user-panel [role=dialog]');
    const path = () => TestBed.inject(Location).path();
    return { harness, body, page, settle, words, names, row, chips, chip, press, pick, type, panel, path };
  }
  it('shows one row for each person: name and email, role, barangays and what they open by name', async () => {
    officeLists();
    const x = await open();
    await x.settle(() => x.names().length === 2 && x.chips().length > 1);
    const m2 = x.words(x.row('MSWDO Staff 2'));
    expect(m2).toContain('mswdo2@milagros-admin.test');
    expect(m2).toContain('Tawad and Bacolod');
    expect(m2).toContain('Tulong');
    // Their access has more than the role gives: the row says so, under the role and its office.
    expect(m2).toContain('MSWDO · different from the role');
    expect(x.words(x.row('Super Admin'))).toContain('Everything');
    // "Active" on every row said nothing: only what is out of the ordinary has a mark.
    expect(x.page().textContent).not.toContain('Active');
    expect(x.words(x.page().querySelector('app-table-foot'))).toBe('Showing 1–2 of 2');
    // One read brings everybody, up to 500 at once.
    expect(api.calls.some((c) => c.path === '/staff/users' && c.search.includes('include=access') && c.search.includes('limit=500'))).toBe(
      true,
    );
  });

  it('marks who can’t sign in, who opens nothing and who is turned off, and leaves out a choice with nobody in it', async () => {
    officeLists();
    add('no email', { email: null });
    add('empty', { role: 'Custom', role_key: null, person: { tabs: {} } });
    add('off', { disabled_at: T0 });
    const x = await open();
    await x.settle(() => x.names().length === 5 && x.chips().some((c) => x.words(c).startsWith('Different')));
    expect(x.words(x.row('Staff no email'))).toContain("No email yet: can't sign in");
    expect(x.words(x.row('Staff empty'))).toContain('Opens nothing yet');
    expect(x.words(x.row('Staff empty'))).toContain('No role yet');
    expect(x.words(x.row('Staff off'))).toContain('Turned off');
    // MSWDO Staff 2 and the one without an email differ from the role; somebody turned off isn't counted for it.
    expect(x.chips().map((c) => x.words(c))).toEqual([
      'All 5',
      'No email yet 1',
      'Opens nothing yet 1',
      'Different from their role 2',
      'Turned off 1',
    ]);
    x.chip('Turned off');
    expect(x.names()).toEqual(['Staff off']);
    expect(x.words(x.page().querySelector('.chosen'))).toContain("They can't sign in.");
    await x.settle(() => x.path() === '/access/admin-users?show=off');
    // The same choice again brings everybody back.
    x.chip('Turned off');
    expect(x.names().length).toBe(5);
    await x.settle(() => x.path() === '/access/admin-users');
  });

  it('finds somebody by name, email or role, and says what to do when nobody matches', async () => {
    officeLists();
    add('9', { name: 'Niña Ramos', email: 'records@milagros-admin.test' });
    const x = await open();
    await x.settle(() => x.names().length === 3);
    x.type('nina');
    expect(x.names()).toEqual(['Niña Ramos']);
    x.type('RECORDS@');
    expect(x.names()).toEqual(['Niña Ramos']);
    x.type('ramos mswdo');
    expect(x.names()).toEqual(['Niña Ramos']);
    expect(x.words(x.chips()[0])).toBe('All 1');
    // A person's name never goes into the address.
    expect(x.path()).not.toContain('ramos');
    x.type('nobody at all');
    expect(x.names()).toEqual([]);
    expect(x.words(x.page().querySelector('app-list-state'))).toContain('Nobody matches “nobody at all”.');
    expect(x.words(x.page().querySelector('app-list-state'))).toContain('Check the spelling');
  });

  it('filters by office, role, barangay and status, shows what is chosen, and clears it in one press', async () => {
    officeLists();
    add('1', { role: 'Desk clerk', role_key: 'desk-clerk', scope: 'lgu' });
    add('2', { scope: ['Tawad'], disabled_at: T0 });
    const x = await open();
    await x.settle(() => x.names().length === 4 && !!x.page().querySelector('select[aria-label=Office]'));
    x.pick('Role', 'desk-clerk');
    expect(x.names()).toEqual(['Staff 1']);
    expect(x.words(x.page().querySelector('.chosen'))).toContain('Role: Desk clerk');
    await x.settle(() => x.path() === '/access/admin-users?role=desk-clerk');
    x.pick('Role', '');
    x.pick('Office', 'MSWDO');
    expect(x.names()).toEqual(['MSWDO Staff 2', 'Staff 2']);
    x.pick('Status', 'on');
    expect(x.names()).toEqual(['MSWDO Staff 2']);
    expect(x.words(x.page().querySelector('.fcount'))).toBe('2');
    // One of them is taken away with its own cross.
    x.press(x.page().querySelector<HTMLElement>('button[aria-label="Take away the filter Office: MSWDO"]'));
    expect(x.names()).toEqual(['MSWDO Staff 2', 'Staff 1', 'Super Admin']);
    x.press(Array.from(x.page().querySelectorAll<HTMLElement>('.chosen > .word')).find((b) => x.words(b) === 'Clear'));
    expect(x.names().length).toBe(4);
    expect(x.page().querySelector('.chosen')).toBeNull();
    await x.settle(() => x.path() === '/access/admin-users');
  });

  it('opens a link to one barangay, and says who else works there', async () => {
    officeLists();
    add('1', { scope: ['Bacolod'] });
    const x = await open('/access/admin-users?barangay=Tawad');
    await x.settle(() => x.names().length > 0);
    expect(x.names()).toEqual(['MSWDO Staff 2']);
    expect(x.words(x.page().querySelector('.chosen'))).toContain(
      "One person works for the whole LGU, so also for Tawad. They aren't in this list.",
    );
  });

  it('sorts from A to Z with numbers in their order, or the newest account first', async () => {
    officeLists();
    add('10');
    add('9');
    const x = await open();
    await x.settle(() => x.names().length === 4);
    expect(x.names()).toEqual(['MSWDO Staff 2', 'Staff 9', 'Staff 10', 'Super Admin']);
    x.pick('Order', 'new');
    expect(x.names()).toEqual(['Staff 9', 'Staff 10', 'MSWDO Staff 2', 'Super Admin']);
    await x.settle(() => x.path() === '/access/admin-users?sort=new');
  });

  it('shows ten on a page with the total, and keeps the page while a person is open and after', async () => {
    officeLists();
    for (let i = 1; i <= 12; i++) add(String(i));
    const x = await open();
    await x.settle(() => x.names().length === 10);
    expect(x.words(x.page().querySelector('app-table-foot span'))).toBe('Showing 1–10 of 14');
    x.press(x.page().querySelector<HTMLElement>('app-table-foot button[title="Next page"]'));
    expect(x.names()).toEqual(['Staff 10', 'Staff 11', 'Staff 12', 'Super Admin']);
    await x.settle(() => x.path() === '/access/admin-users?page=2');
    // Anywhere in the row will do.
    x.press(x.row('Staff 11').querySelector<HTMLElement>('td.o'));
    await x.settle(() => !!x.panel() && x.path() === '/access/admin-users?page=2&person=p-11');
    expect(x.words(x.panel()!.querySelector('#au-who'))).toBe('Staff 11');
    x.press(x.panel()!.querySelector<HTMLElement>('button[aria-label=Close]'));
    await x.settle(() => !x.panel() && x.path() === '/access/admin-users?page=2');
    expect(x.names()[0]).toBe('Staff 10');
    // The keys are back at the name that was pressed.
    expect(document.activeElement).toBe(x.row('Staff 11').querySelector('.nm'));
  });

  it('follows a new person in the address while the page is open: on another page of the list, and one turned off', async () => {
    officeLists();
    for (let i = 1; i <= 12; i++) add(String(i));
    add('off', { name: 'Zeny Off', disabled_at: T0 });
    const x = await open();
    await x.settle(() => x.names().length === 10);
    expect(x.names()).not.toContain('Zeny Off');
    await x.harness.navigateByUrl('/access/admin-users?person=p-off');
    await x.settle(() => x.words(x.panel()?.querySelector('#au-who')) === 'Zeny Off');
    expect(x.words(x.panel())).toContain('Turned off');
    // Another one from the search on top, with this one still open.
    await x.harness.navigateByUrl('/access/admin-users?person=mswdo2');
    await x.settle(() => x.words(x.panel()?.querySelector('#au-who')) === 'MSWDO Staff 2');
    expect(x.body.querySelectorAll('app-admin-user-panel').length).toBe(1);
    // Nobody in the address: the person closes.
    await x.harness.navigateByUrl('/access/admin-users');
    await x.settle(() => !x.panel());
  });

  it('asks before something typed for the open person is lost to another one', async () => {
    officeLists();
    add('1');
    const x = await open('/access/admin-users?person=mswdo2');
    await x.settle(() => !!x.panel()?.querySelector('button[aria-label="Change the name of MSWDO Staff 2"]'));
    x.press(x.panel()!.querySelector<HTMLElement>('button[aria-label="Change the name of MSWDO Staff 2"]'));
    const box = x.body.querySelector<HTMLInputElement>('[role=alertdialog] input')!;
    box.value = 'MSWDO Staff 22';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    x.harness.detectChanges();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await x.harness.navigateByUrl('/access/admin-users?person=p-1');
    await x.settle(() => x.path() === '/access/admin-users?person=mswdo2');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(x.words(x.panel()!.querySelector('#au-who'))).toBe('MSWDO Staff 2');
    expect(x.body.querySelector<HTMLInputElement>('[role=alertdialog] input')!.value).toBe('MSWDO Staff 22');
    ask.mockReturnValue(true);
    await x.harness.navigateByUrl('/access/admin-users?person=p-1');
    await x.settle(() => x.words(x.panel()?.querySelector('#au-who')) === 'Staff 1');
    expect(x.body.querySelector('[role=alertdialog]')).toBeNull();
  });

  it('opens the box a link asks for, once, and takes that out of the address', async () => {
    officeLists();
    const x = await open('/access/admin-users?person=mswdo2&change=name');
    await x.settle(() => !!x.body.querySelector('[role=alertdialog]'));
    expect(x.words(x.body.querySelector('[role=alertdialog] h2'))).toBe('Change the name');
    await x.settle(() => x.path() === '/access/admin-users?person=mswdo2');
  });

  it('gives no number before the list was read, and says when it can’t be', async () => {
    officeLists();
    let down = true;
    api.on((c) => (down && c.method === 'GET' && c.path === '/staff/users' ? envelope(500, 'INTERNAL') : undefined), true);
    const x = await open();
    await x.settle(() => !!x.page().querySelector('app-list-state [role=alert]'));
    expect(x.words(x.page().querySelector('app-list-state'))).toContain("The staff accounts couldn't be read.");
    expect(x.chips()).toEqual([]);
    expect(x.page().querySelector('app-table-foot')).toBeNull();
    down = false;
    x.press(x.page().querySelector<HTMLElement>('app-list-state button'));
    await x.settle(() => x.names().length === 2);
    expect(x.page().querySelector('app-list-state [role=alert]')).toBeNull();
    // A later read that fails takes nothing away: the rows stay, and the page says from when they are.
    down = true;
    x.press(x.page().querySelector<HTMLElement>('button[aria-label="Read the list again"]'));
    await x.settle(() => !!x.page().querySelector('app-list-state [role=alert]'));
    expect(x.names().length).toBe(2);
    expect(x.words(x.page().querySelector('app-list-state'))).toContain("The list couldn't be read again.");
    expect(x.words(x.page().querySelector('app-list-state'))).toContain('What you see is from');
  });

  it('reads on past the first 500, and never shows a part as if it were everybody', async () => {
    officeLists();
    const later = add('late');
    fa.users.pop();
    api.on((c) => {
      if (c.method !== 'GET' || c.path !== '/staff/users') return undefined;
      return c.search.includes('cursor=c2')
        ? { status: 200, body: { items: [later], next_cursor: null } }
        : { status: 200, body: { items: structuredClone(fa.users), next_cursor: 'c2' } };
    }, true);
    const x = await open();
    await x.settle(() => x.names().length > 0);
    expect(x.names()).toContain('Staff late');
    expect(x.words(x.chips()[0])).toBe('All 3');
  });

  it('names who works in front of an empty Sakuna list, and leads to the page that gives them an office', async () => {
    officeLists({ 'p-has': ['o-mho'] });
    add('needs', { person: { tabs: DAMAGE } });
    add('has', { person: { tabs: DAMAGE } });
    const x = await open();
    await x.settle(() => x.chips().some((c) => x.words(c) === 'Needs an office 1'));
    x.chip('Needs an office');
    expect(x.names()).toEqual(['Staff needs']);
    expect(x.page().querySelector('.chosen a')!.getAttribute('href')).toBe('/access/permissions/office-access?show=needs');
  });

  it('says what it can’t tell when the offices can’t be read, instead of calling nobody without one', async () => {
    add('needs', { person: { tabs: DAMAGE } });
    const x = await open();
    await x.settle(() => !!x.page().querySelector('.unsure'));
    expect(x.words(x.page().querySelector('.unsure'))).toContain(
      "The offices couldn't be read, so this list can't say who needs an office.",
    );
    expect(x.chips().some((c) => x.words(c).startsWith('Needs an office'))).toBe(false);
  });

  it('offers Create staff account and Who has which offices only to someone who can use them', async () => {
    officeLists();
    const top = (x: Awaited<ReturnType<typeof open>>) =>
      Array.from(x.page().querySelectorAll('.banner a.btn')).map((a) => x.words(a) + ' ' + a.getAttribute('href'));
    const sa = await open();
    await sa.settle(() => sa.names().length === 2);
    expect(top(sa)).toEqual(['Who has which offices /access/permissions/office-access', 'Create staff account /access/admin-users/create']);
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    // Someone who may look at the accounts and at nothing else.
    const viewer = await open('/access/admin-users', adminMe(['admin-users'], { 'Admin users': ['View'] }));
    await viewer.settle(() => viewer.names().length === 2);
    expect(top(viewer)).toEqual([]);
    // Without the roles nothing is said about a role, and there is no filter for something the page doesn't know.
    expect(viewer.words(viewer.row('MSWDO Staff 2'))).not.toContain('different');
    expect(viewer.page().querySelector('select[aria-label=Office]')).toBeNull();
    expect(viewer.page().querySelector('.unsure')).toBeNull();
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
});
