import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { TAB_ITEMS } from '../core/nav';
import { SearchService } from '../core/search-service';
import { RequestStore } from '../core/request-store';
import { blankService, closedReason, ineligibleReason, isVisible } from '../core/service-def';
import { ServiceStore } from '../core/service-store';
import { pageFor } from '../core/pages';
import { nextReference } from '../core/reference';

/** Standards batch 4: a walk-in takes the next number of its kind this Manila year after the sample rows. */
const refsOf = (tab: string, sub: string) => (pageFor(tab, sub)?.rows ?? []).flat().map(String);
const WALKIN_TUL = nextReference('TUL', refsOf('tulong', 'applications'));
const WALKIN_DOK = nextReference('DOK', refsOf('dokyu', 'request-queue'));
const PAY_1 = nextReference('PAY', refsOf('payments', 'transactions'));
const PAY_2 = nextReference('PAY', [...refsOf('payments', 'transactions'), PAY_1]);

let catalogBeforeTest: typeof TAB_ITEMS;
beforeEach(() => {
  catalogBeforeTest = structuredClone(TAB_ITEMS);
});
afterEach(() => {
  // Restore mutations even if a long builder flow fails before its remove step.
  for (const key of Object.keys(TAB_ITEMS)) delete TAB_ITEMS[key];
  Object.assign(TAB_ITEMS, catalogBeforeTest);
  localStorage.clear();
  sessionStorage.clear();
});

const FORM = `MUNICIPAL SCHOLARSHIP PROGRAM APPLICATION FORM
I. APPLICANT
Name: ________
Date of Birth: ________
II. SCHOOL INFORMATION
Name of School: ______________
Course: ________ Year Level: ____
Type of school: ( ) Public ( ) Private
Requirements:
1. Certificate of Enrollment
2. Copy of grades
Signature of Applicant: ________`;

async function start(as = 'sa') {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  access.signIn(as);
  const body = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body().querySelectorAll<T>('main ' + sel));
  const router = TestBed.inject(Router);
  // The address when the last click happened: `settle` waits until the navigation that click started has finished
  // (lazy pages load at their own pace), never a fixed time.
  let clickedAt = router.url;
  const settle = async () => {
    await until(
      () => router.url !== clickedAt && !router.currentNavigation(),
      () => harness.detectChanges(),
    );
    harness.detectChanges();
  };
  const click = (el: Element) => {
    clickedAt = router.url;
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  const type = (el: Element, value: string) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  const go = async (u: string) => {
    await harness.navigateByUrl(u);
    harness.detectChanges();
  };
  const next = () => click(q('.nav .btn.primary')[0]);
  const pick = (el: Element, value: string) => {
    (el as HTMLSelectElement).value = value;
    el.dispatchEvent(new Event('change'));
    harness.detectChanges();
  };
  const button = (label: string) => q<HTMLButtonElement>('button').find((b) => text(b).startsWith(label))!;
  // FE-13: Approve, Reject and Flag a requirement are confirmed in a dialog.
  const confirm = () => click(q('[role=dialog] button.go')[0]);
  return {
    harness,
    q,
    settle,
    click,
    type,
    go,
    next,
    pick,
    button,
    confirm,
    access,
    router,
    store: TestBed.inject(ServiceStore),
    requests: TestBed.inject(RequestStore),
  };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('adding a Tulong program from its form document', () => {
  it('builds the form from the upload, publishes it, gives staff access, and takes a walk-in request to release', async () => {
    const t = await start();
    await t.go('/tulong/programs');
    t.click(t.q('.toolbar .btn.primary')[0]); // Add a program
    await t.settle();
    expect(t.router.url).toBe('/tulong/add-program');

    // Step 1: how to start. Next stays disabled until a way is chosen and the document is read.
    expect(t.q<HTMLButtonElement>('.nav .btn.primary')[0].disabled).toBe(true);
    t.click(t.q('.way')[0]);
    expect(t.q<HTMLButtonElement>('.nav .btn.primary')[0].disabled).toBe(true);
    const input = t.q<HTMLInputElement>('.drop input')[0];
    Object.defineProperty(input, 'files', { value: [new File([FORM], 'Scholarship Form.txt', { type: 'text/plain' })] });
    input.dispatchEvent(new Event('change'));
    // The document is read asynchronously: wait for the result to show.
    await until(
      () => t.q('.did-note').length > 0,
      () => t.harness.detectChanges(),
    );
    expect(text(t.q('.did-note')[0])).toContain('found 4 questions in 1 steps and 2 requirements');
    expect(text(t.q('main')[0] ?? document.body)).toContain('Left out on purpose');
    t.next();

    // Step 2: basics.
    t.type(t.q('.field.wide input')[0], 'Municipal Scholarship Program');
    t.next();

    // Step 3: the questions can be checked and changed; one is shown only for private schools.
    const labels = t.q<HTMLInputElement>('tbody td:first-child input').map((i) => i.value);
    expect(labels).toEqual(['Name of School', 'Course', 'Year Level', 'Type of school']);
    // A question can depend only on an earlier one, so "Type of school" moves to the top first.
    expect(Array.from(t.q('tbody tr')[1].querySelectorAll('select')[1].options).map((o) => o.value)).toEqual(['']);
    for (let i = 3; i > 0; i--) t.click(t.q('tbody tr')[i].querySelector('button')!); // Up
    expect(t.q<HTMLInputElement>('tbody td:first-child input').map((i) => i.value)).toEqual([
      'Type of school',
      'Name of School',
      'Course',
      'Year Level',
    ]);
    t.pick(t.q('tbody tr')[2].querySelectorAll('select')[1], 'type_of_school=Private');
    t.next();

    // Step 4: requirements came from the document.
    expect(t.q<HTMLTextAreaElement>('textarea')[0].value).toBe('Certificate of Enrollment\nCopy of grades');
    t.next();

    // Step 5: Tulong is never paid for; the kind of help and the time are set here.
    expect(t.q('input[name=fee]')).toHaveLength(0);
    expect(t.q<HTMLButtonElement>('.nav .btn.primary')[0].disabled).toBe(true); // needs a processing time
    t.type(t.q('.grid .field input')[0], '₱5,000 per semester');
    t.type(t.q('.grid .field input')[1], '5 working days');
    t.next();
    t.next(); // who and when keep their defaults

    // Step 7: MSWDO Staff 2 will process and approve.
    const row = t.q('tbody tr').find((r) => text(r).includes('MSWDO Staff 2'))!;
    t.click(row.querySelectorAll('input')[0]);
    t.click(row.querySelectorAll('input')[1]);
    t.next();

    // Step 8: review, with the form as the app will show it.
    expect(text(t.q('.facts')[0])).toContain('4 questions in 1 steps, built from Scholarship Form.txt');
    expect(text(t.q('.facts')[0])).toContain('Cash: ₱5,000 per semester');
    expect(text(t.q('.facts')[0])).toContain('MSWDO Staff 2');
    expect(t.q('.phone .chips button').map(text)).toEqual([
      '1. Applicant Info',
      '2. School information',
      '3. Requirements & Attachments',
      '4. Review & Submit',
    ]);
    t.click(t.button('Publish'));
    await t.settle();
    expect(t.router.url).toBe('/services/tulong_municipal_scholarship_program');

    const def = t.store.byKey('tulong_municipal_scholarship_program')!;
    expect(def).toMatchObject({ status: 'Published', version: 1, fee: 'Free' });
    expect(def.formSpec.steps[0].fields.find((f) => f.label === 'Type of school')).toMatchObject({
      type: 'select',
      options: ['Public', 'Private'],
    });
    expect(def.formSpec.steps[0].fields.find((f) => f.label === 'Course')).toMatchObject({
      visibleWhenKey: 'type_of_school',
      visibleWhenValueIn: ['Private'],
    });

    // It is in the catalogue, searchable, and an item access can be granted on.
    await t.go('/tulong/programs');
    expect(text(t.q('tbody tr')[0])).toContain('Municipal Scholarship Program');
    expect(
      TestBed.inject(SearchService)
        .search('scholarship')
        .some((h) => h.type === 'service'),
    ).toBe(true);
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).toContain('Municipal Scholarship Program');

    // Staff with no grant on it do not see it; the staff ticked in step 7 do, with those actions.
    t.access.signIn('editor1');
    await t.go('/services/tulong_municipal_scholarship_program');
    expect(text(t.q('h1')[0])).toBe('That service is not here');
    expect(t.access.person('mswdo2')!.tabs['tulong'].items['Municipal Scholarship Program']).toEqual(['View', 'Process', 'Approve']);

    // A walk-in request, filed by that staff member.
    t.access.signIn('mswdo2');
    await t.go('/services/tulong_municipal_scholarship_program');
    t.click(t.q('.banner a.btn.gold')[0]);
    await t.settle();
    expect(t.router.url).toBe('/services/tulong_municipal_scholarship_program/new-request');
    t.click(t.button('Next'));
    expect(text(t.q('[role=alert]')[0])).toBe('Choose the resident first.');
    const resident = t.q<HTMLSelectElement>('.field select')[0];
    t.pick(resident, resident.options[1].value);
    t.click(t.button('Next'));
    // Course is hidden until the school is private.
    expect(t.q('.grid .field').map((f) => text(f).split('*')[0].trim())).toEqual(['Type of school', 'Name of School', 'Year Level']);
    // All three are required, so each label carries the red asterisk.
    expect(t.q('.grid .field .req-mark').length).toBe(3);
    t.click(t.button('Next'));
    expect(text(t.q('[role=alert]')[0])).toContain('Please answer: Type of school, Name of School, Year Level.');
    t.type(t.q('.grid .field input')[0], 'Sample College');
    t.type(t.q('.grid .field input')[1], '2'); // a number question
    t.pick(t.q('.grid .field select')[0], 'Private');
    expect(t.q('.grid .field').map((f) => text(f).split('*')[0].trim())).toContain('Course');
    t.type(t.q('.grid .field input')[1], 'BS Education');
    t.click(t.button('Next'));
    t.click(t.q('.tick input')[0]); // only one of the two documents was handed over
    t.click(t.button('Next'));
    expect(text(t.q('.facts')[0])).toContain('Documents received1 of 2');
    t.click(t.button('Submit the request'));
    await t.settle();
    expect(t.router.url).toBe('/requests/tulong/' + WALKIN_TUL);

    // The request page: milestones as in the app, and the next step.
    expect(t.q('.miles li').map((l) => text(l).replace(/^\d ?/, ''))).toEqual([
      'Submitted',
      'Under Verification',
      'Approved',
      'Ready for pickup',
      'Released',
    ]);
    expect(text(t.q('.banner')[0])).toContain('filed at the counter');
    t.click(t.button('Start verification'));
    expect(text(t.q('.banner .pill.state')[0])).toBe('Under Verification');
    // Approve waits until every requirement is in.
    expect(t.button('Approve').disabled).toBe(true);
    // Flag the missing one: the request waits under review for the resident.
    t.click(t.button('Flag a requirement'));
    t.pick(t.q('[role=dialog] select')[0], 'Copy of grades');
    t.type(t.q('[role=dialog] textarea')[0], 'Please bring the copy of grades for last semester.');
    t.confirm();
    expect(text(t.q('.banner .pill.state')[0])).toBe('Under Review');
    expect(text(t.q('.req')[1])).toContain('Flagged: Please bring the copy of grades');
    t.click(t.button('Resident resubmitted'));
    t.click(t.button('Start verification'));
    t.click(t.button('Approve'));
    t.confirm();
    t.click(t.button('Mark to release')); // no payment for Tulong
    expect(text(t.q('.banner .pill.state')[0])).toBe('Ready for pickup');
    // Release is not in this person's access, and no office holds a program added here by its role.
    expect(t.q('[aria-labelledby="n-h"] button').map(text)).not.toContain('Release');
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('Releasing is done by someone whose access includes it.');

    t.access.signIn('sa');
    t.harness.detectChanges();
    t.click(t.button('Release'));
    t.click(t.button('Mark as released'));
    expect(text(t.q('.banner .pill.state')[0])).toBe('Released');
    expect(t.requests.all()[0].history.map((h) => h.status)).toEqual([
      'Submitted',
      'Under Verification',
      'Under Review',
      'Resubmitted',
      'Under Verification',
      'Approved',
      'Mark to Release',
      'Released',
    ]);

    // It is in the queue with the other applications, and on the service's own page.
    await t.go('/tulong/applications');
    expect(text(t.q('tbody tr')[0])).toContain(WALKIN_TUL);
    await t.go('/services/tulong_municipal_scholarship_program');
    t.click(t.button('Requests (1)'));
    expect(text(t.q('a.row')[0])).toContain(WALKIN_TUL);

    // With a request on it, it can be paused or archived but not deleted.
    t.click(t.button('Overview'));
    t.click(t.button('Pause new requests'));
    expect(text(t.q('.note.warn')[0])).toContain('paused');
    expect(t.q('.banner a.btn.gold')).toHaveLength(0);
    t.click(t.button('Resume'));
    t.click(t.button('Archive'));
    expect(t.button('Delete')).toBeUndefined();
    expect(t.store.byKey(def.key)!.history.map((h) => h.note)).toEqual([
      'Published',
      'Status set to Paused',
      'Status set to Published',
      'Status set to Archived',
    ]);

    t.store.remove(def.key);
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).not.toContain('Municipal Scholarship Program');
  });
});

describe('adding a Dokyu service with a fee', () => {
  it('adds a payment step, holds release until paid, and publishing a change makes version 2', async () => {
    const t = await start();
    await t.go('/dokyu/add-service');
    t.click(t.q('.way')[2]); // start blank
    t.next();
    t.type(t.q('.field.wide input')[0], 'Certificate of Good Moral Character');
    t.next();
    t.click(t.button('Add a step'));
    t.click(t.button('Add a question'));
    t.next();
    t.type(t.q('textarea')[0], 'One (1) valid government-issued ID');
    t.next();
    t.click(t.q<HTMLInputElement>('input[name=fee]')[1]); // a fixed amount
    t.type(t.q('.grid .field input')[2], 'Same day');
    expect(t.q<HTMLButtonElement>('.nav .btn.primary')[0].disabled).toBe(true); // needs an amount
    t.type(t.q('input[type=number]')[0], '75');
    t.next();
    t.next();
    t.next();
    expect(text(t.q('.facts')[0])).toContain('₱75.00 by GCash, Maya, Onsite');
    expect(t.q('.phone .chips button').map(text)).toContain('4. Payment');

    // A draft is not open for requests.
    t.click(t.button('Save as draft'));
    await t.settle();
    const key = 'dokyu_certificate_of_good_moral_character';
    expect(t.router.url).toBe('/services/' + key);
    expect(text(t.q('.note.warn')[0])).toContain('still a draft');
    t.click(t.q('a.btn.primary')[0]); // Continue the draft
    await t.settle();
    expect(t.router.url).toBe('/dokyu/add-service?edit=' + key);
    t.click(t.q('.steps button')[7]);
    t.click(t.button('Publish'));
    await t.settle();
    expect(t.store.byKey(key)).toMatchObject({ status: 'Published', version: 1 });

    // A walk-in request that is not yet paid cannot be marked for release.
    await t.go('/services/' + key + '/new-request');
    const resident = t.q<HTMLSelectElement>('.field select')[0];
    t.pick(resident, resident.options[1].value);
    t.click(t.button('Next'));
    t.type(t.q('.grid .field input')[0], 'For employment');
    t.click(t.button('Next'));
    t.click(t.q('.tick input')[0]);
    t.click(t.button('Next'));
    t.click(t.button('Next')); // payment: not yet
    t.click(t.button('Submit the request'));
    await t.settle();
    expect(t.router.url).toBe('/requests/dokyu/' + WALKIN_DOK);
    t.click(t.button('Start verification'));
    t.click(t.button('Approve'));
    t.confirm();
    expect(t.button('Mark to release').disabled).toBe(true);
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('Record the payment first.');
    t.click(t.button('Payment'));
    t.click(t.button('Record a payment'));
    t.click(t.button('Record ₱75.00'));
    expect(text(t.q('.facts')[0])).toContain('Paid · GCash · ' + PAY_1); // the first way this service takes payment
    expect(t.button('Mark to release').disabled).toBe(false);
    await t.go('/payments/transactions');
    expect(text(t.q('tbody tr')[0])).toContain(PAY_1);

    // Changing a published service makes a new version; the filed request keeps version 1.
    await t.go('/dokyu/add-service?edit=' + key);
    expect(text(t.q('.banner')[0])).toContain('Publishing makes version 2');
    t.click(t.q('.steps button')[7]);
    t.click(t.button('Publish version 2'));
    await t.settle();
    expect(t.store.byKey(key)!.version).toBe(2);
    expect(t.requests.all()[0].version).toBe(1);
    t.store.remove(key);
  });

  it('sets an assessed fee on the request before payment, and can reverse a payment', async () => {
    const t = await start();
    const def = {
      ...blankService('dokyu', 'Super Admin', 'Business & tax'),
      key: 'dokyu_sample_assessed_permit',
      name: 'Sample Assessed Permit',
      status: 'Published' as const,
      days: '3 days',
      fee: 'Assessed by the office',
      payment: { required: true, amount: null, methods: ['GCash', 'Onsite'] },
      requirements: ['One (1) valid government-issued ID'],
    };
    t.store.save(def);
    await t.go('/services/' + def.key + '/new-request');
    const resident = t.q<HTMLSelectElement>('.field select')[0];
    t.pick(resident, resident.options[1].value);
    t.click(t.button('Next'));
    t.click(t.q('.tick input')[0]);
    t.click(t.button('Next'));
    // It cannot be paid at the counter yet: the amount is not known.
    expect(t.q('input[name=pay]')).toHaveLength(1);
    t.click(t.button('Next'));
    t.click(t.button('Submit the request'));
    await t.settle();
    t.click(t.button('Start verification'));
    t.click(t.button('Approve'));
    t.confirm();
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('Set the fee and record the payment first.');

    t.click(t.button('Payment'));
    expect(text(t.q('.facts')[0])).toContain('Assessed by the office · not set yet');
    expect(t.button('Record a payment')).toBeUndefined();
    const side = (label: string) => t.q<HTMLButtonElement>('[aria-labelledby="n-h"] button').find((b) => text(b).startsWith(label))!;
    t.click(t.button('Set the fee'));
    expect(side('Set the fee').disabled).toBe(true);
    t.type(t.q('[aria-labelledby="n-h"] input[type=number]')[0], '350');
    t.click(side('Set the fee'));
    expect(text(t.q('.facts')[0])).toContain('₱350.00');
    t.click(t.button('Record a payment'));
    t.click(t.button('Record ₱350.00'));
    t.click(t.button('Mark to release'));
    expect(text(t.q('.banner .pill.state')[0])).toBe('Ready for pickup');

    // Reversing needs a reason, puts the request back to Approved, and keeps the transaction as Refunded.
    t.click(t.button('Reverse the payment'));
    expect(side('Reverse the payment').disabled).toBe(true);
    t.type(t.q('[aria-labelledby="n-h"] textarea')[0], 'Recorded on the wrong request.');
    t.click(side('Reverse the payment'));
    expect(text(t.q('.banner .pill.state')[0])).toBe('Approved');
    expect(text(t.q('.facts')[0])).toContain('Not yet paid');
    expect(side('Mark to release').disabled).toBe(true);
    await t.go('/payments/transactions');
    expect(text(t.q('tbody tr').find((r) => text(r).includes(PAY_1))!)).toContain('Refunded');

    // Paying again gets a new number; the reversed one is never reused.
    await t.go('/requests/dokyu/' + WALKIN_DOK);
    t.click(t.button('Payment'));
    t.click(t.button('Record a payment'));
    t.click(t.button('Record ₱350.00'));
    expect(text(t.q('.facts')[0])).toContain(PAY_2);
    expect(
      t.requests
        .all()[0]
        .history.map((h) => h.remarks)
        .filter((r) => /Fee|reversed/.test(r)),
    ).toEqual(['Fee assessed at ₱350.00.', 'Payment ' + PAY_1 + ' reversed: Recorded on the wrong request.']);
    t.store.remove(def.key);
  });

  it('keeps a view-only person out of the builder', async () => {
    const t = await start('viewer');
    // DOKYU-TWO-SERVICES: only the Super Admin may add a Dokyu service, even by typed address.
    await t.go('/dokyu/add-service');
    expect(text(t.q('main')[0] ?? document.body)).toContain("You don't have access to this page");
    expect(t.q('.nav')).toHaveLength(0);
  });
});

describe('a request from the app', () => {
  it('opens from the queue on its own page, under its tab, and can be rejected with a reason', async () => {
    const t = await start();
    await t.go('/dokyu/request-queue');
    const link = t.q<HTMLAnchorElement>('[aria-labelledby="d-h"] a.btn')[0];
    expect(text(link)).toBe('Open the full record');
    t.click(link);
    await t.settle();
    expect(t.router.url).toMatch(/^\/requests\/dokyu\/DOK-/);
    expect(text(t.q('.banner')[0])).toContain('filed in the mobile app');
    const doc = t.harness.routeNativeElement!.ownerDocument.body;
    expect(doc.querySelector('nav.side a.tab.active')!.textContent!.trim()).toBe('Dokyu');
    expect(doc.querySelector('nav.side ul a.active')!.textContent!.trim()).toBe('Request queue');

    // Rejecting needs a reason the resident will read, as in the app.
    // FE-13: the suggested reason has a [placeholder] to complete, so it cannot be sent as it is.
    t.click(t.button('Reject'));
    t.confirm();
    expect(t.q('[role=dialog]')).toHaveLength(1);
    expect(text(t.q('[role=dialog] .ferr')[0])).toContain('square brackets');
    t.type(t.q('[role=dialog] textarea')[0], 'The ID submitted does not match the registered name.');
    t.type(t.q('[role=dialog] textarea')[1], ''); // with no guidance, the resident reads the standard line
    t.confirm();
    expect(t.q('[role=dialog]')).toHaveLength(0);
    expect(text(t.q('.banner .pill.state')[0])).toBe('Rejected');
    expect(text(t.q('.note.warn')[0])).toContain('What they can do: Submit a new');
    // A rejection can be appealed once.
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('Record an appeal');

    // Someone whose barangays do not include it cannot open it.
    const id = t.router.url.split('/').pop()!;
    t.access.signIn('editor1');
    await t.go('/requests/dokyu/' + id);
    expect(text(t.q('h1')[0])).toBe('That request is not here');
  });
});

describe('who can apply, and when', () => {
  const def = () => ({ ...blankService('tulong', 'Super Admin', 'Education'), name: 'Sample program', status: 'Published' as const });

  it('closes a service outside its window, when its slots are taken, or when it is not published', () => {
    const d = def();
    expect(closedReason(d, '2026-10-03', 0)).toBe('');
    expect(closedReason({ ...d, status: 'Paused' }, '2026-10-03', 0)).toContain('paused');
    const dated = { ...d, window: { mode: 'dates' as const, from: '2026-11-01', to: '2026-11-30', slots: 2 } };
    expect(closedReason(dated, '2026-10-03', 0)).toBe('The window opens on 2026-11-01.');
    expect(closedReason(dated, '2026-12-01', 0)).toBe('The window closed on 2026-11-30.');
    expect(closedReason(dated, '2026-11-15', 2)).toBe('All 2 slots are taken.');
  });

  it('turns away a resident outside the rules, with the reason', () => {
    const d = { ...def(), eligibility: { minAge: 16, maxAge: 25, barangays: ['Tawad'], oncePer: 'year' as const } };
    const ok = { barangay: 'Tawad', age: 18, verified: true, already: false };
    expect(ineligibleReason(d, ok)).toBe('');
    expect(ineligibleReason(d, { ...ok, verified: false })).toBe('Only verified residents can apply.');
    expect(ineligibleReason(d, { ...ok, barangay: 'Bacolod' })).toContain('only for residents of Tawad');
    expect(ineligibleReason(d, { ...ok, age: 30 })).toContain('25 years old or younger');
    expect(ineligibleReason(d, { ...ok, already: true })).toBe('This resident already applied this year.');
  });

  it('shows a conditional question only for the chosen answer', () => {
    const f = {
      key: 'course',
      label: 'Course',
      type: 'text' as const,
      required: true,
      visibleWhenKey: 'type',
      visibleWhenValueIn: ['Private'],
    };
    expect(isVisible(f, {})).toBe(false);
    expect(isVisible(f, { type: 'Private' })).toBe(true);
  });
});
