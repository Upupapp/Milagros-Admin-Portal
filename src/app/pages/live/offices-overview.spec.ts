import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { AccessItem, DOMAINS, domainSpec } from '../../core/office-access-api';
import type { RoleOffices } from '../../core/roles-api';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';

const URL = '/access/permissions/office-access';
const MSWDO = { id: '00000000-0000-4000-8000-000000000001', name: 'Municipal Social Welfare and Development Office' };
const MDRRMO = { id: '00000000-0000-4000-8000-000000000002', name: 'Municipal Disaster Risk Reduction and Management Office' };
const MHO = { id: '00000000-0000-4000-8000-000000000003', name: 'Municipal Health Office' };

/** A staff account that can open these Sakuna sections. */
function staff(id: string, name: string, keys: string[], more: Record<string, unknown> = {}) {
  const specs = keys.map((k) => domainSpec(k)!);
  return {
    id: 'u-' + id,
    person_id: id,
    name,
    email: id + '@milagros-admin.test',
    role: 'MSWDO staff',
    role_key: 'mswdo-staff',
    super_admin: false,
    disabled_at: null as string | null,
    person: {
      superAdmin: false,
      scope: 'lgu',
      tabs: specs.length
        ? { sakuna: { subs: specs.map((d) => d.slug), items: Object.fromEntries(specs.map((d) => [d.item, ['View']])) } }
        : {},
    },
    ...more,
  };
}
const SA = staff('sa', 'Super Admin', [], {
  role: 'Super Admin',
  role_key: null,
  super_admin: true,
  person: { superAdmin: true, scope: 'lgu', tabs: {} },
});

/** A synthetic administrator (as editor1's session) with only the given Access control grants. */
function adminMe(subs: string[], items: Record<string, string[]>) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}

describe('Who has which offices (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let people: ReturnType<typeof staff>[];
  let roles: { key: string; title: string; office: string; offices?: RoleOffices | null }[];
  let rows: Record<string, AccessItem[]>;
  let offices: { id: string; name: string }[];
  /** Paths that don't answer now, and those the server breaks on. */
  let down: (c: Call) => boolean;
  let me: unknown;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    people = [
      SA,
      staff('rosa', 'MSWDO Staff Rosa', ['command', 'evacuation', 'relief']),
      staff('nino', 'MSWDO Staff Niño', ['relief']),
      staff('drrm', 'MDRRMO Staff 1', ['command'], { role: 'MDRRMO staff', role_key: 'mdrrmo-staff' }),
      staff('guest', 'Fire Officer 1', ['command'], { role: 'Fire officer', role_key: 'fire' }),
      staff('gone', 'Former Staff', ['relief'], { disabled_at: '2026-12-01T00:00:00.000Z' }),
      staff('clerk', 'Treasury Clerk', []),
    ];
    roles = [
      { key: 'mswdo-staff', title: 'MSWDO staff', office: MSWDO.name },
      { key: 'mdrrmo-staff', title: 'MDRRMO staff', office: MDRRMO.name },
      { key: 'fire', title: 'Fire officer', office: '' },
    ];
    rows = {
      command: [{ person_id: 'drrm', office_ids: [MDRRMO.id], event_ids: null, version: 2, updated_at: '2026-12-01T00:00:00.000Z' }],
    };
    offices = [MHO, MSWDO, MDRRMO];
    down = () => false;
    me = null;
    api = fakeBackend();
    const superAdmin = (c: Call) => (c.headers['authorization'] ?? '').startsWith('Bearer tok-sa-');
    api.on((c) => {
      if (down(c)) return { status: 503, body: 'no answer' };
      if (c.path === '/staff/me' && me && (c.headers['authorization'] ?? '').startsWith('Bearer tok-editor1-'))
        return { status: 200, body: me };
      if (c.method === 'GET' && c.path === '/staff/users') return { status: 200, body: { items: people, next_cursor: null } };
      if (c.method === 'GET' && c.path === '/staff/roles') return { status: 200, body: { items: roles } };
      const d = DOMAINS.find((x) => c.path === x.listPath || c.path.startsWith(x.listPath + '/'));
      if (d) {
        if (d.superAdminOnly && !superAdmin(c)) return envelope(403, 'SUPER_ADMIN_ONLY');
        const list = (rows[d.key] ??= []);
        if (c.method === 'GET') return { status: 200, body: { items: list, offices, next_cursor: null } };
        const id = decodeURIComponent(c.path.slice(d.listPath.length + 1)).replace(/^profile-/, ''),
          sent = c.body as { expected_version: number } & Partial<AccessItem>,
          had = list.find((x) => x.person_id === id);
        if ((had?.version ?? 0) !== sent.expected_version)
          return envelope(409, 'VERSION_CONFLICT', '', { details: { expected: sent.expected_version, actual: had?.version ?? 0 } });
        const { expected_version, ...rest } = sent;
        const row = { person_id: id, ...rest, version: expected_version + 1, updated_at: '2026-12-26T00:00:00.000Z' } as AccessItem;
        rows[d.key] = [...list.filter((x) => x !== had), row];
        return { status: 200, body: { person_id: id, version: row.version } };
      }
      if (c.method === 'GET' && c.path.startsWith('/staff/relief-access-targets/')) {
        const id = c.path.split('/').at(-1)!;
        return {
          status: 200,
          body: {
            target: { person_id: id, profile_id: 'profile-' + id, disabled: false },
            access: { version: 0, office_ids: [], warehouse_ids: [] },
          },
        };
      }
      return undefined;
    }, true);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    vi.restoreAllMocks();
  });

  async function open(url = URL, as = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const text = (sel = 'app-offices-overview') => (body.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const buttons = () => Array.from(body.querySelectorAll<HTMLButtonElement>('app-offices-overview button'));
    const button = (label: string) => {
      const b = buttons().find((x) => x.textContent!.replace(/\s+/g, ' ').trim() === label || x.getAttribute('aria-label') === label);
      if (!b) throw new Error('No button ' + label + ' among ' + buttons().map((x) => x.textContent!.trim()));
      return b;
    };
    const click = (label: string) => {
      button(label).click();
      harness.detectChanges();
    };
    const choose = (sel: string, value: string) => {
      const s = body.querySelector<HTMLSelectElement>(sel)!;
      s.value = value;
      s.dispatchEvent(new Event('change'));
      harness.detectChanges();
    };
    const type = (words: string) => {
      // The bar on top of the portal has a search box too.
      const box = body.querySelector<HTMLInputElement>('app-offices-overview input[type=search]')!;
      box.value = words;
      box.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    const plain = (x: Element) => x.textContent!.replace(/\s+/g, ' ').trim();
    /** The quick choices above the list. */
    const chips = () => Array.from(body.querySelectorAll('.quick .filter')).map(plain);
    const section = (key: string) => choose('select[aria-label=Section]', key);
    const names = () => Array.from(body.querySelectorAll('.ov tbody .t')).map(plain);
    const row = (name: string) => Array.from(body.querySelectorAll('.ov tbody tr')).find((x) => plain(x).includes(name))!;
    const rowOf = (name: string) => plain(row(name));
    const cells = (name: string) => Array.from(row(name).querySelectorAll('td')).map(plain);
    if (url.startsWith(URL) && !url.includes('person=')) await settle(() => !text().includes('Loading') && !text().includes('Reading'));
    return {
      harness,
      body,
      text,
      settle,
      button,
      click,
      choose,
      type,
      chips,
      section,
      names,
      row,
      rowOf,
      cells,
      url: () => TestBed.inject(Router).url,
    };
  }
  /** How often each section's list was read. Only this page reads them; signing in reads the staff accounts as well. */
  const reads = () => DOMAINS.map((d) => api.calls.filter((c) => c.method === 'GET' && c.path === d.listPath).length);
  const puts = () => api.calls.filter((c) => c.method === 'PUT').map((c) => ({ path: c.path, body: c.body }));

  it('opens without a person and names first who works in front of an empty list; one person keeps their own page', async () => {
    const { harness, body, text, settle, names, chips, rowOf, button, url } = await open();
    expect(document.title === '' || document.title.includes('Who has which offices')).toBe(true);
    expect(text('h1')).toBe('Who has which offices');
    expect(body.querySelector('a.pback')!.getAttribute('href')).toBe('/access/admin-users');
    // Rosa in three sections, Niño in one, the fire officer in one. The Super Admin, a turned-off account and someone who
    // opens no section don't count.
    expect(chips()).toEqual(['3 people see an empty Sakuna list', '2 offices have nobody']);
    expect(button('Give 3 people an office').closest('.banner')).not.toBeNull();
    // Not in the list: a turned-off account, and someone who opens no section. Both are counted under it.
    expect(names()).toEqual(['Fire Officer 1', 'MSWDO Staff Niño', 'MSWDO Staff Rosa', 'MDRRMO Staff 1', 'Super Admin']);
    expect(text('.tend')).toContain("The other 2 can't open any of these sections. Search finds them too.");
    expect(rowOf('Super Admin')).toContain('Sees every office');
    expect(rowOf('MDRRMO Staff 1')).toContain('MDRRMO Incident reports');
    expect(rowOf('MSWDO Staff Rosa')).toContain('Needs an office Incident reports, Evacuees and Relief & logistics');
    expect(reads()).toEqual([1, 1, 1, 1, 1, 1]);
    expect(api.calls.some((c) => c.path === '/staff/users' && c.search.includes('limit=500'))).toBe(true);

    await harness.navigateByUrl(URL + '?person=rosa&domain=relief');
    await settle(() => !!body.querySelector('app-live-permissions'));
    expect(body.querySelector('app-offices-overview')).toBeNull();
  });

  it('gives everyone their role’s office: a preview first, then an answer for each person', async () => {
    const { text, click, settle, button, body, chips } = await open();
    click('Give 3 people an office');
    expect(puts()).toEqual([]);
    expect(text('#rv-h')).toBe('Give 3 people an office');
    expect(text('.rv')).toContain('Incident reports, Evacuees and Relief & logistics' + MSWDO.name);
    // The fire officer's role has no office, so one is chosen here; until then they are not among those saved.
    expect(text('.rv')).toContain('Their role gives no office here.');
    expect(text('.rv')).toContain('Their receiving centers and warehouses are chosen on each person');
    click('Save for 2 people');
    await settle(() => text('.foot').includes('Saved for 2 people.'));
    expect(puts()).toEqual([
      { path: '/staff/relief-access/profile-nino', body: { expected_version: 0, office_ids: [MSWDO.id], warehouse_ids: [] } },
      { path: '/staff/command-office-access/rosa', body: { expected_version: 0, office_ids: [MSWDO.id], event_ids: null } },
      {
        path: '/staff/evacuation-office-access/profile-rosa',
        body: { expected_version: 0, office_ids: [MSWDO.id], receiving_centre_ids: [] },
      },
      { path: '/staff/relief-access/profile-rosa', body: { expected_version: 0, office_ids: [MSWDO.id], warehouse_ids: [] } },
    ]);
    // Only those that were saved are listed, each with an answer; the fire officer is not called saved.
    expect(Array.from(body.querySelectorAll('.rvlist .pill')).map((p) => p.textContent!.trim())).toEqual(['Saved', 'Saved']);
    expect(text('.rvlist')).not.toContain('Fire Officer 1');
    expect(button('Done')).toBeTruthy();
    await settle(() => reads().every((n) => n === 2));
    click('Done');
    await settle(() => chips()[0] === '1 person sees an empty Sakuna list');
  });

  it('one person: their own button, and an office chosen by hand where the role has none', async () => {
    const { text, click, settle, button, choose } = await open(URL + '?domain=command');
    expect(text('#ov-h')).toBe('Staff in Incident reports');
    click('Give Fire Officer 1 an office');
    expect(text('#rv-h')).toBe('Give Fire Officer 1 an office in Incident reports');
    expect(button('Save').disabled).toBe(true);
    expect(text('.foot')).toContain('Choose an office first.');
    choose('.rv select', MHO.id);
    click('Save');
    await settle(() => text('.foot').includes('Saved for Fire Officer 1.'));
    expect(puts()).toEqual([
      { path: '/staff/command-office-access/guest', body: { expected_version: 0, office_ids: [MHO.id], event_ids: null } },
    ]);
  });

  it('someone unticked stays as they are, and Cancel saves nothing', async () => {
    const { text, click, body, harness, settle, chips } = await open(URL + '?domain=relief');
    click('Give 2 people an office');
    const boxes = body.querySelectorAll<HTMLInputElement>('.rv input[type=checkbox]');
    expect(boxes).toHaveLength(2);
    boxes[0].click();
    harness.detectChanges();
    expect(text('.foot')).toContain('The others stay without an office.');
    click('Save for 1 person');
    await settle(() => text('.foot').includes('Saved for MSWDO Staff Rosa.'));
    expect(puts().map((p) => p.path)).toEqual(['/staff/relief-access/profile-rosa']);
    click('Done');
    await settle(() => chips()[0] === '1 person sees an empty list in Relief & logistics');
    click('Give 1 person an office');
    click('Cancel');
    expect(puts()).toHaveLength(1);
    expect(chips()[0]).toContain('1 person');
  });

  it('a role set to every office or to a list gives exactly those; set to no office it is no one’s mistake', async () => {
    roles[0].offices = {
      command: { mode: 'all', office_ids: [] },
      evacuation: { mode: 'list', office_ids: [MHO.id] },
      relief: { mode: 'none', office_ids: [] },
    };
    const { text, click, settle, rowOf, chips, section } = await open();
    // Niño only opens Relief & logistics, where the role gives no office on purpose.
    expect(chips()).toContain('2 people see an empty Sakuna list');
    expect(chips()).toContain('2 people have no office, as their role sets');
    expect(rowOf('MSWDO Staff Niño')).toContain('None, as their role sets');
    click('Give MSWDO Staff Rosa an office');
    expect(text('.rvlist')).toContain('Incident reportsAll 3 offices');
    click('Save');
    await settle(() => text('.foot').includes('Saved for'));
    expect(puts().map((p) => (p.body as AccessItem).office_ids)).toEqual([[MSWDO.id, MDRRMO.id, MHO.id].sort(), [MHO.id]]);
    click('Done');
    section('relief');
    await settle(() => text('.fine') === 'Nobody needs an office in Relief & logistics');
    expect(chips()).toContain('2 people have no office, as their role sets');
  });

  it('the connection drops half way: it says what is saved, what isn’t and what nobody knows, and goes on from there', async () => {
    const { text, click, settle, body } = await open(URL + '?domain=relief');
    click('Give 2 people an office');
    let saved = 0;
    down = (c) => (c.method === 'PUT' ? ++saved > 1 : saved > 1);
    click('Save for 2 people');
    await settle(() => text('.foot').includes('The connection dropped.'));
    expect(text('.foot')).toContain('Saved for 1 of 2 people.');
    expect(text('.foot')).toContain("We don't know yet if it was saved for MSWDO Staff Rosa.");
    expect(text('.foot')).not.toMatch(/failed/i);
    expect(Array.from(body.querySelectorAll('.rvlist .pill')).map((p) => p.textContent!.trim())).toEqual(['Saved', "We don't know yet"]);
    down = () => false;
    click('Check again');
    await settle(() => text('.foot').includes('Saved for 2 people.'));
    expect(rows['relief'].map((r) => r.person_id).sort()).toEqual(['nino', 'rosa']);
  });

  it('someone else gave an office meanwhile: theirs stays, and it is said', async () => {
    const { text, click, settle } = await open(URL + '?domain=relief');
    click('Give MSWDO Staff Niño an office');
    rows['relief'] = [{ person_id: 'nino', office_ids: [MHO.id], warehouse_ids: [], version: 1, updated_at: '2026-12-26T00:00:00.000Z' }];
    click('Save');
    await settle(() => text('.rvlist').includes('Has one already'));
    expect(rows['relief'][0].office_ids).toEqual([MHO.id]);
  });

  it('a person refused by the server is named with the reason; the others are saved', async () => {
    api.on((c) => (c.method === 'PUT' && c.path.endsWith('profile-nino') ? envelope(409, 'ASSIGNMENT_TARGET_DISABLED') : undefined), true);
    const { text, click, settle } = await open(URL + '?domain=relief');
    click('Give 2 people an office');
    click('Save for 2 people');
    await settle(() => text('.foot').includes('Saved for 1 of 2 people.'));
    expect(text('.rvlist')).toContain('Not saved');
    expect(text('.rvlist')).toContain('This staff account is turned off');
    expect(text('.foot')).toContain('The reason is with each name.');
  });

  it('leaving asks while offices are being saved, and not otherwise', async () => {
    const { harness, click, text, settle } = await open(URL + '?domain=relief');
    const page = harness.routeDebugElement!.query(By.css('app-offices-overview')).componentInstance as { typed: { leave(): boolean } };
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.typed.leave()).toBe(true);
    click('Give 2 people an office');
    expect(page.typed.leave()).toBe(true);
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    api.on(
      (c) => (c.method === 'PUT' && c.path.endsWith('profile-nino') ? { status: 200, body: { version: 1 }, after: held } : undefined),
      true,
    );
    click('Save for 2 people');
    await settle(() => api.calls.some((c) => c.method === 'PUT'));
    expect(text('.foot')).toContain('Saving… 0 of 2 done. Keep this page open.');
    expect(page.typed.leave()).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
    // Stop ends it after the one under way.
    click('Stop');
    answer();
    await settle(() => text('.foot').includes('You stopped it.'));
    expect(text('.foot')).toContain('Saved for 1 of 2 people.');
    expect(page.typed.leave()).toBe(true);
    click('Go on with the last one');
    await settle(() => text('.foot').includes('Saved for 2 people.'));
    asked.mockRestore();
  });

  it('a list that couldn’t be read is never "nobody": it is named, and read again on asking', async () => {
    down = (c) => c.path === '/staff/relief-access';
    const { text, chips, settle, body, click } = await open();
    // Neither "nobody" nor "can't open" is said while a part is missing.
    expect(chips()).toEqual(['2 people see an empty Sakuna list']);
    expect(text('.msg.warn')).toContain("Relief & logistics couldn't be read, so it isn't counted here.");
    expect(text('select[aria-label=Section]')).toContain("Relief & logistics (couldn't be read)");
    expect(body.querySelector('.tend p')).toBeNull();
    down = () => false;
    click('Try again');
    await settle(() => chips()[0] === '3 people see an empty Sakuna list');
  });

  it('the section itself couldn’t be read, or the staff list: that is said, with Try again', async () => {
    down = (c) => c.path === '/staff/relief-access';
    const { text, click, settle, chips } = await open(URL + '?domain=relief');
    expect(text('.tcard')).toContain("Relief & logistics couldn't be read.");
    expect(chips()).toEqual([]);
    expect(text()).not.toContain('Nobody needs');
    down = () => false;
    click('Try again');
    await settle(() => chips()[0] === '2 people see an empty list in Relief & logistics');
  });

  it('a refresh that fails keeps what is there and says since when', async () => {
    const { text, click, settle, names, chips } = await open();
    const before = names();
    down = (c) => c.path === '/staff/users' || c.path === '/staff/relief-access';
    click('Read the offices again');
    await settle(() => text().includes("The list of staff couldn't be read."));
    expect(text()).toContain('What you see is from');
    expect(text()).toContain("Relief & logistics couldn't be read again.");
    expect(names()).toEqual(before);
    expect(chips()[0]).toBe('3 people see an empty Sakuna list');
  });

  it('nothing could be read at all: Try again, no figures', async () => {
    down = (c) => c.path === '/staff/users';
    const { text, body, click, settle } = await open();
    expect(text('app-list-state')).toContain("The list of staff couldn't be read.");
    expect(body.querySelector('.quick')).toBeNull();
    down = () => false;
    click('Try again');
    await settle(() => !!body.querySelector('.quick'));
  });

  it('filters stay in the address, a name never does: Niño is found as nino', async () => {
    const { section, settle, url, choose, type, names, text, click, harness, body, cells, row, rowOf } = await open();
    section('command');
    choose('select[aria-label=Office]', MDRRMO.id);
    await settle(() => url().includes('domain=command') && url().includes('office=' + MDRRMO.id));
    expect(names()).toEqual(['MDRRMO Staff 1']);
    expect(cells('MDRRMO Staff 1').slice(1, 4)).toEqual(['MDRRMO', 'All', '1 office']);
    expect(row('MDRRMO Staff 1').querySelector('td[title]')!.getAttribute('title')).toBe(MDRRMO.name);
    click('Clear');
    await settle(() => url() === URL);
    choose('select[aria-label=Order]', 'name');
    await settle(() => url().includes('order=name'));
    expect(names().slice(0, 2)).toEqual(['Fire Officer 1', 'MDRRMO Staff 1']);
    choose('select[aria-label=Order]', '');
    await settle(() => url() === URL);
    type('  NINO ');
    await settle(() => names().length === 1);
    expect(names()).toEqual(['MSWDO Staff Niño']);
    expect(url()).toBe(URL);
    // A typed name is looked for among all staff, also those who aren't in the list.
    type('clerk');
    expect(rowOf('Treasury Clerk')).toContain("Can't open any of these sections");
    type('zzz');
    expect(text('.tcard')).toContain('No staff member matches.');
    // An older link, an unknown section, a page past the end: the page opens all the same, on what there is.
    await harness.navigateByUrl(URL + '?domain=nothing&show=what&page=9&office=gone');
    await settle(() => url() === URL + '?page=9' || url() === URL);
    expect(body.querySelector('app-offices-overview')).not.toBeNull();
  });

  it('lists 10 to a page', async () => {
    people = [SA, ...Array.from({ length: 45 }, (_, i) => staff('p' + i, 'Staff ' + String(i + 1).padStart(2, '0'), ['command']))];
    const { names, text, settle, url, click } = await open(URL + '?show=needs');
    expect(names()).toHaveLength(10);
    expect(text('app-table-foot')).toContain('Showing 1–10 of 45');
    click('Next');
    await settle(() => url().includes('page=2'));
    expect(names()[0]).toBe('Staff 11');
    click('Give 45 people an office');
    expect(text('#rv-h')).toBe('Give 45 people an office');
  });

  it('a quick choice lists those it counts, and pressed again it is off', async () => {
    const { click, button, settle, url, names, type } = await open();
    type('fire');
    click('3 people see an empty Sakuna list');
    expect(button('3 people see an empty Sakuna list').getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual(['Fire Officer 1', 'MSWDO Staff Niño', 'MSWDO Staff Rosa']);
    await settle(() => url() === URL + '?show=needs');
    click('3 people see an empty Sakuna list');
    await settle(() => url() === URL);
    expect(names()).toHaveLength(5);
  });

  it('a press anywhere on a row opens that person at the chosen section; its button only opens the preview', async () => {
    const { row, click, settle, url, text } = await open(URL + '?domain=command');
    click('Give Fire Officer 1 an office');
    expect(text('#rv-h')).toBe('Give Fire Officer 1 an office in Incident reports');
    expect(url()).toBe(URL + '?domain=command');
    click('Cancel');
    row('Fire Officer 1').querySelector<HTMLElement>('td.sees')!.click();
    await settle(() => url().includes('person=guest') && url().includes('domain=command'));
  });

  it('many offices take one line, and two with the same first letters keep their names', async () => {
    const accountant = { id: '00000000-0000-4000-8000-000000000004', name: "Municipal Accountant's Office" },
      assessor = { id: '00000000-0000-4000-8000-000000000005', name: "Municipal Assessor's Office" };
    offices = [MHO, MSWDO, MDRRMO, accountant, assessor];
    const has = (person_id: string, ids: string[]): AccessItem => ({
      person_id,
      office_ids: ids,
      event_ids: null,
      version: 1,
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    rows['command'] = [
      has('drrm', [MDRRMO.id, MSWDO.id, MHO.id, accountant.id]),
      has('guest', [accountant.id]),
      has(
        'rosa',
        offices.map((o) => o.id),
      ),
    ];
    const { cells } = await open(URL + '?domain=command');
    expect(cells('MDRRMO Staff 1').slice(1, 4)).toEqual(['MDRRMO, MHO and 2 more', 'All', '4 offices']);
    expect(cells('Fire Officer 1')[1]).toBe(accountant.name);
    expect(cells('MSWDO Staff Rosa').slice(1, 4)).toEqual(['All 5 offices', 'All', 'Everything']);
  });

  it('an office set for someone who can’t open the section is named in amber, not counted as missing', async () => {
    rows['relief'] = [{ person_id: 'clerk', office_ids: [MHO.id], warehouse_ids: [], version: 1, updated_at: '2026-12-01T00:00:00.000Z' }];
    const { chips, click, names, rowOf } = await open();
    expect(chips()).toContain("1 person can't open their section yet");
    click("1 person can't open their section yet");
    expect(names()).toEqual(['Treasury Clerk']);
    expect(rowOf('Treasury Clerk')).toContain("MHO Relief & logistics: can't open it yet");
  });

  it('the other way round: which offices have nobody, and who sees the records of one', async () => {
    const { text, click, settle, url, row, rowOf, names, button } = await open();
    click('2 offices have nobody');
    await settle(() => url().includes('view=offices') && url().includes('show=nobody'));
    expect(names()).toEqual([MHO.name, MSWDO.name]);
    expect(rowOf(MHO.name)).toContain('Nobody All 6 sections');
    expect(text('.tnote')).toContain('only the Super Admin sees the records of that office.');
    click('2 offices have nobody');
    expect(button('Offices').getAttribute('aria-pressed')).toBe('true');
    // The Super Admin sees every office, which is not "someone from that office". A name leads straight to that person.
    expect(names()).toEqual([MHO.name, MSWDO.name, MDRRMO.name]);
    expect(rowOf(MDRRMO.name)).toContain('MDRRMO Staff 1 Incident reports');
    expect(row(MDRRMO.name).querySelector('a')!.getAttribute('href')).toBe(
      // Straight to the person's page: by this list's own address, the way back went past the list (26 Dec 2026).
      '/access/permissions?person=drrm&tab=offices&domain=command',
    );
  });

  it('an office with many people shows three of them, and all of them on asking', async () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => 'p' + n);
    people = [SA, ...ids.map((id) => staff(id, 'Staff ' + id, ['command']))];
    rows['command'] = ids.map((person_id) => ({
      person_id,
      office_ids: [MDRRMO.id],
      event_ids: null,
      version: 1,
      updated_at: '2026-12-01T00:00:00.000Z',
    }));
    const { click, settle, url, rowOf, names, button } = await open(URL + '?view=offices');
    expect(rowOf(MDRRMO.name)).toContain('Staff p1, Staff p2, Staff p3 and 3 more');
    click('Show all 6 people of ' + MDRRMO.name);
    await settle(() => url().includes('show=has') && url().includes('office=' + MDRRMO.id));
    expect(names()).toHaveLength(6);
    expect(button('6 people see its records').getAttribute('aria-pressed')).toBe('true');
  });

  it('an administrator who isn’t the Super Admin sees four sections, is told about the other two, and not their own', async () => {
    me = adminMe(['admin-users', 'permissions', 'roles'], {
      'Admin users': ['View'],
      Permissions: ['View', 'Grant', 'Revoke'],
      Roles: ['View'],
    });
    people.push(staff('editor1', 'Synthetic Administrator', ['command']));
    const { text, body, rowOf } = await open(URL + '?domain=relief', 'editor1');
    expect(body.querySelectorAll('select[aria-label=Section] option')).toHaveLength(5);
    expect(text()).toContain('Only the Super Admin sees and sets the offices for Evacuees and Relief & logistics.');
    // Not asked for, so not refused.
    expect(api.calls.some((c) => ['/staff/relief-access', '/staff/evacuation-office-access'].includes(c.path))).toBe(false);
    expect(text('.aside')).toContain('You need an office yourself: ask another administrator to set it.');
    expect(rowOf('Synthetic Administrator')).toContain('This is you');
    expect(rowOf('Synthetic Administrator')).not.toContain('Give an office');
  });

  it('looking only: the same page, whom to ask, and no button', async () => {
    me = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant'] });
    const { text, body } = await open(URL, 'editor1');
    expect(text('.aside')).toContain('You can look only. Ask the Super Admin if you need to change this.');
    expect(body.querySelector('.btn.light')).toBeNull();
    expect(body.querySelector('.act')).toBeNull();
  });

  it('without Roles nothing is filled in, and that is said; roles that couldn’t be read can be read again', async () => {
    me = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant', 'Revoke'] });
    const a = await open(URL + '?domain=command', 'editor1');
    a.click('Give 2 people an office');
    expect(api.calls.some((c) => c.path === '/staff/roles')).toBe(false);
    expect(a.text('.rv')).toContain("Roles isn't among what you can do");
    expect(a.body.querySelectorAll('.rv select')).toHaveLength(2);
  });

  it('the roles couldn’t be read: read again from the preview', async () => {
    down = (c) => c.path === '/staff/roles';
    const { text, click, settle } = await open(URL + '?domain=relief');
    click('Give 2 people an office');
    expect(text('.rv')).toContain("The roles couldn't be read, so nothing is filled in from them.");
    down = () => false;
    click('Try again');
    await settle(() => text('.rvlist').includes(MSWDO.name) && text('.foot').includes('Save for 2 people'));
  });

  it('names what is missing when the list of staff is not theirs to see', async () => {
    me = adminMe(['permissions'], { Permissions: ['View', 'Grant', 'Revoke'] });
    const { text } = await open(URL, 'editor1');
    expect(text('.gate')).toContain('It needs "Admin users" among what you can do');
    expect(api.calls.some((c) => c.path === '/staff/users')).toBe(false);
  });

  it('everyone has one: a quiet line, no button', async () => {
    people = [SA, staff('drrm', 'MDRRMO Staff 1', ['command'])];
    const { text, body } = await open();
    expect(text('.fine')).toBe('Nobody needs an office');
    expect(body.querySelector('.btn.light')).toBeNull();
  });
});

describe('Who has which offices (sample mode)', () => {
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    localStorage.clear();
  });
  it('says it is sample data, and keeps what is given in this browser for the person’s own page too', async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(URL);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const press = (start: string) => {
      Array.from(body.querySelectorAll<HTMLButtonElement>('app-offices-overview button'))
        .find((b) => b.textContent!.trim().startsWith(start))!
        .click();
      harness.detectChanges();
    };
    await until(
      () => !!body.querySelector('.quick'),
      () => harness.detectChanges(),
    );
    expect(body.textContent).toContain('Sample data.');
    press('Give');
    press('Save');
    await until(
      () => (body.querySelector('.foot')?.textContent ?? '').includes('Saved for'),
      () => harness.detectChanges(),
    );
    const kept = JSON.parse(localStorage.getItem('milagros-admin.office-access-sample')!) as Record<string, { office_ids: string[] }>;
    expect(Object.keys(kept).length).toBeGreaterThan(0);
    expect(Object.values(kept).every((h) => h.office_ids.length === 1)).toBe(true);
  });
});
