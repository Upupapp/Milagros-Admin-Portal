import type { ContentItem } from '../../core/content-api';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';
import { holderWords, setRoleHolderNames } from './admin-areas';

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

  it('sets a retention rule with PUT /settings/retention/:record', async () => {
    const { settle, text, click, type } = await open('sa', '/settings/data-retention');
    await settle(() => text().includes('Audit log'));
    click('Audit log');
    click('Edit');
    type('Keep for', '3650');
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/settings/retention/audit_log', 'PUT')[0].body).toMatchObject({
      keep_days: 3650,
      action: 'archive',
      expected_version: 0,
    }); // 0 = never set (v1.1.5)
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

  it('shows barangays read-only, without the reference-data note (FE-16)', async () => {
    const { body, settle, text } = await open('sa', '/settings/barangays');
    await settle(() => text().includes('Tawad'));
    expect(text()).not.toContain('fixed reference data');
    expect(Array.from(body.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Edit')).toBe(false);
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
  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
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

  it('adds a role, edits it with expected_version, and deletes it after the red confirm', async () => {
    const { body, settle, text, click, type, pick } = await open('/access/roles');
    await settle(() => text().includes('MSWDO staff'));
    click('New role');
    type('Title', 'Records clerk');
    click('Save');
    await settle(() => text().includes('The role was added.'));
    expect(calls('/staff/roles', 'POST')[0].body).toMatchObject({ title: 'Records clerk', level: 'Staff', scope: 'lgu', grant: {} });
    pick('Desk clerk');
    click('Edit');
    type('Office', 'Front desk');
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/roles/desk-clerk', 'PATCH')[0].body).toMatchObject({ office: 'Front desk', expected_version: 1 });
    click('Delete');
    expect(calls('/staff/roles/desk-clerk', 'DELETE').length).toBe(0);
    body.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger')!.click();
    await settle(() => text().includes('The role was deleted.'));
    expect(new URLSearchParams(calls('/staff/roles/desk-clerk', 'DELETE')[0].search).get('expected_version')).toBe('2');
  });

  it('board 27 B: a two-line list with search and a level filter, and the chosen role large on the right', async () => {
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
    const { body, settle, text, click, pick } = await open('/access/roles');
    await settle(() => text().includes('Municipal Health Officer'));
    const names = () => Array.from(body.querySelectorAll('button.mrow .mname')).map((n) => n.textContent!.trim());
    const big = () => body.querySelector<HTMLElement>('.side.big')!;
    expect(names()).toEqual(['MSWDO staff', 'Desk clerk', 'Municipal Health Officer']);
    // Two lines: the role, then office · level; the holders count at the end; no status dot or pill on a row.
    const first = body.querySelector<HTMLElement>('button.mrow')!;
    expect(first.querySelector('.msub')!.textContent!.trim()).toBe('MSWDO · Staff');
    expect(first.querySelector('.mcount')!.getAttribute('aria-label')).toBe('1 holder');
    expect(body.querySelectorAll('button.mrow .pill').length).toBe(0);
    // The first role is open on the right, chosen in the list.
    expect(big().querySelector('h2')!.textContent!.trim()).toBe('MSWDO staff');
    expect(first.getAttribute('aria-pressed')).toBe('true');
    // Owner, 18 Dec 2026: Roles is one page; what a role can do (with emergency contacts too) is on the role, with Change.
    expect(body.querySelector('app-access-tabs nav')).toBeNull();
    expect(text()).toContain('With emergency contacts');
    expect(text()).toContain('What this role can do');
    // The level filter.
    click('Head', '.seg button');
    expect(names()).toEqual(['Municipal Health Officer']);
    expect(
      Array.from(body.querySelectorAll('.seg button'))
        .find((b) => b.textContent!.trim() === 'Head')!
        .getAttribute('aria-pressed'),
    ).toBe('true');
    click('Elected', '.seg button');
    expect(names()).toEqual([]);
    expect(text()).toContain('Nothing matches these filters.');
    click('All', '.seg button');
    expect(names().length).toBe(3);
    // Search: by the role or by its office.
    const search = body.querySelector<HTMLInputElement>('.msearch input')!;
    expect(search.placeholder).toBe('Search roles or offices');
    search.value = 'health office';
    search.dispatchEvent(new Event('change'));
    await settle(() => names().length === 1);
    expect(names()).toEqual(['Municipal Health Officer']);
    search.value = 'mswdo';
    search.dispatchEvent(new Event('change'));
    await settle(() => names().length === 1 && names()[0] === 'MSWDO staff');
    search.value = '';
    search.dispatchEvent(new Event('change'));
    await settle(() => names().length === 3);
    // Choosing a role shows it large: its chips, its facts in boxes, its access, Edit and Delete at the top.
    pick('Desk clerk');
    expect(big().querySelector('h2')!.textContent!.trim()).toBe('Desk clerk');
    expect(Array.from(big().querySelectorAll('.dtop .chips .pill')).map((c) => c.textContent!.trim())).toEqual([
      'Added here',
      'Staff',
      'Whole LGU',
    ]);
    const boxes = Object.fromEntries(
      Array.from(big().querySelectorAll('.boxes > div')).map((d) => [
        d.querySelector('dt')!.textContent!.trim(),
        d.querySelector('dd')!.textContent!.trim(),
      ]),
    );
    expect(boxes).toMatchObject({ Office: 'Not recorded', Group: 'Custom', 'Held by': 'Nobody yet', Note: 'Not recorded' });
    expect(big().querySelector('.tags')!.textContent).toContain('Nothing yet. Press Change to choose what this role can do.');
    expect(Array.from(big().querySelectorAll('.dact button')).map((b) => b.textContent!.trim())).toEqual(['Edit', 'Delete']);
    // Flow 4: no technical foot line; the chips already say Built-in or Added here.
    expect(big().textContent).not.toContain('Delete shows only');
    pick('MSWDO staff');
    expect(big().querySelector('.tags')!.textContent).toContain('Tulong');
    expect(Array.from(big().querySelectorAll('.dact button')).map((b) => b.textContent!.trim())).toEqual(['Edit']);
  });

  it('has no Delete on built-in roles, and a conflict reloads from the list with Updated tags', async () => {
    const { body, settle, text, click, type, pick } = await open('/access/roles');
    await settle(() => text().includes('MSWDO staff'));
    pick('MSWDO staff');
    expect(Array.from(body.querySelectorAll('aside button, .side button')).some((b) => b.textContent!.trim() === 'Delete')).toBe(false);
    click('Edit');
    fa.touch('roles', 'mswdo-staff', { office: 'Municipal Social Welfare' });
    type('Group', 'Welfare');
    click('Save changes');
    await settle(() => !!body.querySelector('.note.warn'));
    expect(text()).toContain('Updated');
    expect(text()).toContain('Municipal Social Welfare');
  });
});

describe('Roles: who holds a role, in words', () => {
  afterEach(() => setRoleHolderNames([]));
  it('names the holders it knows and counts the rest, never showing a record ID', () => {
    setRoleHolderNames([['p-ce', 'Content Editor 1']]);
    expect(holderWords([])).toBe('Nobody yet');
    expect(holderWords(['p-ce'])).toBe('Content Editor 1');
    expect(holderWords(['p-ce', 'synthetic-staging-admin-20261113'])).toBe('Content Editor 1 and 1 other staff member');
    expect(holderWords(['x-1', 'x-2'])).toBe('2 staff members');
  });
});
