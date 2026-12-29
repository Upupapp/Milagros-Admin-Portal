import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NewStaff } from '../../core/new-staff';
import { Toasts } from '../../core/toast';
import { leaveTyped } from '../../core/typed-work';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeNewStaff, lost } from '../../../testing/fake-new-staff';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { StaffCreatePage } from './staff-create';

@Component({ selector: 'app-elsewhere', template: '<p>Elsewhere</p>' })
class Elsewhere {}

const PAGE = '/access/admin-users/create';
const NEW = /^\/staff\/users$/;
const ROLE = /\/apply-role$/;
/** A staff member (signed in as editor1) with only these pages and actions of Access control. */
function adminMe(subs: string[], items: Record<string, string[]>) {
  const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
  return {
    ...STAFF_ME.editor1,
    person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
    sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
  };
}
/** Makes accounts, but can't give roles. */
const GRANT_ONLY = adminMe(['admin-users', 'permissions'], { 'Admin users': ['View'], Permissions: ['View', 'Grant'] });
/** Gives roles too, but isn't the Super Admin (the Municipal Administrator). */
const ADMINISTRATOR = adminMe(['admin-users', 'permissions', 'roles'], {
  'Admin users': ['View'],
  Permissions: ['View', 'Grant', 'Revoke'],
  Roles: ['View'],
});
type Me = ReturnType<typeof adminMe>;

/** An answer that waits until it is let go. */
function held() {
  let go!: () => void;
  const after = new Promise<void>((r) => (go = r));
  return { after, go };
}

describe('Create staff account (N, 26 Dec 2026)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let staff: ReturnType<typeof fakeNewStaff>;
  /** The question before typed work is left; the person says yes. */
  const yes = () => vi.fn((_words?: string): boolean => true);
  let asked = yes();
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    staff = fakeNewStaff(api);
    asked = yes();
    vi.spyOn(window, 'confirm').mockImplementation((words) => asked(words));
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'clipboard');
    sessionStorage.clear();
  });
  const clipboard = (writeText: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

  async function open(me?: Me, at = PAGE) {
    let who: Me | undefined = me;
    api.on((c) => (who && c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: who } : undefined), true);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'access/admin-users/create', component: StaffCreatePage, canDeactivate: [leaveTyped] },
          { path: '**', component: Elsewhere },
        ]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
      ],
    });
    const access = TestBed.inject(AccessService);
    const signIn = (person: Me | undefined = me) => {
      who = person;
      return access.signInWithPassword((person ? 'editor1' : 'sa') + '@milagros-admin.test', 'demo');
    };
    await signIn();
    const harness = await RouterTestingHarness.create();
    const go = (url: string) => harness.navigateByUrl(url);
    await go(at);
    const el = () => harness.routeNativeElement!;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => el().textContent!.replace(/\s+/g, ' ');
    const says = (words: string) => settle(() => text().includes(words));
    const field = (name: string) => el().querySelector<HTMLInputElement>(`[name=${name}]`)!;
    const type = (name: string, value: string, leave = true) => {
      const i = field(name);
      i.value = value;
      i.dispatchEvent(new Event('input', { bubbles: true }));
      if (leave) i.dispatchEvent(new Event('blur'));
      harness.detectChanges();
    };
    const choose = (name: string, value: string) => {
      const s = field(name);
      s.value = value;
      s.dispatchEvent(new Event('change', { bubbles: true }));
      harness.detectChanges();
    };
    const button = (label: string) =>
      Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === label);
    const press = (label: string) => {
      const b = button(label);
      if (!b) throw new Error('No button ' + label);
      if (b.disabled) throw new Error(label + ' is grey: ' + text());
      b.click();
      harness.detectChanges();
    };
    /** The page writes a value into its box a moment after it changed. */
    const holds = (name: string, value: string) => settle(() => field(name)?.value === value);
    const box = (barangay: string) =>
      Array.from(el().querySelectorAll('.ticks label'))
        .find((l) => l.textContent!.trim() === barangay)!
        .querySelector('input')!;
    /** The form takes a new box over a moment after it is drawn, and a press before that is lost: nobody is that fast. */
    const tick = async (barangay: string) => {
      await settle(() => !!box(barangay));
      box(barangay).click();
      harness.detectChanges();
    };
    const link = (label: string) =>
      Array.from(el().querySelectorAll<HTMLAnchorElement>('a'))
        .find((a) => a.textContent!.trim() === label)
        ?.getAttribute('href');
    const fill = (role = 'treasury-clerk', name = 'MDRRMO Staff 3', email = 'mdrrmo3@milagros-admin.test') => {
      type('staff-name', name);
      type('staff-email', email);
      if (field('staff-role')) choose('staff-role', role);
    };
    const url = () => TestBed.inject(Router).url;
    const toasts = () => TestBed.inject(Toasts).list();
    /** The lists the page opens with are in, or it says that this person may not. */
    const ready = () =>
      settle(() =>
        el().querySelector('form')
          ? !text().includes('Reading the roles') && api.calls.some(readsAll)
          : text().includes("You can't create staff accounts"),
      );
    if (el().querySelector('form')) await ready();
    const look = { el, text, field, box, button, link, url, toasts },
      act = { access, signIn, go, type, choose, press, tick, fill };
    return { ...look, ...act, settle, says, holds, ready };
  }
  const readsAll = (c: { path: string; search: string }) => c.path === '/staff/users' && c.search.includes('limit=500');
  /** The browser's Reload: the page starts anew, only what the tab keeps is left. */
  const reload = (me?: Me) => {
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    api.calls.length = 0;
    return open(me);
  };
  const notes = () => Object.keys(sessionStorage).filter((k) => k.startsWith('milagros.new-staff'));

  it('makes the account with its role in one press, says how they sign in, and opens their page when nothing is left (N2, N19)', async () => {
    const p = await open();
    expect(p.text()).toContain('Still needed: name, email and role.');
    expect(p.button('Create account')!.disabled).toBe(true);
    p.fill();
    expect(p.text()).not.toContain('Still needed');
    const wait = held();
    staff.next('POST', NEW, (answer) => ({ ...answer(), after: wait.after }));
    p.press('Create account');
    // The form stays where it is, locked, with the step beside the buttons.
    await p.says('Making the account…');
    expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
    expect(p.el().querySelector('fieldset')!.disabled).toBe(true);
    expect(p.button('Create account')!.disabled).toBe(true);
    wait.go();
    await p.settle(() => p.url().startsWith('/access/admin-users?person='));
    expect(staff.sent('POST', NEW)).toEqual([
      { name: 'MDRRMO Staff 3', email: 'mdrrmo3@milagros-admin.test', role_title: 'Treasury clerk', scope: 'lgu' },
    ]);
    expect(staff.sent('POST', ROLE)).toEqual([{ role_key: 'treasury-clerk', expected_version: 1 }]);
    expect(p.toasts().map((t) => [t.tone, t.text])).toEqual([
      [
        'success',
        "MDRRMO Staff 3's account is ready with the role Treasury clerk. They sign in with mdrrmo3@milagros-admin.test. " +
          'Ask the system administrator for their first password.',
      ],
    ]);
    expect(asked).not.toHaveBeenCalled();
    expect(notes()).toEqual([]);
  });

  describe('a server that makes no sign-ins (N1)', () => {
    it('says so when the page opens, and the same form makes a request to copy', async () => {
      const writeText = vi.fn(async () => undefined);
      clipboard(writeText);
      staff.provider = 'firebase';
      const p = await open();
      await p.says("New sign-ins can't be made here yet");
      expect(p.text()).toContain('The system administrator makes them.');
      expect(p.button('Create account')).toBeUndefined();
      expect(p.button('Copy the request')!.disabled).toBe(true);
      p.fill('barangay-secretary');
      await p.tick('Bacolod');
      await p.tick('Bara');
      p.press('Copy the request');
      await p.says('Copied. Send it to the system administrator:');
      const message =
        'Please make a sign-in for Milagros Admin:\n\nName: MDRRMO Staff 3\nEmail: mdrrmo3@milagros-admin.test\n' +
        'Role: Barangay Secretary\nBarangays: Bacolod, Bara\n\nPlease tell them their first password, and tell me when it is done.';
      expect(writeText).toHaveBeenCalledWith(message);
      expect(p.el().querySelector('.message')!.textContent).toBe(message);
      expect(p.link('Back to Admin users')).toBe('/access/admin-users');
      // Copied is done: leaving asks nothing. After a change the old message is gone and it asks again.
      p.type('staff-name', 'MDRRMO Staff 4');
      expect(p.el().querySelector('.message')).toBeNull();
      p.press('Copy the request');
      await p.says('Copied.');
      p.press('Another person');
      await p.holds('staff-name', '');
      expect(p.field('staff-role').value).toBe('barangay-secretary');
      await p.go('/elsewhere');
      expect(asked).not.toHaveBeenCalled();
      expect(staff.sent('POST', NEW)).toEqual([]);
    });

    it('selects the message when the browser refuses to copy it', async () => {
      clipboard(vi.fn().mockRejectedValue(Error('Denied')));
      staff.provider = 'none';
      const p = await open();
      await p.says("New sign-ins can't be made here yet");
      p.fill();
      p.press('Copy the request');
      await p.says("This browser didn't allow copying. The message is selected, so copy it yourself (Ctrl+C):");
      expect(p.el().querySelector('.message')!.textContent).toContain('Barangays: Whole LGU');
      expect(p.el().querySelector('.message')!.textContent).toContain('Role: Treasury clerk (Municipal Treasury Office)');
      await p.go('/elsewhere');
      expect(asked).toHaveBeenCalledWith("This request isn't copied yet. Leave this page and discard what you entered?");
    });

    it.each([
      ['its own word counts more than who signs people in', 'firebase', true, 'Create account'],
      ['its own word counts more than who signs people in', 'mock', false, 'Copy the request'],
      ['without an answer the page is the normal one', undefined, undefined, 'Create account'],
    ] as const)('%s (%s, %s)', async (_what, provider, own, shown) => {
      staff.provider = provider;
      staff.staff_accounts = own;
      const p = await open();
      await p.settle(() => !!p.button(shown));
      expect(!!p.button('Create account')).toBe(shown === 'Create account');
    });

    it('turns into the request after a refusal, with everything typed kept', async () => {
      staff.provider = undefined;
      const p = await open();
      p.fill();
      p.press('Create account');
      await p.says("New sign-ins can't be made here yet");
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
      expect(p.field('staff-role').value).toBe('treasury-clerk');
      expect(p.button('Copy the request')!.disabled).toBe(false);
      expect(notes()).toEqual([]);
    });
  });

  describe('a name or an email that is used already (N3, N14, N25)', () => {
    it('names the person at the email as soon as the field is left, and links to them', async () => {
      const there = staff.add('Treasury Staff 1', 'treasury1@milagros-admin.test', { disabled_at: '2026-12-01T00:00:00Z' });
      const p = await open();
      p.type('staff-email', ' Treasury1@Milagros-Admin.test', false);
      expect(p.text()).not.toContain('already has an account');
      p.field('staff-email').dispatchEvent(new Event('blur'));
      await p.says('This email already has an account: Treasury Staff 1 (turned off). Open Treasury Staff 1');
      expect(p.link('Open Treasury Staff 1')).toBe('/access/admin-users?person=' + there.person_id);
      expect(p.field('staff-email').getAttribute('aria-invalid')).toBe('true');
    });

    it('after a refusal: at the email, the cursor there, everything else kept', async () => {
      const p = await open();
      // Made by a colleague after the page was opened.
      staff.add('Treasury Staff 1', 'mdrrmo3@milagros-admin.test');
      p.fill();
      p.press('Create account');
      await p.says('This email already has an account: Treasury Staff 1.');
      await p.settle(() => document.activeElement === p.field('staff-email'));
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
      expect(p.field('staff-role').value).toBe('treasury-clerk');
      expect(p.field('staff-name').getAttribute('aria-invalid')).toBeNull();
      // Another email clears it, and the account can be made.
      p.type('staff-email', 'mdrrmo4@milagros-admin.test');
      expect(p.text()).not.toContain('already has an account');
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
    });

    it.each([
      [undefined, "This email already has an account: a resident's in the app, or a staff account that was deleted. Use another email."],
      [{ account: 'resident' }, "This email belongs to a resident's account in the app. Use another email."],
      [{ account: 'deleted' }, 'This email belonged to a staff account that was deleted. Use another email.'],
    ])('says whose it can be when nobody on the staff has it (%j)', async (details, words) => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, () => envelope(409, 'DUPLICATE', 'taken', { details }));
      p.press('Create account');
      await p.says(words);
      expect(p.field('staff-email').getAttribute('aria-invalid')).toBe('true');
    });

    it('the same name: who it is, and what to do when it is another person', async () => {
      staff.add('MDRRMO Staff 3', null);
      const p = await open();
      p.type('staff-name', ' mdrrmo   staff 3 ');
      await p.says(
        'MDRRMO Staff 3 already has an account. If this is another person, add a middle initial or the office. Open MDRRMO Staff 3',
      );
      expect(p.field('staff-name').getAttribute('aria-invalid')).toBe('true');
    });

    it('sends the name with one space between its words', async () => {
      const p = await open();
      p.fill('treasury-clerk', '  MDRRMO   Staff  3 ');
      p.press('Create account');
      await p.settle(() => staff.people.length > 0);
      expect(staff.people[0].name).toBe('MDRRMO Staff 3');
    });

    it('says what is wrong with an email before anything is sent', async () => {
      const p = await open();
      p.fill('treasury-clerk', 'MDRRMO Staff 3', 'staff..3@milagros-admin.test');
      expect(p.el().querySelector('#email-says')!.textContent).toContain("An email can't have two dots together.");
      expect(p.text()).toContain('Still needed: a valid email.');
      expect(p.button('Create account')!.disabled).toBe(true);
    });

    it('a field the server refuses says so at the field', async () => {
      const p = await open();
      p.fill();
      const details = [{ path: '/name', message: 'Too big: expected string to have <=120 characters' }];
      staff.next('POST', NEW, () => envelope(400, 'VALIDATION_FAILED', 'Bad', { details }));
      p.press('Create account');
      await p.settle(() => p.field('staff-name').getAttribute('aria-invalid') === 'true');
      expect(p.el().querySelector('#name-says')!.textContent).toContain('Check it: ');
    });
  });

  describe('no answer (N4)', () => {
    it('looks by itself: not there, so the form is free again and the same details go once more', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, lost);
      p.press('Create account');
      await p.says("The account wasn't made: no answer came back.");
      expect(p.el().querySelector('fieldset')!.disabled).toBe(false);
      expect(notes()).toEqual([]);
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      const [first, second] = staff.sent('POST', NEW);
      expect(second).toEqual(first);
      expect(staff.sent('POST', ROLE)).toHaveLength(1);
    });

    it('there: goes on with the role, and never makes it twice', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, (answer) => {
        answer();
        return lost();
      });
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      expect(staff.sent('POST', NEW)).toHaveLength(1);
      expect(staff.people).toHaveLength(1);
      expect(staff.people[0].role_key).toBe('treasury-clerk');
    });

    it('arrives late: the second press goes on with it instead of saying the name is taken', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, lost);
      p.press('Create account');
      await p.says("The account wasn't made");
      staff.add('MDRRMO Staff 3', 'mdrrmo3@milagros-admin.test');
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      expect(staff.people[0].role_key).toBe('treasury-clerk');
    });

    it('nothing can be read either: says so, stays locked, and Check again goes on', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, (answer) => {
        answer();
        return lost();
      });
      staff.next('GET', NEW, lost);
      p.press('Create account');
      await p.says("No answer came back, so we don't know yet if the account was made.");
      expect(p.button('Create account')).toBeUndefined();
      expect(p.el().querySelector('fieldset')!.disabled).toBe(true);
      // What this tab keeps until then: what was typed and chosen, nothing else.
      expect(notes().map((k) => JSON.parse(sessionStorage.getItem(k)!))).toEqual([
        [
          {
            name: 'MDRRMO Staff 3',
            email: 'mdrrmo3@milagros-admin.test',
            role: { key: 'treasury-clerk', title: 'Treasury clerk' },
            scope: 'lgu',
            account: null,
          },
        ],
      ]);
      p.press('Check again');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      expect(staff.sent('POST', NEW)).toHaveLength(1);
      expect(staff.people[0].role_key).toBe('treasury-clerk');
    });

    it('the email belongs to someone who was set up before: nothing of theirs is changed', async () => {
      const p = await open();
      staff.add('MDRRMO Staff 3', 'mdrrmo3@milagros-admin.test', {
        role: 'Barangay Secretary',
        role_key: 'barangay-secretary',
        tab_count: 1,
      });
      p.fill();
      staff.next('POST', NEW, lost);
      p.press('Create account');
      await p.says('This email already has an account: MDRRMO Staff 3.');
      expect(staff.sent('POST', ROLE)).toEqual([]);
      expect(staff.people[0].role_key).toBe('barangay-secretary');
    });

    it.each([
      [429, 'RATE_LIMITED'],
      [422, 'SYNTHETIC_REFUSAL'],
    ])('a clear no (%i) keeps the form as it is', async (status, code) => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, () => envelope(status, code));
      p.press('Create account');
      await p.settle(() => !!p.el().querySelector('.note.bad'));
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
      expect(p.button('Create account')!.disabled).toBe(false);
      expect(notes()).toEqual([]);
    });

    it('after a reload it looks again, and says so without taking the cursor', async () => {
      const p = await open();
      p.fill('barangay-secretary');
      await p.tick('Tawad');
      staff.next('POST', NEW, lost);
      staff.next('GET', NEW, lost);
      p.press('Create account');
      await p.says("we don't know yet if the account was made");
      const q = await reload();
      await q.says("The account wasn't made: no answer came back.");
      await q.holds('staff-name', 'MDRRMO Staff 3');
      await q.holds('staff-email', 'mdrrmo3@milagros-admin.test');
      await q.holds('staff-role', 'barangay-secretary');
      await q.settle(() => q.box('Tawad').checked);
      expect(q.el().contains(document.activeElement)).toBe(false);
      q.press('Create account');
      await q.settle(() => q.url().startsWith('/access/admin-users?person='));
      expect(staff.people[0].scope).toEqual(['Tawad']);
    });
  });

  describe('an account without its role (N5)', () => {
    it('is never called ready, and Give the role now gives it once', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, () => envelope(403, 'SELF_GRANT_FORBIDDEN'));
      p.press('Create account');
      await p.says("They have no role yet. It couldn't be given:");
      expect(p.text()).toContain('Made just now');
      expect(p.text()).not.toContain('is ready');
      expect(p.toasts().map((t) => t.text)).toEqual([expect.stringContaining('Something is still to do: it stands on this page.')]);
      expect(p.url()).toBe(PAGE);
      await p.settle(() => document.activeElement?.id === 'made-h');
      p.press('Give the role now');
      await p.says('MDRRMO Staff 3 has the role Treasury clerk now.');
      expect(p.text()).toContain('Ready: MDRRMO Staff 3.');
      expect(staff.people[0].role_key).toBe('treasury-clerk');
      expect(staff.sent('POST', ROLE)).toHaveLength(2);
    });

    it('a lost answer about the role is looked up: it is there, or it is sent once more', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, lost);
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      expect(staff.sent('POST', ROLE)).toHaveLength(2);
      expect(staff.people[0].version).toBe(2);
    });

    it('a reload in between: the account stands in the list, without a role', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, () => ({ status: 200, after: new Promise(() => undefined) }));
      p.press('Create account');
      await p.says('Giving the role…');
      const q = await reload();
      await q.says('Still to do for new accounts');
      expect(q.text()).toContain('They have no role yet.');
      // The form is free for the next person.
      await q.holds('staff-name', '');
      q.press('Give the role now');
      await q.says('MDRRMO Staff 3 has the role Treasury clerk now.');
      expect(staff.people[0].role_key).toBe('treasury-clerk');
    });

    it('a reload while their offices are being set: the list says what may be missing, and one press finishes it', async () => {
      const p = await open();
      p.fill('damage-assessor');
      staff.next('GET', /damage-office-access/, () => ({ status: 200, after: new Promise(() => undefined) }));
      p.press('Create account');
      await p.says('Setting their offices…');
      const q = await reload();
      await q.says('They have their role. Their offices and emergency contacts may still be missing.');
      q.press('Finish it now');
      await q.says('Ready: MDRRMO Staff 3.');
      expect(staff.holdings['damage'][0].office_ids).toEqual(['o1']);
      expect(staff.contacts.size).toBe(1);
      expect(notes()).toEqual([]);
      // The role itself was given once.
      expect(staff.people[0].version).toBe(2);
    });

    it('its role was deleted meanwhile: says so with the way to another role, also after it was looked up again', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, () => envelope(429, 'RATE_LIMITED'));
      p.press('Create account');
      await p.says('They have no role yet.');
      staff.roles = staff.roles.filter((r) => r.key !== 'treasury-clerk');
      await p.go('/elsewhere');
      await p.go(PAGE);
      await p.ready();
      p.press('Give the role now');
      await p.says('They have no role yet: the role Treasury clerk was deleted.');
      expect(p.link('Choose another role')).toBe('/access/admin-users?person=' + staff.people[0].person_id);
      const made = TestBed.inject(NewStaff);
      await made.refresh();
      expect(made.made()[0].todo.map((t) => t.link?.label)).toEqual(['Choose another role']);
    });

    it('someone else gave them a role meanwhile: that one stays', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, () => envelope(429, 'RATE_LIMITED'));
      p.press('Create account');
      await p.says('They have no role yet.');
      Object.assign(staff.people[0], { role: 'Barangay Secretary', role_key: 'barangay-secretary', version: 2 });
      p.press('Give the role now');
      await p.says('MDRRMO Staff 3 has the role Barangay Secretary already, so nothing was changed.');
      expect(staff.people[0].role_key).toBe('barangay-secretary');
    });
  });

  describe('what is left to do stays on the page (N7, N8, N15)', () => {
    it('barangays that could not be set, with the way to set them', async () => {
      const p = await open();
      p.fill();
      p.press('Only some barangays');
      await p.tick('Bacolod');
      staff.next('PUT', /\/grants$/, () => envelope(403, 'FORBIDDEN'));
      p.press('Create account');
      await p.says('They see the whole LGU now, not the barangays you chose.');
      expect(p.link('Choose their barangays')).toBe('/access/admin-users?person=' + staff.people[0].person_id);
      expect(p.toasts().map((t) => t.text)).toEqual([expect.stringContaining('Something is still to do: it stands on this page.')]);
      expect(p.url()).toBe(PAGE);
      // Done takes them off the list, and the empty form is back.
      p.press('Done');
      expect(p.text()).not.toContain('MDRRMO Staff 3');
      await p.holds('staff-name', '');
    });

    it('emergency contacts that could not be set', async () => {
      const p = await open();
      p.fill('damage-assessor');
      staff.next('PUT', /coordination-access/, () => envelope(429, 'RATE_LIMITED'));
      p.press('Create account');
      await p.says("Their emergency contacts couldn't be set");
      expect(p.link('Choose their emergency contacts')).toBe('/access/permissions/operational?person=' + staff.people[0].person_id);
      expect(p.text()).not.toContain('Choose their offices');
    });

    it('the evacuation center and the warehouse, for a role that needs them, until they are chosen', async () => {
      const p = await open();
      p.fill('mdrrmo-staff');
      p.press('Create account');
      await p.says('If they work at an evacuation center:');
      const id = staff.people[0].person_id;
      expect(p.link('Choose the center')).toBe(`/access/permissions/office-access?person=${id}&domain=evacuation`);
      expect(p.link('Choose the warehouse')).toBe(`/access/permissions/office-access?person=${id}&domain=relief`);
      // Their own office is there already (an MDRRMO role may bring more offices for damage reports).
      expect(staff.holdings['damage'][0].office_ids).toContain('o1');
      // The center was chosen there: it is no longer to do.
      staff.holdings['evacuation'][0].receiving_centre_ids = ['c1'];
      await p.go('/elsewhere');
      await p.go(PAGE);
      await p.settle(() => !p.text().includes('Choose the center'));
      expect(p.text()).toContain('Still to do for new accounts');
      expect(p.link('Choose the warehouse')).toBeTruthy();
    });

    it('someone who is not the Super Admin is told whom to ask, without a button that would refuse', async () => {
      const p = await open(ADMINISTRATOR);
      p.fill('mdrrmo-staff');
      p.press('Create account');
      await p.says('If they work at an evacuation center, ask the Super Admin to choose it.');
      expect(p.link('Choose the center')).toBeUndefined();
      expect(p.link('Choose their offices')).toBeUndefined();
      expect(staff.people[0].role_key).toBe('mdrrmo-staff');
    });
  });

  describe('ten accounts in a row (N11, N18)', () => {
    it('Create and add another keeps the role and the barangays, and the cursor goes to the name', async () => {
      const p = await open();
      p.fill('barangay-secretary', 'Barangay Staff 1', 'b1@milagros-admin.test');
      await p.tick('Bacolod');
      p.press('Create and add another');
      await p.says('Ready: Barangay Staff 1.');
      expect(p.url()).toBe(PAGE);
      await p.holds('staff-name', '');
      await p.holds('staff-email', '');
      expect(p.field('staff-role').value).toBe('barangay-secretary');
      expect(p.box('Bacolod').checked).toBe(true);
      await p.settle(() => document.activeElement === p.field('staff-name'));
      expect(p.toasts().at(-1)!.text).toBe("Barangay Staff 1's account is ready with the role Barangay Secretary.");
      p.type('staff-name', 'Barangay Staff 2');
      p.type('staff-email', 'b2@milagros-admin.test');
      p.press('Create and add another');
      await p.says('Ready: Barangay Staff 2, Barangay Staff 1.');
      expect(staff.people.map((x) => [x.name, x.email, x.role_key, x.scope])).toEqual([
        ['Barangay Staff 1', 'b1@milagros-admin.test', 'barangay-secretary', ['Bacolod']],
        ['Barangay Staff 2', 'b2@milagros-admin.test', 'barangay-secretary', ['Bacolod']],
      ]);
      await p.go('/elsewhere');
      expect(asked).not.toHaveBeenCalled();
    });

    it('lists each with what is left for them, and says so after the press', async () => {
      const p = await open();
      p.fill('mdrrmo-staff');
      p.press('Create and add another');
      await p.says('Made just now');
      expect(p.text()).toContain('They sign in with their email. Ask the system administrator for their first password.');
      expect(p.link('Choose the center')).toBeTruthy();
      expect(p.toasts().at(-1)!.text).toBe("MDRRMO Staff 3's account is made. What is still to do stands under the form.");
      await p.holds('staff-name', '');
    });

    it('Add another account opens the form again after one with something left', async () => {
      const p = await open();
      p.fill('mdrrmo-staff');
      p.press('Create account');
      await p.says('Choose the center');
      expect(p.el().querySelector('form')).toBeNull();
      expect(p.link('Open MDRRMO Staff 3')).toBe('/access/admin-users?person=' + staff.people[0].person_id);
      p.press('Add another account');
      await p.holds('staff-role', 'mdrrmo-staff');
      expect(p.field('staff-name').value).toBe('');
      await p.settle(() => document.activeElement === p.field('staff-name'));
    });
  });

  describe('the role knows the barangays (N12, N23)', () => {
    it('a role for the whole LGU needs no choice; a barangay role needs one, and the ticks stay for the next role', async () => {
      const p = await open();
      p.fill();
      expect(p.text()).toContain('Whole LGU');
      expect(p.el().querySelector('.ticks')).toBeNull();
      expect(p.button('Create account')!.disabled).toBe(false);
      p.choose('staff-role', 'barangay-secretary');
      expect(p.text()).toContain('Still needed: at least one barangay.');
      expect(p.button('Create account')!.disabled).toBe(true);
      await p.tick('Bacolod');
      await p.tick('Tawad');
      expect(p.text()).toContain('2 barangays');
      expect(p.text()).not.toContain('Still needed');
      p.choose('staff-role', 'barangay-treasurer');
      expect(p.box('Bacolod').checked).toBe(true);
      p.press('Create account');
      await p.settle(() => staff.sent('POST', ROLE).length > 0);
      expect(staff.sent('POST', NEW)).toEqual([expect.objectContaining({ role_title: 'Barangay Treasurer', scope: ['b1', 'b2'] })]);
      expect(staff.sent('POST', ROLE)).toEqual([{ role_key: 'barangay-treasurer', expected_version: 1, barangays: ['b1', 'b2'] }]);
    });

    it('counts many barangays, and Clear takes them all off', async () => {
      const p = await open();
      p.choose('staff-role', 'barangay-secretary');
      for (const b of ['Bacolod', 'Tawad', 'Bara', 'Bonbon']) await p.tick(b);
      expect(p.text()).toContain('4 barangays');
      p.press('Clear');
      await p.settle(() => !p.el().querySelectorAll('.ticks input:checked').length);
      expect(p.text()).toContain('Choose below');
    });

    it('a role for the whole LGU, for someone who works in some barangays only', async () => {
      const p = await open();
      p.fill();
      p.press('Only some barangays');
      expect(p.button('Create account')!.disabled).toBe(true);
      await p.tick('Tawad');
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      // The role opens the whole LGU, so the barangays are sent after it and never with it.
      expect(staff.sent('POST', ROLE)).toEqual([{ role_key: 'treasury-clerk', expected_version: 1 }]);
      expect(staff.people[0].scope).toEqual(['Tawad']);
    });
  });

  describe('leaving (N9, N13)', () => {
    it('asks only when something was typed, and says what is lost', async () => {
      const p = await open();
      await p.go('/elsewhere');
      expect(asked).not.toHaveBeenCalled();
      await p.go(PAGE);
      await p.ready();
      p.type('staff-name', 'MDRRMO Staff 3');
      asked.mockReturnValue(false);
      await p.go('/elsewhere').catch(() => undefined);
      expect(asked).toHaveBeenCalledWith("This account isn't created yet. Leave this page and discard what you entered?");
      expect(p.url()).toBe(PAGE);
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
    });

    it('while the account is being made: it goes on, nobody is pulled back, and one message says how it ended', async () => {
      const p = await open();
      p.fill('damage-assessor');
      const wait = held();
      staff.next('GET', /damage-office-access/, (answer) => ({ ...answer(), after: wait.after }));
      p.press('Create account');
      await p.says('Setting their offices…');
      await p.go('/elsewhere');
      expect(asked).toHaveBeenCalledWith('The account is still being made. Leave this page? A message tells you when it is done.');
      expect(p.toasts()).toEqual([]);
      wait.go();
      await p.settle(() => p.toasts().length > 0);
      expect(p.url()).toBe('/elsewhere');
      expect(p.toasts().map((t) => [t.text, t.action?.label])).toEqual([
        ["MDRRMO Staff 3's account is ready with the role Damage assessor.", 'Open'],
      ]);
      expect(staff.holdings['damage'][0].office_ids).toEqual(['o1']);
      expect(staff.contacts.size).toBe(1);
    });

    it('a refusal after the page was left names the person and the way back', async () => {
      const p = await open();
      p.fill();
      const wait = held();
      staff.next('POST', NEW, () => ({ ...envelope(429, 'RATE_LIMITED'), after: wait.after }));
      p.press('Create account');
      await p.says('Making the account…');
      await p.go('/elsewhere');
      wait.go();
      await p.settle(() => p.toasts().length > 0);
      expect(p.toasts()[0]).toMatchObject({ tone: 'error', action: { label: 'Open the page' } });
      expect(p.toasts()[0].text).toMatch(/^MDRRMO Staff 3: /);
    });
  });

  describe('the sign-in (N10)', () => {
    it('ends while pressing Create: what was typed is back after signing in, and nothing is left in the browser', async () => {
      const p = await open();
      p.fill('barangay-secretary');
      await p.tick('Tawad');
      staff.next('POST', NEW, () => {
        api.expireAll();
        return envelope(401, 'SESSION_REVOKED');
      });
      p.press('Create account');
      await p.settle(() => p.url() === '/sign-in');
      expect(notes()).toEqual([]);
      expect(staff.people).toEqual([]);
      await p.signIn();
      await p.go(PAGE);
      await p.says('What you typed before is back. Check it before you go on.');
      await p.holds('staff-name', 'MDRRMO Staff 3');
      await p.holds('staff-role', 'barangay-secretary');
      await p.settle(() => p.box('Tawad').checked);
      p.press('Create account');
      await p.settle(() => staff.people[0]?.role_key === 'barangay-secretary');
    });

    it('someone else signs in while the account is being made: they see nothing of it and give no role', async () => {
      const p = await open();
      p.fill();
      const wait = held();
      staff.next('POST', NEW, (answer) => ({ ...answer(), after: wait.after }));
      p.press('Create account');
      await p.says('Making the account…');
      p.access.signOut();
      await p.signIn(ADMINISTRATOR);
      await p.go('/elsewhere');
      await p.go(PAGE);
      wait.go();
      await p.ready();
      await p.settle(() => !p.text().includes('Making the account'));
      expect(p.text()).not.toContain('MDRRMO Staff 3');
      expect(p.toasts()).toEqual([]);
      expect(staff.sent('POST', ROLE)).toEqual([]);
      // Who began it finds it again.
      p.access.signOut();
      await p.signIn(undefined);
      await p.go('/elsewhere');
      await p.go(PAGE);
      await p.says('They have no role yet.');
      expect(p.text()).toContain('MDRRMO Staff 3');
    });
  });

  describe('the list of roles (N16)', () => {
    it('that could not be read says so, with Try again', async () => {
      staff.next('GET', /^\/staff\/roles$/, () => envelope(503, 'UNAVAILABLE'));
      const p = await open();
      await p.says("The list of roles couldn't be read.");
      expect(p.button('Create account')!.disabled).toBe(true);
      p.type('staff-name', 'MDRRMO Staff 3');
      p.press('Try again');
      await p.settle(() => !!p.el().querySelector('option[value=treasury-clerk]'));
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
    });

    it('is read again before sending: nothing is sent for a role that was deleted', async () => {
      const p = await open();
      p.fill();
      staff.roles = staff.roles.filter((r) => r.key !== 'treasury-clerk');
      p.press('Create account');
      await p.says('The role Treasury clerk was deleted. Choose another.');
      await p.settle(() => document.activeElement === p.field('staff-role'));
      expect(staff.sent('POST', NEW)).toEqual([]);
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
    });

    it('has the offices in order, with the roles of no office last', async () => {
      const p = await open();
      expect(Array.from(p.el().querySelectorAll('optgroup')).map((g) => g.label)).toEqual([
        'Municipal Disaster Risk Reduction and Management Office',
        'Municipal Treasury Office',
        'Other roles',
      ]);
    });

    it('has a role that was renamed meanwhile: its new name is used', async () => {
      const p = await open();
      p.fill();
      staff.roles = staff.roles.map((r) => (r.key === 'treasury-clerk' ? { ...r, title: 'Treasury staff' } : r));
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      expect(staff.sent('POST', NEW)).toEqual([expect.objectContaining({ role_title: 'Treasury staff' })]);
      expect(p.toasts()[0].text).toContain("MDRRMO Staff 3's account is ready with the role Treasury staff.");
    });

    it('is empty: a link to Roles, and Create waits', async () => {
      staff.roles = [];
      const p = await open();
      p.fill();
      expect(p.text()).toContain('There are no roles yet');
      expect(p.link('Make one in Roles')).toBe('/access/roles');
      expect(p.text()).toContain('Still needed: role.');
      expect(p.button('Create account')!.disabled).toBe(true);
    });
  });

  describe('what else can happen while making one', () => {
    it('Enter sends the form only once it is complete, and pressing twice makes one account', async () => {
      const p = await open();
      const enter = () =>
        p
          .el()
          .querySelector('form')!
          .dispatchEvent(new Event('submit', { cancelable: true }));
      p.type('staff-name', 'MDRRMO Staff 3');
      enter();
      expect(p.text()).toContain('Still needed: email and role.');
      p.fill();
      enter();
      enter();
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
      expect(staff.sent('POST', NEW)).toHaveLength(1);
    });

    it('no connection when it is pressed: nothing is sent, and the same press works when it is back', async () => {
      const p = await open();
      p.fill();
      staff.next('GET', /^\/staff\/roles$/, lost);
      p.press('Create account');
      await p.says('Nothing was sent.');
      expect(staff.sent('POST', NEW)).toEqual([]);
      p.press('Create account');
      await p.settle(() => p.url().startsWith('/access/admin-users?person='));
    });

    it('an old message goes as soon as something is changed', async () => {
      const p = await open();
      p.fill('barangay-secretary');
      await p.tick('Bacolod');
      const changes: (() => void | Promise<void>)[] = [
        () => p.tick('Tawad'),
        () => p.choose('staff-role', 'barangay-treasurer'),
        () => p.type('staff-email', 'mdrrmo4@milagros-admin.test'),
      ];
      for (const change of changes) {
        staff.next('POST', NEW, () => envelope(429, 'RATE_LIMITED'));
        p.press('Create account');
        await p.settle(() => !!p.el().querySelector('.note.bad'));
        await change();
        expect(p.el().querySelector('.note.bad')).toBeNull();
      }
    });

    it('a name and an email of two other people: both are said at once', async () => {
      staff.add('MDRRMO Staff 3', null);
      staff.add('Treasury Staff 1', 'mdrrmo3@milagros-admin.test');
      const p = await open();
      p.fill();
      await p.says('MDRRMO Staff 3 already has an account.');
      await p.says('This email already has an account: Treasury Staff 1.');
      expect(p.el().querySelectorAll('[aria-invalid=true]')).toHaveLength(2);
    });

    it('the list of barangays could not be read: says so where they are ticked, with Try again', async () => {
      staff.next('GET', /^\/staff\/access\/catalog$/, () => envelope(503, 'UNAVAILABLE'));
      const p = await open();
      p.fill('barangay-secretary');
      expect(p.text()).toContain("The list of barangays couldn't be read.");
      expect(p.button('Create account')!.disabled).toBe(true);
      p.press('Try again');
      await p.settle(() => p.el().querySelectorAll('.ticks input').length === 4);
      expect(p.field('staff-name').value).toBe('MDRRMO Staff 3');
      await p.tick('Bara');
      expect(p.button('Create account')!.disabled).toBe(false);
    });

    it('somebody changed the new account before its role arrived: it is read again, then the role is given', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, (answer) => {
        staff.people[0].version = 5;
        return answer();
      });
      p.press('Create account');
      await p.says("They have no role yet. It couldn't be given:");
      p.press('Give the role now');
      await p.says('Ready: MDRRMO Staff 3.');
      expect(staff.people[0]).toMatchObject({ role_key: 'treasury-clerk', version: 6 });
    });

    it('the new account was deleted before its role arrived: says so, and the form is there again', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', ROLE, () => envelope(404, 'NOT_FOUND'));
      p.press('Create account');
      await p.says('They have no role yet.');
      staff.people.splice(0, 1);
      p.press('Give the role now');
      await p.says("MDRRMO Staff 3's account was deleted.");
      await p.holds('staff-name', '');
      expect(p.text()).not.toContain('Made just now');
    });

    it('their page does not open on a weak line: they are ready all the same, with the link', async () => {
      const p = await open();
      p.fill();
      vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValue(new Error('Failed to fetch'));
      p.press('Create account');
      await p.says('Ready: MDRRMO Staff 3.');
      expect(p.link('Open MDRRMO Staff 3')).toBe('/access/admin-users?person=' + staff.people[0].person_id);
      expect(p.button('Add another account')).toBeDefined();
    });

    it.each(['{', '[{"name":1}]', '{"name":"MDRRMO Staff 3"}'])('a broken note in the browser is ignored: %s', async (broken) => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, lost);
      staff.next('GET', NEW, lost);
      p.press('Create account');
      await p.says("we don't know yet if the account was made");
      sessionStorage.setItem(notes()[0], broken);
      const q = await reload();
      expect(q.text()).not.toContain("we don't know yet");
      expect(q.el().querySelector('fieldset')!.disabled).toBe(false);
      expect(q.button('Create account')).toBeDefined();
    });
  });

  it('someone who can not give roles: says who does, and the next time the form is empty (N17)', async () => {
    const p = await open(GRANT_ONLY);
    expect(p.field('staff-role')).toBeNull();
    expect(p.text()).toContain('The Super Admin gives it');
    p.fill();
    expect(p.text()).toContain('Still needed: barangays.');
    p.choose('staff-scope', 'none');
    p.press('Create account');
    await p.says('They have no role yet. Ask the Super Admin to give it.');
    expect(p.button('Give the role now')).toBeUndefined();
    expect(staff.sent('POST', NEW)).toEqual([expect.objectContaining({ role_title: '', scope: [] })]);
    expect(staff.sent('POST', ROLE)).toEqual([]);
    // No list that would be refused is asked for in the background.
    expect(api.calls.some((c) => c.path === '/staff/coordination-context' || c.path === '/staff/roles')).toBe(false);
    await p.go('/elsewhere');
    await p.go(PAGE);
    await p.ready();
    await p.holds('staff-name', '');
    expect(p.text()).not.toContain("we don't know yet");
    expect(asked).not.toHaveBeenCalled();
  });

  describe('someone who may not (N26)', () => {
    it('sees one card with whom to ask', async () => {
      const p = await open(adminMe(['admin-users'], { 'Admin users': ['View'] }));
      expect(Array.from(p.el().querySelectorAll('section.card h2')).map((h) => h.textContent)).toEqual(["You can't create staff accounts"]);
      expect(p.text()).toContain('Ask the Super Admin if you need to.');
      expect(p.link('Back to Admin users')).toBe('/access/admin-users');
      expect(p.el().querySelector('form')).toBeNull();
    });

    it('seeing the portal as someone else: one button brings back the own view', async () => {
      const p = await open();
      p.type('staff-name', 'MDRRMO Staff 3');
      await p.access.viewAs('editor1');
      await p.says('Staff accounts are made under your own name.');
      expect(p.el().querySelector('form')).toBeNull();
      p.press('Back to my own view');
      await p.settle(() => !!p.el().querySelector('form'));
      expect(p.access.viewingAs()).toBe(false);
      // What was typed before is back too.
      await p.holds('staff-name', 'MDRRMO Staff 3');
    });

    it('the right is taken away meanwhile: the page says so and nothing is made', async () => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, () => envelope(403, 'NO_ACCESS'));
      p.press('Create account');
      await p.says("You can't create staff accounts");
      expect(staff.people).toEqual([]);
      expect(notes()).toEqual([]);
    });

    it('the server lets nobody give access right now: the same card, not a form that would refuse', async () => {
      staff.grant = false;
      const p = await open();
      expect(p.text()).toContain("You can't create staff accounts");
      expect(p.el().querySelector('form')).toBeNull();
    });
  });

  it('a browser that keeps nothing makes the account all the same (N28)', async () => {
    const p = await open();
    p.fill();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    p.press('Create account');
    await p.settle(() => p.url().startsWith('/access/admin-users?person='));
    expect(staff.people[0].role_key).toBe('treasury-clerk');
  });

  it('shows what the role gives beside the form, and before a role is chosen what to do (N22)', async () => {
    const p = await open();
    const gives = () => p.el().querySelector('.gives')!.textContent!.replace(/\s+/g, ' ');
    expect(gives()).toContain('Choose a role to see what this person can open.');
    p.choose('staff-role', 'mdrrmo-staff');
    expect(gives()).toContain('Sakuna');
    expect(p.text()).toContain('Municipal Disaster Risk Reduction and Management Office, for the whole LGU.');
    // One page heading, no words of the system.
    expect(p.el().querySelectorAll('h1')).toHaveLength(1);
    expect(p.text()).not.toMatch(/outcome|roster|lookup|submission|unresolved/i);
    // The same place again without a role.
    p.choose('staff-role', '');
    expect(gives()).toContain('Choose a role to see what this person can open.');
    // The star is not read aloud, and both boxes stop at what the server takes.
    expect(Array.from(p.el().querySelectorAll('.req-mark')).every((x) => x.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect([p.field('staff-name').maxLength, p.field('staff-email').maxLength]).toEqual([120, 320]);
  });

  it('shows what the role gives also when the names of offices could not be read', async () => {
    staff.next('GET', /coordination-context/, () => envelope(503, 'UNAVAILABLE'));
    const p = await open();
    p.choose('staff-role', 'mdrrmo-staff');
    expect(p.el().querySelector('.gives')!.textContent).toContain('Sakuna');
    expect(p.text()).not.toContain("couldn't be read");
  });

  it.each([[undefined], [{ account: 'staff' }]])(
    'a used email, and the staff list could not be read again: says only what is sure (N3, %j)',
    async (details) => {
      const p = await open();
      p.fill();
      staff.next('POST', NEW, () => envelope(409, 'DUPLICATE', 'taken', { details }));
      staff.next('GET', NEW, lost);
      p.press('Create account');
      await p.says('This email already has an account. Look for it in Admin users, or use another email.');
      expect(p.text()).not.toContain("a resident's");
    },
  );
});
