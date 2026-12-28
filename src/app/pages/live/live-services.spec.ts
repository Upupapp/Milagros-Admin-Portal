import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeResidents } from '../../../testing/fake-residents';
import { fakeServices } from '../../../testing/fake-services';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';

/** Rejected & appeals: choose what the Show dropdown on the tabs row shows. */
function showAppeals(body: HTMLElement, value: string) {
  const pick = body.querySelector<HTMLSelectElement>('select[aria-label="Show"]')!;
  pick.value = value;
  pick.dispatchEvent(new Event('change'));
}

describe('services from the server (API mode, A3)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let svc: ReturnType<typeof fakeServices>;
  let res: ReturnType<typeof fakeResidents>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const all = (sel = 'button, a.btn') => Array.from(body.querySelectorAll<HTMLElement>(sel));
    const buttons = () => all('main button, main a.btn').map((b) => b.textContent!.trim());
    const find = (label: string | RegExp, sel = 'button, a.btn') =>
      all(sel).find((x) => (typeof label === 'string' ? x.textContent!.trim() === label : label.test(x.textContent!.trim())));
    const click = (label: string | RegExp, sel?: string) => {
      const b = find(label, sel);
      if (!b) throw new Error('No button ' + label + ' in: ' + buttons().join(' | '));
      b.click();
      harness.detectChanges();
    };
    const type = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null, v: string) => {
      if (!el) throw new Error('No field');
      el.value = v;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
      harness.detectChanges();
    };
    const field = (label: string) =>
      all('label')
        .find((l) => l.textContent!.includes(label))
        ?.querySelector<HTMLInputElement>('input, textarea, select') ?? null;
    return { access, harness, router, body, settle, text, buttons, find, click, type, field };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);
  const query = (path: string) => new URLSearchParams(calls(path).pop()?.search ?? '');
  /** What is put into a box from now on, by the person typing (`type`) or by the page itself. */
  const putInto = (box: HTMLInputElement) => {
    const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    const put: string[] = [];
    Object.defineProperty(box, 'value', {
      configurable: true,
      get: () => value.get!.call(box),
      set: (v: string) => {
        put.push(v);
        value.set!.call(box, v);
      },
    });
    return put;
  };

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    res = fakeResidents(api);
    svc = fakeServices(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('lists the request queue with the status filter, Claimed by me and the barangay filter sent to the server', async () => {
    const { access, settle, text, click } = await open('sa', '/dokyu/request-queue');
    await settle(() => text().includes('DOK-2026-0001'));
    expect(text()).not.toMatch(/(Live|Sample) data/);
    expect(query('/staff/requests').get('kind')).toBe('dokyu');
    expect(query('/staff/requests').get('status')).toBe('open');
    expect(text()).not.toContain('DOK-2026-0003'); // rejected is not open
    expect(text()).not.toContain('TUL-2026-0001'); // tulong lives in Applications
    click(/^Rejected\d*$/); // FE-18: the pill carries its count
    await settle(() => query('/staff/requests').get('status') === 'Rejected' && text().includes('DOK-2026-0003'));
    click('Claimed by me');
    await settle(() => query('/staff/requests').get('mine') === 'true');
    access.scopeFilter.set('Tawad');
    await settle(() => query('/staff/requests').get('barangay') === 'Tawad');
  });

  it('shows an error with Try again on the queue, then the rows', async () => {
    let fail = true;
    api.on((c) => (fail && c.path === '/staff/requests' ? envelope(500, 'INTERNAL', 'Boom') : undefined), true);
    const { settle, text, click } = await open('sa', '/dokyu/request-queue');
    await settle(() => !!document.querySelector('app-list-state [role=alert]'));
    fail = false;
    click('Try again');
    await settle(() => text().includes('DOK-2026-0001'));
  });

  it('leads on to the right section when a link names the wrong one, with the rest of the address', async () => {
    const { settle, text, router } = await open('sa', '/requests/dokyu/tul-1?panel=chat');
    await settle(() => text().includes('TUL-2026-0001') && router.url === '/requests/tulong/tul-1?panel=chat');
    expect(text()).not.toContain('Your current access does not include this request');
  });

  it('renders the server steps, claims, and hides Approve from someone without the Approve action, saying who takes it', async () => {
    const { settle, text, find, click } = await open('tawad1', '/requests/dokyu/req-tawad');
    await settle(() => text().includes('DOK-2026-0002'));
    expect(text()).toContain('Nobody is working on this yet.');
    click('Claim it');
    await settle(() => text().includes('You are working on this.'));
    expect(find('Stop working on this')).toBeTruthy();
    expect(calls('/staff/requests/req-tawad/claim', 'POST').length).toBe(1);
    expect(find('Approve')).toBeFalsy();
    expect(find('Reject')).toBeFalsy();
    expect(text()).toMatch(/Approving and rejecting is done by an approver at the [^.]+\./);
    expect((find('Flag a requirement') as HTMLButtonElement).disabled).toBe(false);
    expect(text()).not.toContain('your access does not include');
  });

  it('sends the version with a move, and reloads with a clear message when someone else changed the request', async () => {
    const { body, settle, text, click } = await open('sa', '/requests/dokyu/req-sub');
    await settle(() => text().includes('DOK-2026-0001'));
    click('Start verification');
    svc.touch('req-sub', 'Submitted'); // someone else moves it meanwhile (version 1 -> 2)
    click('Start verification', 'app-confirm-dialog button');
    await settle(() => text().includes('Someone else changed this request while you had it open.'));
    // v1.1.5: 409 VERSION_CONFLICT shows the yellow warning (not red) with what changed tagged Updated.
    expect(body.querySelector('.note.warn')!.textContent).toContain('Someone else changed this request');
    expect(body.querySelector('.note.bad')).toBeNull();
    expect(calls('/staff/requests/req-sub/transition', 'POST')[0].body).toEqual({ to: 'Under Verification', version: 1 });
    await settle(() => calls('/staff/requests/req-sub').length >= 2);
    click('Start verification');
    click('Start verification', 'app-confirm-dialog button');
    await settle(() => text().includes('Under Verification. The resident sees it in the app.'));
    expect(calls('/staff/requests/req-sub/transition', 'POST')[1].body).toEqual({ to: 'Under Verification', version: 2 });
    expect(text()).toContain('Under Verification');
  });

  it('shows an Onsite app request as unpaid and records it at the counter; a 403 CASHIER_ROLE_REQUIRED hides the action (v1.1.5)', async () => {
    const r = svc.db.requests.find((x) => x.id === 'req-tawad')!;
    r.payment = { ...r.payment, method: 'Onsite', reference: 'DOK-2026-0002' };
    const { settle, text, click, find, field, type } = await open('sa', '/requests/dokyu/req-tawad');
    await settle(() => text().includes('DOK-2026-0002'));
    click('Payment');
    expect(text()).toContain('Not yet paid · to be paid at the counter (DOK-2026-0002)');
    expect(text()).toContain('Record it once the resident has paid in cash');
    api.on(
      (c) => (c.path === '/staff/requests/req-tawad/payment' ? envelope(403, 'CASHIER_ROLE_REQUIRED', 'Cashier only') : undefined),
      true,
    );
    type(field('Official Receipt no.'), '0012345');
    click(/^Record ₱50\.00$/);
    await settle(() => text().includes("Only the Municipal Treasurer's Office records payments."));
    expect(find(/^Record ₱50\.00$/)).toBeFalsy();
  });

  it('blocks Approve until requirements are ticked, records the payment, and releases with an ID check', async () => {
    const { settle, text, find, click, body, field, type } = await open('sa', '/requests/dokyu/req-tawad');
    await settle(() => text().includes('DOK-2026-0002'));
    expect((find('Approve') as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain('Tick every mandatory requirement as received first.');
    click(/^Requirements/);
    for (const label of ['One (1) valid government-issued ID', 'Proof of residency']) {
      const box = Array.from(body.querySelectorAll<HTMLInputElement>('.req input[type=checkbox]')).find((b) =>
        b.closest('.req')!.textContent!.includes(label),
      )!;
      box.click();
      await settle(
        () =>
          calls('/staff/requests/req-tawad/requirements', 'POST').some((c) => (c.body as { requirement: string }).requirement === label) &&
          !box.disabled,
      );
    }
    await settle(() => !(find('Approve') as HTMLButtonElement).disabled);
    click('Approve');
    expect(document.querySelector('[role=dialog] input[type=number]')).toBeNull(); // Dokyu has no amount to approve
    click('Approve', '[role=dialog] button.go'); // FE-13: confirmed in a dialog, with the suggested remark
    await settle(() => text().includes('Approved. The resident sees it in the app.'));
    expect(calls('/staff/requests/req-tawad/transition', 'POST')[0].body).toEqual({
      to: 'Approved',
      version: 3,
      remarks: 'Your request for Barangay Clearance is approved. We will tell you in the app when it is ready to claim.',
    });
    expect((find('Mark to release') as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain('Record the payment first.');
    click('Payment');
    expect((find(/^Record ₱50\.00$/) as HTMLButtonElement).disabled).toBe(true); // the Official Receipt no. first
    expect(text()).toContain('To record the payment, fill in: Official Receipt no.');
    type(field('Official Receipt no.'), ' 0012345 ');
    click(/^Record ₱50\.00$/);
    await settle(() => text().includes('Payment recorded at the counter.'));
    expect(calls('/staff/requests/req-tawad/payment', 'POST')[0].body).toEqual({ method: 'Onsite', or_number: '0012345' });
    click('Mark to release');
    click('Mark to release', 'app-confirm-dialog button');
    await settle(() => text().includes('A claim code was sent to the resident'));
    click('Release');
    expect(field('Released to')!.value).toBe('Lorna Dizon');
    const needs = () => body.querySelector('#rel-needs')!.textContent!.trim();
    expect(needs()).toBe('To release, fill in: Claim code.');
    expect(find('Release', 'app-confirm-dialog button')!.getAttribute('aria-describedby')).toBe('rel-needs');
    body.querySelectorAll<HTMLInputElement>('input[name=how]')[1].click();
    await settle(() => !!field('ID shown'));
    expect(needs()).toBe('To release, fill in: ID shown, Last 4 digits.');
    type(field('ID shown'), 'philsys');
    expect(Array.from((field('ID shown') as unknown as HTMLSelectElement).options).length).toBe(17); // Choose one + 16 server ID types
    expect((find('Release', 'app-confirm-dialog button') as HTMLButtonElement).disabled).toBe(true);
    type(field('Last 4 digits'), '12');
    expect((find('Release', 'app-confirm-dialog button') as HTMLButtonElement).disabled).toBe(true); // exactly 4 digits
    type(field('Last 4 digits'), '9o0-12');
    expect(field('Last 4 digits')!.value).toBe('9012'); // anything but digits is dropped
    type(field('Last 4 digits'), '123456789012'); // E2E2-11: a full ID number keeps its LAST four digits
    expect(field('Last 4 digits')!.value).toBe('9012');
    expect(field('Last 4 digits')!.getAttribute('inputmode')).toBe('numeric');
    expect(body.querySelector('#rel-needs')).toBeNull();
    click('Release', 'app-confirm-dialog button');
    await settle(() => text().includes('The resident was told it was released.'));
    const rel = calls('/staff/requests/req-tawad/transition', 'POST').pop()!.body as Record<string, unknown>;
    expect(rel).toMatchObject({ to: 'Released', released_to: 'Lorna Dizon', id_type: 'philsys', last4: '9012' });
    expect(rel).not.toHaveProperty('id_checked');
    expect(rel).not.toHaveProperty('remarks');
    expect(rel['claim_code']).toBeUndefined();
    click('Details');
    expect(text()).toContain('after checking their PhilSys National ID ending 9012'); // release.id_check.label
  });

  it('QA (1 Dec 2026): a sample fee reads once beside the fee, and the record button names the amount only', async () => {
    const r = svc.db.requests.find((x) => x.id === 'req-tawad')!;
    r.payment = { ...r.payment, fee: '₱155.00 · Sample: confirm with the office · Sample: confirm with the office' };
    const { settle, text, click, find, body } = await open('sa', '/requests/dokyu/req-tawad');
    await settle(() => text().includes('DOK-2026-0002'));
    click('Payment');
    expect(find(/^Record ₱155\.00$/)).toBeTruthy();
    expect(body.querySelector('.facts')!.textContent!.split('Sample: confirm with the office').length - 1).toBe(1);
    expect(text()).toContain('Sample fee: confirm the amount with the office before you record it.');
  });

  it('QA (1 Dec 2026): a Tulong release says a wrong claim code beside the field, and sends the amount released', async () => {
    const r = svc.db.requests.find((x) => x.id === 'tul-1')!;
    r.status = 'Mark to Release';
    r.release = {
      expires_at: '2026-11-03T08:00:00.000Z',
      marked_at: '2026-10-01T01:00:00.000Z',
      released_at: null,
      released_by: null,
      released_to: null,
      pickup: 'MSWDO office',
      method: null,
    } as typeof r.release;
    const { settle, text, click, find, field, type, body } = await open('sa', '/requests/tulong/tul-1');
    await settle(() => text().includes('TUL-2026-0001'));
    click('Release');
    type(field('Claim code'), 'ZZZZ-9999');
    type(field('Amount released'), '-5');
    expect(text()).toContain('Enter the amount in pesos, more than zero and up to 1,000,000');
    expect((find('Release', 'app-confirm-dialog button') as HTMLButtonElement).disabled).toBe(true);
    type(field('Amount released'), '2500.50');
    click('Release', 'app-confirm-dialog button');
    await settle(() => !!body.querySelector('#rel-problem'));
    expect(body.querySelector('#rel-problem')!.textContent).toContain(
      "That claim code doesn't match. Check the code in the resident's app, or check a valid ID instead.",
    );
    expect(field('Claim code')!.getAttribute('aria-invalid')).toBe('true');
    type(field('Claim code'), 'ABCD-2345');
    expect(body.querySelector('#rel-problem')).toBeNull();
    click('Release', 'app-confirm-dialog button');
    await settle(() => calls('/staff/requests/tul-1/transition', 'POST').length === 2 && !text().includes('Saving…'));
    const rel = calls('/staff/requests/tul-1/transition', 'POST').pop()!.body as Record<string, unknown>;
    expect(rel).toMatchObject({ to: 'Released', claim_code: 'ABCD-2345', payout: { amount_centavos: 250050 } });
  });

  it('an older server keeps neither the approved amount nor the receipt number, so the pages ask for neither', async () => {
    const r = svc.db.requests.find((x) => x.id === 'tul-1')!;
    r.status = 'Under Verification';
    r.requirements.forEach((q) => Object.assign(q, { received: true, flag: null }));
    r.request = { purpose: 'Employment' };
    const { settle, text, click, body } = await open('sa', '/requests/tulong/tul-1');
    await settle(() => text().includes('TUL-2026-0001'));
    click('Approve');
    expect(body.querySelector('[role=dialog] input[type=number]')).toBeNull();
    click('Approve', '[role=dialog] button.go');
    await settle(() => calls('/staff/requests/tul-1/transition', 'POST').length === 1 && !text().includes('Saving…'));
    expect(calls('/staff/requests/tul-1/transition', 'POST')[0].body).not.toHaveProperty('amount_approved_centavos');
  });

  it('Kim, 25 Dec 2026: a Tulong approval can carry the amount, shown in Details and put in the release form', async () => {
    const r = svc.db.requests.find((x) => x.id === 'tul-1')!;
    r.status = 'Under Verification';
    r.requirements.forEach((q) => Object.assign(q, { received: true, flag: null }));
    const { settle, text, click, field, type, body } = await open('sa', '/requests/tulong/tul-1');
    await settle(() => text().includes('TUL-2026-0001'));
    expect(text()).not.toContain('Amount approved'); // an older server sends none
    click('Approve');
    const amount = () => body.querySelector<HTMLInputElement>('[role=dialog] input[type=number]')!;
    const approvedBox = putInto(amount());
    type(amount(), '1000000.01');
    click('Approve', '[role=dialog] button.go');
    expect(text()).toContain('Enter the amount in pesos, more than zero and up to 1,000,000');
    expect(calls('/staff/requests/tul-1/transition', 'POST').length).toBe(0);
    type(amount(), '5000');
    // Only what was typed: a page that writes into the box at every key makes the browser drop the decimal point.
    expect(approvedBox).toEqual(['1000000.01', '5000']);
    click('Approve', '[role=dialog] button.go');
    await settle(() => calls('/staff/requests/tul-1/transition', 'POST').length === 1 && !text().includes('Saving…'));
    expect(calls('/staff/requests/tul-1/transition', 'POST')[0].body).toMatchObject({ to: 'Approved', amount_approved_centavos: 500_000 });
    click('Mark to release');
    click('Mark to release', 'app-confirm-dialog button');
    await settle(() => text().includes('Ready for pickup. A claim code was sent to the resident'));
    expect(text()).toContain('Amount approved');
    expect(text()).toContain('₱5,000.00');
    click('Release');
    expect(field('Amount released')!.value).toBe('5000.00');
    const releasedBox = putInto(field('Amount released')!);
    type(field('Amount released'), '5000.5');
    expect(releasedBox).toEqual(['5000.5']);
  });

  it('records an appeal with the grounds, and the decision needs a reason', async () => {
    const { settle, text, find, click, field, type, body } = await open('sa', '/requests/dokyu/req-rej');
    await settle(() => text().includes('DOK-2026-0003'));
    click('Record an appeal');
    const submit = () => find('Record an appeal', 'app-confirm-dialog button') as HTMLButtonElement;
    type(field('Why the resident says'), 'too short');
    expect(submit().disabled).toBe(true);
    type(field('Why the resident says'), 'The income certificate for 2026 was attached on paper.');
    submit().click();
    await settle(() => text().includes('Under Review. The resident sees it in the app.'));
    expect(calls('/staff/requests/req-rej/transition', 'POST')[0].body).toEqual({
      to: 'Under Review',
      version: 1,
      grounds: 'The income certificate for 2026 was attached on paper.',
    });
    click('Appeal');
    expect(text()).toContain('Waiting for a decision');
    click('Grant the appeal');
    type(body.querySelector<HTMLTextAreaElement>('[role=dialog] textarea'), 'The 2026 certificate checks out.');
    click('Grant the appeal', '[role=dialog] button.go');
    await settle(() => text().includes('Under Verification. The resident sees it in the app.'));
    expect(calls('/staff/requests/req-rej/transition', 'POST')[1].body).toEqual({
      to: 'Under Verification',
      version: 2,
      reason: 'The 2026 certificate checks out.',
    });
    click('Appeal');
    expect(text()).toContain('Granted by Super Admin');
  });

  it('files a walk-in for a verified resident, shows the server field errors, then opens the new request', async () => {
    const { router, settle, text, click, field, type, body } = await open('sa', '/services/dokyu_barangay_clearance/new-request');
    await settle(() => text().includes('New walk-in request: Barangay Clearance'));
    expect(text()).not.toContain('Age'); // derivedAge is worked out by the server
    type(field('Find a verified resident'), 'Sample Resident 19');
    await settle(() => !!Array.from(body.querySelectorAll('.pick button')).length);
    expect(query('/staff/residents').get('status')).toBe('Verified');
    click(/Sample Resident 19/, '.pick button');
    // Nothing is ticked until the person at the counter ticks it, and the form's own Purpose replaces the notes field.
    expect(Array.from(body.querySelectorAll<HTMLInputElement>('app-live-walk-in input[type=checkbox]')).every((b) => !b.checked)).toBe(
      true,
    );
    expect(text()).toContain('The resident paid ₱50.00 at the counter now (cash)');
    expect(text()).not.toContain('Notes for this request');
    expect(field('Purpose*')!.tagName).toBe('SELECT');
    click('File the request');
    await settle(() => text().includes('Some answers need attention.'));
    expect(text()).toContain('Required');
    type(field('Date of Birth'), '1990-06-08');
    type(field('Purpose*'), 'Local Employment');
    Array.from(body.querySelectorAll<HTMLInputElement>('label.tick input'))
      .find((b) => b.parentElement!.textContent!.includes('Proof of residency'))!
      .click();
    await settle(() => true);
    click('File the request');
    await settle(() => router.url.startsWith('/requests/dokyu/req-new'));
    const sent = calls('/staff/requests/walk-in', 'POST').pop()!.body as Record<string, unknown>;
    expect(sent).toMatchObject({
      service_key: 'dokyu_barangay_clearance',
      purpose: 'Local Employment',
      received: ['Proof of residency'],
      form_fields: { date_of_birth: '1990-06-08', purpose: 'Local Employment' },
    });
    expect(sent['pay_now']).toBeUndefined();
  });

  it('closes a Tulong window with a reason and sends the version; a conflict reloads it', async () => {
    svc.db.programs[0].assistance = { form: 'Cash', amount: '' };
    const { settle, text, find, click, field, type, body } = await open('sa', '/tulong/windows-and-eligibility');
    await settle(() => text().includes('Medical Assistance (AICS)'));
    expect(body.querySelector('.title .pill')!.textContent!.trim()).toBe('Open');
    const assist = Array.from(body.querySelectorAll('dl.kv dt')).find((d) => d.textContent === 'Assistance')!.nextElementSibling!;
    expect(assist.textContent!.trim()).toBe('Cash');
    click('Close applications');
    const save = () => find('Close applications', 'button.btn.danger:not(.small)') as HTMLButtonElement;
    type(field('Why are applications closed?'), 'Funds for this quarter are used up.');
    save().click();
    await settle(() => text().includes('Applications are closed: Funds for this quarter are used up.'));
    expect(calls('/staff/programs/tulong_medical/window', 'PUT')[0].body).toMatchObject({ open: false, version: 0 });
    svc.touchProgram('tulong_medical', (p) => (p.window = { ...p.window, slots: 7 }));
    click('Reopen applications');
    await settle(() => text().includes('Someone else changed'));
    expect(calls('/staff/programs/tulong_medical/window', 'PUT')[1].body).toMatchObject({ open: true, version: 1 });
    // v1.1.4: 409 VERSION_CONFLICT -> yellow warning, the reloaded card tags what changed.
    expect(body.querySelector('.note.warn')!.textContent).toContain('Their version is shown with the changes tagged Updated');
    expect(body.querySelector('.notice.bad')).toBeNull();
    const slots = Array.from(body.querySelectorAll('dl.kv dt')).find((d) => d.textContent === 'Slots')!.nextElementSibling!;
    expect(slots.textContent).toContain('of 7 taken');
    expect(slots.querySelector('.pill.tone-gold')!.textContent).toBe('Updated');
  });

  it('pauses a service only after the confirm dialog', async () => {
    const { settle, text, click } = await open('sa', '/services/dokyu_barangay_clearance');
    await settle(() => text().includes('What residents see'));
    click('Pause new requests');
    expect(text()).toContain('Pause new requests?');
    expect(calls('/staff/services/dokyu_barangay_clearance/pause', 'POST').length).toBe(0);
    click('Pause new requests', '[role=alertdialog] button');
    await settle(() => text().includes('Paused. The app no longer takes new requests for it.'));
    expect(calls('/staff/services/dokyu_barangay_clearance/pause', 'POST').length).toBe(1);
    expect(api.calls.find((c) => c.path === '/staff/services/dokyu_barangay_clearance/pause')!.search).toContain('expected_version=1');
  });

  it('sends the service version and shows the yellow warning when someone else changed the service (v1.1.2)', async () => {
    const { settle, text, click, body } = await open('sa', '/services/dokyu_barangay_clearance');
    await settle(() => text().includes('What residents see'));
    svc.touchService('dokyu_barangay_clearance');
    click('Pause new requests');
    click('Pause new requests', '[role=alertdialog] button');
    await settle(() => !!body.querySelector('.note.warn'));
    expect(body.querySelector('.note.warn')!.textContent).toContain('Someone else changed this service');
    expect(calls('/staff/services/dokyu_barangay_clearance').length).toBe(2); // reloaded
    expect(svc.db.services.find((x) => x.key === 'dokyu_barangay_clearance')!.status).toBe('Published');
  });

  it('asks the server for appeals with the appeal filter (v1.1.2)', async () => {
    const { settle, text, body } = await open('sa', '/residents/rejected-and-appeals');
    await settle(() => api.calls.some((c) => c.path === '/staff/requests'));
    const qs = () => api.calls.filter((c) => c.path === '/staff/requests').map((c) => new URLSearchParams(c.search));
    expect(qs().every((q) => q.get('appeal') === 'open' && !q.get('status'))).toBe(true);
    await settle(() => text().includes('All rejected'));
    showAppeals(body, 'all');
    await settle(() => qs().some((q) => q.get('status') === 'Rejected'));
    expect(qs().some((q) => q.get('appeal') === 'any')).toBe(true);
  });

  /** Residents › Rejected & appeals: an open appeal, a rejected verification and one where more information was asked. */
  function appealsData(extraAppeals = 0) {
    const rej = svc.db.requests.find((r) => r.id === 'req-rej')!;
    for (let i = 0; i <= extraAppeals; i++)
      svc.db.requests.push({
        ...structuredClone(rej),
        id: 'req-ap-' + i,
        reference_no: 'DOK-2026-09' + String(i).padStart(2, '0'),
        applicant_name: 'Sample Resident ' + String(i + 1).padStart(2, '0'),
        status: 'Under Review',
        appeal_state: 'open',
        appeal: {
          grounds: 'I have lived in Matanglad since 2019.',
          filed_at: '2026-11-22T02:00:00.000Z',
          state: 'open',
          decision: null,
          decided_at: null,
          decided_by: null,
          filed_by: 'Resident',
          rejected_by: 'Seed Officer',
          rejected_by_user_id: null,
        },
      });
    const [r20, , r19] = res.queue;
    // The server sets the account's status with the decision (Rejected for a rejection and for an info request).
    Object.assign(r20, {
      status: 'Rejected',
      account_status: 'Rejected',
      decided_at: '2026-11-20T02:00:00.000Z',
      rejection: { reason: 'Valid ID photo is unclear or cropped', fixes: 'Take a new photo.' },
    });
    Object.assign(r19, {
      status: 'Rejected',
      account_status: 'Rejected',
      decided_at: '2026-11-21T02:00:00.000Z',
      rejection: { reason: 'Selfie is blurry', fixes: 'Send a clearer selfie.' },
      info_request: {
        reason: 'Selfie is blurry',
        message: 'Send a clearer selfie.',
        requested_at: '2026-11-21T02:00:00.000Z',
        requested_by: 'Super Admin',
      },
    });
  }
  const lane = (body: HTMLElement, title: string) =>
    Array.from(body.querySelectorAll<HTMLElement>('section.lane')).find((l) => l.querySelector('h2')!.textContent!.trim() === title)!;
  /** An element's words, with a space between its elements' texts. */
  const words = (el: Element): string =>
    (el.children.length
      ? Array.from(el.childNodes)
          .map((n) => (n instanceof Element ? words(n) : n.nodeType === Node.TEXT_NODE ? n.textContent : ''))
          .join(' ')
      : el.textContent!
    )
      .replace(/\s+/g, ' ')
      .trim();

  it('shows Rejected & appeals as two lanes, each row with its status and its action', async () => {
    appealsData();
    const { settle, body, click } = await open('sa', '/residents/rejected-and-appeals');
    await settle(() => body.querySelectorAll('section.lane li.row').length === 2);
    expect(Array.from(body.querySelectorAll('section.lane h2')).map(words)).toEqual(['Appeals waiting', 'Rejected verifications']);
    // The resident asked for more information is not here: the page says where, and the tab counts them.
    await settle(() => body.textContent!.includes('1 resident was asked for more information'));
    expect(body.textContent).toContain('Waiting for the resident · 1');
    const appeal = lane(body, 'Appeals waiting').querySelector('li.row')!;
    expect(words(appeal)).toContain('Sample Resident 01');
    expect(words(appeal)).toContain('DOK-2026-0900 · Certificate of Indigency · Brgy. Matanglad');
    expect(appeal.querySelector('.pill')!.textContent!.trim()).toBe('Under Review'); // owner ruling: reads Under Review while it waits
    const decide = appeal.querySelector<HTMLAnchorElement>('a.btn')!;
    expect([decide.textContent!.trim(), decide.classList.contains('primary'), decide.getAttribute('href')]).toEqual([
      'Decide',
      true,
      '/requests/dokyu/req-ap-0',
    ]);
    const rejected = lane(body, 'Rejected verifications').querySelector('li.row')!;
    expect(words(rejected)).toContain('Sample Resident 20');
    expect(words(rejected)).toContain('Valid ID photo is unclear or cropped · Brgy. Jamorawon');
    expect(rejected.querySelector('a.btn')!.getAttribute('href')).toBe('/residents/verification/95872a11-756a-4b8e-912c-4f37fae60766');
    // All rejected: the first lane takes the rejected requests too, and a request without an appeal opens.
    showAppeals(body, 'all');
    await settle(() => words(lane(body, 'Rejected requests and applications')?.querySelector('ul') ?? body).includes('DOK-2026-0003'));
    const plain = Array.from(lane(body, 'Rejected requests and applications').querySelectorAll('li.row')).find((r) =>
      r.textContent!.includes('DOK-2026-0003'),
    )!;
    expect(plain.querySelector('.pill')!.textContent!.trim()).toBe('Rejected');
    expect(plain.querySelector('a.btn')!.textContent!.trim()).toBe('Open');
  });

  it("lists only each resident's current rejection, not an old attempt a later one replaced (E2E 10 Dec 2026)", async () => {
    appealsData();
    const [r20, , r19] = res.queue;
    // Sample Resident 19 answered, and a later attempt was approved: the account reads Approved, so the old info
    // request is not waiting for an answer any more.
    r19.account_status = 'Approved';
    // Sample Resident 20 was rejected twice: only the newer rejection shows.
    res.queue.push({
      ...structuredClone(r20),
      id: 'synthetic-r20-attempt-2',
      attempt: 2,
      submitted_at: '2026-11-22T02:00:00.000Z',
      decided_at: '2026-11-23T02:00:00.000Z',
      rejection: { reason: 'Selfie is blurry', fixes: 'Send a clearer selfie.' },
    });
    const { settle, body } = await open('sa', '/residents/rejected-and-appeals');
    await settle(
      () => !!lane(body, 'Rejected verifications')?.querySelector('li.row') && !body.querySelector('section.lane[aria-busy="true"]'),
    );
    const rejected = Array.from(lane(body, 'Rejected verifications').querySelectorAll('li.row'));
    expect(rejected.length).toBe(1);
    expect(words(rejected[0])).toContain('Selfie is blurry · Brgy. Jamorawon');
    expect(rejected[0].querySelector('a.btn')!.getAttribute('href')).toBe('/residents/verification/synthetic-r20-attempt-2');
    expect(body.textContent).not.toContain('asked for more information');
  });
  it('drops an attempt the server marks as replaced, even when a later revocation left the account Rejected', async () => {
    appealsData();
    const [, , r19] = res.queue;
    // A later attempt was approved and then revoked: the account reads Rejected again, but this row is history.
    (r19 as { latest_attempt?: boolean }).latest_attempt = false;
    const { settle, body } = await open('sa', '/residents/waiting-for-resident');
    await settle(() => body.textContent!.includes('Nobody is being waited for.'));
    expect(body.querySelector('li.wcard')).toBeNull();
  });

  it('gives those asked for more information their own tab, with what was asked and the way to open it (28 Dec 2026)', async () => {
    appealsData();
    const { settle, body } = await open('sa', '/residents/waiting-for-resident');
    await settle(() => body.querySelectorAll('li.wcard').length === 1);
    const card = body.querySelector('li.wcard')!;
    expect(words(card)).toContain('Sample Resident 19');
    expect(words(card)).toContain('Selfie is blurry');
    expect(words(card)).toContain('Send a clearer selfie.');
    expect(words(card)).toContain('by Super Admin');
    expect(card.querySelector('a.btn')!.textContent!.trim()).toBe('Open');
    expect(body.textContent).toContain('1 resident · longest waiting first');
    expect(body.textContent).toContain('Waiting for the resident · 1');
  });

  it('shows the first five rows of a long lane, and Show all opens the rest in place', async () => {
    appealsData(7);
    const { settle, body, click } = await open('sa', '/residents/rejected-and-appeals');
    const rows = () => lane(body, 'Appeals waiting').querySelectorAll('li.row').length;
    await settle(() => !!lane(body, 'Appeals waiting')?.querySelector('li.row'));
    expect(rows()).toBe(5);
    expect(words(lane(body, 'Appeals waiting').querySelector('header')!)).toBe('Appeals waiting 8');
    click('Show all 8');
    expect(rows()).toBe(8);
    expect(body.querySelector('button.more')!.getAttribute('aria-expanded')).toBe('true');
    click('Show fewer');
    expect(rows()).toBe(5);
  });

  it('shows the auditor every lane, with Open instead of Decide', async () => {
    appealsData();
    const { settle, body } = await open('viewer', '/residents/rejected-and-appeals');
    await settle(() => body.querySelectorAll('section.lane li.row').length === 2);
    expect(Array.from(body.querySelectorAll('section.lane a.btn')).map(words)).toEqual(['Open', 'Open']);
    expect(body.querySelector('section.lane a.btn.primary')).toBeNull();
  });

  it('hides the filters and the request lane from someone with neither Dokyu nor Tulong lists', async () => {
    appealsData();
    const saved = structuredClone(STAFF_ME.viewer);
    // A synthetic auditor without the Dokyu request queue and Tulong › Applications.
    STAFF_ME.viewer.person.tabs['dokyu'].subs = STAFF_ME.viewer.person.tabs['dokyu'].subs.filter((s) => s !== 'request-queue');
    STAFF_ME.viewer.person.tabs['tulong'].subs = STAFF_ME.viewer.person.tabs['tulong'].subs.filter((s) => s !== 'applications');
    try {
      const { settle, body, buttons } = await open('viewer', '/residents/rejected-and-appeals');
      await settle(() => body.querySelectorAll('section.lane li.row').length === 1);
      expect(Array.from(body.querySelectorAll('section.lane h2')).map(words)).toEqual(['Rejected verifications']);
      expect(buttons()).not.toContain('Appeals waiting');
      expect(body.querySelector('select[aria-label="Show"]')).toBeNull();
      expect(api.calls.some((c) => c.path === '/staff/requests')).toBe(false);
    } finally {
      STAFF_ME.viewer = saved;
    }
  });

  it('pages payments from the server and sends the top bar barangay (v1.1.2)', async () => {
    for (let i = 0; i < 55; i++)
      svc.db.payments.push({
        id: 'pg-' + i,
        ref: 'PAY-2026-1' + String(i).padStart(3, '0'),
        request_id: 'req-sub',
        request_reference: 'DOK-2026-0001',
        method: 'Onsite',
        provider: 'counter',
        amount_centavos: 5000,
        amount: '₱50.00',
        status: 'pending',
        paid_at: null,
        refunded_centavos: 0,
        created_at: '2026-10-01T02:00:00.000Z',
        barangay: 'Matanglad',
        item: 'Barangay Clearance',
        refunds: [],
        version: 1,
      });
    const { settle, text, click, body } = await open('sa', '/payments/transactions');
    await settle(() => text().includes('Show more payments'));
    const n = body.querySelectorAll('tbody tr').length;
    expect(n).toBe(50);
    expect(Number(/(\d+) payments/.exec(body.querySelector('#tx-h')!.parentElement!.textContent!)![1])).toBeGreaterThan(50); // the server total
    click('Show more payments');
    await settle(() => body.querySelectorAll('tbody tr').length > 50);
    expect(text()).not.toContain('Show more payments');
    expect(new URLSearchParams(api.calls.filter((c) => c.path === '/staff/payments').at(-1)!.search).get('cursor')).toBe('50');
  });

  it('says plainly when the top bar barangay is outside your access (403 OUT_OF_SCOPE), not as an error', async () => {
    api.on(
      (c) =>
        c.path === '/staff/payments' && new URLSearchParams(c.search).get('barangay') === 'Tawad'
          ? envelope(403, 'OUT_OF_SCOPE', 'Outside your scope')
          : undefined,
      true,
    );
    const { access, settle, text, body } = await open('sa', '/payments/transactions');
    await settle(() => !!body.querySelector('app-list-state'));
    access.scopeFilter.set('Tawad');
    await settle(() => text().includes("You don't have access to Barangay Tawad"));
    expect(text()).toContain(
      "You don't have access to Barangay Tawad, so there are no payments to show. Choose one of your barangays in the top bar.",
    );
    expect(body.querySelector('app-list-state [role=alert]')).toBeNull();
    expect(text()).not.toContain('Try again');
  });

  it('refunds a payment with a reason through the dialog', async () => {
    svc.db.payments.push({
      id: 'pay-9',
      ref: 'PAY-2026-0009',
      request_id: 'req-sub',
      request_reference: 'DOK-2026-0001',
      method: 'Onsite',
      provider: 'counter',
      amount_centavos: 5000,
      amount: '₱50.00',
      status: 'paid',
      paid_at: '2026-10-01T02:00:00.000Z',
      refunded_centavos: 0,
      created_at: '2026-10-01T02:00:00.000Z',
      barangay: 'Matanglad',
      item: 'Barangay Clearance',
      refunds: [],
      version: 1,
    });
    const { settle, text, click, field, type, find } = await open('sa', '/payments/transactions');
    await settle(() => text().includes('PAY-2026-0009'));
    click('Refund');
    const confirmRefund = () => find('Refund', '[role=alertdialog] button.danger') as HTMLButtonElement;
    expect(confirmRefund().classList.contains('solid')).toBe(true);
    expect(confirmRefund().disabled).toBe(true);
    expect(text()).toContain(
      'A full refund before release cancels the receipt, so the resident has to pay again before the document can be released.',
    );
    expect((field('Why is it refunded?') as unknown as HTMLTextAreaElement).rows).toBe(3);
    type(field('Why is it refunded?'), 'Recorded on the wrong request.');
    const reads = calls('/staff/payments').length;
    click('Refund', '[role=alertdialog] button.danger');
    // The list is read again afterwards: the fee can wait at the counter again, as a new payment (review, 25 Dec 2026).
    await settle(() => calls('/staff/payments').length > reads && text().includes('PAY-2026-0009 refunded.'));
    expect(calls('/staff/payments/pay-9/refund', 'POST').length).toBe(1);
  });

  it('shows a view-only person the request and the service with no actions', async () => {
    svc.db.requests.push({ ...structuredClone(svc.db.requests[0]), id: 'req-v', reference_no: 'DOK-2026-0099' });
    const { settle, text, buttons, find, router, body } = await open('viewer', '/requests/dokyu/req-v');
    await settle(() => text().includes('DOK-2026-0099'));
    expect(buttons()).not.toContain('Claim it');
    expect(find('Start verification')).toBeFalsy();
    expect(find('Reject')).toBeFalsy();
    expect(text()).toMatch(/Rejecting is done by an approver at the [^.]+\. Starting verification is done by staff at the [^.]+\./);
    (find(/^Requirements/) as HTMLElement).click();
    // FE-15: View alone shows each requirement's state, with no checkbox to press.
    await settle(() => !!body.querySelector('.req .mark'));
    expect(body.querySelectorAll('.req input').length).toBe(0);
    await router.navigateByUrl('/services/dokyu_barangay_clearance');
    await settle(() => text().includes('What residents see'));
    expect(buttons()).not.toContain('Pause new requests');
    expect(buttons()).not.toContain('New walk-in request');
    expect(text()).toContain('Changing it needs the Approve action on Barangay Clearance.');
  });

  it('lets counter staff without the catalog start a walk-in from the queue, with the walk-in form from the staff endpoint (v1.1.2)', async () => {
    const { router, settle, text, body, find, click, type } = await open('tawad1', '/dokyu/request-queue');
    await settle(() => !!find('Start a request'));
    click('Start a request');
    const pick = () => body.querySelector<HTMLSelectElement>('.wbox select')!;
    await settle(() => !!pick());
    expect(Array.from(pick().options).map((o) => o.value)).not.toContain('dokyu_cedula'); // paused
    type(pick(), 'dokyu_barangay_clearance');
    await settle(() => text().includes('Find a verified resident'));
    expect(router.url).toBe('/dokyu/request-queue');
    expect(calls('/staff/services/dokyu_barangay_clearance').length).toBe(1); // access walk_in for tawad1
    expect(calls('/catalog/dokyu_barangay_clearance').length).toBe(0); // no public-catalogue fallback any more
    expect(text()).toContain('Find a verified resident');
    click('Cancel', '.wbox button');
    await settle(() => !body.querySelector('.wbox'));
  });

  it('shows the Purpose once when the form answer says the same', async () => {
    const r = svc.db.requests.find((x) => x.id === 'req-tawad')!;
    r.answers = [...r.answers, { step: 'Clearance Details', key: 'purpose', label: 'Purpose', value: 'Employment' }];
    const { settle, text, body } = await open('sa', '/requests/dokyu/req-tawad');
    await settle(() => text().includes('DOK-2026-0002'));
    expect(Array.from(body.querySelectorAll('dl.facts dt')).filter((d) => d.textContent!.trim() === 'Purpose').length).toBe(1);
  });

  it('keeps a different form Purpose next to the request purpose', async () => {
    const r = svc.db.requests.find((x) => x.id === 'req-tawad')!;
    r.answers = [...r.answers, { step: 'Clearance Details', key: 'purpose', label: 'Purpose', value: 'Local Employment' }];
    const { settle, text, body } = await open('sa', '/requests/dokyu/req-tawad');
    await settle(() => text().includes('DOK-2026-0002'));
    expect(Array.from(body.querySelectorAll('dl.facts dt')).filter((d) => d.textContent!.trim() === 'Purpose').length).toBe(2);
  });

  it('offers no walk-in to someone without Process', async () => {
    const { settle, text, body } = await open('viewer', '/dokyu/request-queue');
    await settle(() => text().includes('DOK-2026-0001') && calls('/catalog').length >= 1);
    expect(body.querySelector('.qrow .start')).toBeNull();
  });

  // DOKYU-TWO-SERVICES (Kim, 11 Nov 2026): two Dokyu services in the app; the others switched off and kept.
  const switchOff = (key: string) => {
    svc.db.services.find((s) => s.key === key)!.status = 'Archived';
  };

  it('DOKYU-TWO: the catalog lists switched-off services in their own group, readable, with no request action', async () => {
    switchOff('dokyu_cedula');
    const { settle, text, body } = await open('sa', '/dokyu/services-catalogue');
    await settle(() => text().includes('Barangay Clearance') && text().includes('Switched off'));
    const off = body.querySelector('[aria-labelledby="sc-off-h"]')!;
    expect(off.textContent).toContain('Community Tax Certificate (Cedula)');
    expect(off.textContent).toContain('Not in the app and closed to new requests.');
    expect(Array.from(off.querySelectorAll('a.btn')).map((a) => a.textContent!.trim())).toEqual(['View']);
    // Owner, 7 Dec 2026 (Services): the group is folded away, apart from the table. Since 27 Dec 2026 (Ella, no dead space) it is
    // a card of its own under the list, so opening it leaves no blank beside the list.
    const list = body.querySelector('[aria-labelledby="sc-h"]')!;
    expect(list.contains(off)).toBe(false);
    expect(list.compareDocumentPosition(off) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(body.querySelector('[aria-labelledby="sc-h"] table.blist:not(.plain)')!.textContent).not.toContain('Cedula');
  });

  it('DOKYU-TWO: only the Super Admin sees Switch back on and Copy on a switched-off service; the Auditor sees no actions', async () => {
    switchOff('dokyu_cedula');
    let o = await open('sa', '/services/dokyu_cedula');
    await o.settle(() => o.text().includes('What residents see'));
    expect(o.text()).toContain('Switched off: not in the app and closed to new requests.');
    expect(o.buttons()).toContain('Switch back on');
    expect(o.buttons()).toContain('Copy');
    expect(o.buttons()).not.toContain('New walk-in request');
    o.click('Switch back on');
    expect(o.text()).toContain('Switch it back on?');
    o.access.signOut();
    TestBed.resetTestingModule();
    o = await open('viewer', '/services/dokyu_cedula');
    await o.settle(() => o.text().includes('What residents see'));
    expect(o.buttons().filter((b) => /Switch|Copy|Publish|Restore/.test(b))).toEqual([]);
  });

  // QA6-02 (BE 1302ee2): an LGU-wide manager publishes fee, time and requirement changes; other fields need the Super Admin.
  it("QA6-02: Publish follows the server's can_publish, with no access-rule note (FE-16), and a refusal names the fields", async () => {
    let canPublish = true;
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/services/dokyu_barangay_clearance') {
        const s = svc.db.services.find((x) => x.key === 'dokyu_barangay_clearance')!;
        const def = {
          key: s.key,
          kind: 'dokyu',
          name: s.name,
          group: s.group,
          office: s.office,
          description: '',
          fee: s.fee,
          days: s.days,
          requirements: ['One (1) valid government-issued ID'],
          process: [],
          handledBy: 'barangay',
          payment: { required: true, amount: 50, methods: ['Onsite'] },
        };
        return {
          status: 200,
          body: {
            key: s.key,
            kind: 'dokyu',
            item: s.item,
            status: 'Published',
            published_version: 1,
            draft_version: 2,
            live: def,
            draft: { ...def, name: 'Barangay Clearance (renamed sample)' },
            versions: [{ version: 1, published_at: '2026-09-20T01:00:00.000Z', published_by: 'Seed' }],
            optional_requirements: [],
            can_manage: true,
            version: 3,
            access: 'manage',
            can_publish: canPublish,
            can_restore: false,
            can_copy: false,
          },
        };
      }
      if (c.method === 'POST' && c.path === '/staff/services/dokyu_barangay_clearance/publish') {
        return envelope(
          403,
          'SUPER_ADMIN_ONLY',
          'Only the Super Admin can publish changes to: name. An office manager publishes the fee, the processing time and the requirements.',
          { details: { fields: ['name'], allowed: ['fee', 'days', 'requirements'] } },
        );
      }
      return undefined;
    }, true);
    let o = await open('viewer', '/services/dokyu_barangay_clearance');
    await o.settle(() => o.text().includes('What residents see'));
    expect(o.text()).not.toContain('Managers with LGU-wide access may publish changes');
    expect(o.text()).not.toContain('Only the Super Admin can copy, publish');
    o.click('Publish the draft');
    o.click('Publish the draft', 'app-confirm-dialog button');
    await o.settle(() =>
      o
        .text()
        .includes(
          'Only the Super Admin can publish changes to: name. An office manager publishes the fee, the processing time and the requirements.',
        ),
    );
    expect(o.text()).not.toContain('(SUPER_ADMIN_ONLY)');
    o.access.signOut();
    TestBed.resetTestingModule();
    canPublish = false;
    o = await open('viewer', '/services/dokyu_barangay_clearance');
    await o.settle(() => o.text().includes('What residents see'));
    expect(o.buttons()).not.toContain('Publish the draft');
  });

  it('DOKYU-TWO: a request under a switched-off service stays openable and says the service is switched off', async () => {
    switchOff('dokyu_barangay_clearance');
    const q = await open('sa', '/dokyu/request-queue');
    await q.settle(() => q.text().includes('DOK-2026-0001') && q.text().includes('Service switched off'));
    q.access.signOut();
    TestBed.resetTestingModule();
    const r = await open('sa', '/requests/dokyu/req-sub');
    await r.settle(() => r.text().includes('DOK-2026-0001') && r.text().includes('This service is switched off'));
    expect(r.text()).toContain('This request carries on as usual.');
  });
});
