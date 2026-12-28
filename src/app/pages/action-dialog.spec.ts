import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { routes } from '../app.routes';
import { AccessService, Person } from '../core/access';
import { DECISION_COPY, fillRemark, placeholderAt, remarkProblem } from '../core/action-remarks';
import { API_CONFIG } from '../core/api-config';
import { ApiError } from '../core/api-client';
import { FilesApi } from '../core/files-api';
import { RequestStore } from '../core/request-store';
import { RequestDetail, ServicesApi } from '../core/services-api';
import { until } from '../../testing/until';
import { decisionErrors } from './action-dialog';
import { LiveRequestPage, requestError } from './live/request-page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const key = (k: string, shift = false) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true }));

describe('FE-13 decision remarks (core/action-remarks)', () => {
  const ctx = { program: 'Medical AICS', reference: 'TUL-2026-0001', noun: 'application' as const, requirement: 'Valid ID', days: 30 };

  it('fills a template from the request and leaves the [placeholders] for staff', () => {
    expect(fillRemark(DECISION_COPY.approve.text.suggestions[0].text, ctx)).toBe(
      'Your application for Medical AICS is approved. We will tell you in the app when it is ready to claim.',
    );
    expect(fillRemark(DECISION_COPY.flag.text.suggestions[0].text, ctx)).toBe(
      'Please upload a clearer copy of your Valid ID. The current file is hard to read.',
    );
    expect(fillRemark('{requirement}', { ...ctx, requirement: '' })).toBe('[name the requirement]');
    expect(placeholderAt('The [name the requirement] you sent')).toEqual([4, 26]);
  });

  it('applies the server rules: required minimums, the 1000 limit, and no placeholder left', () => {
    expect(remarkProblem('', DECISION_COPY.approve.text)).toBe(''); // an approval may have no remarks
    expect(remarkProblem('  ', DECISION_COPY.reject.text)).toContain('cannot be empty');
    expect(remarkProblem('Too short', DECISION_COPY.reject.text)).toContain('at least 10 characters (now 9)');
    expect(remarkProblem('Blur', DECISION_COPY.flag.text)).toContain('at least 5');
    expect(remarkProblem('Blurry', DECISION_COPY.flag.text)).toBe('');
    expect(remarkProblem('x'.repeat(1001), DECISION_COPY.approve.text)).toContain('1000 characters or fewer');
    expect(remarkProblem('The ID is not accepted because [say why].', DECISION_COPY.reject.text)).toContain('square brackets');
  });

  it('every suggestion fits the rules once its placeholders are filled, and none states an amount or a date', () => {
    for (const c of Object.values(DECISION_COPY)) {
      expect(c.text.suggestions.length).toBeGreaterThanOrEqual(2);
      expect(c.text.suggestions.length).toBeLessThanOrEqual(4);
      for (const s of [...c.text.suggestions, ...(c.guidance?.suggestions ?? [])]) {
        const filled = fillRemark(s.text, ctx).replace(/\[[^\]]*\]/g, 'the details');
        expect(remarkProblem(filled, { min: c.text.min, max: c.text.max })).toBe('');
        expect(s.text).not.toMatch(/₱|\d{1,2}:\d{2}|\b20\d\d\b|Monday|Friday/);
      }
    }
  });

  it('puts a server field error on its field and reads only the code', () => {
    const reason = decisionErrors(new ApiError(400, 'REASON_REQUIRED', 'Any server wording', { field: 'reason' }), 'reject', requestError);
    expect(reason).toEqual({
      message: 'Some details need fixing. Reason the resident will read: write at least 10 characters.',
      fields: { text: 'Write at least 10 characters.' },
    });
    const long = decisionErrors(
      new ApiError(400, 'VALIDATION_FAILED', '', [{ path: '/guidance', message: 'Too big: expected string to have <=1000 characters' }]),
      'reject',
      requestError,
    );
    expect(long.message).toBe('Some details need fixing. What they can do next: use 1000 characters or fewer.');
    expect(long.fields).toEqual({ guidance: 'Use 1000 characters or fewer.' });
    const remarks = decisionErrors(
      new ApiError(400, 'VALIDATION_FAILED', '', [{ path: '/remarks', message: 'Too big: expected string to have <=1000 characters' }]),
      'approve',
      requestError,
    );
    expect(remarks.message).toContain('Remarks the resident will read (Optional): use 1000 characters or fewer.');
    expect(remarks.fields).toEqual({ text: 'Use 1000 characters or fewer.' });
    expect(decisionErrors(new ApiError(409, 'ALREADY_FLAGGED', ''), 'flag', requestError).fields).toEqual({
      requirement: 'This requirement is already flagged. Choose another one.',
    });
    expect(
      decisionErrors(new ApiError(409, 'STEP_BLOCKED', 'Tick every mandatory requirement as received first'), 'approve', requestError),
    ).toEqual({ message: 'That step is blocked for now.', fields: {} });
  });
});

/** The sample build: a Tulong application worked by the Super Admin. */
async function local() {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn('sa');
  const requests = TestBed.inject(RequestStore);
  const body = document.body;
  const q = <T extends Element>(sel: string) => Array.from(body.querySelectorAll<T>('main ' + sel));
  const dialog = () => body.querySelector<HTMLElement>('main [role=dialog]');
  const button = (label: string, within = 'main') =>
    Array.from(body.querySelectorAll<HTMLButtonElement>(within + ' button')).find((b) => text(b) === label)!;
  const click = (el: HTMLElement) => {
    el.focus();
    el.click();
    harness.detectChanges();
  };
  const type = (el: Element, value: string) => {
    (el as HTMLTextAreaElement).value = value;
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
    harness.detectChanges();
  };
  const rec = requests.create(
    {
      tab: 'tulong',
      item: 'Educational AICS',
      resident: 'Sample Resident 05',
      barangay: 'Jamorawon',
      serviceKey: '',
      version: 1,
      answers: [],
      requirements: [
        { label: 'Certificate of Enrollment', received: false, flag: '' },
        { label: 'Valid ID', received: false, flag: '' },
      ],
      payment: { required: false, fee: 'Free', method: '', reference: '' },
    },
    'Super Admin',
  );
  await harness.navigateByUrl('/requests/tulong/' + rec.id);
  harness.detectChanges();
  click(button('Start verification'));
  const saved = () => localStorage.getItem('milagros-admin.requests.v1');
  const now = () => requests.find('tulong', rec.id)!;
  return { harness, body, q, dialog, button, click, type, rec, saved, now, requests };
}

/** E2E 24 Dec 2026: a file is ticked only after it was opened in Preview, so each one is opened and closed first. */
function previewAll(t: Awaited<ReturnType<typeof local>>) {
  for (const b of t.q<HTMLButtonElement>('.req button[aria-label^="Preview "]')) {
    t.click(b);
    t.click(t.q<HTMLButtonElement>('[role=dialog] button[aria-label=Close]')[0]);
  }
}

describe('FE-13 confirmation dialog, sample build', () => {
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    localStorage.clear();
  });

  it('opens Approve with its suggested remark, and Cancel or Escape change nothing', async () => {
    const t = await local();
    const before = t.saved();
    const approve = t.button('Approve');
    expect(approve.disabled).toBe(true); // requirements first, as before
    t.click(t.q<HTMLButtonElement>('[role=tab]').find((b) => text(b).startsWith('Requirements'))!);
    previewAll(t);
    for (const box of t.q<HTMLInputElement>('.req input[type=checkbox]')) t.click(box);
    const ticked = t.saved();
    expect(ticked).not.toBe(before);

    t.click(t.button('Approve'));
    const d = t.dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(text(d.querySelector('#' + d.getAttribute('aria-labelledby')))).toBe('Approve this application');
    expect(text(d.querySelector('.what'))).toBe('Educational AICS · ' + t.rec.id + ' · Sample Resident 05');
    expect(text(d.querySelector('#' + d.getAttribute('aria-describedby')))).toBe(
      'The application moves to Approved. The resident gets a notice and reads these remarks in the app.',
    );
    const box = d.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(box.value).toBe('Your application for Educational AICS is approved. We will tell you in the app when it is ready to claim.');
    expect(Number(box.getAttribute('rows'))).toBeGreaterThanOrEqual(6);
    expect(document.activeElement).toBe(box);
    expect(text(d.querySelector('.count'))).toBe(box.value.length + ' / 1000');
    expect(Array.from(d.querySelectorAll('.sug')).map(text)).toEqual([
      'Approved, wait for notice',
      'Requirements complete',
      'Keep the reference',
    ]);

    t.click(t.button('Cancel', 'main [role=dialog]'));
    expect(t.dialog()).toBeNull();
    expect(t.now().history.map((h) => h.status)).toEqual(['Submitted', 'Under Verification']);
    expect(t.saved()).toBe(ticked); // nothing saved
    expect(document.activeElement).toBe(t.button('Approve')); // focus goes back

    t.click(t.button('Approve'));
    t.type(t.dialog()!.querySelector('textarea')!, 'Edited, then abandoned.');
    key('Escape');
    t.harness.detectChanges();
    expect(t.dialog()).toBeNull();
    expect(t.saved()).toBe(ticked);
    expect(t.now().history).toHaveLength(2);
  });

  it('confirms an approval with a chosen suggestion, an edit, or nothing at all', async () => {
    const t = await local();
    t.click(t.q<HTMLButtonElement>('[role=tab]').find((b) => text(b).startsWith('Requirements'))!);
    previewAll(t);
    for (const box of t.q<HTMLInputElement>('.req input[type=checkbox]')) t.click(box);
    t.click(t.button('Approve'));
    t.click(t.button('Keep the reference', 'main [role=dialog]'));
    const box = t.dialog()!.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(box.value).toBe('Your application ' + t.rec.id + ' is approved. Please keep this reference number for when you claim it.');
    expect(t.button('Keep the reference', 'main [role=dialog]').getAttribute('aria-pressed')).toBe('true');
    t.type(box, ''); // erased completely: allowed for an approval
    expect(text(t.dialog()!.querySelector('.count'))).toBe('0 / 1000');
    t.click(t.button('Approve', 'main [role=dialog]'));
    expect(t.dialog()).toBeNull();
    expect(t.now().history.at(-1)).toMatchObject({ status: 'Approved', actor: 'Super Admin', remarks: '' });
    expect(text(t.q('.banner .pill')[0])).toBe('Approved');
  });

  it('blocks a rejection until the reason is real, then saves the edited reason and guidance', async () => {
    const t = await local();
    t.click(t.button('Reject'));
    const d = t.dialog()!;
    const [reason, guidance] = Array.from(d.querySelectorAll<HTMLTextAreaElement>('textarea'));
    expect(reason.value).toBe('The [name the requirement] you sent cannot be accepted because [say why].');
    expect(reason.selectionStart).toBe(4); // the first placeholder is selected, ready to type over
    expect(reason.selectionEnd).toBe(26);
    expect(guidance.value).toBe(
      'If you think this decision is wrong, you can appeal it once in the app within 30 days. You can also submit a new Educational AICS application.',
    );
    expect(text(d)).toContain('Required, at least 10 characters.');
    expect(Array.from(d.querySelectorAll('.sug')).map(text)).toEqual([
      'Requirement not accepted',
      'Not eligible',
      'Details do not match ID',
      'Service reason 1',
      'Service reason 2',
      'Appeal or apply again',
      'Apply again with the document',
      'Apply when complete',
    ]);

    const go = () => t.click(t.button('Reject', 'main [role=dialog]'));
    go();
    expect(t.dialog()).not.toBeNull();
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    const err = d.querySelector('#' + reason.getAttribute('aria-describedby')!.split(' ')[1]);
    expect(text(err)).toBe('Replace the words in [square brackets] with the real details.');
    expect(document.activeElement).toBe(reason);
    t.type(reason, '');
    expect(text(d.querySelector('.ferr'))).toContain('cannot be empty'); // never silently refilled
    expect(reason.value).toBe('');
    t.type(reason, 'Too short');
    expect(text(d.querySelector('.ferr'))).toContain('at least 10 characters (now 9)');
    t.type(reason, 'The Certificate of Enrollment you sent is for the last school year.');
    t.click(t.button('Apply again with the document', 'main [role=dialog]'));
    go();
    expect(text(d.querySelectorAll('.ferr')[0])).toContain('square brackets'); // the guidance still has one
    expect(guidance.getAttribute('aria-invalid')).toBe('true');
    expect(t.now().history).toHaveLength(2);
    t.type(guidance, 'Prepare a copy for this school year, then submit a new Educational AICS application.');
    go();
    expect(t.dialog()).toBeNull();
    expect(t.now()).toMatchObject({
      adminRemarks: 'The Certificate of Enrollment you sent is for the last school year.',
      guidance: 'Prepare a copy for this school year, then submit a new Educational AICS application.',
    });
    expect(t.now().history.at(-1)).toMatchObject({
      status: 'Rejected',
      remarks: 'The Certificate of Enrollment you sent is for the last school year.',
    });
  });

  it('flags the requirement it was opened from, and the suggestion follows the requirement picked', async () => {
    const t = await local();
    t.click(t.q<HTMLButtonElement>('[role=tab]').find((b) => text(b).startsWith('Requirements'))!);
    const flag = t.q<HTMLButtonElement>('.req button').find((b) => b.getAttribute('aria-label') === 'Flag Valid ID')!;
    t.click(flag);
    const d = t.dialog()!;
    expect(text(d.querySelector('h2'))).toBe('Flag a requirement');
    const pick = d.querySelector<HTMLSelectElement>('select')!;
    expect(pick.value).toBe('Valid ID');
    const box = d.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(box.value).toBe('Please upload a clearer copy of your Valid ID. The current file is hard to read.');
    t.click(t.button('Expired', 'main [role=dialog]'));
    t.type(pick, 'Certificate of Enrollment');
    expect(box.value).toBe('Your Certificate of Enrollment has expired. Please upload a copy that is still valid.');
    t.type(box, 'Blur');
    t.click(t.button('Flag requirement', 'main [role=dialog]'));
    expect(text(d.querySelector('.ferr'))).toContain('at least 5 characters');
    t.type(pick, 'Valid ID');
    expect(box.value).toBe('Blur'); // typed text is never replaced
    t.type(box, 'The photo of your Valid ID is cut off at the bottom.');
    t.click(t.button('Flag requirement', 'main [role=dialog]'));
    expect(t.dialog()).toBeNull();
    expect(t.now().requirements[1]).toMatchObject({
      label: 'Valid ID',
      flag: 'The photo of your Valid ID is cut off at the bottom.',
      received: false,
    });
    expect(t.now().history.at(-1)).toMatchObject({
      status: 'Under Review',
      remarks: 'Valid ID: The photo of your Valid ID is cut off at the bottom.',
    });
    // The flagged requirement has no Flag button; the other one still does.
    expect(
      t
        .q('.req button')
        .map((b) => b.getAttribute('aria-label'))
        .filter((l) => l!.startsWith('Flag')),
    ).toEqual(['Flag Certificate of Enrollment']);
  });

  it('keeps Tab inside the dialog', async () => {
    const t = await local();
    t.click(t.button('Reject'));
    const items = Array.from(t.dialog()!.querySelectorAll<HTMLElement>('button, textarea'));
    items.at(-1)!.focus();
    key('Tab');
    expect(document.activeElement).toBe(items[0]);
    key('Tab', true);
    expect(document.activeElement).toBe(items.at(-1));
    t.button('Approve')?.focus(); // anywhere outside: the next Tab comes back in
    (document.activeElement as HTMLElement | null)?.blur();
    key('Tab');
    expect(t.dialog()!.contains(document.activeElement)).toBe(true);
  });
});

/** The API build, with the request service mocked so every call and its body can be checked. */
function live(over: Partial<RequestDetail> = {}) {
  const person: Person = {
    id: 'mswdo2',
    name: 'MSWDO Staff 2',
    role: 'MSWDO staff',
    superAdmin: false,
    scope: ['Tawad'],
    tabs: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Process', 'Approve'] } } },
  };
  const step = (label: string, action: string, to: string, danger = false) => ({ label, action, to, danger, allowed: true, blocked: '' });
  const d = {
    id: 'tul-9',
    reference_no: 'TUL-2026-0099',
    kind: 'tulong',
    service_key: 'tulong_medical',
    item: 'Medical AICS',
    type_name: 'Medical Assistance (AICS)',
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    status: 'Under Verification',
    stage: 1,
    submitted_at: '2026-11-09T01:00:00Z',
    source: 'Mobile App',
    handled_by: 'lgu',
    claimed_by_user_id: null,
    claimed_by_name: null,
    open_flags: 0,
    requires_payment: false,
    paid: false,
    appeal_state: null,
    can_work: true,
    version: 7,
    answers: [],
    history: [],
    missing_actions: [],
    wrong_level: false,
    appeal: null,
    release: null,
    rejection: null,
    payment: { required: false, fee: 'Free', needs_fee: false, paid: false, method: null, reference: null },
    requirements: [
      { label: 'Valid ID', mandatory: true, received: true, flag: null, file_ids: [] },
      { label: 'Medical certificate', mandatory: true, received: true, flag: null, file_ids: [] },
    ],
    steps: [
      step('Approve', 'Approve', 'Approved'),
      step('Flag a requirement', 'Process', 'Under Review'),
      step('Reject', 'Approve', 'Rejected', true),
    ],
    ...over,
  } as unknown as RequestDetail;
  let answer: (v: RequestDetail | Error) => void = () => {};
  const services = {
    request: vi.fn().mockResolvedValue(d),
    transition: vi.fn(() => new Promise<RequestDetail>((ok, no) => (answer = (v) => (v instanceof Error ? no(v) : ok(v))))),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab: 'tulong', id: 'tul-9' })) } },
      { provide: ServicesApi, useValue: services },
      { provide: FilesApi, useValue: { sample: false, meta: vi.fn(), bytes: vi.fn() } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveRequestPage);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const dialog = () => el.querySelector<HTMLElement>('[role=dialog]');
  const button = (label: string, within: ParentNode = el) =>
    Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find((b) => text(b) === label);
  const press = (label: string, within?: ParentNode) => {
    const b = button(label, within)!;
    b.focus();
    b.click();
    tick();
  };
  const type = (box: Element, v: string) => {
    (box as HTMLTextAreaElement).value = v;
    box.dispatchEvent(new Event(box.tagName === 'SELECT' ? 'change' : 'input'));
    tick();
  };
  const done = (status: string, more: Partial<RequestDetail> = {}) =>
    answer({ ...d, status, version: d.version + 1, steps: [], ...more } as RequestDetail);
  const fail = (e: Error) => answer(e);
  return { el, tick, dialog, button, press, type, services, done, fail, d };
}

describe('FE-13 confirmation dialog, API build', () => {
  it('calls nothing until Confirm, then sends the edited approval remarks and shows progress', async () => {
    const t = live();
    await until(() => !!t.button('Approve'), t.tick);
    t.press('Approve');
    expect(t.dialog()).not.toBeNull();
    expect(text(t.dialog()!.querySelector('.what'))).toBe('Medical Assistance (AICS) · TUL-2026-0099 · Synthetic Resident');
    t.press('Cancel', t.dialog()!);
    t.press('Approve');
    key('Escape');
    t.tick();
    expect(t.dialog()).toBeNull();
    expect(t.services.transition).not.toHaveBeenCalled();

    t.press('Approve');
    t.type(t.dialog()!.querySelector('textarea')!, '  Approved. Please wait for the notice in the app.  ');
    t.press('Approve', t.dialog()!);
    expect(t.services.transition).toHaveBeenCalledTimes(1);
    expect(t.services.transition).toHaveBeenCalledWith(
      'tul-9',
      { to: 'Approved', version: 7, remarks: 'Approved. Please wait for the notice in the app.' },
      expect.any(Function),
    );
    await until(() => text(t.dialog()?.querySelector('button.go')) === 'Saving…', t.tick);
    expect(t.dialog()!.getAttribute('aria-busy')).toBe('true');
    expect(t.button('Cancel', t.dialog()!)!.disabled).toBe(true);
    key('Escape'); // nothing closes while it is being saved
    t.tick();
    expect(t.dialog()).not.toBeNull();
    t.done('Approved');
    await until(() => !t.dialog() && t.el.textContent!.includes('Approved. The resident sees it in the app.'), t.tick);
  });

  it('sends a rejection with the reason and guidance exactly as edited, and leaves an erased guidance out', async () => {
    const t = live();
    await until(() => !!t.button('Reject'), t.tick);
    t.press('Reject');
    const [reason, guidance] = Array.from(t.dialog()!.querySelectorAll<HTMLTextAreaElement>('textarea'));
    t.press('Not eligible', t.dialog()!);
    expect(reason.value).toBe('Your application for Medical Assistance (AICS) cannot be approved because [say which rule is not met].');
    t.type(reason, 'Your application for Medical Assistance (AICS) cannot be approved because the medical certificate is not signed.');
    t.type(guidance, '');
    t.press('Reject', t.dialog()!);
    expect(t.services.transition).toHaveBeenCalledWith(
      'tul-9',
      {
        to: 'Rejected',
        version: 7,
        reason: 'Your application for Medical Assistance (AICS) cannot be approved because the medical certificate is not signed.',
      },
      expect.any(Function),
    );
    t.done('Rejected');
    await until(() => !t.dialog(), t.tick);
  });

  // Kim, 28 Dec 2026: what was approved is not rejected; its approval is withdrawn. The status sent is still Rejected.
  it.each(['Approved', 'Mark to Release'])('withdraws the approval of a request that is %s, with a reason', async (status) => {
    const history = ['Submitted', 'Under Verification', status].map((s) => ({
      status: s,
      at: '2026-11-09T01:00:00Z',
      remarks: null,
      actor: 'A',
    }));
    const t = live({
      status,
      history,
      steps: [{ label: 'Withdraw approval', action: 'Approve', to: 'Rejected', danger: true, allowed: true, blocked: '' }],
    } as unknown as Partial<RequestDetail>);
    await until(() => !!t.button('Withdraw approval'), t.tick);
    expect(t.button('Reject')).toBeUndefined();
    t.press('Withdraw approval');
    expect(text(t.dialog()!)).toContain('Withdraw the approval of this application');
    expect(text(t.dialog()!)).toContain('the resident is told the approval was withdrawn');
    // The suggested words have a [part] to fill in first.
    t.press('Withdraw approval', t.dialog()!);
    expect(t.services.transition).not.toHaveBeenCalled();
    const box = t.dialog()!.querySelector('textarea')!;
    box.value = 'The certificate was issued to someone else.';
    box.dispatchEvent(new Event('input'));
    t.tick();
    t.press('Withdraw approval', t.dialog()!);
    expect(t.services.transition).toHaveBeenCalledWith(
      'tul-9',
      expect.objectContaining({ to: 'Rejected', version: 7, reason: 'The certificate was issued to someone else.' }),
      expect.any(Function),
    );
    t.done('Rejected', {
      history: [
        ...history,
        { status: 'Rejected', at: '2026-11-10T01:00:00Z', remarks: 'The certificate was issued to someone else.', actor: 'B' },
      ],
      rejection: { reason: 'The certificate was issued to someone else.', guidance: null, rejected_at: '2026-11-10T01:00:00Z' },
      steps: [],
    } as unknown as Partial<RequestDetail>);
    await until(() => !t.dialog(), t.tick);
    expect(text(t.el)).toContain('Approval withdrawn. The resident was told why.');
    expect(text(t.el)).toContain('Approval withdrawn. Reason given to the resident:');
  });

  it('sends the flagged requirement and reason, opened from that requirement', async () => {
    const t = live();
    // FE-15: the tab shows how many requirements were received.
    await until(() => !!t.button('Requirements 2/2'), t.tick);
    t.press('Requirements 2/2');
    const flag = Array.from(t.el.querySelectorAll<HTMLButtonElement>('.req button')).find(
      (b) => b.getAttribute('aria-label') === 'Flag Medical certificate',
    )!;
    flag.click();
    t.tick();
    expect(t.dialog()!.querySelector<HTMLSelectElement>('select')!.value).toBe('Medical certificate');
    t.press('Name does not match', t.dialog()!);
    t.press('Flag requirement', t.dialog()!);
    expect(t.services.transition).toHaveBeenCalledWith(
      'tul-9',
      {
        to: 'Under Review',
        version: 7,
        requirement: 'Medical certificate',
        reason: 'The name on your Medical certificate does not match your application. Please upload the correct document.',
      },
      expect.any(Function),
    );
  });

  it('keeps the dialog open on a server refusal and puts the error on the right field', async () => {
    const t = live();
    await until(() => !!t.button('Reject'), t.tick);
    t.press('Reject');
    const [reason, guidance] = Array.from(t.dialog()!.querySelectorAll<HTMLTextAreaElement>('textarea'));
    t.type(reason, 'The medical certificate is not signed.');
    t.press('Reject', t.dialog()!);
    t.fail(new ApiError(400, 'REASON_REQUIRED', 'Give the reason for rejecting (at least 10 characters)', { field: 'reason' }));
    await until(() => !!t.dialog()?.querySelector('[role=alert]'), t.tick);
    expect(text(t.dialog()!.querySelector('[role=alert]'))).toBe(
      'Some details need fixing. Reason the resident will read: write at least 10 characters.',
    );
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(text(t.dialog()!.querySelector('#' + reason.getAttribute('aria-describedby')!.split(' ')[1]))).toBe(
      'Write at least 10 characters.',
    );
    await until(() => document.activeElement === reason, t.tick);
    expect(t.el.querySelector('.note.bad')).toBeNull(); // said once, in the dialog

    t.press('Reject', t.dialog()!);
    t.fail(
      new ApiError(400, 'VALIDATION_FAILED', 'Validation failed', [
        { path: '/guidance', message: 'Too big: expected string to have <=1000 characters' },
      ]),
    );
    await until(() => guidance.getAttribute('aria-invalid') === 'true', t.tick);
    expect(text(t.dialog()!.querySelector('[role=alert]'))).toBe(
      'Some details need fixing. What they can do next: use 1000 characters or fewer.',
    );
    expect(reason.getAttribute('aria-invalid')).toBe('false');
    t.type(guidance, 'Submit a new application with a signed certificate.');
    expect(guidance.getAttribute('aria-invalid')).toBe('false'); // an edit clears the server's field error
    t.press('Reject', t.dialog()!);
    expect(t.services.transition).toHaveBeenLastCalledWith(
      'tul-9',
      {
        to: 'Rejected',
        version: 7,
        reason: 'The medical certificate is not signed.',
        guidance: 'Submit a new application with a signed certificate.',
      },
      expect.any(Function),
    );
  });

  it('sends an appeal decision with its reason', async () => {
    const step = (label: string, to: string, danger = false) => ({ label, action: 'Approve', to, danger, allowed: true, blocked: '' });
    const t = live({
      status: 'Under Review',
      appeal_state: 'open',
      steps: [step('Grant the appeal', 'Under Verification'), step('Deny the appeal', 'Rejected', true)],
      appeal: {
        grounds: 'The certificate was signed.',
        filed_at: '2026-11-10T01:00:00Z',
        state: 'open',
        decision: null,
        decided_at: null,
        decided_by: null,
        filed_by: 'Resident',
        rejected_by: 'MSWDO Staff 1',
        rejected_by_user_id: null,
      },
    } as Partial<RequestDetail>);
    await until(() => !!t.button('Deny the appeal'), t.tick);
    t.press('Deny the appeal');
    expect(text(t.dialog()!.querySelector('h2'))).toBe('Deny the appeal');
    t.type(
      t.dialog()!.querySelector('textarea')!,
      'We checked your appeal again. The decision stands because the certificate is still unsigned.',
    );
    t.press('Deny the appeal', t.dialog()!);
    expect(t.services.transition).toHaveBeenCalledWith(
      'tul-9',
      {
        to: 'Rejected',
        version: 7,
        reason: 'We checked your appeal again. The decision stands because the certificate is still unsigned.',
      },
      expect.any(Function),
    );
  });
});

describe('FE-13 flag dialog when the list changes under it', () => {
  it('will not send a requirement someone else flagged while the dialog was open', async () => {
    const { ActionDialog } = await import('./action-dialog');
    const f = TestBed.createComponent(ActionDialog);
    const sent: unknown[] = [];
    f.componentRef.setInput('kind', 'flag');
    f.componentRef.setInput('ctx', {
      noun: 'application',
      program: 'Medical Assistance (AICS)',
      reference: 'TUL-2026-0001',
      days: 30,
      requirement: '',
    });
    f.componentRef.setInput('requirements', [
      { label: 'Valid ID', flagged: false },
      { label: 'Medical certificate', flagged: false },
    ]);
    f.componentRef.setInput('preselect', 'Medical certificate');
    f.componentInstance.confirm.subscribe((v) => sent.push(v));
    f.detectChanges();
    // Another staff member flags it; the page reloads the list into the open dialog.
    f.componentRef.setInput('requirements', [
      { label: 'Valid ID', flagged: false },
      { label: 'Medical certificate', flagged: true },
    ]);
    f.detectChanges();
    const go = Array.from(f.nativeElement.querySelectorAll('button')).find(
      (b) => text(b as Element) === 'Flag requirement',
    ) as HTMLButtonElement;
    go.click();
    f.detectChanges();
    expect(sent).toEqual([]);
    expect(text(f.nativeElement)).toContain('This requirement is already flagged. Choose another one.');
    f.destroy();
  });
});
