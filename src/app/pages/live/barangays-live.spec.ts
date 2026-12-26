import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeBarangays } from '../../../testing/fake-settings';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { allPages, hallCard } from '../../core/barangay-facts';
import { BARANGAYS } from '../../core/barangays';
import { num } from '../../core/money';
import { callLink } from '../../core/phone';

describe('Who to call in a barangay', () => {
  it('makes a link of one number, however it is written, and none of two or of no number', () => {
    expect(callLink('0917 000 0025')).toBe('tel:09170000025');
    expect(callLink('+639170000025')).toBe('tel:+639170000025');
    expect(callLink('(056) 000-0025, ask for the secretary')).toBe('tel:0560000025');
    expect(callLink('0917 000 0025 / 0918 000 0026')).toBeNull();
    expect(callLink('Not yet available')).toBeNull();
    expect(callLink('Room 12')).toBeNull();
    expect(callLink(null)).toBeNull();
  });
  it('names what is on record and what is missing', () => {
    const none = hallCard({ barangay: 'Tawad' });
    expect(none.known).toEqual([]);
    expect(none.missing).toBe('punong barangay, number, address and hours');
    const some = hallCard({ barangay: 'Tawad', captain: ' Captain of Tawad ', contact: '+639170000025', hours: 'Monday to Friday' });
    expect(some.known.map((f) => f.label + ': ' + f.value)).toEqual([
      'Punong barangay: Captain of Tawad',
      'Number: 0917 000 0025',
      'Hours: Monday to Friday',
    ]);
    expect(some.missing).toBe('address');
  });
  it('reads a list to its last page, and stops when the server repeats itself', async () => {
    const pages: Record<string, { items: number[]; next_cursor: string | null }> = {
      '': { items: [1, 2], next_cursor: 'b' },
      b: { items: [3], next_cursor: null },
    };
    expect(await allPages((cursor) => Promise.resolve(pages[cursor ?? '']))).toEqual([1, 2, 3]);
    expect(await allPages(() => Promise.resolve({ items: [1], next_cursor: 'same' }))).toEqual([1, 1]);
  });
});

describe('Settings › Barangays (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;

  /** Tawad is the one barangay with everything on record; the other 26 are as on staging, with nothing yet. */
  function town(today = false) {
    const t = fakeBarangays(api, today);
    // The server of today counts the account that was turned off as well.
    t.set(
      'Tawad',
      today ? { residents: 8, scoped_staff: 3 } : { residents: 8, residents_in_app: 6, scoped_staff: 2, evacuation_centers: 2 },
    );
    t.hall('Tawad', { captain: 'Captain of Tawad', contact: '0917 000 0025' });
    t.account('Brgy. Tawad Staff 1', ['Tawad']);
    t.account('Brgy. Tawad Staff 2', ['Tawad', 'Bacolod']);
    t.account('Brgy. Tawad Staff 3', ['Tawad'], true);
    t.account('MSWDO Officer', 'lgu');
    t.center('Tawad Covered Court', 'Tawad', 'Open', 150);
    t.center('Tawad Elementary School', 'Tawad');
    t.center('Bara Elementary School', 'Bara');
    return t;
  }

  async function open(who = 'sa', url = '/settings/barangays') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    /** What is read there, with a space between two elements as the page shows them apart. */
    const words = (el: Element | null | undefined) => {
      const out: string[] = [];
      const walk = el ? document.createTreeWalker(el, NodeFilter.SHOW_TEXT) : null;
      while (walk?.nextNode()) out.push(walk.currentNode.textContent ?? '');
      return out.join(' ').replace(/\s+/g, ' ').trim();
    };
    const page = () => words(body.querySelector('main'));
    const panel = () => body.querySelector<HTMLElement>('main [role="dialog"]');
    const rows = () => [...body.querySelectorAll<HTMLElement>('main tbody tr')];
    const names = () => rows().map((tr) => words(tr.querySelector('.t')));
    const press = (label: string, within: Element = body) => {
      const b = [...within.querySelectorAll<HTMLButtonElement>('button')].find((x) => words(x) === label);
      if (!b) throw new Error('No button ' + label + ' in: ' + [...within.querySelectorAll('button')].map(words).join(' | '));
      b.click();
      harness.detectChanges();
    };
    /** Where a link leads, by its words; null when there is no such link. */
    const href = (label: string, within: Element | null = body) =>
      [...(within?.querySelectorAll('a') ?? [])].find((a) => words(a) === label)?.getAttribute('href') ?? null;
    const row = (name: string) => {
      const tr = rows().find((x) => words(x.querySelector('.t')) === name);
      if (!tr) throw new Error('No row ' + name + ' in: ' + names().join(' | '));
      const button = tr.querySelector<HTMLButtonElement>('button')!;
      return { tr, button, text: words(tr) };
    };
    const card = (label: string) => {
      const el = [...body.querySelectorAll<HTMLElement>('main app-kpi-card')].find((x) => words(x.querySelector('.name')) === label);
      if (!el) throw new Error('No figure ' + label);
      return { el, value: words(el.querySelector('.val')), text: words(el) };
    };
    const find = (v: string) => {
      const box = body.querySelector<HTMLInputElement>('main .tcard input[type="search"]')!;
      box.value = v;
      box.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    const select = (label: string) => body.querySelector<HTMLSelectElement>(`main select[aria-label="${label}"]`)!;
    const pick = (label: string, value: string) => {
      select(label).value = value;
      select(label).dispatchEvent(new Event('change'));
      harness.detectChanges();
    };
    const refresh = () => body.querySelector<HTMLButtonElement>('main [aria-label="Refresh the barangays"]')!.click();
    await settle(() => rows().length > 0 || !!body.querySelector('main [role="alert"]'));
    // The halls come beside the list.
    await settle(() => !page().includes('Reading…'));
    return { harness, body, settle, words, page, panel, names, press, href, row, card, find, select, pick, refresh };
  }
  const url = () => TestBed.inject(Router).url;
  const reads = (path: string) => api.calls.filter((c) => c.path === path && !c.search.includes('include=')).length;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('answers who to call, how many are registered and whether it has staff of its own (S11, S12, S39)', async () => {
    town().set('Bara', { residents: 1204 });
    const { row, href, find, page } = await open();
    expect(page()).not.toMatch(/Residents in the app|Staff working here|Nothing to do on this/);
    expect(row('Bara').text).toContain('Not on record yet 1,204 of 2,079 people None None');
    find('tawad');
    expect(row('Tawad').text).toContain('Captain of Tawad 0917 000 0025 8 of 1,646 people 2 2');
    expect(href('0917 000 0025', row('Tawad').tr)).toBe('tel:09170000025');
  });

  it('adds the 27 up in four figures, and each one says where to look', async () => {
    town().set('Bara', { residents: 1204 });
    const { card } = await open();
    const people = num(BARANGAYS.reduce((n, b) => n + b.population, 0));
    expect(card('Registered residents').value).toBe('1,212');
    expect(card('Registered residents').text).toContain('Of ' + people + ' in the 2020 census');
    expect(card('Registered residents').text).toContain('Most of them in Bara 1,204 Tawad 8');
    expect(card('No staff of its own').value).toBe('26');
    expect(card('No staff of its own').text).toContain('13 of the whole LGU serve them Have their own Tawad 2');
    expect(card('Nobody to call yet').value).toBe('26');
    expect(card('Nobody to call yet').text).toContain('On record Punong barangay 1 Number 1 Address 0');
    expect(card('Evacuation centers').value).toBe('2');
    expect(card('Evacuation centers').text).toContain('In 1 of 27 barangays Most of them in Tawad 2');
    expect(card('Registered residents').el.querySelector('a')?.getAttribute('href')).toBe('/residents/resident-registry');
    expect(card('Evacuation centers').el.querySelector('a')?.getAttribute('href')).toBe('/sakuna/evacuation-centres');
  });

  it('shows the barangays behind a figure, and keeps the choice in the address', async () => {
    town();
    const { card, names, settle, page, select } = await open();
    card('No staff of its own').el.querySelector('a')!.click();
    await settle(() => url().includes('show=no-staff') && page().includes('of 26'));
    expect(names()).not.toContain('Tawad');
    expect(select('Show').value).toBe('no-staff');
    expect([...select('Show').options].map((o) => o.textContent!.trim())).toEqual([
      'All barangays (27)',
      'Nobody registered (26)',
      'No staff of its own (26)',
      'Nobody to call yet (26)',
    ]);
  });

  it('finds a barangay by its second name and by its captain, sorts, and turns pages (S14)', async () => {
    town().set('Bara', { residents: 1204 });
    const { body, find, names, row, page, press, pick } = await open();
    expect(names()).toHaveLength(10);
    find('taisan');
    expect(names()).toEqual(['Calumpang']);
    expect(row('Calumpang').text).toContain('Also called Taisan');
    find('captain of');
    expect(names()).toEqual(['Tawad']);
    // The number a caller reads out, typed any way (26 Dec 2026).
    for (const typed of ['0917 000 0025', '09170000025', '+639170000025']) {
      find(typed);
      expect(names(), typed).toEqual(['Tawad']);
    }
    find('zzz');
    expect(page()).toContain('No barangay matches this.');
    press('Show all 27');
    expect(names()[0]).toBe('Bacolod');
    pick('Sort', 'people');
    expect(names()[0]).toBe('Bangad');
    pick('Sort', 'most');
    expect(names().slice(0, 2)).toEqual(['Bara', 'Tawad']);
    pick('Sort', 'fewest');
    expect(names().slice(0, 2)).toEqual(['Bangad', 'Jamorawon']);
    pick('Sort', 'name');
    press('3', body.querySelector('app-table-foot')!);
    expect(names()).toHaveLength(7);
    expect(names().at(-1)).toBe('Tinaclipan');
  });

  it('opens what is really known about a barangay, with links to where it is looked after (S13)', async () => {
    town();
    const { find, row, panel, words, settle, href } = await open();
    find('tawad');
    // The names are read only when somebody asks about a barangay.
    expect(reads('/staff/users') + reads('/staff/centre-profiles')).toBe(0);
    row('Tawad').button.click();
    await settle(() => words(panel()).includes('Brgy. Tawad Staff 1') && words(panel()).includes('Tawad Covered Court'));
    const said = words(panel());
    expect(said).toContain('Barangay Tawad 1,646 people in the 2020 census.');
    expect(said).toContain('Punong barangay Captain of Tawad Number 0917 000 0025');
    expect(said).toContain('Not on record yet: address and hours.');
    expect(said).toContain('6 of them can sign in to the app.');
    expect(said).toContain('Brgy. Tawad Staff 2');
    expect(said).not.toContain('Brgy. Tawad Staff 3');
    expect(said).toContain('1 more account is turned off.');
    expect(said).toContain('13 staff members of the whole LGU serve it too.');
    expect(said).toContain('Tawad Covered Court Room for 150 Open');
    expect(said).toContain('Tawad Elementary School Standby');
    expect(said).not.toContain('Bara Elementary School');
    expect(said).not.toMatch(/Code|Nothing to do/);
    const to = (label: string) => href(label, panel());
    expect(to('0917 000 0025')).toBe('tel:09170000025');
    expect(to('Add it in Directory')).toBe('/directory/barangay-halls?id=Tawad');
    expect(to('See them in the registry')).toBe('/residents/resident-registry?barangay=Tawad');
    expect(to('Brgy. Tawad Staff 1')).toBe('/access/admin-users?person=p-1');
    expect(to('See them in Admin users')).toBe('/access/admin-users?barangay=Tawad');
    expect(to('Tawad Covered Court')).toBe('/sakuna/evacuation-centres/profile/c-1');
    expect(to('See how full they are')).toBe('/sakuna/evacuation-centres?barangays=Tawad');
    expect(to('Its risk profile')).toBe('/sakuna/barangay-preparedness/risk/brgy-25');
  });

  it('keeps the open barangay in the address, and closes with Escape back on its row', async () => {
    town();
    const { row, panel, settle } = await open();
    row('Bacolod').button.focus();
    row('Bacolod').button.click();
    await settle(() => !!panel() && url().includes('id=bacolod'));
    expect(panel()!.contains(document.activeElement)).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle(() => !panel() && !url().includes('id='));
    expect(document.activeElement).toBe(row('Bacolod').button);
    // A press anywhere on the row does the same.
    row('Bangad').tr.querySelector<HTMLElement>('td:nth-child(3)')!.click();
    await settle(() => !!panel());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle(() => !panel());
    expect(document.activeElement).toBe(row('Bangad').button);
  });

  it('says plainly what nobody has added yet, and gives the next step to who can take it', async () => {
    town();
    const { panel, words, settle, href } = await open('sa', '/settings/barangays?id=bangad');
    await settle(() => words(panel()).includes('None on record yet.') && !words(panel()).includes('Reading'));
    const said = words(panel());
    expect(said).toContain('Not on record yet: punong barangay, number, address and hours.');
    expect(said).toContain('Nobody is registered here yet.');
    expect(said).toContain('None. 13 staff members of the whole LGU serve it.');
    expect(href('See them in the registry', panel())).toBeNull();
    expect(href('See them in Admin users', panel())).toBeNull();
    expect(href('Add a center', panel())).toBe('/sakuna/centre-profiles/profile/new');
  });

  it('gives a person who may only look the facts, and only the links that open for them', async () => {
    town();
    const { panel, words, settle, href } = await open('viewer', '/settings/barangays?id=tawad');
    await settle(() => words(panel()).includes('Captain of Tawad'));
    const said = words(panel());
    expect(said).toContain('Not on record yet: address and hours. Ask the Super Admin to have it added in Directory.');
    expect(said).toContain('2 staff members. 13 staff members of the whole LGU serve it too.');
    expect(said).toContain('2 on record.');
    expect(said).not.toContain('Brgy. Tawad Staff');
    expect([...panel()!.querySelectorAll('a')].map(words)).toEqual(['0917 000 0025', 'See it in Directory', 'See them in the registry']);
    expect(href('See it in Directory', panel())).toBe('/directory/barangay-halls?id=Tawad');
    expect(reads('/staff/users') + reads('/staff/centre-profiles')).toBe(0);
  });

  it('shows no link at all to someone who opens only System settings', async () => {
    town();
    const only = { ...STAFF_ME.viewer, sidebar: STAFF_ME.viewer.sidebar.filter((t) => t.key === 'settings') };
    api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: only } : undefined));
    const { panel, words, settle, card } = await open('viewer', '/settings/barangays?id=tawad');
    await settle(() => words(panel()).includes('Captain of Tawad'));
    expect(words(panel())).toContain('6 of them can sign in to the app.');
    expect([...panel()!.querySelectorAll('a')].map(words)).toEqual(['0917 000 0025']);
    expect(card('Registered residents').el.querySelector('a')).toBeNull();
  });

  it('opens a barangay named in a link, with its row in view', async () => {
    town();
    const { panel, words, names, page } = await open('sa', '/settings/barangays?id=tawad');
    expect(words(panel()!.querySelector('h2'))).toBe('Barangay Tawad');
    expect(names()).toContain('Tawad');
    expect(page()).toContain('of 27');
  });

  it('says so when a link names a barangay that is not on the list (S31)', async () => {
    town();
    const { panel, page, settle } = await open('sa', '/settings/barangays?id=tawadd');
    expect(panel()).toBeNull();
    expect(page()).toContain('The barangay in this link isn’t on the list. These are all 27.');
    await settle(() => !url().includes('id='));
  });

  it('says that it could not be read, never "0", and reads it again (S26)', async () => {
    const t = town();
    t.down.add('/staff/settings/barangays');
    const { press, names, settle, body } = await open();
    expect(body.querySelector('main app-kpi-card, main .tcount, main app-table-foot, main app-as-of button')).toBeNull();
    t.down.clear();
    press('Try again');
    await settle(() => names().length === 10);
  });

  it('keeps the list when a refresh fails, and says from when it is (S27, S38)', async () => {
    const t = town();
    const { page, names, settle, refresh } = await open();
    t.down.add('/staff/settings/barangays');
    refresh();
    await settle(() => page().includes('What you see is from'));
    expect(names()).toHaveLength(10);
  });

  it('shows the rest when only the halls could not be read', async () => {
    const t = town();
    t.down.add('/directory');
    const { page, row, card, select, press, settle } = await open();
    expect(page()).toContain('Who to call couldn’t be read. The rest of the list is complete.');
    expect(row('Bacolod').text).toContain('Couldn’t be read');
    expect(card('Nobody to call yet').text).toContain('Couldn’t be read');
    expect(card('Nobody to call yet').el.querySelector('.val')).toBeNull();
    expect([...select('Show').options].some((o) => o.value === 'no-contact')).toBe(false);
    t.down.clear();
    press('Try again');
    await settle(() => row('Bacolod').text.includes('Not on record yet'));
    expect(page()).not.toContain('couldn’t be read');
  });

  it('says which names could not be read in the panel, and reads them again there', async () => {
    const t = town();
    t.down.add('/staff/users');
    t.down.add('/staff/centre-profiles');
    const { panel, words, press, settle } = await open('sa', '/settings/barangays?id=tawad');
    await settle(
      () => words(panel()).includes('Their names couldn’t be read.') && words(panel()).includes('Its centers couldn’t be read.'),
    );
    expect(words(panel())).toContain('2 staff members. 13 staff members of the whole LGU serve it too.');
    t.down.clear();
    press('Try again', panel()!.querySelector('[aria-labelledby="bg-staff"]')!);
    await settle(() => words(panel()).includes('Brgy. Tawad Staff 1'));
    press('Try again', panel()!.querySelector('[aria-labelledby="bg-ec"]')!);
    await settle(() => words(panel()).includes('Tawad Covered Court'));
  });

  it('works with the server of today: what it doesn’t send isn’t shown as 0', async () => {
    town(true);
    const { page, panel, words, settle, body, card, find, row } = await open();
    expect(card('No staff of its own').text).toContain('Staff of the whole LGU serve them');
    // It doesn't count the centers either: the fourth figure is another one.
    expect(card('Nobody registered').value).toBe('26');
    expect(card('Nobody registered').text).toContain('Of 27 barangays Most people live in Bangad 5,033 Jamorawon 4,114');
    expect([...body.querySelectorAll('main thead th')].map(words)).toEqual([
      'Barangay',
      'Who to call',
      'Registered residents',
      'Staff of its own',
      'Open',
    ]);
    find('tawad');
    row('Tawad').button.click();
    await settle(() => words(panel()).includes('Brgy. Tawad Staff 1'));
    expect(words(panel())).toContain('With and without the app.');
    // Three on the list and two names: the panel says why.
    expect(words(panel())).toContain('1 more account is turned off.');
    expect(words(panel())).toContain('1 staff member of the whole LGU serves it too.');
    expect(page()).not.toContain('Not known');
  });

  it('says "Not known" for a number that is missing, and leaves it out of the figures', async () => {
    town().set('Bacolod', { residents: undefined, scoped_staff: undefined, evacuation_centers: undefined });
    const { row, card, select } = await open();
    expect(row('Bacolod').text).toContain('Not on record yet Not known Not known Not known');
    expect([...select('Show').options].map((o) => o.textContent!.trim())).toContain('Nobody registered (25)');
    expect(card('No staff of its own').value).toBe('25');
  });

  it('says in one line that nobody can be called yet, with the way to add them', async () => {
    fakeBarangays(api);
    const { page, href } = await open();
    expect(page()).toContain('No punong barangay or hall number is on record yet for any barangay.');
    expect(href('Add them in Directory')).toBe('/directory/barangay-halls');
  });

  it('tells a person who may only look whom to ask for the captains', async () => {
    fakeBarangays(api);
    const { page, href } = await open('viewer');
    expect(page()).toContain('for any barangay. Ask the Super Admin to have it added in Directory.');
    expect(href('Add them in Directory')).toBeNull();
  });

  it('says so when a hall is hidden from the app', async () => {
    const t = town();
    t.halls.splice(0, 1);
    const { row, panel, words, settle, href } = await open('sa', '/settings/barangays?id=bacolod');
    expect(row('Bacolod').text).toContain('Not shown in the app');
    await settle(() => words(panel()).includes('Its hall isn’t shown in the app'));
    expect(href('See it in Directory', panel())).toBe('/directory/barangay-halls?id=Bacolod');
  });
});
