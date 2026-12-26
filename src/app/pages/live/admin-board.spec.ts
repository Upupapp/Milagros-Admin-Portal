import type { ContentItem } from '../../core/content-api';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { A5_AREAS } from './admin-areas';

describe('A5 admin lists from the server (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const all = (sel = 'button') => Array.from(body.querySelectorAll<HTMLElement>(sel));
    const click = (label: string, sel?: string) => {
      const b = all(sel).find((x) => x.textContent!.trim() === label);
      if (!b)
        throw new Error(
          'No button ' +
            label +
            ' in: ' +
            all('main button')
              .map((x) => x.textContent!.trim())
              .join(' | '),
        );
      b.click();
      harness.detectChanges();
    };
    const type = (label: string, v: string) => {
      const el = all('label')
        .find((l) => l.textContent!.includes(label))
        ?.querySelector<HTMLInputElement>('input, textarea, select');
      if (!el) throw new Error('No field ' + label);
      el.value = v;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
      harness.detectChanges();
    };
    return { body, settle, text, click, type };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('says Help & FAQ is what residents read in the app (owner, 18 Dec 2026)', async () => {
    const { body, settle, text } = await open('sa', '/support/help-and-faq');
    await settle(() => text().includes('How do I verify my account?'));
    const banner = body.querySelector('main .banner')!;
    expect(banner.querySelector('p')?.textContent?.trim()).toBe('Questions residents read in the app, under Help & Support.');
    const pills = [...banner.querySelectorAll('.pill')].map((p) => p.textContent?.trim());
    expect(pills[0]).toBe('In the app');
    expect(pills).not.toContain('Live data');
  });

  it('narrows Help & FAQ in the portal: search and Draft tab, questions first, the answer line (owner, 18 Dec 2026)', async () => {
    // The server's staff list ignores q and status (as the fake does), so the portal narrows the loaded questions.
    const { body, settle, text, type } = await open('sa', '/support/help-and-faq');
    await settle(() => text().includes('How do I verify my account?') && text().includes('Can I pay with GCash?'));
    const loads = calls('/staff/faq').length;
    const rows = () => [...body.querySelectorAll('main tbody tr')].map((tr) => tr.querySelector('td .link')!.textContent!.trim());
    const count = () => body.querySelector('main .tcount')!.textContent!.replace(/\s+/g, ' ').trim();
    const marks = () => [...body.querySelectorAll('main tbody mark')].map((m) => m.textContent);

    type('Search Help & FAQ', 'barangay');
    await settle(() => rows().length === 1);
    expect(rows()).toEqual(['How do I verify my account?']);
    expect(body.querySelector('main tbody .hitline')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'Answer: Visit your barangay hall with a valid ID.',
    );
    expect(marks()).toEqual(['barangay']);
    expect(count()).toBe('1 of 2 questions');

    type('Search Help & FAQ', 'gcash');
    await settle(() => rows()[0] === 'Can I pay with GCash?');
    expect(body.querySelector('main tbody .hitline')).toBeNull();
    expect(marks()).toEqual(['GCash']);

    type('Search Help & FAQ', 'id'); // a word's start only: "ID", never "valid" or "provide"
    await settle(() => marks()[0] === 'ID');
    expect(rows()).toEqual(['How do I verify my account?']);
    expect(marks()).toEqual(['ID']);

    type('Search Help & FAQ', 'zzzz');
    await settle(() => text().includes('Nothing matches these filters.'));
    expect(count()).toBe('0 of 2 questions');

    type('Search Help & FAQ', '');
    await settle(() => rows().length === 2);
    expect(count()).toBe('2 questions');

    [...body.querySelectorAll<HTMLButtonElement>('main button.filter')].find((b) => b.textContent!.trim().startsWith('Draft'))!.click();
    await settle(() => rows().length === 1);
    expect(rows()).toEqual(['Can I pay with GCash?']);
    expect(calls('/staff/faq').length).toBe(loads); // no extra server reads for the search or the tab
  });

  it('edits a FAQ answer with expected_version and no re-read first (v1.1.5)', async () => {
    const { settle, text, click, type } = await open('sa', '/support/help-and-faq');
    await settle(() => text().includes('How do I verify my account?'));
    click('How do I verify my account?');
    click('Edit');
    type('Answer', 'Visit your barangay hall with one valid ID and a selfie.');
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    const order = api.calls.map((c) => c.method + ' ' + c.path);
    expect(order.slice(0, order.indexOf('PATCH /staff/faq/q1')).filter((x) => x === 'GET /staff/faq').length).toBe(1); // only the page load: no re-read before writing
    const sent = calls('/staff/faq/q1', 'PATCH')[0].body as Record<string, unknown>;
    expect(sent['answer']).toBe('Visit your barangay hall with one valid ID and a selfie.');
    expect(sent['expected_version']).toBe(1);
  });

  it('stops with the yellow warning when someone else changed the FAQ entry first', async () => {
    const { body, settle, text, click, type } = await open('sa', '/support/help-and-faq');
    await settle(() => text().includes('How do I verify my account?'));
    click('How do I verify my account?');
    click('Edit');
    fa.touch('faq', 'q1', { answer: 'Changed by someone else.' });
    type('Question', 'How do I get verified?');
    click('Save changes');
    await settle(() => !!body.querySelector('.note.warn'));
    expect(calls('/staff/faq/q1', 'PATCH').length).toBe(1); // 409 VERSION_CONFLICT, then reloaded from the list
    expect(text()).toContain('Updated');
  });

  it('edits a notification template by its key (PATCH /notification-templates/:key)', async () => {
    const { settle, text, click, type } = await open('sa', '/notifications/templates');
    await settle(() => text().includes('Request released'));
    click('Request released');
    click('Edit');
    type('Title', 'Ready for pickup: {title}');
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/notification-templates/request.released', 'PATCH')[0].body).toMatchObject({
      title: 'Ready for pickup: {title}',
      expected_version: 1,
    });
    expect(fa.db['templates'][0]['title']).toBe('Ready for pickup: {title}');
  });

  it('edits an office with expected_version; a 409 reloads it with the single GET and tags the change (v1.1.5)', async () => {
    const { body, settle, text, click, type } = await open('sa', '/directory/offices-and-heads');
    await settle(() => text().includes("Mayor's Office"));
    click("Mayor's Office");
    click('Edit');
    fa.touch('offices', 'o1', { phone: '0917 111 2222' });
    type('Head title', 'Local Chief Executive');
    const lists = calls('/staff/directory/offices').length;
    const at = api.calls.length;
    const ones = calls('/staff/directory/offices/o1', 'GET').length;
    click('Save changes');
    await settle(() => !!body.querySelector('.note.warn'));
    expect(calls('/staff/directory/offices/o1', 'PATCH')[0].body).toMatchObject({
      head_title: 'Local Chief Executive',
      expected_version: 1,
    });
    expect(calls('/staff/directory/offices/o1', 'GET').length).toBe(ones + 1); // reloaded with the single GET
    const order = api.calls.slice(at).map((c) => c.method + ' ' + c.path);
    expect(order[0]).toBe('PATCH /staff/directory/offices/o1'); // straight to the write: no re-read first
    expect(calls('/staff/directory/offices').length).toBe(lists + 1); // the table refreshes after the conflict
    expect(text()).toContain('0917 111 2222');
    expect(text()).toContain('Updated');
  });

  it("locks the Head of the Mayor's and Vice Mayor's offices, which the app takes from Elected officials (desk-X01)", async () => {
    fa.db['offices'][0]['key'] = 'mayors-office';
    fa.db['offices'].push({ ...fa.db['offices'][0], id: 'o2', key: 'treasurer', name: 'Treasury Office' });
    const { body, settle, text, click } = await open('sa', '/directory/offices-and-heads');
    await settle(() => text().includes('Treasury Office'));
    const head = () => [...body.querySelectorAll('label')].find((l) => l.textContent!.trim().startsWith('Head'))!;
    click("Mayor's Office");
    click('Edit');
    expect(head().querySelector('input')!.disabled).toBe(true);
    expect(head().textContent!.replace(/\s+/g, ' ')).toContain('Change the name in Elected officials.');
    expect(head().querySelector('a')!.getAttribute('href')).toBe('/directory/elected-officials');
    const locked = [...body.querySelectorAll('label')].filter((l) => l.querySelector<HTMLInputElement>('input')?.disabled);
    expect(
      locked.map((l) =>
        l
          .textContent!.trim()
          .split(/\s{2,}|Change/)[0]
          .trim(),
      ),
    ).toEqual(['Subtitle', 'Head', 'Head title']);
    click('Cancel');
    click('Treasury Office');
    click('Edit');
    expect(head().querySelector('input')!.disabled).toBe(false);
    expect(head().textContent).not.toContain('Elected officials');
  });

  it('tells a person who may only look so, in place of "Nothing to do" (S29)', async () => {
    const { settle, text, click } = await open('viewer', '/notifications/templates');
    await settle(() => text().includes('Request released'));
    click('Request released');
    expect(text()).toContain('You can look only. Ask the Super Admin if you need to change this.');
    expect(text()).not.toContain('Nothing to do on this');
  });

  it('shows no link to Data retention to someone who can’t open it (S22)', async () => {
    const only = { ...STAFF_ME.viewer, sidebar: STAFF_ME.viewer.sidebar.filter((t) => t.key === 'support') };
    api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: only } : undefined), true);
    Object.assign(fa.db['privacy'][0], {
      type: 'delete',
      status: 'Released',
      erasure: { erased: {}, kept: [{ record: 'payments', label: 'Payments', count: 2, reason: 'retention period not set yet' }] },
    });
    const { body, settle, text, click } = await open('viewer', '/support/privacy-requests');
    await settle(() => text().includes('DP-2026-0001'));
    click('DP-2026-0001');
    expect(text()).toContain('Kept, and why');
    expect(body.querySelector('main a[href*="data-retention"]')).toBeNull();
  });

  it('marks a privacy request verified with a note, then shows it after the reload', async () => {
    const { body, settle, text, click, type } = await open('sa', '/support/privacy-requests');
    await settle(() => text().includes('DP-2026-0001'));
    click('DP-2026-0001');
    click('Identity checked');
    type('How the identity was checked', 'PhilSys ID shown at the counter.');
    body.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.primary, [role=alertdialog] .btn.solid')!.click();
    await settle(() => text().includes('Marked as verified.'));
    expect(calls('/staff/privacy-requests/pr1/verify', 'POST')[0].body).toMatchObject({ note: 'PhilSys ID shown at the counter.' });
    expect(fa.db['privacy'][0].status).toBe('Under Verification');
  });

  it('says what a refused office field is beside Save, asks for no key, and has no empty Status column (DIR-01, 07, 08, 09)', async () => {
    const { body, settle, text, click, type } = await open('sa', '/directory/offices-and-heads');
    await settle(() => text().includes("Mayor's Office"));
    expect([...body.querySelectorAll('main th')].map((h) => h.textContent!.trim())).not.toContain('Status');
    api.on(
      (c) =>
        c.path === '/staff/directory/offices' && c.method === 'POST'
          ? envelope(400, 'VALIDATION_FAILED', 'x', { details: [{ path: '/phone', message: 'digits, spaces, +, - or ()' }] })
          : undefined,
      true,
    );
    click('New office');
    type('Office name', 'TEST Office of Samples');
    type('Phone', 'abc phone');
    click('Save');
    await settle(() => !!body.querySelector('.side .notice.bad'));
    expect(body.querySelector('.side .notice.bad')!.textContent!.trim()).toBe('Phone: digits, spaces, +, - or ().');
    expect(calls('/staff/directory/offices', 'POST')[0].body).not.toHaveProperty('key');
    const hours = A5_AREAS['halls'].facts.find((f) => f.label === 'Hours')!;
    expect(hours.value({ id: 'h', hours_note: null })).toBe('Not yet available');
  });

  it('FAQ: a section comes from the list or is added, a repeated question is stopped, and every tab has its count (IMP-02, 03)', async () => {
    const { body, settle, text, click, type } = await open('sa', '/support/help-and-faq');
    await settle(() => text().includes('Can I pay with GCash?'));
    expect(text()).toContain('Published · 1');
    expect(text()).toContain('Draft · 1');
    click('New question');
    const options = [...body.querySelectorAll('.side select')[0].querySelectorAll('option')].map((o) => o.textContent!.trim());
    expect(options).toEqual(['Choose a section', 'Accounts', 'Payments', 'Add a new section']);
    const save = () => [...body.querySelectorAll<HTMLButtonElement>('.side button')].find((b) => b.textContent!.trim() === 'Save')!;
    type('Section', '+new');
    type('New section', 'accounts');
    expect(text()).toContain('New section: this section is already in the list. Choose it there.');
    type('New section', 'Directory');
    type('Question', 'can I pay with gcash?');
    type('Answer', 'A synthetic answer.');
    expect(text()).toContain('Question: this question is already here. Edit that one instead.');
    expect(save().disabled).toBe(true);
    type('Question', 'Where is the office?');
    click('Save');
    await settle(() => text().includes('The question was added.'));
    expect(calls('/staff/faq', 'POST')[0].body).toMatchObject({ section: 'Directory', question: 'Where is the office?' });
  });

  it('privacy requests: notes in the history, Decline before the identity check, a dialog per kind, and what a deletion kept (SUP-06, 07, 08, IMP-06, desk-X04)', async () => {
    const base = fa.db['privacy'][0];
    Object.assign(base, {
      history: [{ status: 'Under Verification', by: 'Staff', at: '2026-10-02T00:00:00Z', note: 'Checked at the counter' }],
    });
    fa.db['privacy'].push(
      { ...base, id: 'pr2', ref: 'DP-2026-0002', type: 'delete', status: 'Under Verification' },
      {
        ...base,
        id: 'pr3',
        ref: 'DP-2026-0003',
        type: 'delete',
        status: 'Released',
        erasure: {
          erased: { notifications: 3 },
          kept: [
            { record: 'payments', label: 'Payments', count: 2, reason: 'Kept until 1 Jan 2030 under the retention rule' },
            { record: 'relief_accountability', label: 'relief_accountability', count: 1, reason: 'require an approved retention policy' },
          ],
        },
      },
    );
    const { body, settle, text, click } = await open('sa', '/support/privacy-requests');
    await settle(() => text().includes('DP-2026-0003'));
    expect(text()).toContain('Pending Review · 1');
    click('DP-2026-0001');
    expect(text()).toContain('Under Verification: Checked at the counter');
    expect(text()).not.toContain('Kept, and why');
    click('Decline');
    expect(body.querySelector('[role=alertdialog]')).toBeTruthy();
    click('Cancel', '[role=alertdialog] button');
    click('DP-2026-0002');
    click('Complete');
    expect(body.querySelector('[role=alertdialog]')!.textContent).toContain('no longer sign in and gets no alert, so tell them before');
    click('Cancel', '[role=alertdialog] button');
    click('DP-2026-0003');
    expect(text()).toContain('Notifications: 3');
    expect(text()).toContain('Payments (2): Kept until 1 Jan 2030 under the retention rule');
    expect(text()).toContain('Relief records (1): Kept: the LGU has no deletion rule for it yet');
    // What the server keeps without naming it, until it does (26 Dec 2026).
    const unnamed = 'Family, household and problem reports, if any: kept, because the LGU has no deletion rule for them yet';
    expect(text()).toContain(unnamed);
    const kept = A5_AREAS['privacy'].facts.find((f) => f.label === 'Kept, and why')!;
    const lines = (record: string) => kept.value({ id: 'e', erasure: { kept: [{ record, reason: 'What the family asked for' }] } });
    expect(lines('relief_accountability')).toContain(unnamed);
    expect(lines('family_records')).not.toContain(unnamed);
    // Where that is decided, for who may open it (S22).
    expect(body.querySelector('.side a[href="/settings/data-retention"]')!.textContent).toContain('How long records are kept');
    const complete = A5_AREAS['privacy'].actions.find((a) => a.verb === 'complete')!;
    const say = complete.confirm as (x: ContentItem) => string;
    expect(say({ id: 'a', type: 'access' })).toContain('prepares a copy');
    expect(say({ id: 'a', type: 'access' })).not.toContain('closed');
    expect(say({ id: 'a', type: 'delete' })).toContain('The family, the household and the problem reports stay too.');
  });
});

describe('A5 roles (API mode)', () => {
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
  async function open(url: string, as = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(as + '@milagros-admin.test', 'demo');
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
    const type = (label: string, v: string) => {
      const el = Array.from(body.querySelectorAll('label'))
        .find((l) => l.textContent!.includes(label))!
        .querySelector<HTMLInputElement>('input, textarea')!;
      el.value = v;
      el.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    /** Board 27 B: a role is chosen from the two-line list by its name (the row also shows office · level and holders). */
    const pick = (name: string) => {
      const row = Array.from(body.querySelectorAll<HTMLElement>('button.mrow')).find(
        (r) => r.querySelector('.mname')!.textContent!.trim() === name,
      );
      if (!row) throw new Error('No role row ' + name);
      row.click();
      harness.detectChanges();
    };
    return { body, settle, text, click, type, pick };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);

  /** A role from the list by its name; it then takes the whole page, its name in the top and its parts as tabs (26 Dec 2026). */
  const rowNames = (body: HTMLElement) => Array.from(body.querySelectorAll('app-roles-list tbody .t')).map((n) => n.textContent!.trim());
  const pickRole = (body: HTMLElement, name: string) => {
    const a = Array.from(body.querySelectorAll<HTMLAnchorElement>('app-roles-list a.rowpick')).find((x) => x.textContent!.trim() === name);
    if (!a) throw new Error('No role row ' + name);
    a.click();
  };
  const openRole = (body: HTMLElement) => body.querySelector('h1')?.textContent!.trim();

  it('New role: five steps, then the role is made with what it gives (option B, Offices from option A)', async () => {
    const { body, settle, text } = await open('/access/roles/new');
    await settle(() => !!body.querySelector('input[name=role-title]'));
    const next = () => Array.from(body.querySelectorAll<HTMLAnchorElement>('.pager a')).find((a) => a.textContent!.startsWith('Next'))!;
    // Without a title, Next stays on Details and says what is missing.
    next().click();
    await settle(() => text().includes('Still needed: a title, in Details.'));
    expect(body.querySelector('.steps [aria-current=step]')!.textContent).toContain('Details');
    const title = body.querySelector<HTMLInputElement>('input[name=role-title]')!;
    title.value = 'Records clerk';
    title.dispatchEvent(new Event('input'));
    await settle(() => !text().includes('Still needed'));
    next().click();
    await settle(() => body.querySelector('.steps [aria-current=step]')!.textContent!.includes('What this role can do'));
    next().click();
    // Option A (owner, 19 Dec 2026): Offices comes next; a role with no Sakuna section needs none.
    await settle(() => body.querySelector('.steps [aria-current=step]')!.textContent!.includes('Offices'));
    expect(text()).toContain('This role opens no Sakuna page yet, so its people see no office');
    next().click();
    await settle(() => body.querySelector('.steps [aria-current=step]')!.textContent!.includes('Emergency contacts'));
    expect(text()).toContain('What they can do with emergency contacts');
    next().click();
    await settle(() => body.querySelector('.steps [aria-current=step]')!.textContent!.includes('Review'));
    expect(text()).toContain('Records clerk');
    Array.from(body.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Create role')!
      .click();
    await settle(() => calls('/staff/roles', 'POST').length === 1);
    expect(calls('/staff/roles', 'POST')[0].body).toMatchObject({
      title: 'Records clerk',
      level: 'Staff',
      scope: 'lgu',
      grant: {},
      contacts: null,
      offices: null,
    });
  });

  it('New role: Next stays on Offices until "Offices I choose" has an office (owner, 19 Dec 2026)', async () => {
    fa.db['roles'].push({
      key: 'damage-staff',
      title: 'Sample damage staff',
      office: 'MSWDO',
      group: 'Sample',
      level: 'Staff',
      basis: 'Sample basis',
      listed: true,
      scope: 'lgu',
      note: null,
      grant: { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } },
      holders: [],
      version: 1,
      built_in: false,
      customized_at: null,
    } as unknown as ContentItem);
    const { body, settle, text } = await open('/access/roles/new');
    // A role that is nearly right comes first (R16, 26 Dec 2026): it fills everything but the title.
    await settle(() => !!body.querySelector('select[name=role-from] option[value="damage-staff"]'));
    const from = body.querySelector<HTMLSelectElement>('select[name=role-from]')!;
    from.value = 'damage-staff';
    from.dispatchEvent(new Event('change'));
    await settle(() => text().includes('Everything but the title is filled in from Sample damage staff.'));
    const next = () => Array.from(body.querySelectorAll<HTMLAnchorElement>('.pager a')).find((a) => a.textContent!.startsWith('Next'))!;
    const step = () => body.querySelector('.steps [aria-current=step]')!.textContent!;
    const title = body.querySelector<HTMLInputElement>('input[name=role-title]')!;
    title.value = 'Records clerk';
    title.dispatchEvent(new Event('input'));
    await settle(() => !text().includes('Still needed'));
    next().click();
    await settle(() => step().includes('What this role can do'));
    next().click();
    await settle(() => step().includes('Offices') && !!body.querySelector('app-role-offices select'));
    const sel = body.querySelector<HTMLSelectElement>('app-role-offices select')!;
    sel.value = 'list';
    sel.dispatchEvent(new Event('change'));
    await settle(() => text().includes('Still needed: at least one office, in Offices.'));
    next().click();
    await settle(() => text().includes('Still needed: at least one office, in Offices.'));
    expect(step()).toContain('Offices');
    sel.value = 'all';
    sel.dispatchEvent(new Event('change'));
    await settle(() => !text().includes('Still needed'));
    next().click();
    await settle(() => step().includes('Emergency contacts'));
  });

  it('Roles: one list with quick choices and a search; a role takes the whole page, with five tabs and one Save', async () => {
    fa.db['roles'].push({
      key: 'mho',
      title: 'Municipal Health Officer',
      office: 'Municipal Health Office',
      group: 'Health',
      level: 'Head',
      basis: 'Sample basis',
      listed: true,
      scope: 'lgu',
      note: null,
      grant: {},
      holders: [],
      version: 1,
      built_in: true,
      customized_at: null,
    } as unknown as ContentItem);
    const { body, settle, text } = await open('/access/roles');
    await settle(() => rowNames(body).length === 3);
    // The ones in use first, then by name; no role is open beside the list.
    expect(rowNames(body)).toEqual(['MSWDO staff', 'Desk clerk', 'Municipal Health Officer']);
    expect(openRole(body)).toBe('Roles');
    expect(body.querySelector('[role=tablist]')).toBeNull();
    const quick = (l: string) =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('.views button')).find((b) => b.textContent!.trim().startsWith(l))!;
    quick('Held by nobody').click();
    await settle(() => rowNames(body).length === 2);
    expect(quick('Held by nobody').getAttribute('aria-pressed')).toBe('true');
    quick('All').click();
    await settle(() => rowNames(body).length === 3);
    const search = (v: string) => {
      const box = body.querySelector<HTMLInputElement>('app-roles-list input[type=search]')!;
      box.value = v;
      box.dispatchEvent(new Event('input'));
    };
    search('health office');
    await settle(() => rowNames(body).join() === 'Municipal Health Officer');
    search('no such role');
    await settle(() => text().includes('No roles match.'));
    search('');
    await settle(() => rowNames(body).length === 3);

    pickRole(body, 'MSWDO staff');
    await settle(() => openRole(body) === 'MSWDO staff');
    expect(Array.from(body.querySelectorAll('[role=tab]')).map((t) => t.textContent!.trim().replace(/\s*\d+$/, ''))).toEqual([
      'Details',
      'What this role can do',
      'Offices',
      'Emergency contacts',
      'People',
    ]);
    // Offices shows on every role (owner, 19 Dec 2026); this one opens no Sakuna page, so it says so and leads to what it can do.
    const tabNamed = (l: string) =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('[role=tab]')).find((t) => t.textContent!.trim().startsWith(l))!;
    tabNamed('Offices').click();
    await settle(() => text().includes('This role opens no Sakuna page yet'));
    Array.from(body.querySelectorAll<HTMLButtonElement>('app-role-offices button'))
      .find((b) => b.textContent!.trim() === 'Open What this role can do')!
      .click();
    await settle(() => tabNamed('What this role can do').getAttribute('aria-selected') === 'true');
    tabNamed('Details').click();
    await settle(() => !!body.querySelector('input[name=role-group]'));
    // Owner, 19 Dec 2026: every role can be deleted, built-in ones too, and one people hold (they move to another first).
    expect(body.querySelector('.del button')!.textContent!.trim()).toBe('Delete this role');
    // A change shows the Save bar; Save sends only what changed, with expected_version.
    const group = body.querySelector<HTMLInputElement>('input[name=role-group]')!;
    group.value = 'Welfare';
    group.dispatchEvent(new Event('input'));
    await settle(() => !!body.querySelector('.bar'));
    expect(body.querySelector('.bar')!.textContent).toContain('Not saved: Details.');
    Array.from(body.querySelectorAll<HTMLButtonElement>('.bar button'))
      .find((b) => b.textContent!.trim() === 'Save role')!
      .click();
    await settle(() => calls('/staff/roles/mswdo-staff', 'PATCH').length === 1);
    expect(calls('/staff/roles/mswdo-staff', 'PATCH')[0].body).toMatchObject({ group: 'Welfare', expected_version: 1 });
    expect(calls('/staff/roles/mswdo-staff', 'PATCH')[0].body).not.toHaveProperty('grant');
    await settle(() => !body.querySelector('.bar'));
  });

  it('Offices (option A, owner 19 Dec 2026): whose records its people see, per Sakuna section the role opens', async () => {
    fa.db['roles'].push({
      key: 'mdrrmo-staff',
      title: 'MDRRMO staff',
      office: 'Municipal Disaster Risk Reduction Management Office',
      group: 'Disaster risk reduction',
      level: 'Staff',
      basis: 'Sample basis',
      listed: true,
      scope: 'lgu',
      note: null,
      grant: {
        sakuna: {
          subs: ['command-and-response', 'damage-and-needs'],
          items: { 'Command & response': ['View'], 'Damage & needs': ['View'] },
        },
      },
      holders: [],
      version: 1,
      built_in: true,
      customized_at: null,
    } as unknown as ContentItem);
    const { body, settle, text } = await open('/access/roles?id=mdrrmo-staff&tab=offices');
    await settle(() => !!body.querySelector('app-role-offices select'));
    // Only the sections the role opens, each starting as the role's own office.
    const selects = () => Array.from(body.querySelectorAll<HTMLSelectElement>('app-role-offices select'));
    expect(Array.from(body.querySelectorAll('app-role-offices .lbl')).map((l) => l.textContent!.trim())).toEqual([
      'Incident reports',
      'Damage & needs',
    ]);
    expect(selects().map((x) => x.value)).toEqual(['own', 'own']);
    expect(text()).toContain('Its own office is Municipal Disaster Risk Reduction Management Office.');
    // "Offices I choose" needs at least one office before Save.
    selects()[1].value = 'list';
    selects()[1].dispatchEvent(new Event('change'));
    await settle(() => text().includes('Choose at least one office.'));
    expect(body.querySelector('.bar')!.textContent).toContain('Choose at least one office under Offices.');
    selects()[1].value = 'all';
    selects()[1].dispatchEvent(new Event('change'));
    await settle(() => !text().includes('Choose at least one office.'));
    expect(body.querySelector('.bar')!.textContent).toContain('Not saved: Offices.');
    Array.from(body.querySelectorAll<HTMLButtonElement>('.bar button'))
      .find((b) => b.textContent!.trim() === 'Save role')!
      .click();
    await settle(() => calls('/staff/roles/mdrrmo-staff', 'PATCH').length === 1);
    expect(calls('/staff/roles/mdrrmo-staff', 'PATCH')[0].body).toEqual({
      offices: { command: { mode: 'own', office_ids: [] }, damage: { mode: 'all', office_ids: [] } },
      expected_version: 1,
    });
    await settle(() => !body.querySelector('.bar'));
  });

  /** An office only the Office assignments lists name (the Coordination directory is not readable here). */
  const OFFICE = { id: 'o-mswdo', name: 'Municipal Social Welfare and Development Office' };
  /**
   * The Municipal Administrator of the live test (19 Dec 2026), signed in as editor1: every Access control page with full
   * rights, and no Sakuna › Coordination directory, so `GET /staff/coordination-context` would be refused.
   */
  function asAdministrator() {
    const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
    const subs = ['admin-users', 'roles', 'permissions', 'audit-log'];
    const items = { 'Admin users': ['View'], Roles: ['View'], Permissions: ['View', 'Grant', 'Revoke'], 'Audit log': ['View'] };
    const me = {
      ...STAFF_ME.editor1,
      person: { ...STAFF_ME.editor1.person, name: 'Synthetic Administrator', superAdmin: false, tabs: { access: { subs, items } } },
      sidebar: [{ ...entry, subs: entry.subs.filter((x) => subs.includes(x.slug)) }],
    };
    api.on((c) => {
      if (c.path === '/staff/coordination-context') return envelope(403, 'NO_ACCESS');
      if (c.method !== 'GET') return undefined;
      if (c.path === '/staff/me') return { status: 200, body: me };
      // The fake guards its lists by editor1's own sample access; this administrator may read Roles.
      if (c.path === '/staff/roles') return { status: 200, body: { items: fa.db['roles'], next_cursor: null } };
      if (/^\/staff\/(command|alert|damage|report)-office-access$/.test(c.path))
        return { status: 200, body: { items: [], offices: [OFFICE], next_cursor: null } };
      if (c.path === '/barangays') return { status: 200, body: { items: [{ id: 'b-tawad', name: 'Tawad' }] } };
      return undefined;
    }, true);
  }
  const chip = (body: HTMLElement, name: string) =>
    Array.from(body.querySelectorAll<HTMLLabelElement>('app-role-contacts .chips label')).find((l) => l.textContent!.trim() === name);

  it("Roles as the Municipal Administrator: a role's contact offices are named without the Coordination directory (live test, 19 Dec 2026)", async () => {
    fa.db['roles'].push({
      key: 'welfare-desk',
      title: 'Welfare desk',
      office: OFFICE.name,
      group: 'Welfare',
      level: 'Staff',
      basis: 'Sample basis',
      listed: true,
      scope: 'lgu',
      note: null,
      grant: { sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } },
      contacts: { lgu: false, office_ids: [OFFICE.id], barangay_ids: [] },
      holders: [],
      version: 1,
      built_in: false,
      customized_at: null,
    } as unknown as ContentItem);
    asAdministrator();
    const { body, settle, text } = await open('/access/roles?id=welfare-desk', 'editor1');
    await settle(() => text().includes(OFFICE.name + ', every barangay.'));
    Array.from(body.querySelectorAll<HTMLButtonElement>('[role=tab]'))
      .find((t) => t.textContent!.trim().startsWith('Emergency contacts'))!
      .click();
    await settle(() => !!chip(body, OFFICE.name) && !!chip(body, 'Tawad'));
    expect(chip(body, OFFICE.name)!.querySelector('input')!.checked).toBe(true);
    expect(text()).not.toContain("couldn't be read");
    expect(calls('/staff/coordination-context').length).toBe(0);
  });

  it('New role as the Municipal Administrator: the contacts step and the review name offices without the Coordination directory', async () => {
    asAdministrator();
    const { body, settle, text } = await open('/access/roles/new', 'editor1');
    await settle(() => !!body.querySelector('input[name=role-title]'));
    const next = () => Array.from(body.querySelectorAll<HTMLAnchorElement>('.pager a')).find((a) => a.textContent!.startsWith('Next'))!;
    const step = () => body.querySelector('.steps [aria-current=step]')!.textContent!;
    const title = body.querySelector<HTMLInputElement>('input[name=role-title]')!;
    title.value = 'Welfare clerk';
    title.dispatchEvent(new Event('input'));
    await settle(() => !text().includes('Still needed'));
    next().click();
    await settle(() => step().includes('What this role can do'));
    next().click();
    await settle(() => step().includes('Offices'));
    next().click();
    await settle(() => step().includes('Emergency contacts') && !!body.querySelector('app-role-contacts .acts input'));
    body.querySelector<HTMLInputElement>('app-role-contacts .acts input')!.click();
    // The role's own office, all contacts, or the ticked offices and barangays.
    await settle(() => body.querySelectorAll('app-role-contacts input[name=rc-all]').length === 3);
    body.querySelectorAll<HTMLInputElement>('app-role-contacts input[name=rc-all]')[2].click();
    await settle(() => !!chip(body, OFFICE.name));
    chip(body, OFFICE.name)!.querySelector('input')!.click();
    await settle(() => !text().includes('Tick at least one office.'));
    next().click();
    await settle(() => step().includes('Review') && text().includes(OFFICE.name + ', every barangay.'));
    expect(calls('/staff/coordination-context').length).toBe(0);
  });

  it('deletes a role made here after the red confirm, and says so above the list', async () => {
    const { body, settle, text } = await open('/access/roles?id=desk-clerk');
    await settle(() => !!body.querySelector('.del button'));
    body.querySelector<HTMLButtonElement>('.del button')!.click();
    await settle(() => !!body.querySelector('[role=alertdialog]'));
    expect(calls('/staff/roles/desk-clerk', 'DELETE').length).toBe(0);
    body.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger')!.click();
    await settle(() => calls('/staff/roles/desk-clerk', 'DELETE').length === 1);
    expect(new URLSearchParams(calls('/staff/roles/desk-clerk', 'DELETE')[0].search).get('expected_version')).toBe('1');
    await settle(() => text().includes('The role Desk clerk is deleted') && rowNames(body).join() === 'MSWDO staff');
  });

  it("someone else's change shows at once with what was typed on top, and Discard leaves theirs", async () => {
    const { body, settle, text } = await open('/access/roles?id=mswdo-staff');
    await settle(() => openRole(body) === 'MSWDO staff' && !!body.querySelector('input[name=role-group]'));
    fa.touch('roles', 'mswdo-staff', { office: 'Municipal Social Welfare' });
    const group = () => body.querySelector<HTMLInputElement>('input[name=role-group]')!;
    const theirs = group().value;
    group().value = 'Welfare';
    group().dispatchEvent(new Event('input'));
    await settle(() => !!body.querySelector('.bar'));
    const press = (label: string) =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('.bar button'))
        .find((b) => b.textContent!.trim() === label)!
        .click();
    press('Save role');
    await settle(() => text().includes('Someone else changed this role'));
    expect(body.querySelector<HTMLSelectElement>('select[name=role-office]')!.value).toBe('Municipal Social Welfare');
    expect(group().value).toBe('Welfare');
    press('Discard');
    await settle(() => !body.querySelector('.bar'));
    expect(group().value).toBe(theirs);
    expect(body.querySelector<HTMLSelectElement>('select[name=role-office]')!.value).toBe('Municipal Social Welfare');
  });
});
