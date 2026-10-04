import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeResidents } from '../../../testing/fake-residents';
import { until } from '../../../testing/until';

const NICANOR = '78712fa9-7646-478f-bec3-31e610f9b5ab';
const PERLITA = 'a824a0ef-f27e-446e-a23b-d8eaea101021';
const NICANOR_VER = '95872a11-756a-4b8e-912c-4f37fae60766';
const HOUSEHOLD = 'db0b3091-5f76-43f2-85d3-d1d530561f22';

describe('residents from the server (API mode, A2)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let db: ReturnType<typeof fakeResidents>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const buttons = () => Array.from(body.querySelectorAll<HTMLElement>('main button, main a.btn')).map((b) => b.textContent!.trim());
    const click = (label: string | RegExp) => {
      const b = Array.from(body.querySelectorAll<HTMLElement>('button, a.btn')).find((x) => (typeof label === 'string' ? x.textContent!.trim() === label : label.test(x.textContent!.trim())));
      if (!b) throw new Error('No button ' + label + ' in: ' + buttons().join(' | '));
      b.click();
      harness.detectChanges();
    };
    return { access, harness, router, body, settle, text, buttons, click };
  }
  const calls = (path: string) => api.calls.filter((c) => c.path === path);
  const query = (path: string) => new URLSearchParams(calls(path).pop()?.search ?? '');

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    db = fakeResidents(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('lists the registry from the server with a Live data label, and sends search, status and the barangay filter', async () => {
    const { access, settle, text, body, click } = await open('sa', '/residents/resident-registry');
    await settle(() => text().includes('Nicanor Sarmiento'));
    expect(text()).toContain('Live data');
    expect(text()).not.toContain('Sample data');
    expect(text()).toContain('3 residents');
    expect(query('/staff/residents').get('limit')).toBe('20');
    click('Verified');
    await settle(() => query('/staff/residents').get('status') === 'Verified' && !text().includes('Nicanor'));
    expect(body.querySelectorAll('tbody tr')).toHaveLength(1);
    click('All');
    const input = body.querySelector<HTMLInputElement>('app-live-resident-registry input[type=search]')!;
    input.value = 'nican';
    input.dispatchEvent(new Event('input'));
    await settle(() => query('/staff/residents').get('q') === 'nican');
    await settle(() => body.querySelectorAll('tbody tr').length === 1);
    access.scopeFilter.set('Matanglad');
    await settle(() => query('/staff/residents').get('barangay') === 'Matanglad');
    await settle(() => text().includes('No resident matches these filters.'));
  });

  it('shows loading, then an error with Try again, then the rows', async () => {
    let fail = true;
    api.on((c) => (fail && c.path.startsWith('/staff/residents') ? envelope(500, 'INTERNAL', 'Boom') : undefined), true);
    const { settle, text, click } = await open('sa', '/residents/resident-registry');
    await settle(() => !!document.querySelector('app-list-state [role=alert]'));
    expect(text()).toContain('Try again');
    fail = false;
    click('Try again');
    await settle(() => text().includes('Perlita Quiambao'));
  });

  it('shows a scoped person only their barangays: an empty list says so', async () => {
    const { settle, text } = await open('mswdo2', '/residents/resident-registry');
    await settle(() => text().includes('No residents are registered in your barangays yet.'));
  });

  it('corrects details with only the changed field and the version, and the change stays after a reload', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + NICANOR);
    await settle(() => text().includes('Correct details'));
    click('Correct details');
    const occ = body.querySelector<HTMLInputElement>('input[name=occupation]')!;
    occ.value = 'Boat captain';
    occ.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save corrections');
    await settle(() => text().includes('Saved. Changed: occupation.'));
    const patch = calls('/staff/residents/' + NICANOR).find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ occupation: 'Boat captain', expected_version: 1 });
    expect(db.details[NICANOR].occupation).toBe('Boat captain');
    await harness.navigateByUrl('/residents/resident-registry');
    await harness.navigateByUrl('/residents/resident/' + NICANOR);
    await settle(() => text().includes('Boat captain'));
  });

  it('reloads the latest details when someone else saved first', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + NICANOR);
    await settle(() => text().includes('Correct details'));
    click('Correct details');
    db.details[NICANOR].version = 7; // another staff member saved meanwhile
    db.details[NICANOR].mobile = '09999999999';
    const occ = body.querySelector<HTMLInputElement>('input[name=occupation]')!;
    occ.value = 'Farmer';
    occ.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save corrections');
    await settle(() => !!body.querySelector('form [role=alert]'));
    expect(text()).toContain('The form now has their changes, with yours kept.');
    expect(body.querySelector<HTMLInputElement>('input[type=tel]')!.value).toBe('09999999999');
    expect(body.querySelector<HTMLInputElement>('input[name=occupation]')!.value).toBe('Farmer');
    // Saving again goes through with the new version.
    click('Save corrections');
    await settle(() => text().includes('Saved. Changed: occupation.'));
    expect(db.details[NICANOR].version).toBe(8);
  });

  it('hides actions from someone with View only', async () => {
    const { settle, text, buttons } = await open('viewer', '/residents/resident/' + PERLITA);
    await settle(() => text().includes('MM-RES-2024-9002'));
    expect(buttons()).not.toContain('Correct details');
    expect(buttons()).not.toContain('Revoke verification');
    expect(buttons()).not.toContain('Move to another barangay');
    expect(text()).toContain('Your access does not include changing their record.');
  });

  it('lists the verification queue with open ones first and sends the status', async () => {
    const { settle, text, click } = await open('sa', '/residents/verification-queue');
    await settle(() => text().includes('Nicanor Sarmiento'));
    expect(query('/staff/verification-queue').get('status')).toBe('open');
    click('Approved');
    await settle(() => query('/staff/verification-queue').get('status') === 'Approved' && !text().includes('Nicanor'));
  });

  it('waits for the ID photo and selfie: no ID or face checks and no Approve, but Reject stays', async () => {
    const { settle, text, body, click } = await open('sa', '/residents/verification/' + NICANOR_VER);
    await settle(() => text().includes('Approve'));
    expect(text()).toContain('Waiting for the ID photo and selfie. You can reject and ask the resident to upload them.');
    const approve = Array.from(body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Approve')!;
    for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('label.tick input[type=checkbox]'))) box.click();
    expect(approve.disabled).toBe(true);
    const disabledSteps = Array.from(body.querySelectorAll<HTMLFieldSetElement>('fieldset')).filter((f) => f.disabled).map((f) => f.querySelector('legend')!.textContent!.trim());
    expect(disabledSteps).toEqual(['Valid ID', 'Face check']);
    click('Reject…');
    expect(body.querySelector('[aria-label="Reject this verification"]')).not.toBeNull();
  });

  it('approves only with every check ticked, and the decision stays after a reload', async () => {
    Object.assign(db.queue.find((q) => q.id === NICANOR_VER)!, { id_scan_file_id: 'f-id', selfie_file_id: 'f-selfie' });
    const { settle, text, body, click, harness } = await open('sa', '/residents/verification/' + NICANOR_VER);
    await settle(() => text().includes('Approve'));
    const approve = () => Array.from(body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Approve')!;
    expect(approve().disabled).toBe(true);
    for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('label.tick input[type=checkbox]'))) box.click();
    harness.detectChanges();
    expect(approve().disabled).toBe(false);
    click('Approve');
    await settle(() => db.queue.find((q) => q.id === NICANOR_VER)!.status === 'Approved');
    const post = calls('/staff/verification/' + NICANOR_VER + '/decision')[0];
    expect(post.body).toEqual({ decision: 'approve', checks: { details: true, id_photo: true, id_matches: true, face: true, residency: true, no_duplicate: true } });
    await harness.navigateByUrl('/residents/verification-queue');
    await harness.navigateByUrl('/residents/verification/' + NICANOR_VER);
    await settle(() => text().includes('Approved'));
    expect(Array.from(body.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Approve')).toBe(false);
  });

  it('rejects with a reason from the server’s list and what to fix', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/verification/' + NICANOR_VER);
    await settle(() => text().includes('Reject…'));
    click('Reject…');
    // The checks are set aside while rejecting, and the final button is the danger style.
    expect(body.querySelectorAll('label.tick input[type=checkbox]')).toHaveLength(0);
    expect(Array.from(body.querySelectorAll('button')).find((b) => /^Reject and tell/.test(b.textContent!.trim()))!.classList).toContain('danger');
    const select = body.querySelector<HTMLSelectElement>('[aria-label="Reject this verification"] select')!;
    select.value = 'Valid ID photo is unclear or cropped.';
    select.dispatchEvent(new Event('change'));
    harness.detectChanges();
    click(/^Reject and tell/);
    await settle(() => db.queue.find((q) => q.id === NICANOR_VER)!.status === 'Rejected');
    const post = calls('/staff/verification/' + NICANOR_VER + '/decision')[0].body as Record<string, string>;
    expect(post['decision']).toBe('reject');
    expect(post['reason']).toBe('Valid ID photo is unclear or cropped.');
    expect(post['fixes']).toMatch(/^Retake a sharp front photo/);
  });

  it('lists households read-only and opens one with its members', async () => {
    const { settle, text, click, body } = await open('sa', '/residents/households');
    await settle(() => text().includes('Quiambao household'));
    expect(query('/staff/households').get('limit')).toBe('200');
    click('Open');
    await settle(() => text().includes('Open the head of household, Perlita Quiambao'));
    // The head comes first, so the rows add up to "3 people"; the age comes from the head's record.
    await settle(() => body.querySelectorAll('tbody tr').length === 3 && text().includes('Age'));
    const first = Array.from(body.querySelectorAll('tbody tr')[0].querySelectorAll('td')).map((td) => td.textContent!.trim());
    expect(first.slice(0, 4)).toEqual(['Perlita Quiambao', 'Head', '25', 'Student']);
    expect(calls('/staff/households/' + HOUSEHOLD)).toHaveLength(1);
  });

  it('settles a duplicate pair with its version, then reopens it with a reason', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/duplicate-accounts');
    await settle(() => text().includes('DUP-0001'));
    click('Same person: keep the verified account');
    const dialog = body.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('MM-RES-2024-9002-DUP (Perlita Quiambao) will be blocked');
    expect(dialog.textContent).toContain('This can be reopened from Settled.');
    expect(document.activeElement!.textContent!.trim()).toBe('Cancel');
    click('Yes, same person');
    await settle(() => db.duplicates[0].status === 'settled');
    expect(calls('/staff/duplicates/1265e250-65a2-4677-bbc6-bf875ef0708e/resolve')[0].body).toEqual({ decision: 'same', merge_requests: false, expected_version: 1 });
    await settle(() => !text().includes('Saving…'));
    click('Settled');
    await settle(() => text().includes('Reopen this pair'));
    click('Reopen this pair');
    const why = body.querySelector<HTMLTextAreaElement>('textarea')!;
    why.value = 'Wrong pair, checked again';
    why.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Reopen the pair');
    await settle(() => db.duplicates[0].status === 'open');
    expect(calls('/staff/duplicates/1265e250-65a2-4677-bbc6-bf875ef0708e/reopen')[0].body).toEqual({ reason: 'Wrong pair, checked again' });
  });

  it('shows the viewer duplicates without the decision buttons', async () => {
    const { settle, text, buttons } = await open('viewer', '/residents/duplicate-accounts');
    await settle(() => text().includes('DUP-0001'));
    expect(buttons()).not.toContain('Same person: keep the verified account');
    expect(buttons()).not.toContain('Different people');
  });

  it('blocks a person from a live page they were not given', async () => {
    const { router } = await open('mswdo2', '/residents/verification-queue');
    expect(router.url).toBe('/no-access');
  });

  it('tags the second sign-up of an open pair as a possible duplicate in the registry', async () => {
    const { settle, body } = await open('sa', '/residents/resident-registry');
    await settle(() => body.querySelectorAll('.dup').length === 1);
    const row = body.querySelector('.dup')!.closest('tr')!;
    expect(row.textContent).toContain('MM-RES-2024-9002-DUP');
  });

  it('writes dates one way, never as ISO dates', async () => {
    const r = await open('sa', '/residents/resident/' + NICANOR);
    await r.settle(() => r.text().includes('8 Jun 1990'));
    expect(r.text()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    await r.harness.navigateByUrl('/residents/duplicate-accounts');
    await r.settle(() => r.text().includes('DUP-0001'));
    expect(r.text()).toContain('Birth date');
    expect(r.text()).not.toContain('Birthday');
    expect(r.text()).toContain('4 Feb 2001');
    expect(r.text()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('hides the read-only details while the correction form is open', async () => {
    const { settle, text, click, body } = await open('sa', '/residents/resident/' + NICANOR);
    await settle(() => text().includes('Correct details'));
    expect(body.querySelector('#d-h')).not.toBeNull();
    click('Correct details');
    expect(body.querySelector('#d-h')).toBeNull();
    expect(text()).toContain('The current details are in the form above.');
    click('Cancel');
    expect(body.querySelector('#d-h')).not.toBeNull();
  });
});
