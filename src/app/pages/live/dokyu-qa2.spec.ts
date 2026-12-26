import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { dateTime, placeholderDate } from '../../core/dates';
import { FilesApi } from '../../core/files-api';
import { Payment, RequestDetail, ServiceDetail, ServicesApi } from '../../core/services-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { DokyuQueueBoard } from '../board/dokyu-queue-board';
import { RequestRequirements, ReqRow, TICK_NOTE, requirementKind } from '../request-requirements';
import { LivePayments } from './payments';
import { LiveRequestPage } from './request-page';
import { LiveServicePage } from './service-page';

/** FE-18: the portal findings of QA-02 (Dokyu end to end). All people and records are synthetic. */

const cashier = (roleKey: string, scope: Person['scope'], dokyuItems: Record<string, string[]>): Person => ({
  id: roleKey,
  name: 'Synthetic ' + roleKey,
  role: roleKey,
  roleKey,
  superAdmin: false,
  scope,
  tabs: {
    payments: { subs: ['transactions'], items: { Transactions: ['View', 'Refund'] } },
    dokyu: { subs: ['request-queue'], items: dokyuItems },
  },
});
/** The municipal Treasurer as the backend's role gives it: its own Dokyu items, not the civil registry's. */
const treasurer = cashier('treasurer', 'lgu', { Cedula: ['View', 'Process', 'Approve', 'Release'] });
/** A Barangay Treasurer of Tawad: View on the barangay documents only. */
const tawadTreasurer = cashier('barangay-treasurer', ['Tawad'], { 'Barangay Clearance': ['View'] });

const pay = (id: string, over: Partial<Payment> = {}) =>
  ({
    id,
    ref: 'PAY-2026-' + id.padStart(4, '0'),
    request_id: 'req-' + id,
    request_reference: 'DOK-2026-' + id.padStart(4, '0'),
    method: 'Onsite',
    provider: 'counter',
    amount_centavos: 15500,
    amount: '₱155.00',
    status: 'pending',
    paid_at: null,
    refunded_centavos: 0,
    created_at: '2026-11-17T01:00:00Z',
    barangay: 'Tawad',
    item: 'Live Birth copy',
    handled_by: 'lgu',
    refunds: [],
    or_number: null,
    version: 1,
    ...over,
  }) as Payment;
const CATALOGUE = {
  dokyu: [
    {
      key: 'dokyu_mcro_live_birth',
      kind: 'dokyu',
      item: 'Live Birth copy',
      name: 'Certificate of Live Birth (Certified Copy)',
      status: 'Published',
      requirements: [],
    },
  ],
  tulong: [],
};

function transactions(person: Person, list: Payment[], api: Partial<Record<keyof ServicesApi, unknown>> = {}) {
  const services = {
    payments: vi.fn().mockResolvedValue({ items: list, next_cursor: null }),
    catalogue: vi.fn().mockResolvedValue(CATALOGUE),
    markPaid: vi.fn(),
    refund: vi.fn(),
    ...api,
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      { provide: ServicesApi, useValue: services },
    ],
  });
  const fixture = TestBed.createComponent(LivePayments);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const row = (ref: string) => [...el.querySelectorAll('tbody tr')].find((r) => r.firstElementChild?.textContent?.trim() === ref)!;
  const button = (scope: Element | Document, text: string) =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  const text = () => document.body.textContent!.replace(/\s+/g, ' ');
  return { fixture, el, tick, row, button, text, services };
}

describe('FE-18 (QA-02 HIGH) Transactions never takes a payment for a closed request', () => {
  it('hides Mark paid when the request is cancelled or rejected, and says why', async () => {
    const t = transactions(treasurer, [
      pay('1', { request_status: 'Cancelled' }),
      pay('2', { request_status: 'Rejected' }),
      pay('3', { request_status: 'Approved' }),
    ]);
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    expect(t.button(t.row('PAY-2026-0001'), 'Mark paid')).toBeUndefined();
    expect(t.row('PAY-2026-0001').textContent).toContain('The request is cancelled, so nothing is collected.');
    expect(t.button(t.row('PAY-2026-0002'), 'Mark paid')).toBeUndefined();
    expect(t.button(t.row('PAY-2026-0003'), 'Mark paid')).toBeTruthy();
  });

  it('keeps the Expired label on a voided payment and says why, and marks a paid one owed back as Refund due beside Refund', async () => {
    const voided = pay('1', {
      status: 'expired',
      request_status: 'Cancelled',
      events: [
        { type: 'created', at: 'x' },
        { type: 'voided', at: 'y' },
      ],
    });
    const owed = pay('2', { status: 'paid', paid_at: '2026-11-17T02:00:00Z', request_status: 'Rejected', refund_due: true });
    const t = transactions(treasurer, [voided, owed, pay('3', { status: 'expired' })]);
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    expect(t.row('PAY-2026-0001').querySelector('.pill')?.textContent?.trim()).toBe('Expired');
    expect(t.row('PAY-2026-0001').textContent).toContain('Not collected: the request closed before it was paid.');
    expect(t.row('PAY-2026-0003').querySelector('.pill')?.textContent?.trim()).toBe('Expired');
    expect(t.row('PAY-2026-0003').textContent).not.toContain('Not collected');
    const cells = t.row('PAY-2026-0002').lastElementChild!;
    expect(cells.textContent).toContain('Refund due');
    expect(t.button(cells, 'Refund')).toBeTruthy();
    t.button(cells, 'Refund')!.click();
    t.tick();
    expect(document.querySelector('[role=alertdialog]')!.textContent).toContain(
      'The request is rejected, so the resident gets this money back.',
    );
  });

  it('says how long the refund reason must be while Refund stays off (E2E 24 Dec 2026, bug 10)', async () => {
    const owed = pay('2', { status: 'paid', paid_at: '2026-11-17T02:00:00Z', request_status: 'Rejected', refund_due: true });
    const t = transactions(treasurer, [owed]);
    await until(() => !!t.row('PAY-2026-0002'), t.tick);
    t.button(t.row('PAY-2026-0002').lastElementChild!, 'Refund')!.click();
    t.tick();
    const dialog = document.querySelector('[role=alertdialog]')!;
    const box = dialog.querySelector('textarea')!;
    const hint = () => dialog.querySelector('#refund-reason-h')!.textContent!.trim();
    expect(box.getAttribute('aria-describedby')).toBe('refund-reason-h');
    expect(hint()).toBe('Required, at least 5 characters (now 0).');
    box.value = 'Typo';
    box.dispatchEvent(new Event('input'));
    t.tick();
    expect(hint()).toBe('Required, at least 5 characters (now 4).');
    expect(t.button(dialog, 'Refund')!.disabled).toBe(true);
    box.value = 'Typed on the wrong request.';
    box.dispatchEvent(new Event('input'));
    t.tick();
    expect(hint()).toBe('Required, at least 5 characters.');
    expect(t.button(dialog, 'Refund')!.disabled).toBe(false);
  });

  it('asks before Mark paid, and only the confirmation sends it', async () => {
    const markPaid = vi.fn().mockResolvedValue(pay('3', { status: 'paid', paid_at: '2026-11-17T03:00:00Z', or_number: '0012345' }));
    const t = transactions(treasurer, [pay('3', { request_status: 'Approved' })], { markPaid });
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    t.button(t.row('PAY-2026-0003'), 'Mark paid')!.click();
    t.tick();
    expect(markPaid).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('Mark PAY-2026-0003 paid?');
    expect(dialog.textContent).toContain('₱155.00 in cash for DOK-2026-0003, Certificate of Live Birth (Certified Copy)');
    // Kim, 25 Dec 2026: off until the paper receipt's number is in, and it says why.
    expect(t.button(dialog, 'Mark paid')!.disabled).toBe(true);
    expect(dialog.textContent).toContain('Official Receipt no.');
    expect(dialog.textContent).toContain('Required, 3 to 40 characters (now 0).');
    const or = document.querySelector<HTMLInputElement>('[role=alertdialog] input')!;
    or.value = ' 0012345 ';
    or.dispatchEvent(new Event('input'));
    t.tick();
    t.button(dialog, 'Mark paid')!.dispatchEvent(new Event('click'));
    await until(() => markPaid.mock.calls.length === 1 && t.text().includes('PAY-2026-0003 marked paid.'), t.tick);
    expect(document.querySelector('[role=alertdialog]')).toBeNull();
    expect(markPaid.mock.calls[0][1]).toBe('0012345');
    expect(t.text()).toContain('OR no. 0012345');
  });

  it('a 409 REQUEST_CLOSED (the request closed meanwhile) is worded by its code and the list is read again', async () => {
    const markPaid = vi.fn().mockRejectedValue(new ApiError(409, 'REQUEST_CLOSED', 'The request is Cancelled'));
    const t = transactions(treasurer, [pay('3', { request_status: 'Approved' })], { markPaid });
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    t.button(t.row('PAY-2026-0003'), 'Mark paid')!.click();
    t.tick();
    const or = document.querySelector<HTMLInputElement>('[role=alertdialog] input')!;
    or.value = ' 0012345 ';
    or.dispatchEvent(new Event('input'));
    t.tick();
    t.button(document.querySelector('[role=alertdialog]')!, 'Mark paid')!.dispatchEvent(new Event('click'));
    await until(() => t.text().includes(describeError(new ApiError(409, 'REQUEST_CLOSED', 'x'))), t.tick);
    expect(t.text()).toContain(
      'This request is closed (cancelled, rejected or released), so it takes no payment. The list has been reloaded.',
    );
    expect(t.text()).not.toContain('The request is Cancelled');
    await until(() => (t.services.payments as ReturnType<typeof vi.fn>).mock.calls.length >= 2, t.tick);
  });
});

describe('Transactions on a slow line (review, 25 Dec 2026)', () => {
  const dialog = () => document.querySelector<HTMLElement>('[role=alertdialog]');

  it('keeps the receipt number typed for a payment that did not go through, and empties the box only for another one', async () => {
    const markPaid = vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'Network error'));
    const list = [pay('3', { request_status: 'Approved' }), pay('4', { request_status: 'Approved' })];
    const t = transactions(treasurer, list, { markPaid });
    await until(() => !!t.row('PAY-2026-0004'), t.tick);
    const ask = (ref: string) => {
      t.button(t.row(ref), 'Mark paid')!.click();
      t.tick();
      return dialog()!.querySelector('input')!;
    };
    const or = ask('PAY-2026-0003');
    or.value = '0012345';
    or.dispatchEvent(new Event('input'));
    t.tick();
    t.button(dialog()!, 'Mark paid')!.dispatchEvent(new Event('click'));
    const why = "The server can't be reached. Check your connection and try again.";
    await until(() => t.text().includes(why) && !t.button(t.row('PAY-2026-0003'), 'Mark paid')!.disabled, t.tick);
    expect(dialog()).toBeNull();
    // The line above the table can be out of sight, so the reason comes as a toast too.
    const toasts = TestBed.inject(Toasts);
    expect(toasts.list().map((x) => [x.tone, x.text])).toEqual([['error', why]]);
    toasts.clear();
    expect(ask('PAY-2026-0003').value).toBe('0012345');
    t.button(dialog()!, 'Cancel')!.click();
    t.tick();
    expect(ask('PAY-2026-0004').value).toBe('');
  });

  it('reads the list again after a refund, so a fee that waits at the counter again is on it', async () => {
    const paid = pay('2', { status: 'paid', paid_at: '2026-11-17T02:00:00Z', request_status: 'Under Verification' });
    const refunded = { ...paid, status: 'refunded', refunded_centavos: 15500, version: 2 } as Payment;
    const again = pay('5', { request_status: 'Under Verification' });
    const payments = vi
      .fn()
      .mockResolvedValueOnce({ items: [paid], next_cursor: null })
      .mockResolvedValue({ items: [again, refunded], next_cursor: null });
    const t = transactions(treasurer, [], { payments, refund: vi.fn().mockResolvedValue(refunded) });
    await until(() => !!t.row('PAY-2026-0002'), t.tick);
    t.button(t.row('PAY-2026-0002'), 'Refund')!.click();
    t.tick();
    const reason = dialog()!.querySelector('textarea')!;
    reason.value = 'Recorded on the wrong request.';
    reason.dispatchEvent(new Event('input'));
    t.tick();
    t.button(dialog()!, 'Refund')!.dispatchEvent(new Event('click'));
    await until(() => !!t.row('PAY-2026-0005'), t.tick);
    expect(t.button(t.row('PAY-2026-0005'), 'Mark paid')).toBeTruthy();
    expect(t.row('PAY-2026-0002').textContent).toContain('Refunded');
    expect(t.text()).toContain('PAY-2026-0002 refunded.');
  });

  it('shows the list of the filter pressed last, in whatever order the answers arrive', async () => {
    const answer: Record<string, (v: unknown) => void> = {};
    const payments = vi.fn((q: { status?: string }) =>
      q.status ? new Promise((done) => (answer[q.status!] = done)) : Promise.resolve({ items: [], next_cursor: null }),
    );
    const t = transactions(treasurer, [], { payments });
    await until(() => t.text().includes('No payments yet.'), t.tick);
    const load = vi.spyOn(t.fixture.componentInstance, 'load');
    for (const filter of ['Paid', 'Refunded', 'Pending']) {
      t.button(t.el, filter)!.click();
      t.tick();
    }
    expect(Object.keys(answer)).toEqual(['paid', 'refunded', 'pending']);
    // An older answer first: not shown, and the page still waits for the newest one.
    answer['paid']({ items: [pay('1', { status: 'paid' })], total: 90, next_cursor: 'more' });
    await load.mock.results[0].value;
    t.tick();
    expect(t.row('PAY-2026-0001')).toBeUndefined();
    const list = t.el.querySelector('[aria-labelledby="tx-h"]')!;
    expect(list.getAttribute('aria-busy')).toBe('true');
    answer['pending']({ items: [pay('4', { request_status: 'Approved' })], total: 1, next_cursor: null });
    await until(() => !!t.row('PAY-2026-0004'), t.tick);
    // An older answer last: the pending payments, their count and their pages stay.
    answer['refunded']({ items: [pay('2', { status: 'refunded' })], total: 80, next_cursor: 'more' });
    await load.mock.results[1].value;
    t.tick();
    expect(t.row('PAY-2026-0004')).toBeTruthy();
    expect(t.row('PAY-2026-0002')).toBeUndefined();
    expect(list.querySelector('.muted')!.textContent!.trim()).toBe('1 payment');
    expect(t.button(t.el, 'Show more payments')).toBeUndefined();
  });
});

describe('FE-18 (QA-02 LOW) Transactions names the service, not its access item', () => {
  it('shows the catalog name, and the item when the catalog does not list it', async () => {
    const t = transactions(treasurer, [pay('1'), pay('2', { item: 'Barangay Clearance' })]);
    await until(() => !!t.row('PAY-2026-0002') && t.row('PAY-2026-0001').textContent!.includes('Certificate of Live Birth'), t.tick);
    expect(t.row('PAY-2026-0001').textContent).not.toContain('Live Birth copy');
    expect(t.row('PAY-2026-0002').textContent).toContain('Barangay Clearance');
  });
});

describe('FE-18 (QA-02 MEDIUM) the Request column links only to a request the cashier can open', () => {
  it("the municipal Treasurer gets plain text for a civil-registry request and a link for one of the office's own items", async () => {
    const t = transactions(treasurer, [pay('1'), pay('2', { item: 'Cedula' })]);
    await until(() => !!t.row('PAY-2026-0002'), t.tick);
    expect(t.row('PAY-2026-0001').querySelector('a')).toBeNull();
    expect(t.row('PAY-2026-0001').textContent).toContain('DOK-2026-0001');
    expect(t.row('PAY-2026-0002').querySelector('a')?.getAttribute('href')).toBe('/requests/dokyu/req-2');
  });

  it('a Barangay Treasurer gets no link for a municipal service or for another barangay', async () => {
    const t = transactions(tawadTreasurer, [
      pay('1'),
      pay('2', { item: 'Barangay Clearance', handled_by: 'barangay' }),
      pay('3', { item: 'Barangay Clearance', handled_by: 'barangay', barangay: 'Bacolod' }),
    ]);
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    expect(t.row('PAY-2026-0001').querySelector('a')).toBeNull();
    expect(t.row('PAY-2026-0002').querySelector('a')).not.toBeNull();
    expect(t.row('PAY-2026-0003').querySelector('a')).toBeNull();
  });
});

describe('FE-18 (QA-02 LOW) a requirement written in Purpose is not a missing file', () => {
  const rows: ReqRow[] = [
    { label: 'One (1) valid government-issued ID', optional: false, received: false, state: 'missing', reason: '', fileIds: [] },
    {
      label: 'Details of the record being requested (sample: confirm with the office)',
      optional: false,
      received: false,
      state: 'missing',
      reason: '',
      fileIds: [],
    },
  ];
  function list(r: ReqRow[], purpose: string) {
    TestBed.configureTestingModule({ providers: [{ provide: FilesApi, useValue: { sample: false, meta: vi.fn(), bytes: vi.fn() } }] });
    const fixture = TestBed.createComponent(RequestRequirements);
    fixture.componentRef.setInput('rows', r);
    fixture.componentRef.setInput('purpose', purpose);
    fixture.componentRef.setInput('canTick', true);
    fixture.componentRef.setInput('note', TICK_NOTE);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, row: (i: number) => el.querySelectorAll('li.req')[i] as HTMLElement };
  }

  it("reads the app's wording the way the app does", () => {
    expect(requirementKind('Details of the record being requested (names of husband and wife, date of marriage)')).toBe('details');
    expect(requirementKind('Brief interview / social case study with the MSWDO')).toBe('office');
    expect(requirementKind('One (1) valid government-issued ID')).toBe('file');
    // The server's own mark, whatever the wording.
    expect(requirementKind('Home visit', 'office')).toBe('office');
  });

  it('asks staff to check the details in Purpose, shows them, and has no Missing chip', () => {
    const t = list(rows, 'Juan Dela Cruz (sample), born 1 Jan 2000 in Milagros');
    const details = t.row(1);
    expect(details.textContent).toContain('Check the record details in Purpose:');
    expect(details.textContent).toContain('Juan Dela Cruz (sample), born 1 Jan 2000 in Milagros');
    expect(details.textContent).not.toContain('No file uploaded');
    expect(details.textContent).not.toContain('Missing');
    expect(details.querySelector('.pill')?.textContent?.trim()).toBe('To check');
    expect(details.querySelector('input[type=checkbox]')).not.toBeNull();
    // The file requirement keeps its file wording.
    expect(t.row(0).textContent).toContain('No file uploaded for this requirement.');
    expect(t.el.textContent).toContain('Open each file, or read the details in Purpose, before you tick it.');
  });

  it("the office's own work has no Flag, and nothing without a file reads Replaced (25 Dec 2026)", () => {
    const office: ReqRow = { ...rows[0], label: 'Brief interview / social case study', state: 'replaced' };
    const t = list([{ ...rows[0], state: 'replaced' }, office, rows[1]], 'Sample details');
    t.fixture.componentRef.setInput('canFlag', true);
    t.fixture.detectChanges();
    const flags = [0, 1, 2].map((i) => !!t.row(i).querySelector('[aria-label^="Flag "]'));
    expect(flags).toEqual([true, false, true]);
    expect([0, 1].map((i) => t.row(i).querySelector('.pill')?.textContent?.trim())).toEqual(['Missing', 'To check']);
  });

  it('a ticked details requirement reads Checked; with no Purpose it says none were written', () => {
    const t = list([{ ...rows[1], received: true, state: 'received' }], '');
    expect(t.row(0).querySelector('.pill')?.textContent?.trim()).toBe('Checked');
    expect(t.row(0).textContent).toContain('none were written');
  });
});

describe('E2E 24 Dec 2026: a file requirement is ticked only after its file was opened in Preview', () => {
  const id: ReqRow = {
    label: 'One (1) valid government-issued ID',
    optional: false,
    received: false,
    state: 'missing',
    reason: '',
    fileIds: [],
  };
  function list(r: ReqRow[]) {
    TestBed.configureTestingModule({ providers: [{ provide: FilesApi, useValue: { sample: true, meta: vi.fn(), bytes: vi.fn() } }] });
    const fixture = TestBed.createComponent(RequestRequirements);
    fixture.componentRef.setInput('rows', r);
    fixture.componentRef.setInput('canTick', true);
    fixture.componentRef.setInput('note', TICK_NOTE);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const box = () => el.querySelector('li.req input[type=checkbox]') as HTMLInputElement;
    return { fixture, el, box };
  }

  it('the tick box stays off, saying why, until Preview has shown the file', () => {
    const t = list([id]);
    expect(t.box().disabled).toBe(true);
    expect(t.box().title).toBe('Open the file in Preview first');
    (t.el.querySelector('li.req .acts button') as HTMLButtonElement).click();
    t.fixture.detectChanges();
    t.fixture.componentInstance.preview.set(null);
    t.fixture.detectChanges();
    expect(t.box().disabled).toBe(false);
    expect(t.box().title).toBe('');
  });

  it('a requirement already ticked can be unticked without opening it again', () => {
    const t = list([{ ...id, received: true, state: 'received' }]);
    expect(t.box().disabled).toBe(false);
  });
});

const detail = (over: Partial<RequestDetail> = {}) =>
  ({
    id: 'req-1',
    reference_no: 'DOK-2026-0001',
    kind: 'dokyu',
    service_key: 'dokyu_mcro_live_birth',
    item: 'Live Birth copy',
    type_name: 'Certificate of Live Birth (Certified Copy)',
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    status: 'Under Verification',
    stage: 2,
    submitted_at: '2026-11-17T01:00:00Z',
    source: 'Mobile App',
    handled_by: 'lgu',
    claimed_by_user_id: null,
    claimed_by_name: null,
    open_flags: 0,
    requires_payment: true,
    paid: false,
    appeal_state: null,
    can_work: true,
    version: 4,
    answers: [],
    history: [],
    missing_actions: [],
    wrong_level: false,
    appeal: null,
    release: null,
    rejection: null,
    requirements: [],
    steps: [],
    payment: { required: true, fee: '₱155.00', needs_fee: false, paid: false, method: 'GCash', reference: null },
    ...over,
  }) as unknown as RequestDetail;
const registrar: Person = {
  id: 'mcr',
  name: 'Synthetic registrar',
  role: 'Civil Registrar staff',
  roleKey: 'civil-registrar-staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { dokyu: { subs: ['request-queue'], items: { 'Live Birth copy': ['View', 'Process', 'Approve', 'Release'] } } },
};

function requestPage(person: Person, request: unknown) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab: 'dokyu', id: 'req-1' })) } },
      { provide: ServicesApi, useValue: { request } },
      { provide: FilesApi, useValue: { sample: false, meta: vi.fn(), bytes: vi.fn() } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveRequestPage);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const tab = (name: string) =>
    [...el.querySelectorAll('[role=tab]')].find((b) => b.textContent!.trim().startsWith(name)) as HTMLButtonElement | undefined;
  return { fixture, el, tick, tab, text: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe("FE-18 (QA-02 LOW) the Payment tab words the resident's method", () => {
  it('GCash or Maya: paid in the app, not at the counter', async () => {
    const t = requestPage(registrar, vi.fn().mockResolvedValue(detail()));
    await until(() => !!t.tab('Payment'), t.tick);
    t.tab('Payment')!.click();
    t.tick();
    expect(t.text()).toContain('Not yet paid · by GCash in the app');
    expect(t.text()).toContain('The resident chose GCash. It shows as paid here once their GCash payment goes through in the app.');
    expect(t.text()).not.toContain('records this payment at the counter');
  });
  it('a request paid and then cancelled says the money is owed back, and offers no payment', async () => {
    const owed = detail({
      status: 'Cancelled',
      payment: {
        required: true,
        fee: '₱155.00',
        needs_fee: false,
        paid: false,
        method: 'Onsite',
        reference: null,
        refund_due: true,
        refund_payment_ids: ['pay-4'],
      },
    } as Partial<RequestDetail>);
    const t = requestPage(registrar, vi.fn().mockResolvedValue(owed));
    await until(() => !!t.tab('Payment'), t.tick);
    t.tab('Payment')!.click();
    t.tick();
    expect(t.text()).toContain('Paid, then the request was cancelled');
    expect(t.text()).toContain('Refund due The resident paid before the request closed.');
    expect(t.text()).not.toContain('records this payment at the counter');
    // The registrar cannot open Transactions: no link there.
    expect(t.el.querySelector('a[href^="/payments/transactions"]')).toBeNull();
  });
  it('a cashier who can open Transactions gets a link to refund it there', async () => {
    const owed = detail({
      status: 'Rejected',
      payment: {
        required: true,
        fee: '₱155.00',
        needs_fee: false,
        paid: false,
        method: 'Onsite',
        reference: null,
        refund_due: true,
        refund_payment_ids: ['pay-4'],
      },
    } as Partial<RequestDetail>);
    const cashierWithQueue: Person = {
      ...registrar,
      roleKey: 'treasurer',
      tabs: { ...registrar.tabs, payments: { subs: ['transactions'], items: { Transactions: ['View', 'Refund'] } } },
    };
    const t = requestPage(cashierWithQueue, vi.fn().mockResolvedValue(owed));
    await until(() => !!t.tab('Payment'), t.tick);
    t.tab('Payment')!.click();
    t.tick();
    expect(t.el.querySelector('a[href^="/payments/transactions"]')?.getAttribute('href')).toBe('/payments/transactions?status=refund_due');
  });
  it('Onsite keeps the counter wording', async () => {
    const t = requestPage(
      registrar,
      vi.fn().mockResolvedValue(
        detail({
          payment: { required: true, fee: '₱155.00', needs_fee: false, paid: false, method: 'Onsite', reference: null },
        } as Partial<RequestDetail>),
      ),
    );
    await until(() => !!t.tab('Payment'), t.tick);
    t.tab('Payment')!.click();
    t.tick();
    expect(t.text()).toContain("The Municipal Treasurer's Office records this payment at the counter.");
  });
});

describe('FE-18 (QA-02 LOW) History shows the time, and notes apart from steps', () => {
  it('each entry has its date and time; a note (kind: note) reads Note instead of repeating the status', async () => {
    const history = [
      { status: 'Submitted', at: '2026-11-17T01:05:00Z', remarks: null, actor: 'Synthetic Resident', kind: 'step' },
      {
        status: 'Submitted',
        at: '2026-11-17T02:30:00Z',
        remarks: 'Payment PAY-2026-0001 received (GCash).',
        actor: 'Synthetic Resident',
        kind: 'note',
      },
      { status: 'Under Verification', at: '2026-11-17T03:00:00Z', remarks: null, actor: 'Civil Registrar staff' },
    ];
    const t = requestPage(registrar, vi.fn().mockResolvedValue(detail({ history } as Partial<RequestDetail>)));
    await until(() => !!t.tab('History'), t.tick);
    t.tab('History')!.click();
    t.tick();
    const items = [...t.el.querySelectorAll('.hist li')];
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain('17 Nov 2026, 9:05 AM');
    expect(items[1].querySelector('.pill')?.textContent?.trim()).toBe('Note');
    expect(items[1].textContent).toContain('17 Nov 2026, 10:30 AM');
    expect(items[2].querySelector('.pill')?.textContent?.trim()).toBe('Under Verification');
  });
});

describe('FE-18 core/dates.ts', () => {
  it('dateTime writes a Manila date and time; placeholderDate spots the epoch', () => {
    expect(dateTime('2026-11-17T07:42:00Z')).toBe('17 Nov 2026, 3:42 PM');
    expect(dateTime('2026-11-17')).toBe('17 Nov 2026');
    expect(dateTime('')).toBe('');
    expect(placeholderDate(new Date(0).toISOString())).toBe(true);
    expect(placeholderDate('2026-11-17T07:42:00Z')).toBe(false);
  });
});

const service = (over: Partial<ServiceDetail> = {}) =>
  ({
    key: 'dokyu_brgy_clearance',
    kind: 'dokyu',
    item: 'Barangay Clearance',
    status: 'Published',
    published_version: 2,
    draft_version: null,
    live: {
      key: 'dokyu_brgy_clearance',
      kind: 'dokyu',
      name: 'Barangay Clearance',
      group: 'Barangay',
      office: 'Barangay Hall',
      fee: '₱50.00',
      days: '1-2 working days',
      requirements: [],
      process: [],
      handledBy: 'barangay',
      description: '',
      status: 'Published',
    },
    draft: null,
    optional_requirements: [],
    can_manage: false,
    versions: [
      { version: 1, published_at: new Date(0).toISOString(), published_by: 'Seed' },
      { version: 2, published_at: '2026-11-16T06:00:00Z', published_by: 'Super Admin' },
    ],
    ...over,
  }) as unknown as ServiceDetail;

function servicePage(d: ServiceDetail) {
  const sa: Person = { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(sa), signedIn: signal(sa) } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ key: d.key })) } },
      {
        provide: ServicesApi,
        useValue: {
          service: vi.fn().mockResolvedValue(d),
          catalogue: vi.fn().mockResolvedValue({ dokyu: [], tulong: [] }),
          targets: vi.fn().mockResolvedValue({}),
        },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveServicePage);
  const el = fixture.nativeElement as HTMLElement;
  return { tick: () => fixture.detectChanges(), text: () => el.textContent!.replace(/\s+/g, ' '), el, page: fixture.componentInstance };
}

describe('FE-18 (QA-02 LOW) a service page has no 1970 date and marks a sample fee as the app does', () => {
  it('the first version reads In the starting list; a real publish keeps its date', async () => {
    const t = servicePage(service());
    await until(() => t.text().includes('Publishing history'), t.tick);
    expect(t.text()).not.toContain('1970');
    expect(t.text()).toContain('In the starting list');
    expect(t.text()).not.toContain('Seeded');
    expect(t.text()).toContain('Published 16 Nov 2026 by Super Admin');
  });
  it('a service switched back on shows its fee and time as samples until it is published again', async () => {
    const t = servicePage(service({ sample_values: true }));
    await until(() => t.text().includes('Publishing history'), t.tick);
    expect(t.text()).toContain('₱50.00 · Sample: confirm with the office');
    expect(t.text()).toContain('1-2 working days · Sample: confirm with the office');
  });
  it.each([
    ['dokyu', false],
    ['tulong', true],
  ] as const)('the Pause question names relief packs for a program, never for a document (%s, 26 Dec 2026)', async (kind, packs) => {
    const t = servicePage(service({ kind }));
    await until(() => t.text().includes('Publishing history'), t.tick);
    const body = (t.page as unknown as { moveCopy(m: 'pause'): { body: string } }).moveCopy('pause').body;
    expect(body).toContain('Requests already filed carry on as usual.');
    expect(body.includes('relief packs')).toBe(packs);
  });
  it('without the flag the fee is shown as it is', async () => {
    const t = servicePage(service());
    await until(() => t.text().includes('Publishing history'), t.tick);
    expect(t.text()).not.toContain('Sample: confirm with the office');
  });
});

describe('FE-18 (QA-02 LOW) the request queue: closed requests stop waiting, every pill has its count', () => {
  const row = (id: string, status: string) => ({
    ...detail({
      id,
      reference_no: 'DOK-2026-' + id.padStart(4, '0'),
      status,
      submitted_at: '2026-11-01T01:00:00Z',
    } as Partial<RequestDetail>),
  });
  it('a Released or Cancelled row shows no waiting time; Released, Rejected and All are counted like the rest', async () => {
    const requests = vi.fn().mockImplementation((q: { status: string; limit: number }) =>
      Promise.resolve(
        q.limit === 1
          ? {
              items: [],
              total: q.status === 'all' ? 9 : q.status === 'Released' ? 3 : q.status === 'Rejected' ? 2 : 1,
              next_cursor: null,
            }
          : { items: [row('1', 'Released'), row('2', 'Cancelled'), row('3', 'Approved')], total: 3, next_cursor: null },
      ),
    );
    const sa: Person = { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: { current: signal(sa), signedIn: signal(sa), scopeFilter: signal('ALL'), barangaysFor: () => null, tabs: signal([]) },
        },
        {
          provide: ServicesApi,
          useValue: {
            requests,
            request: vi.fn().mockResolvedValue(detail()),
            catalogue: vi.fn().mockResolvedValue({ dokyu: [], tulong: [] }),
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
      ],
    });
    const fixture = TestBed.createComponent(DokyuQueueBoard);
    const el = fixture.nativeElement as HTMLElement;
    const tick = () => fixture.detectChanges();
    const tr = (ref: string) =>
      [...el.querySelectorAll('tbody tr')].find((r) =>
        r
          .querySelector('.rowpick .s')
          ?.textContent?.trim()
          .startsWith(ref + ' '),
      ) as HTMLElement | undefined;
    const pill = (label: string) =>
      [...el.querySelectorAll('[aria-label="Filter by status"] button, app-board-tabs button')].find(
        (b) => b.firstChild?.textContent?.trim() === label,
      ) as HTMLElement | undefined;
    await until(() => !!tr('DOK-2026-0003') && !!pill('Released')?.querySelector('.n'), tick);
    expect(tr('DOK-2026-0001')!.children[2].textContent!.trim()).toBe('—Not waiting');
    expect(tr('DOK-2026-0002')!.children[2].textContent!.trim()).toBe('—Not waiting');
    expect(tr('DOK-2026-0003')!.children[2].textContent).toMatch(/\d+ days/);
    expect(tr('DOK-2026-0002')!.querySelector('.rowpick .s')?.textContent).toContain('Not paid');
    expect(tr('DOK-2026-0003')!.querySelector('.rowpick .s')?.textContent).toContain('To pay');
    expect(pill('Released')!.querySelector('.n')?.textContent).toBe('3');
    expect(pill('Rejected')!.querySelector('.n')?.textContent).toBe('2');
    expect(pill('All')!.querySelector('.n')?.textContent).toBe('9');
  });
});
