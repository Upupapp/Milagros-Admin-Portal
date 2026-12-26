import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { DECISION_COPY, fillRemark } from '../../core/action-remarks';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { FilesApi } from '../../core/files-api';
import { ResidentsApi } from '../../core/residents-api';
import { Payment, RequestDetail, SAMPLE_SUFFIX, ServiceDetail, ServicesApi, readFee } from '../../core/services-api';
import { until } from '../../../testing/until';
import { DokyuQueueBoard } from '../board/dokyu-queue-board';
import { LivePayments } from './payments';
import { LiveRequestPage, requestError } from './request-page';
import { LiveServicePage } from './service-page';
import { LiveWalkIn } from './walk-in';

/** Payments, walk-ins and the request page after the full test of 25 Dec 2026. All people and records are synthetic. */
const ITEM = 'Live Birth copy';
const RECORD = 'Details of the record being requested';
const sa: Person = { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} };
const registrar: Person = {
  id: 'mcr',
  name: 'Synthetic registrar',
  role: 'Civil Registrar staff',
  roleKey: 'civil-registrar-staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { dokyu: { subs: ['request-queue'], items: { [ITEM]: ['View', 'Process', 'Approve', 'Release'] } } },
};
const treasurer: Person = {
  ...registrar,
  id: 'treasurer',
  roleKey: 'treasurer',
  tabs: {
    payments: { subs: ['transactions'], items: { Transactions: ['View', 'Refund'] } },
    dokyu: { subs: ['request-queue'], items: { Cedula: ['View'] } },
  },
};
const orUsed = () => new ApiError(409, 'OR_NUMBER_USED', 'Used', { field: 'or_number', payment_ref: 'PAY-2026-0016' });
const OR_USED = 'This Official Receipt no. is already on payment PAY-2026-0016. Check the number on the paper receipt.';

function mount<T>(
  page: Type<T>,
  person: Person,
  services: Record<string, unknown>,
  params: Record<string, string> = {},
  query: Record<string, string> = {},
) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      {
        provide: ActivatedRoute,
        useValue: { paramMap: new BehaviorSubject(convertToParamMap(params)), snapshot: { queryParamMap: convertToParamMap(query) } },
      },
      {
        provide: ServicesApi,
        useValue: {
          catalogue: vi.fn().mockResolvedValue({ dokyu: [{ key: 'birth', item: ITEM, name: ITEM, status: 'Published' }], tulong: [] }),
          ...services,
        },
      },
      { provide: FilesApi, useValue: { sample: false, meta: vi.fn(), bytes: vi.fn() } },
      { provide: ResidentsApi, useValue: {} },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(page);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const button = (label: string, scope: Element = el) =>
    [...scope.querySelectorAll('button')].filter((b) => b.textContent!.trim().startsWith(label)).at(-1) as HTMLButtonElement;
  const press = (label: string, scope?: Element) => {
    button(label, scope).click();
    tick();
  };
  const field = (label: string) =>
    [...el.querySelectorAll('label')].find((l) => l.textContent!.includes(label))?.querySelector('input') as HTMLInputElement;
  const type = (box: HTMLInputElement | HTMLTextAreaElement, v: string) => {
    box.value = v;
    box.dispatchEvent(new Event('input'));
    tick();
  };
  return { el, tick, text, button, press, field, type, page: fixture.componentInstance as any };
}

const request = (over: Partial<RequestDetail> = {}) =>
  ({
    id: 'req-1',
    reference_no: 'DOK-2026-0001',
    kind: 'dokyu',
    item: ITEM,
    type_name: ITEM,
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    status: 'Under Verification',
    submitted_at: '2026-11-17T01:00:00Z',
    source: 'Mobile App',
    handled_by: 'lgu',
    open_flags: 0,
    version: 4,
    answers: [],
    history: [],
    missing_actions: [],
    requirements: [],
    steps: [],
    payment: { required: true, fee: '₱121.00', needs_fee: false, paid: false, method: 'Onsite', reference: null },
    request: { fee_assessed: true },
    ...over,
  }) as unknown as RequestDetail;
const unset = { required: true, fee: 'Assessed by the office', needs_fee: true, paid: false, method: 'Onsite', reference: null };

async function requestPage(person: Person, r: RequestDetail, services: Record<string, unknown> = {}, tab = 'Payment') {
  const t = mount(LiveRequestPage, person, { request: vi.fn().mockResolvedValue(r), ...services }, { tab: r.kind, id: r.id });
  await until(() => !!t.button(tab), t.tick);
  t.press(tab);
  return t;
}

describe('The fee of a request (PAY-03, PAY-16)', () => {
  it('sends the centavos typed, never a rounded fee, and refuses what is not an amount', async () => {
    const assessFee = vi.fn().mockResolvedValue(request());
    const t = await requestPage(registrar, request({ payment: unset }), { assessFee });
    t.type(t.field('Fee for this request'), '120.505');
    expect(t.text()).toContain('Enter the fee in pesos, from 1 to 1,000,000 (for example 120 or 120.50).');
    expect(t.button('Set the fee').disabled).toBe(true);
    t.type(t.field('Fee for this request'), '120.50');
    t.press('Set the fee');
    expect(assessFee).toHaveBeenCalledWith('req-1', 120.5);
  });
  it('says so when an older server takes whole pesos only', async () => {
    const assessFee = vi.fn().mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'Whole pesos'));
    const t = await requestPage(registrar, request({ payment: unset }), { assessFee });
    t.type(t.field('Fee for this request'), '120.50');
    t.press('Set the fee');
    await until(() => t.text().includes('Centavos cannot be saved yet. Enter the fee in whole pesos.'), t.tick);
  });
  it('can be corrected until it is paid, but a fixed fee cannot', async () => {
    const assessFee = vi.fn().mockResolvedValue(request());
    let t = await requestPage(registrar, request(), { assessFee });
    t.press('Change the fee');
    expect(t.field('Fee for this request').value).toBe('121.00');
    t.type(t.field('Fee for this request'), '155');
    t.press('Save the new fee');
    expect(assessFee).toHaveBeenCalledWith('req-1', 155);
    await until(() => !!t.button('Change the fee'), t.tick);
    for (const r of [request({ request: {} }), request({ payment: { ...request().payment, paid: true } })]) {
      TestBed.resetTestingModule();
      t = await requestPage(registrar, r);
      expect(t.button('Change the fee')).toBeUndefined();
    }
  });
});

describe('The Payment and Details tabs', () => {
  it('says beside the field which payment already has the receipt number (PAY-10)', async () => {
    const t = await requestPage(treasurerWithItem(), request(), { pay: vi.fn().mockRejectedValue(orUsed()) });
    t.type(t.field('Official Receipt no.'), 'OR-1001');
    t.press('Record');
    await until(() => !!t.el.querySelector('#or-used'), t.tick);
    expect(t.el.querySelector('#or-used')!.textContent).toBe(OR_USED);
    expect(t.field('Official Receipt no.').value).toBe('OR-1001');
    t.type(t.field('Official Receipt no.'), 'OR-1002');
    expect(t.el.querySelector('#or-used')).toBeNull();
  });
  it('a request the server opens for the Treasurer offers the counter payment, whatever the resident chose (PAY-01)', async () => {
    for (const method of ['Onsite', 'GCash', null]) {
      TestBed.resetTestingModule();
      const t = await requestPage(treasurer, request({ payment: { ...request().payment, method } as RequestDetail['payment'] }));
      expect(t.field('Official Receipt no.'), String(method)).toBeTruthy();
      expect(t.button('Record ₱121.00'), String(method)).toBeTruthy();
    }
  });
  it('says when the fee was paid twice, and when it was refunded (PAY-04)', async () => {
    const paid = { ...request().payment, paid: true, reference: 'PAY-2026-0022' };
    const other_refund = { state: 'due' as const, amount_centavos: 12100, amount: '₱121.00' };
    let t = await requestPage(registrar, request({ payment: { ...paid, refund_due: true }, request: { other_refund } }));
    expect(t.text()).toContain('Paid twice · Onsite · PAY-2026-0022');
    expect(t.text()).toContain("Another payment already pays the current fee. The Municipal Treasurer's Office refunds it.");
    TestBed.resetTestingModule();
    t = await requestPage(sa, request({ handled_by: 'barangay', payment: { ...paid, refund_due: true } }));
    expect(t.text()).toContain("The Barangay Tawad Treasurer's Office refunds it.");
    TestBed.resetTestingModule();
    const refund = { state: 'refunded' as const, amount_centavos: 12100, amount: '₱121.00' };
    t = await requestPage(registrar, request({ status: 'Released', payment: paid, request: { refund } }));
    expect(t.text()).toContain('Refunded ₱121.00 · PAY-2026-0022');
  });
  it('an old amount paid before the new fee reads Paid, not Paid twice; so does an older server that sends no amount', async () => {
    const payment = { ...request().payment, fee: '₱120.50', paid: true, reference: 'PAY-2026-0022', refund_due: true };
    const other_refund = { state: 'due' as const, amount_centavos: 10025, amount: '₱100.25' };
    for (const r of [{ other_refund }, {}]) {
      TestBed.resetTestingModule();
      const t = await requestPage(registrar, request({ payment, request: r }));
      expect(t.text()).toContain('Paid · Onsite · PAY-2026-0022');
      expect(t.text()).not.toContain('twice');
      expect(t.text()).toContain("Another payment already pays the current fee. The Municipal Treasurer's Office refunds it.");
    }
  });
  it('an earlier payment of the same amount is never said not to cover the fee', async () => {
    const refund = { state: 'due' as const, amount_centavos: 12100, amount: '₱121.00' };
    // The same amount, and an older server that does not send it.
    for (const r of [{ refund, fee_centavos: 12100 }, { refund }, {}]) {
      TestBed.resetTestingModule();
      const t = await requestPage(registrar, request({ payment: { ...request().payment, refund_due: true }, request: r }));
      expect(t.text()).toContain("The resident is owed the money of an earlier payment. The Municipal Treasurer's Office refunds it.");
      expect(t.text()).not.toContain('does not cover');
    }
  });
  it('an earlier payment that does not cover the current fee is not a fee paid twice', async () => {
    const refund = { state: 'due' as const, amount_centavos: 10025, amount: '₱100.25' };
    const t = await requestPage(registrar, request({ payment: { ...request().payment, refund_due: true }, request: { refund } }));
    expect(t.text()).toContain('Not yet paid');
    expect(t.text()).toContain("The earlier payment does not cover the current fee. The Municipal Treasurer's Office refunds it.");
    expect(t.text()).not.toContain('twice');
  });
  it('a flag cleared by granting an appeal does not read Replaced', async () => {
    const at = '2026-11-18T01:00:00Z';
    const label = 'One (1) valid government-issued ID';
    const flagged = (resolvedAt: string, cleared_by?: string) =>
      request({
        requirements: [{ label, mandatory: true, received: false, flag: null, file_ids: ['f1'] }],
        appeal: { state: 'granted', decided_at: at } as RequestDetail['appeal'],
        request: { flaggedRequirements: [{ requirementLabel: label, resolvedAt, cleared_by }] },
      });
    const before = '2026-11-17T01:00:00Z';
    // The server's mark, or the time of the decision on an older one.
    for (const [r, chip] of [
      [flagged(before, 'appeal'), 'To check'],
      [flagged(at), 'To check'],
      [flagged(before, 'replacement'), 'Replaced'],
      [flagged(before), 'Replaced'],
    ] as const) {
      TestBed.resetTestingModule();
      const t = await requestPage(registrar, r, {}, 'Requirements');
      expect(t.el.querySelector('li.req .pill')!.textContent).toBe(chip);
    }
    // Replaced once, flagged again, then cleared by the appeal: the last flag decides.
    {
      const r = flagged(before, 'appeal');
      const list = r.request!['flaggedRequirements'] as object[];
      list.unshift({ requirementLabel: label, resolvedAt: '2026-11-16T01:00:00Z', cleared_by: 'replacement' });
      TestBed.resetTestingModule();
      const t = await requestPage(registrar, r, {}, 'Requirements');
      expect(t.el.querySelector('li.req .pill')!.textContent).toBe('To check');
    }
  });
  it('shows what was released and the contact typed for the application (T09, T02), and nothing from an older server', async () => {
    const mswdo: Person = { ...registrar, tabs: { tulong: { subs: ['applications'], items: { [ITEM]: ['View'] } } } };
    const given = {
      amount_released_centavos: 450000,
      amount_released: '₱4,500.00',
      released_as: 'Cash',
      contact: { name: 'Synthetic Contact', barangay: 'Tawad', purok: '3', mobile: '09170000000', email: null },
    };
    let t = await requestPage(mswdo, request({ kind: 'tulong', status: 'Released', ...given }), {}, 'Details');
    expect(t.text()).toContain('Amount released₱4,500.00');
    expect(t.text()).toContain('Given asCash');
    expect(t.text()).toContain('Contact for this applicationSynthetic Contact · Brgy. Tawad · Purok 3 · 09170000000');
    TestBed.resetTestingModule();
    t = await requestPage(mswdo, request({ kind: 'tulong', status: 'Released' }), {}, 'Details');
    expect(t.text()).not.toMatch(/Amount released|Given as|Contact for this/);
  });
  it('the release line in History names the amount when the server gives it (T09)', async () => {
    const mswdo: Person = { ...registrar, tabs: { tulong: { subs: ['applications'], items: { [ITEM]: ['View'] } } } };
    const history = [
      { status: 'Released', at: '2026-11-18T01:00:00Z', remarks: 'Released to Synthetic Resident.', actor: 'Synthetic staff' },
    ];
    const released = { kind: 'tulong' as const, status: 'Released', history };
    let t = await requestPage(
      mswdo,
      request({ ...released, amount_released_centavos: 450000, amount_released: '₱4,500.00' }),
      {},
      'History',
    );
    expect(t.text()).toContain('Released to Synthetic Resident. · Amount released: ₱4,500.00');
    TestBed.resetTestingModule();
    t = await requestPage(mswdo, request(released), {}, 'History');
    expect(t.text()).not.toContain('Amount released');
  });
});
function treasurerWithItem(): Person {
  return { ...treasurer, tabs: registrar.tabs };
}

const pay = (n: number, over: Partial<Payment> = {}) =>
  ({
    id: 'p' + n,
    ref: 'PAY-2026-000' + n,
    request_id: 'req-' + n,
    request_reference: 'DOK-2026-000' + n,
    method: 'Onsite',
    provider: 'counter',
    amount_centavos: 15500,
    amount: '₱155.00',
    status: 'paid',
    paid_at: '2026-11-17T01:00:00Z',
    refunded_centavos: 0,
    created_at: '2026-11-17T01:00:00Z',
    barangay: 'Tawad',
    item: ITEM,
    handled_by: 'lgu',
    refunds: [],
    version: 1,
    request_status: 'Approved',
    ...over,
  }) as Payment;

describe('Payments › Transactions', () => {
  it('searches and lists what to refund on the server, with its total for the whole list (PAY-12, PAY-13)', async () => {
    const payments = vi.fn().mockResolvedValue({ items: [pay(1)], total: 80, paid_centavos: 1240000, next_cursor: 'x' });
    const t = mount(LivePayments, treasurer, { payments });
    await until(() => t.text().includes('PAY-2026-0001'), t.tick);
    expect(t.text()).toContain('80 payments · ₱12,400.00 paid on this list');
    const box = t.el.querySelector<HTMLInputElement>('input[type=search]')!;
    box.value = 'OR-1001';
    box.dispatchEvent(new Event('change'));
    await until(() => payments.mock.lastCall![0].q === 'OR-1001', t.tick);
    t.press('To refund');
    await until(() => payments.mock.lastCall![0].refund_due === true, t.tick);
  });
  it('an older server that ignores both is filtered here instead', async () => {
    const list = [pay(1, { or_number: 'OR-1001' }), pay(2, { request_status: 'Rejected', refund_due: true })];
    const t = mount(LivePayments, treasurer, { payments: vi.fn().mockResolvedValue({ items: list, total: 2 }) });
    await until(() => t.text().includes('2 payments · ₱310.00 paid on this list'), t.tick);
    t.press('To refund');
    await until(() => t.text().includes('1 payment ·'), t.tick);
    expect(t.text()).toContain('PAY-2026-0002');
    const box = t.el.querySelector<HTMLInputElement>('input[type=search]')!;
    box.value = 'or-1001';
    box.dispatchEvent(new Event('change'));
    await until(() => t.text().includes('No payment matches these filters.'), t.tick);
  });
  it('an older server: To refund can read on when the first page has none', async () => {
    const payments = vi.fn(async (q: { cursor?: string }) =>
      q.cursor
        ? { items: [pay(2, { request_status: 'Rejected', refund_due: true })], total: 2, next_cursor: null }
        : { items: [pay(1)], total: 2, next_cursor: 'x' },
    );
    const t = mount(LivePayments, treasurer, { payments });
    await until(() => t.text().includes('PAY-2026-0001'), t.tick);
    t.press('To refund');
    await until(() => t.text().includes('No payment matches these filters.'), t.tick);
    t.press('Show more payments');
    await until(() => t.text().includes('PAY-2026-0002'), t.tick);
  });
  it('lists failed and expired payments together, newest first and page by page, from the overview card (P9)', async () => {
    const row = (n: number, status: Payment['status']) => pay(n, { status, created_at: '2026-12-0' + n + 'T01:00:00Z' });
    const payments = vi.fn((q: { status: string; cursor?: string }) =>
      Promise.resolve(
        q.status === 'failed'
          ? { items: [row(2, 'failed')], total: 1, paid_centavos: 0, next_cursor: null }
          : q.cursor
            ? { items: [row(1, 'expired')], total: 2, paid_centavos: 0, next_cursor: null }
            : { items: [row(3, 'expired')], total: 2, paid_centavos: 0, next_cursor: 'c2' },
      ),
    );
    const t = mount(LivePayments, treasurer, { payments }, {}, { status: 'failed-or-expired' });
    const refs = () => t.page.items().map((p: Payment) => p.ref);
    await until(() => refs().length === 2 && !t.page.loading(), t.tick);
    expect(refs()).toEqual(['PAY-2026-0003', 'PAY-2026-0002']);
    expect(t.text()).toContain('3 payments');
    expect(t.button('Failed or expired').getAttribute('aria-pressed')).toBe('true');
    t.press('Show more payments');
    await until(() => refs().length === 3 && !t.page.loading(), t.tick);
    expect(t.text()).toContain('3 payments');
    expect(t.button('Show more payments')).toBeUndefined();
    // The failed ones had ended, so only the expired ones are read again.
    expect(payments.mock.calls.map(([q]) => [q.status, q.cursor])).toEqual([
      ['failed', undefined],
      ['expired', undefined],
      ['expired', 'c2'],
    ]);
  });
  it('paid and refunded together: a later page of paid ones goes above older refunded ones (26 Dec 2026)', async () => {
    const row = (n: number, status: Payment['status'], day: string) => pay(n, { status, created_at: day + 'T01:00:00Z' });
    const payments = vi.fn((q: { status: string; cursor?: string }) =>
      Promise.resolve(
        q.status === 'refunded'
          ? { items: [row(1, 'refunded', '2026-10-05')], total: 1, paid_centavos: 0, next_cursor: null }
          : q.cursor
            ? { items: [row(2, 'paid', '2026-12-16')], total: 2, paid_centavos: 0, next_cursor: null }
            : { items: [row(3, 'paid', '2026-12-17')], total: 2, paid_centavos: 0, next_cursor: 'c2' },
      ),
    );
    const t = mount(LivePayments, treasurer, { payments }, {}, { status: 'paid-or-refunded' });
    const refs = () => t.page.items().map((p: Payment) => p.ref);
    await until(() => refs().length === 2 && !t.page.loading(), t.tick);
    t.press('Show more payments');
    await until(() => refs().length === 3 && !t.page.loading(), t.tick);
    expect(refs()).toEqual(['PAY-2026-0003', 'PAY-2026-0002', 'PAY-2026-0001']);
  });
  it('the cashier takes cash for a GCash payment still waiting, by its request (PAY-01)', async () => {
    const waiting = pay(1, { status: 'pending', provider: 'mock', method: 'GCash', request_status: 'Under Verification' });
    const payments = vi.fn().mockResolvedValue({ items: [waiting], total: 1 });
    const take = vi.fn().mockResolvedValue(request());
    const markPaid = vi.fn();
    let t = mount(LivePayments, treasurer, { payments, pay: take, markPaid });
    await until(() => !!t.button('Paid at the counter'), t.tick);
    t.press('Paid at the counter');
    const dialog = document.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('The resident chose GCash in the app but is paying in cash instead.');
    t.type(dialog.querySelector('input')!, 'OR-1001');
    const reads = payments.mock.calls.length;
    t.button('Mark paid', dialog).click();
    await until(() => payments.mock.calls.length > reads, t.tick);
    expect(take).toHaveBeenCalledWith('req-1', 'Onsite', 'OR-1001');
    expect(markPaid).not.toHaveBeenCalled();
    // Not for someone who is no cashier, and not once the request closed.
    for (const [who, row] of [
      [{ ...treasurer, roleKey: 'mcr' }, waiting],
      [treasurer, { ...waiting, request_status: 'Cancelled' }],
    ] as const) {
      TestBed.resetTestingModule();
      t = mount(LivePayments, who, { payments: vi.fn().mockResolvedValue({ items: [row], total: 1 }) });
      await until(() => t.text().includes('PAY-2026-0001'), t.tick);
      expect(t.button('Paid at the counter')).toBeUndefined();
    }
  });
  it('a search lists a request with no payment row, and the cashier takes the cash on it (PAY-01)', async () => {
    const found = {
      request_id: 'req-9',
      request_reference: 'DOK-2026-0009',
      applicant_name: 'Synthetic Resident',
      type_name: ITEM,
      item: ITEM,
      barangay: 'Tawad',
      handled_by: 'lgu',
      method: 'GCash' as string | null,
      amount_centavos: 15500,
      amount: '₱155.00',
    };
    const empty = { items: [], total: 0, paid_centavos: 0 };
    for (const method of ['GCash', null]) {
      TestBed.resetTestingModule();
      const payments = vi.fn(async (q: { q?: string }) => ({ ...empty, unpaid_requests: q.q ? [{ ...found, method }] : [] }));
      const take = vi.fn().mockResolvedValue(request());
      const t = mount(LivePayments, treasurer, { payments, pay: take });
      await until(() => t.text().includes("search its request no. or the resident's name."), t.tick);
      const box = t.el.querySelector<HTMLInputElement>('input[type=search]')!;
      box.value = 'DOK-2026-0009';
      box.dispatchEvent(new Event('change'));
      await until(() => !!t.button('Paid at the counter'), t.tick);
      expect(t.text()).toContain('Synthetic Resident');
      t.press('Paid at the counter');
      const dialog = document.querySelector('[role=alertdialog]')!;
      expect(dialog.textContent!.includes('The resident chose')).toBe(method === 'GCash');
      expect(dialog.textContent).toContain('₱155.00 in cash for DOK-2026-0009');
      t.type(dialog.querySelector('input')!, 'OR-1001');
      const reads = payments.mock.calls.length;
      t.button('Mark paid', dialog).click();
      await until(() => payments.mock.calls.length > reads, t.tick);
      expect(take).toHaveBeenCalledWith('req-9', 'Onsite', 'OR-1001');
    }
    // An older server sends no such list, so the page does not promise it.
    TestBed.resetTestingModule();
    const old = mount(LivePayments, treasurer, { payments: vi.fn().mockResolvedValue({ items: [pay(1)], total: 1 }) });
    await until(() => old.text().includes('PAY-2026-0001'), old.tick);
    expect(old.text()).not.toContain('To take cash for a request');
  });
  it('the paid total follows a payment marked paid', async () => {
    const payments = vi.fn().mockResolvedValue({ items: [pay(1, { status: 'pending' })], total: 1, paid_centavos: 0 });
    const t = mount(LivePayments, treasurer, { payments, markPaid: vi.fn(async () => pay(1)) });
    await until(() => !!t.el.querySelector('tbody tr'), t.tick);
    t.press('Mark paid');
    const dialog = document.querySelector('[role=alertdialog]')!;
    t.type(dialog.querySelector('input')!, 'OR-1001');
    payments.mockResolvedValue({ items: [pay(1)], total: 1, paid_centavos: 15500 });
    t.button('Mark paid', dialog).click();
    await until(() => t.text().includes('₱155.00 paid on this list'), t.tick);
  });
  it('a double click refunds once, words a fee paid twice, and reads the list again (PAY-04, PAY-18, PAY-19)', async () => {
    const twice = pay(1, { refund_due: true });
    // The request's other payment pays the fee.
    const covers = pay(4, { request_id: twice.request_id, request_reference: twice.request_reference, refund_due: false });
    const payments = vi.fn().mockResolvedValue({ items: [twice, covers], total: 2, paid_centavos: 31000 });
    const refund = vi.fn(async () => pay(1, { status: 'refunded', refunded_centavos: 15500 }));
    const t = mount(LivePayments, treasurer, { payments, refund });
    await until(() => !!t.el.querySelector('tbody tr'), t.tick);
    t.press('Refund', t.el.querySelector('tbody tr')!);
    const dialog = document.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('This fee was paid twice, so the resident gets this money back.');
    t.type(dialog.querySelector('textarea')!, 'Paid twice by mistake.');
    const go = t.button('Refund', dialog);
    payments.mockResolvedValue({ items: [pay(3, { status: 'pending' }), twice], total: 2, paid_centavos: 0 });
    go.click();
    t.page.refund(twice);
    await until(() => t.text().includes('PAY-2026-0003') && t.text().includes('PAY-2026-0001 refunded.'), t.tick);
    expect(refund).toHaveBeenCalledTimes(1);
  });
  it('the Refund window says what the other payments of the request mean for the resident', async () => {
    const same = { request_id: 'req-1', request_reference: 'DOK-2026-0001' };
    const said = async (rows: Payment[], find: Payment[] | null = null) => {
      TestBed.resetTestingModule();
      // With `find`, the list has more pages, so the window asks for the request's own payments.
      const payments = vi.fn(async (q: { q?: string }) =>
        q.q ? { items: find ?? [], total: 2, paid_centavos: 0 } : { items: rows, total: 9, paid_centavos: 0, next_cursor: find && 'x' },
      );
      const t = mount(LivePayments, treasurer, { payments });
      await until(() => !!t.el.querySelector('tbody tr'), t.tick);
      const title = t.el.querySelector('.due')?.getAttribute('title');
      t.press('Refund', t.el.querySelector('tbody tr')!);
      const dialog = document.querySelector('[role=alertdialog]')!;
      const first = dialog.textContent!;
      if (find) await until(() => dialog.textContent !== first, t.tick);
      return { title, first, now: dialog.textContent! };
    };
    const covers = pay(1, { refund_due: false });
    const extra = pay(2, { ...same, refund_due: true });
    const AGAIN = 'the resident has to pay again';
    // The payment that pays the fee, with another one of the same amount: nothing is asked again.
    expect((await said([covers, extra])).now).toContain('PAY-2026-0002 also pays this fee, so the request stays paid.');
    const later = await said([covers], [covers, extra]);
    expect(later.first).toContain('Unless another payment covers the fee, ' + AGAIN);
    expect(later.now).toContain('PAY-2026-0002 also pays this fee');
    expect(later.now).not.toContain(AGAIN);
    // Another amount does not pay this fee.
    expect((await said([covers, { ...extra, amount_centavos: 9900 }])).now).toContain('cancels the receipt, so ' + AGAIN);
    // An old amount, when another payment pays the corrected fee: not the same fee paid twice.
    const corrected = await said([{ ...extra, amount_centavos: 9900 }, covers]);
    expect(corrected.now).toContain('Another payment already pays the current fee, so the resident gets this money back.');
    expect(corrected.now + corrected.title).not.toContain('twice');
    // Due back while the current fee is unpaid.
    const old = await said([extra]);
    expect(old.title).not.toContain('twice');
    expect(old.now).toContain('This payment does not cover the current fee, so the resident gets this money back.');
    // The payment still to be made is of the same amount: this one would cover the fee, so that is not the reason.
    const equal = await said([extra, pay(3, { ...same, status: 'pending', refund_due: false })]);
    expect(equal.now).toContain('This payment is not the one that pays the current fee, so the resident gets this money back.');
    expect(equal.now).not.toContain('does not cover');
  });
  it('an expired counter payment never takes its reason from the present status', async () => {
    const row = pay(1, { status: 'expired', request_status: 'Under Verification', events: [{ type: 'voided', at: 'x' }] });
    const t = mount(LivePayments, treasurer, { payments: vi.fn().mockResolvedValue({ items: [row], total: 1 }) });
    await until(() => t.text().includes('Not collected: the request closed before it was paid.'), t.tick);
    expect(t.text()).not.toContain('under verification');
  });
  it('keeps Mark paid open and says which payment has the receipt number (PAY-10)', async () => {
    const payments = vi.fn().mockResolvedValue({ items: [pay(1, { status: 'pending' })], total: 1, paid_centavos: 0 });
    const t = mount(LivePayments, treasurer, { payments, markPaid: vi.fn().mockRejectedValue(orUsed()) });
    await until(() => !!t.el.querySelector('tbody tr'), t.tick);
    t.press('Mark paid');
    const dialog = document.querySelector('[role=alertdialog]')!;
    t.type(dialog.querySelector('input')!, 'OR-1001');
    t.button('Mark paid', dialog).click();
    await until(() => !!dialog.querySelector('#or-used'), t.tick);
    expect(dialog.querySelector('#or-used')!.textContent).toBe(OR_USED);
  });
});

const service = (fee: string) =>
  ({
    key: 'birth',
    kind: 'dokyu',
    item: ITEM,
    status: 'Published',
    published_version: 1,
    draft_version: null,
    draft: null,
    can_manage: true,
    version: 3,
    versions: [],
    optional_requirements: [],
    live: {
      key: 'birth',
      kind: 'dokyu',
      name: 'Certificate of Live Birth',
      group: 'Civil registry',
      office: "Municipal Civil Registrar's Office",
      description: '',
      fee,
      days: '3 working days',
      requirements: ['One (1) valid government-issued ID', RECORD],
      process: [],
      handledBy: 'lgu',
      formSpec: { steps: [] },
      payment: { required: true, amount: 155, methods: ['Onsite'] },
    },
  }) as unknown as ServiceDetail;

describe('New walk-in request', () => {
  it("ends the server's reason with one full stop", () => {
    for (const said of ['Write whose record it is, with the date and place.', 'Write whose record it is, with the date and place'])
      expect(requestError(new ApiError(400, 'RECORD_DETAILS_REQUIRED', said))).toBe('Write whose record it is, with the date and place.');
  });
  async function walkIn(person: Person, fee = '₱155.00', file = vi.fn()) {
    const t = mount(LiveWalkIn, person, { walkInService: vi.fn().mockResolvedValue(service(fee)), walkIn: file }, { key: 'birth' });
    await until(() => t.text().includes('File the request'), t.tick);
    t.page.resident.set({ id: 'r1', name: 'Synthetic Resident', residentNo: 'MIL-1', barangay: 'Tawad' });
    t.tick();
    return { ...t, file };
  }
  const ticks = (t: { el: HTMLElement }) => [...t.el.querySelectorAll<HTMLInputElement>('label.tick input')];

  it('asks whose record it is before that requirement can be ticked or the request filed (D06)', async () => {
    const t = await walkIn(sa);
    expect(ticks(t)[1].disabled).toBe(true);
    expect(t.button('File the request').disabled).toBe(true);
    expect(t.text()).toContain('To file the request, fill in: Purpose, and whose record it is');
    t.type(t.field('whose record it is'), 'For work. Record of: Synthetic Resident, 2 Feb 1980, Milagros');
    expect(ticks(t)[1].disabled).toBe(false);
    expect(t.button('File the request').disabled).toBe(false);
  });
  it('sends the files attached to a requirement, and says why one is refused (Kim, 27 Dec 2026)', async () => {
    const uploadRequirement = vi.fn((f: File) =>
      Promise.resolve({ id: 'file-' + f.name, purpose: 'requirement', mime: f.type, size: f.size, original_name: f.name }),
    );
    const t = await walkIn(sa, '₱155.00', vi.fn().mockRejectedValue(orUsed()));
    (t.page as unknown as { uploads: unknown }).uploads = { uploadRequirement };
    // The record's details are typed, so only the ID takes files.
    const boxes = [...t.el.querySelectorAll<HTMLInputElement>('input[type=file]')];
    expect(boxes).toHaveLength(1);
    const put = (...files: File[]) => {
      Object.defineProperty(boxes[0], 'files', { value: files, configurable: true });
      boxes[0].dispatchEvent(new Event('change'));
    };
    put(new File(['x'], 'id.jpg', { type: 'image/jpeg' }), new File(['x'], 'notes.txt', { type: 'text/plain' }));
    await until(() => t.text().includes('notes.txt: use a JPG, PNG, WebP or PDF file.') && t.text().includes('id.jpg'), t.tick);
    expect(uploadRequirement).toHaveBeenCalledTimes(1);
    expect(ticks(t)[0].checked).toBe(true);
    t.type(t.field('whose record it is'), 'Record of: Synthetic Resident');
    t.press('File the request');
    const sent = t.file.mock.calls[0][0];
    expect(sent.attachments).toEqual([{ requirement: sent.received[0], file_id: 'file-id.jpg' }]);
  });
  it('needs the Official Receipt no. for cash, sends it, and says when it is used (PAY-11, D07, PAY-10)', async () => {
    const t = await walkIn(sa, '₱155.00', vi.fn().mockRejectedValue(orUsed()));
    t.type(t.field('whose record it is'), 'Record of: Synthetic Resident');
    ticks(t)[2].click();
    t.tick();
    expect(t.button('File the request').disabled).toBe(true);
    expect(t.text()).toContain('To file the request, fill in: Official Receipt no. (3 to 40 characters)');
    t.type(t.field('Official Receipt no.'), ' OR-1001 ');
    t.press('File the request');
    expect(t.file.mock.calls[0][0]).toMatchObject({ pay_now: 'Onsite', or_number: 'OR-1001' });
    await until(() => !!t.el.querySelector('#or-used'), t.tick);
    expect(t.el.querySelector('#or-used')!.textContent).toBe(OR_USED);
  });
  it('has no cash box for staff who cannot record payments, nor while the fee is not set (PAY-22, D05, X04)', async () => {
    let t = await walkIn(registrar);
    expect(ticks(t)).toHaveLength(2);
    expect(t.text()).toContain("The fee is ₱155.00. The Municipal Treasurer's Office records this payment at the counter.");
    TestBed.resetTestingModule();
    t = await walkIn(sa, 'Sample: confirm with the office (fee assessed by the office)');
    expect(ticks(t)).toHaveLength(2);
    expect(t.text()).toContain('The fee is set after the request is filed, so no payment is recorded here.');
  });
});

describe('Dokyu for staff', () => {
  it('reads a fee typed without the peso sign, and refuses what is not a fee (D01)', async () => {
    expect(readFee('155')).toBe('₱155.00');
    expect(readFee('₱1,200.5')).toBe('₱1,200.50');
    expect(readFee('200' + SAMPLE_SUFFIX)).toBe('₱200.00' + SAMPLE_SUFFIX);
    expect(readFee('0')).toBe('Free');
    expect(readFee('Assessed by the office')).toBe('Assessed by the office');
    for (const bad of ['', 'about 200', '1,20', '12.345', '-5', '0.50']) expect(readFee(bad), bad).toBeNull();

    const saveDraft = vi.fn().mockResolvedValue(service('₱155.00'));
    const t = mount(LiveServicePage, sa, { service: vi.fn().mockResolvedValue(service('₱155.00')), saveDraft }, { key: 'birth' });
    await until(() => !!t.button('Edit as a new draft'), t.tick);
    t.press('Edit as a new draft');
    t.type(t.field('Fee shown to residents'), 'about 200');
    expect(t.button('Save the draft').disabled).toBe(true);
    t.type(t.field('Fee shown to residents'), '200');
    expect(t.text()).toContain('Residents will see: ₱200.00.');
    t.press('Save the draft');
    expect(saveDraft.mock.calls[0][1].fee).toBe('₱200.00');
  });
  it('says what an account without the offered documents sees instead of "No open requests" (PAY-24, D20)', async () => {
    const requests = vi.fn().mockResolvedValue({ items: [], total: 0, next_cursor: null });
    let t = mount(DokyuQueueBoard, treasurer, { requests });
    await until(
      () =>
        t
          .text()
          .includes(
            "This page lists only the document services in your account's access. Fees to collect are in Payments, under Transactions.",
          ),
      t.tick,
    );
    expect(t.text()).not.toContain('Your account has no document services.');
    TestBed.resetTestingModule();
    const none: Person = { ...registrar, roleKey: 'mswdo', tabs: { dokyu: { subs: ['request-queue'], items: {} } } };
    t = mount(DokyuQueueBoard, none, { requests });
    await until(() => t.text().includes('Your account has no document services.'), t.tick);
    expect(t.text()).not.toContain('Fees to collect');
    TestBed.resetTestingModule();
    t = mount(DokyuQueueBoard, registrar, { requests });
    await until(() => t.text().includes('No open requests.'), t.tick);
  });
  it('calls a document request a request in every suggested text (D26)', () => {
    const dokyu = { program: ITEM, reference: 'DOK-2026-0001', noun: 'request' as const, days: 30 };
    for (const c of Object.values(DECISION_COPY))
      for (const s of [...c.text.suggestions, ...(c.guidance?.suggestions ?? []), { text: c.guidance?.hint ?? '' }])
        expect(fillRemark(s.text, dokyu)).not.toContain('application');
  });
});

describe('Transactions opened from the search', () => {
  it('starts already searched for the payment (dash-07)', async () => {
    const payments = vi.fn().mockResolvedValue({ items: [], total: 0 });
    const asked = new BehaviorSubject(convertToParamMap({ q: 'PAY-2026-0001' }));
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        paramMap: new BehaviorSubject(convertToParamMap({})),
        queryParamMap: asked,
      },
    });
    const t = mount(LivePayments, treasurer, { payments });
    t.tick();
    await until(() => payments.mock.calls.length > 0, t.tick);
    expect(JSON.stringify(payments.mock.calls.at(-1))).toContain('PAY-2026-0001');
    // Another payment opened from the bell while the list is on Paid: that filter does not hide it.
    [...t.el.querySelectorAll<HTMLButtonElement>('.segbar button')].find((b) => /paid/i.test(b.textContent!))!.click();
    await until(() => payments.mock.lastCall![0].status === 'paid', t.tick);
    asked.next(convertToParamMap({ q: 'PAY-2026-0002' }));
    await until(() => payments.mock.lastCall![0].q === 'PAY-2026-0002', t.tick);
    expect(payments.mock.lastCall![0].status).toBeUndefined();
    // Clearing the search takes the payment out of the address, so the same one can be opened again from the bell.
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const box = t.el.querySelector<HTMLInputElement>('.search input')!;
    box.value = '';
    box.dispatchEvent(new Event('change'));
    await until(() => go.mock.calls.length > 0, t.tick);
    expect(go).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: {}, replaceUrl: true }));
    asked.next(convertToParamMap({}));
    await until(() => payments.mock.lastCall![0].q === undefined, t.tick);
    asked.next(convertToParamMap({ q: 'PAY-2026-0002' }));
    await until(() => payments.mock.lastCall![0].q === 'PAY-2026-0002', t.tick);
    // The same after another status button, which would hide the payment.
    go.mockClear();
    [...t.el.querySelectorAll<HTMLButtonElement>('.segbar button')].find((x) => /paid/i.test(x.textContent!))!.click();
    await until(() => go.mock.calls.length > 0, t.tick);
  });
});
