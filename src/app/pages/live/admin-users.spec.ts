import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';
import { contactsFrom, roleDifference, sectionsFrom, undidTheOneBefore } from './admin-users';

describe('A5 admin users (API mode)', () => {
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
  async function open() {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/access/admin-users');
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const click = (label: string, sel = 'button') => {
      const b = Array.from(body.querySelectorAll<HTMLElement>(sel)).find((x) => x.textContent!.trim() === label);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    const confirm = () =>
      click(
        body.querySelector('[role=alertdialog] .btn.danger, [role=alertdialog] .btn.primary')!.textContent!.trim(),
        '[role=alertdialog] button',
      );
    return { harness, body, settle, text, click, confirm };
  }
  const calls = (path: string, method: string) => api.calls.filter((c) => c.path === path && c.method === method);

  it('locks the Super Admin, gives a role and changes barangays with expected_version', async () => {
    const { harness, body, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('Super Admin', 'td button');
    expect(text()).toContain("The Super Admin's access cannot be changed here.");
    click('MSWDO Staff 2', 'td button');
    expect(text()).toContain('Brgy. Tawad, Bacolod');
    // Redesign A: one row per thing they can do, each with what they have now and one Change.
    expect(body.querySelector('a[href="/access/permissions/office-access?person=mswdo2"]')?.getAttribute('aria-label')).toBe(
      'Change the offices of MSWDO Staff 2 for this person only',
    );
    click('Change', 'button[aria-label="Change the role of MSWDO Staff 2"]');
    await settle(() => body.querySelectorAll('[role=alertdialog] option').length > 1);
    const sel = body.querySelector<HTMLSelectElement>('[role=alertdialog] select')!;
    sel.value = 'desk-clerk';
    sel.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('now has the role Desk clerk.'));
    expect(calls('/staff/users/u-m2/apply-role', 'POST')[0].body).toEqual({ role_key: 'desk-clerk', expected_version: 1 });
    click('Change', 'button[aria-label="Change the barangays of MSWDO Staff 2"]');
    const lgu = Array.from(body.querySelectorAll<HTMLInputElement>('[role=alertdialog] input[type=radio]'))[0];
    lgu.checked = true;
    lgu.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('Barangays saved.'));
    expect(calls('/staff/users/u-m2/grants', 'PUT')[0].body).toEqual({
      scope: 'lgu',
      tabs: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View'] } } },
      expected_version: 2,
    });
    expect(text()).toContain('Whole LGU');
  });

  it('Flow 4: after giving a role, Put back gives back the old role with exactly the access they had', async () => {
    const { body, harness, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    expect(body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]')).toBeNull();
    click('Change', 'button[aria-label="Change the role of MSWDO Staff 2"]');
    await settle(() => body.querySelectorAll('[role=alertdialog] option').length > 1);
    // The roles are grouped by office, so a role is found under its office.
    expect(body.querySelectorAll('[role=alertdialog] optgroup').length).toBeGreaterThan(0);
    const sel = body.querySelector<HTMLSelectElement>('[role=alertdialog] select')!;
    sel.value = 'desk-clerk';
    sel.dispatchEvent(new Event('change'));
    harness.detectChanges();
    confirm();
    await settle(() => text().includes('now has the role Desk clerk.'));
    await settle(() => !!body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]'));
    expect(text()).toContain('Was MSWDO staff before you changed it.');
    body.querySelector<HTMLButtonElement>('button[aria-label="Put back the old role of MSWDO Staff 2"]')!.click();
    harness.detectChanges();
    await settle(() => text().includes('MSWDO Staff 2 has the role MSWDO staff again, with the same access as before.'));
    expect(calls('/staff/users/u-m2/apply-role', 'POST').at(-1)!.body).toEqual({ role_key: 'mswdo-staff', expected_version: 2 });
    expect(body.querySelector('button[aria-label="Put back the old role of MSWDO Staff 2"]')).toBeNull();
  });

  it('turns an account off only after the red confirm; a conflict shows the yellow warning with Updated', async () => {
    const { body, settle, text, click, confirm } = await open();
    await settle(() => text().includes('MSWDO Staff 2'));
    click('MSWDO Staff 2', 'td button');
    click('Turn the account off');
    expect(body.querySelector('[role=alertdialog] .btn.danger')).not.toBeNull();
    expect(calls('/staff/users/u-m2', 'PATCH').length).toBe(0);
    fa.users[1].scope = ['Tawad'];
    fa.users[1].version = 5;
    confirm();
    await settle(() => !!body.querySelector('.note.warn'));
    expect(text()).toContain('Someone else changed MSWDO Staff 2');
    expect(text()).toContain('Brgy. Tawad');
    expect(body.querySelectorAll('.pill.tone-gold').length).toBeGreaterThan(0);
    click('Turn the account off');
    confirm();
    await settle(() => text().includes('turned off and signed out'));
    expect(calls('/staff/users/u-m2', 'PATCH').at(-1)!.body).toEqual({ disabled: true, expected_version: 5 });
  });

  it('counts a role change as a Put back only when it undoes the change just before it', () => {
    const gave = { at: '2026-12-15T09:23:00Z', before: { roleKey: 'content-editor' }, after: { roleKey: 'mdrrmo-staff' } };
    const back = { at: '2026-12-15T09:30:00Z', before: { roleKey: 'mdrrmo-staff' }, after: { roleKey: 'content-editor' } };
    expect(undidTheOneBefore(back, gave)).toBe(true);
    // Two days later the role is given again: a new change, which Put back may undo.
    const again = { at: '2026-12-17T02:38:00Z', before: { roleKey: 'content-editor' }, after: { roleKey: 'mdrrmo-staff' } };
    expect(undidTheOneBefore(again, back)).toBe(false);
    expect(undidTheOneBefore(again, undefined)).toBe(false);
    expect(undidTheOneBefore({ ...back, at: undefined }, gave)).toBe(false);
  });

  it("says where a person's sections come from: the role alone, or changed on their page", () => {
    const role = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } } };
    expect(sectionsFrom(role, role)).toBe('Comes with the role.');
    const more = {
      sakuna: { subs: ['hotlines', 'coordination-directory'], items: { Hotlines: ['View'], 'Coordination directory': ['View'] } },
    };
    expect(sectionsFrom(more, role)).toBe('Their role, plus extra access given here.');
    expect(sectionsFrom({}, role)).toBe('Their role, with some access taken away here.');
    expect(sectionsFrom(more, undefined)).toBe('Set by their role, and any changes made here.');
  });

  it('lists how a person differs from their role, by section (owner, 18 Dec 2026)', () => {
    const role = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } }, payments: { subs: ['p'], items: { P: ['View'] } } };
    const label = (t: string) => ({ sakuna: 'Sakuna', payments: 'Payments', balita: 'Balita & Events' })[t] ?? t;
    expect(roleDifference(structuredClone(role), role, label)).toEqual({ extra: [], missing: [], inside: [] });
    const have = { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View', 'Edit'] } }, balita: { subs: ['b'], items: { B: ['View'] } } };
    expect(roleDifference(have, role, label)).toEqual({ extra: ['Balita & Events'], missing: ['Payments'], inside: ['Sakuna'] });
  });

  it('says whether emergency-contact access comes from the role or was given on their page', () => {
    const view = ['View'];
    const edit = ['View', 'Edit coordination contacts'];
    expect(contactsFrom(view, view)).toBe('Their role lets them see contacts only (view only).');
    expect(contactsFrom(view, [])).toBe('Given here: they can see contacts only (view only).');
    expect(contactsFrom(edit, view)).toBe('Changed here: they can see contacts and add and change contacts.');
    expect(contactsFrom([], view)).toBe('Taken away here: they can’t open emergency contacts.');
    expect(contactsFrom([], [])).toBe('Their role doesn’t open emergency contacts.');
  });
});
