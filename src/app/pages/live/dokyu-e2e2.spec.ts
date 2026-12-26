import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import { FilesApi } from '../../core/files-api';
import { ResidentsApi } from '../../core/residents-api';
import { Payment, RequestDetail, ServicesApi } from '../../core/services-api';
import { until } from '../../../testing/until';
import { LiveAppeals } from './appeals';
import { LiveRequestPage } from './request-page';
import { LiveDokyuPickup } from './dokyu-pickup';
import { LiveDokyuCatalogueReference } from './dokyu-catalogue-reference';
import { LivePayments } from './payments';

/** E2E2 Dokyu fixes (E2E-FINDINGS.md): the cashier rule, refusals that keep the page, reissue, access text, live lists. */
const who = (
  roleKey: string,
  scope: Person['scope'],
  items: Record<string, string[]> = { 'Barangay Clearance': ['View', 'Process', 'Approve', 'Release'] },
): Person => ({
  id: roleKey,
  name: 'Synthetic ' + roleKey,
  role: roleKey,
  roleKey,
  superAdmin: false,
  scope,
  tabs: { dokyu: { subs: ['request-queue', 'release-and-pickup', 'fees'], items } },
});
const detail = (over: Partial<RequestDetail> = {}) =>
  ({
    id: 'req-1',
    reference_no: 'DOK-2026-0001',
    kind: 'dokyu',
    service_key: 'dokyu_brgy_clearance',
    item: 'Barangay Clearance',
    type_name: 'Barangay Clearance',
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    status: 'Approved',
    stage: 3,
    submitted_at: '2026-11-09T01:00:00Z',
    source: 'Mobile App',
    handled_by: 'barangay',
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
    payment: { required: true, fee: '₱50', needs_fee: false, paid: false, method: 'Onsite', reference: null, or_number: null },
    ...over,
  }) as unknown as RequestDetail;

function page(person: Person, services: Partial<Record<keyof ServicesApi, unknown>>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab: 'dokyu', id: 'req-1' })) } },
      { provide: ServicesApi, useValue: services },
      { provide: FilesApi, useValue: { sample: false, meta: vi.fn(), bytes: vi.fn() } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveRequestPage);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const button = (text: string | RegExp) =>
    [...el.querySelectorAll('button')].find((b) =>
      typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? ''),
    ) as HTMLButtonElement | undefined;
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  return { fixture, el, tick, button, text };
}

describe('E2E2-02 the counter payment follows the server cashier rule', () => {
  it('offers "Record ₱50" to the Barangay Treasurer of the request\'s barangay', async () => {
    const t = page(who('barangay-treasurer', ['Tawad'], { 'Barangay Clearance': ['View'] }), {
      request: vi.fn().mockResolvedValue(detail()),
    });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click();
    t.tick();
    expect(t.button('Record ₱50')).toBeTruthy();
  });
  it('does not offer it to the Barangay Secretary or the Punong Barangay, and says who records it', async () => {
    for (const role of ['barangay-secretary', 'punong-barangay']) {
      TestBed.resetTestingModule();
      const t = page(who(role, ['Tawad']), { request: vi.fn().mockResolvedValue(detail()) });
      await until(() => !!t.button('Payment'), t.tick);
      t.button('Payment')!.click();
      t.tick();
      expect(t.button('Record ₱50'), role).toBeUndefined();
      expect(t.text()).toContain("The Barangay Treasurer, or the Municipal Treasurer's Office, records this payment at the counter.");
    }
  });
  it('keeps "Set the fee" with Process on the item: assessing a fee is office work, not cashiering', async () => {
    const t = page(who('barangay-secretary', ['Tawad']), {
      request: vi.fn().mockResolvedValue(
        detail({
          payment: { required: true, fee: 'Assessed by the office', needs_fee: true, paid: false, method: 'Onsite', reference: null },
        } as Partial<RequestDetail>),
      ),
    });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click();
    t.tick();
    expect(t.button('Set the fee')).toBeTruthy();
  });
});

describe('E2E2-03 a refused action keeps the request on screen', () => {
  it('shows the cashier refusal next to the request, hides the action, and does not say the request is not here', async () => {
    const pay = vi.fn().mockRejectedValue(new ApiError(403, 'CASHIER_ROLE_REQUIRED', "Only the Treasurer's Office records payments"));
    const t = page(who('treasurer-staff', 'lgu'), { request: vi.fn().mockResolvedValue(detail()), pay });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click();
    t.tick();
    const or = document.querySelector<HTMLInputElement>('input[aria-describedby^="or-hint"]')!;
    or.value = '0012345';
    or.dispatchEvent(new Event('input'));
    t.tick();
    t.button('Record ₱50')!.click();
    await until(() => pay.mock.calls.length === 1 && t.text().includes("Only the Municipal Treasurer's Office records payments"), t.tick);
    expect(t.text()).toContain('DOK-2026-0001');
    expect(t.text()).not.toContain('is not here');
    expect(t.button('Record ₱50')).toBeUndefined();
  });
});

describe('A request that moved on is read again after the refusal (review, 25 Dec 2026)', () => {
  it('a payment that was saved while its answer got lost shows as paid once Record is pressed again', async () => {
    const paid = detail({
      paid: true,
      payment: {
        required: true,
        fee: '₱50',
        needs_fee: false,
        paid: true,
        method: 'Onsite',
        reference: 'PAY-2026-0001',
        or_number: '0012345',
      },
    });
    const pay = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'))
      .mockRejectedValue(new ApiError(409, 'ALREADY_PAID', 'Already paid'));
    const t = page(who('treasurer-staff', 'lgu'), {
      request: vi.fn().mockResolvedValueOnce(detail()).mockResolvedValue(paid),
      pay,
    });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click();
    t.tick();
    const or = document.querySelector<HTMLInputElement>('input[aria-describedby^="or-hint"]')!;
    or.value = '0012345';
    or.dispatchEvent(new Event('input'));
    t.tick();
    t.button('Record ₱50')!.click();
    await until(() => t.text().includes("The server can't be reached") && !t.button('Record ₱50')!.disabled, t.tick);
    expect(t.text()).toContain('Not yet paid');
    t.button('Record ₱50')!.click();
    await until(() => t.text().includes('PAY-2026-0001'), t.tick);
    expect(t.text()).toContain('This request is already paid.');
    expect(t.text()).not.toContain('Not yet paid');
    expect(t.button('Record ₱50')).toBeUndefined();
  });

  it('a request that was closed meanwhile shows its new status, with nothing left to press', async () => {
    const claim = vi.fn().mockRejectedValue(new ApiError(409, 'REQUEST_CLOSED', 'The request is Cancelled'));
    const t = page(who('barangay-secretary', ['Tawad']), {
      request: vi
        .fn()
        .mockResolvedValueOnce(detail())
        .mockResolvedValue(detail({ status: 'Cancelled' })),
      claim,
    });
    await until(() => !!t.button('Claim it'), t.tick);
    t.button('Claim it')!.click();
    await until(() => t.el.querySelector('.band .pill.state')?.textContent?.trim() === 'Cancelled', t.tick);
    expect(t.button('Claim it')).toBeUndefined();
    expect(t.text()).toContain('This request is closed');
  });
});

describe('E2E2-14 claim-code reissue asks first', () => {
  it('sends a new code only after the confirmation', async () => {
    const reissueClaimCode = vi.fn().mockResolvedValue(detail({ status: 'Mark to Release' } as Partial<RequestDetail>));
    const t = page(who('barangay-secretary', ['Tawad']), {
      request: vi.fn().mockResolvedValue(
        detail({
          status: 'Mark to Release',
          payment: { required: true, fee: '₱50', needs_fee: false, paid: true, method: 'Onsite', reference: 'PAY-2026-0001' },
        } as Partial<RequestDetail>),
      ),
      reissueClaimCode,
    });
    await until(() => !!t.button('Send the resident a new claim code'), t.tick);
    t.button('Send the resident a new claim code')!.click();
    t.tick();
    expect(reissueClaimCode).not.toHaveBeenCalled();
    const dialog = t.el.ownerDocument.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain("The resident's current claim code stops working");
    [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click();
    t.tick();
    expect(reissueClaimCode).not.toHaveBeenCalled();
    t.button('Send the resident a new claim code')!.click();
    t.tick();
    [...t.el.ownerDocument.querySelectorAll('[role=alertdialog] button')]
      .find((b) => b.textContent?.trim() === 'Send new code')!
      .dispatchEvent(new Event('click'));
    await until(() => reissueClaimCode.mock.calls.length === 1, t.tick);
  });
});

describe('What needs Process or Approve is offered only to someone who has it (review, 25 Dec 2026)', () => {
  // Today's server answers can_work: true to everyone at the request's level, also to someone who can only view.
  const viewer = () => who('mayor', 'lgu', { 'Barangay Clearance': ['View'] });
  const ready = {
    status: 'Mark to Release',
    payment: { required: true, fee: '₱50', needs_fee: false, paid: true, method: 'Onsite', reference: 'PAY-2026-0001' },
  } as Partial<RequestDetail>;
  /** While an appeal waits, its only steps need Approve, so the server names no missing Process. */
  const appealed = {
    status: 'Under Review',
    appeal_state: 'open',
    missing_actions: ['Approve'],
    requirements: [{ label: 'Valid ID', mandatory: true, received: false, flag: null, file_ids: [] }],
  } as Partial<RequestDetail>;

  it('claiming and a new claim code', async () => {
    for (const over of [{}, ready]) {
      TestBed.resetTestingModule();
      const t = page(viewer(), { request: vi.fn().mockResolvedValue(detail(over)) });
      await until(() => t.text().includes('DOK-2026-0001'), t.tick);
      expect(t.button('Claim it')).toBeUndefined();
      expect(t.button('Send the resident a new claim code')).toBeUndefined();
    }
    TestBed.resetTestingModule();
    const t = page(who('barangay-secretary', ['Tawad'], { 'Barangay Clearance': ['View', 'Process'] }), {
      request: vi.fn().mockResolvedValue(detail(ready)),
    });
    await until(() => !!t.button('Claim it'), t.tick);
    expect(t.button('Send the resident a new claim code')).toBeTruthy();
  });

  it('ticking a requirement while an appeal waits', async () => {
    for (const [person, boxes] of [
      [viewer(), 0],
      [who('barangay-secretary', ['Tawad'], { 'Barangay Clearance': ['View', 'Process'] }), 1],
    ] as const) {
      TestBed.resetTestingModule();
      const t = page(person, { request: vi.fn().mockResolvedValue(detail(appealed)) });
      await until(() => !!t.button(/^\s*Requirements/), t.tick);
      t.button(/^\s*Requirements/)!.click();
      t.tick();
      expect(t.el.querySelectorAll('.req').length).toBe(1);
      expect(t.el.querySelectorAll('.req input[type=checkbox]').length, person.role).toBe(boxes);
    }
  });

  it('Decide on an appeal in Rejected & appeals; everyone else gets Open', async () => {
    const row = detail({ ...appealed, reference_no: 'DOK-2026-0009' });
    for (const [person, action] of [
      [viewer(), 'Open'],
      [who('barangay-secretary', ['Tawad'], { 'Barangay Clearance': ['View', 'Process', 'Release'] }), 'Open'],
      [who('punong-barangay', ['Tawad']), 'Decide'],
    ] as const) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
          { provide: ServicesApi, useValue: { requests: vi.fn().mockResolvedValue({ items: [row], total: 1, next_cursor: null }) } },
          { provide: ResidentsApi, useValue: {} },
        ],
      });
      const fixture = TestBed.createComponent(LiveAppeals);
      const link = () => (fixture.nativeElement as HTMLElement).querySelector('li.row a.btn');
      await until(
        () => !!link(),
        () => fixture.detectChanges(),
      );
      expect(link()!.textContent!.trim(), person.role).toBe(action);
    }
  });
});

describe("E2E2-15 another office's request reads as an access boundary", () => {
  it('names the item and who handles it, with no "Try again"', async () => {
    const t = page(who('civil-registrar-staff', 'lgu', { 'Live Birth (copy)': ['View', 'Process'] }), {
      request: vi.fn().mockRejectedValue(
        new ApiError(403, 'MISSING_ACTION', 'Needs the View action on Barangay Clearance', {
          tab: 'dokyu',
          item: 'Barangay Clearance',
          action: 'View',
        }),
      ),
    });
    await until(() => t.text().includes('which your access does not include'), t.tick);
    expect(t.text()).toContain('This request is for Barangay Clearance, which your access does not include.');
    expect(t.button('Try again')).toBeUndefined();
    expect(t.text()).not.toContain('this action');
  });
});

function listPage<T>(cmp: Type<T>, get: ReturnType<typeof vi.fn>, view?: string) {
  const person = who('barangay-secretary', ['Tawad']);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      { provide: ApiClient, useValue: { get } },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view } } } },
    ],
  });
  const fixture = TestBed.createComponent(cmp);
  const tick = () => fixture.detectChanges();
  const text = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
  return { fixture, tick, text, el: fixture.nativeElement as HTMLElement };
}

describe('E2E2-04 Dokyu lists read the server in API mode', () => {
  it("Release & pickup lists the server's waiting documents and leads to each request to release it", async () => {
    const get = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'req-1',
          reference_no: 'DOK-2026-0001',
          kind: 'dokyu',
          item: 'Barangay Clearance',
          type_name: 'Barangay Clearance',
          applicant_name: 'Synthetic Resident',
          barangay: 'Tawad',
          barangay_id: 'b',
          status: 'Mark to Release',
          pickup: 'Barangay hall',
          since: '2026-11-09T01:00:00Z',
          released_to: null,
          released_by: null,
          can_release: true,
        },
      ],
      next_cursor: null,
    });
    const t = listPage(LiveDokyuPickup, get);
    await until(() => t.text().includes('DOK-2026-0001'), t.tick);
    expect(get).toHaveBeenCalledWith(
      '/staff/pickup',
      expect.objectContaining({ query: expect.objectContaining({ kind: 'dokyu', status: 'waiting', limit: 10 }) }),
    );
    expect(t.el.querySelector('a.btn[href="/requests/dokyu/req-1"]')?.textContent).toContain('Release');
    expect(t.text()).not.toContain('Sample');
  });
  it("Fees shows the published catalogue's fees, read-only for someone without Services", async () => {
    const catalog = {
      dokyu: [
        {
          key: 'dokyu_brgy_business',
          name: 'Brgy Business Clearance',
          office: 'Barangay hall',
          group: 'Barangay',
          item: 'Business Clearance',
          fee: '₱100.00',
          days: '1 day',
          handledBy: 'barangay',
          status: 'Published',
          requirements_detail: [
            { label: 'DTI registration', mandatory: true },
            { label: 'Lease contract', mandatory: false },
          ],
          payment: { required: true, amount: 100, methods: ['GCash', 'Onsite'] },
        },
      ],
    };
    const t = listPage(LiveDokyuCatalogueReference, vi.fn().mockResolvedValue(catalog), 'fees');
    await until(() => t.text().includes('Brgy Business Clearance'), t.tick);
    expect(t.text()).toContain('₱100.00');
    expect(t.text()).toContain('GCash, Onsite');
    expect(t.text()).toContain('From the published catalog.');
    expect(t.el.querySelector('a[href="/dokyu/services-catalogue"]')).toBeNull();
  });
});

describe('E2E2-11 "Last 4 digits" keeps the last four digits', () => {
  it('a pasted full ID number keeps its last four, says so, and sends only those', async () => {
    const step = { label: 'Release', action: 'Release', to: 'Released', danger: false, allowed: true, blocked: '' };
    const mark = detail({
      status: 'Mark to Release',
      steps: [step],
      payment: { required: true, fee: '₱50', needs_fee: false, paid: true, method: 'Onsite', reference: 'PAY-2026-0001' },
    } as unknown as Partial<RequestDetail>);
    const transition = vi.fn().mockResolvedValue(detail({ status: 'Released' } as Partial<RequestDetail>));
    const t = page(who('barangay-secretary', ['Tawad']), { request: vi.fn().mockResolvedValue(mark), transition });
    await until(() => !!t.button('Release'), t.tick);
    t.button('Release')!.click();
    t.tick();
    const radio = [...t.el.querySelectorAll<HTMLInputElement>('input[type=radio]')].find((r) =>
      r.closest('label')?.textContent?.includes('I checked a valid ID'),
    )!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    t.tick();
    const idType = [...t.el.querySelectorAll('label')].find((l) => l.textContent?.startsWith('ID shown'))!.querySelector('select')!;
    idType.value = idType.options[1].value;
    idType.dispatchEvent(new Event('change'));
    t.tick();
    const last4 = [...t.el.querySelectorAll('label')].find((l) => l.textContent?.startsWith('Last 4 digits'))!.querySelector('input')!;
    expect(last4.getAttribute('maxlength')).toBeNull(); // the browser would cut a paste to its FIRST four
    last4.value = '1234 5678 9012';
    last4.dispatchEvent(new Event('input'));
    t.tick();
    expect(last4.value).toBe('9012');
    expect(t.text()).toContain('Only the last 4 digits were kept. The full ID number is never saved.');
    // Typing digit by digit still works.
    last4.value = '901';
    last4.dispatchEvent(new Event('input'));
    t.tick();
    expect(last4.value).toBe('901');
    expect(t.text()).not.toContain('Only the last 4 digits were kept');
    last4.value = '9012';
    last4.dispatchEvent(new Event('input'));
    t.tick();
    const submit = [...t.el.querySelectorAll<HTMLButtonElement>('app-confirm-dialog button')].find(
      (b) => b.textContent?.trim() === 'Release' && b.classList.contains('primary'),
    )!;
    submit.click();
    await until(() => transition.mock.calls.length === 1, t.tick);
    expect(transition.mock.calls[0][1]).toMatchObject({ to: 'Released', last4: '9012' });
    expect(JSON.stringify(transition.mock.calls[0][1])).not.toContain('12345678');
  });
});

describe("E2E2-02 (QA follow-up) Payments › Transactions offers Mark paid only at the fee's level", () => {
  const pay = (id: string, handled_by: Payment['handled_by'] | undefined, item: string) =>
    ({
      id,
      ref: 'PAY-2026-' + id.padStart(4, '0'),
      request_id: 'req-' + id,
      request_reference: 'DOK-2026-' + id.padStart(4, '0'),
      method: 'Onsite',
      provider: 'counter',
      amount_centavos: 5000,
      amount: '₱50.00',
      status: 'pending',
      paid_at: null,
      refunded_centavos: 0,
      created_at: '2026-11-10T01:00:00Z',
      barangay: 'Tawad',
      item,
      refunds: [],
      or_number: null,
      version: 1,
      ...(handled_by === undefined ? {} : { handled_by }),
    }) as Payment;
  function payments(person: Person, list: Payment[], markPaid = vi.fn()) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
        { provide: ServicesApi, useValue: { payments: vi.fn().mockResolvedValue({ items: list, next_cursor: null }), markPaid } },
      ],
    });
    const fixture = TestBed.createComponent(LivePayments);
    const tick = () => fixture.detectChanges();
    const row = (ref: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')].find((r) => r.textContent!.includes(ref))!;
    return { fixture, tick, row, markPaid, text: () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ') };
  }
  const list = [pay('1', 'barangay', 'Barangay Clearance'), pay('2', 'lgu', 'Real Property Tax'), pay('3', undefined, 'Live Birth (copy)')];

  it('a Barangay Treasurer gets Mark paid on a barangay fee only; municipal and unknown-level fees say who records them', async () => {
    const t = payments(
      { ...who('barangay-treasurer', ['Tawad']), tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View'] } } } },
      list,
    );
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    expect(t.row('PAY-2026-0001').querySelector('button')?.textContent).toContain('Mark paid');
    expect(t.row('PAY-2026-0002').querySelector('button')).toBeNull();
    expect(t.row('PAY-2026-0002').textContent).toContain("The Municipal Treasurer's Office records it.");
    expect(t.row('PAY-2026-0003').querySelector('button')).toBeNull();
    expect(t.row('PAY-2026-0003').textContent).toContain("The Treasurer's office for this fee records it.");
  });

  it('the municipal Treasurer staff get Mark paid on all three', async () => {
    const t = payments(
      { ...who('treasurer-staff', 'lgu'), tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View'] } } } },
      list,
    );
    await until(() => !!t.row('PAY-2026-0003'), t.tick);
    for (const ref of ['PAY-2026-0001', 'PAY-2026-0002', 'PAY-2026-0003'])
      expect(t.row(ref).querySelector('button')?.textContent, ref).toContain('Mark paid');
  });

  it('a WRONG_LEVEL refusal hides Mark paid on that payment and says why; CASHIER_ROLE_REQUIRED hides it everywhere', async () => {
    const markPaid = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(403, 'WRONG_LEVEL', "This fee is paid at the municipal Treasurer's Office"));
    const t = payments(
      { ...who('barangay-treasurer', ['Tawad']), tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View'] } } } },
      [pay('1', 'barangay', 'Barangay Clearance'), pay('4', 'barangay', 'Barangay Clearance')],
      markPaid,
    );
    await until(() => !!t.row('PAY-2026-0004'), t.tick);
    // FE-18: Mark paid asks first; the confirmation sends it.
    const confirm = () => {
      t.tick();
      const or = document.querySelector<HTMLInputElement>('[role=alertdialog] input')!;
      or.value = '0012345';
      or.dispatchEvent(new Event('input'));
      t.tick();
      [...document.querySelectorAll('[role=alertdialog] button')]
        .find((b) => b.textContent?.trim() === 'Mark paid')!
        .dispatchEvent(new Event('click'));
    };
    (t.row('PAY-2026-0001').querySelector('button') as HTMLButtonElement).click();
    expect(markPaid).not.toHaveBeenCalled();
    confirm();
    await until(() => t.text().includes('cannot be recorded at the barangay'), t.tick);
    expect(t.row('PAY-2026-0001').querySelector('button')).toBeNull();
    expect(t.row('PAY-2026-0004').querySelector('button')).not.toBeNull();
    markPaid.mockRejectedValueOnce(new ApiError(403, 'CASHIER_ROLE_REQUIRED', 'no'));
    (t.row('PAY-2026-0004').querySelector('button') as HTMLButtonElement).click();
    confirm();
    await until(() => t.text().includes("Only the Municipal Treasurer's Office records payments"), t.tick);
    expect(t.row('PAY-2026-0004').querySelector('button')).toBeNull();
  });
});

describe('E2E2-02 (QA follow-up) Refund follows the same cashier rule as Mark paid', () => {
  const paid = (id: string, handled_by: Payment['handled_by']) =>
    ({
      id,
      ref: 'PAY-2026-' + id.padStart(4, '0'),
      request_id: 'req-' + id,
      request_reference: 'DOK-2026-' + id.padStart(4, '0'),
      method: 'Onsite',
      provider: 'counter',
      amount_centavos: 5000,
      amount: '₱50.00',
      status: 'paid',
      paid_at: '2026-11-10T01:00:00Z',
      refunded_centavos: 0,
      created_at: '2026-11-10T01:00:00Z',
      barangay: 'Tawad',
      item: 'x',
      refunds: [],
      version: 1,
      handled_by,
    }) as Payment;
  function setup(person: Person, list: Payment[], refund = vi.fn()) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
        { provide: ServicesApi, useValue: { payments: vi.fn().mockResolvedValue({ items: list, next_cursor: null }), refund } },
      ],
    });
    const fixture = TestBed.createComponent(LivePayments);
    const tick = () => fixture.detectChanges();
    const row = (ref: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')].find((r) => r.textContent!.includes(ref))!;
    const refundBtn = (ref: string) => [...(row(ref)?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === 'Refund');
    return { fixture, tick, row, refundBtn, refund, text: () => document.body.textContent!.replace(/\s+/g, ' ') };
  }
  // A custom Refund grant (Q-01) on a Barangay Treasurer.
  const brgyTreasurer = {
    ...who('barangay-treasurer', ['Tawad']),
    tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View', 'Refund'] } } },
  };

  it('offers Refund on a barangay payment but not on a municipal one, even with a Refund grant', async () => {
    const t = setup(brgyTreasurer, [paid('1', 'barangay'), paid('2', 'lgu')]);
    await until(() => !!t.row('PAY-2026-0002'), t.tick);
    expect(t.refundBtn('PAY-2026-0001')).toBeTruthy();
    expect(t.refundBtn('PAY-2026-0002')).toBeUndefined();
  });

  it('a refused refund hides the button on that payment and speaks of refunds, not recording', async () => {
    const refund = vi.fn().mockRejectedValue(new ApiError(403, 'WRONG_LEVEL', 'no'));
    const t = setup(brgyTreasurer, [paid('1', 'barangay'), paid('3', 'barangay')], refund);
    await until(() => !!t.refundBtn('PAY-2026-0001'), t.tick);
    t.refundBtn('PAY-2026-0001')!.click();
    t.tick();
    const box = document.querySelector('[role=alertdialog] textarea') as HTMLTextAreaElement;
    box.value = 'Synthetic test refund reason';
    box.dispatchEvent(new Event('input'));
    t.tick();
    [...document.querySelectorAll('[role=alertdialog] button')]
      .find((b) => b.textContent?.trim() === 'Refund')!
      .dispatchEvent(new Event('click'));
    await until(() => t.text().includes('cannot be refunded at the barangay'), t.tick);
    expect(t.text()).not.toContain('cannot be recorded');
    expect(t.refundBtn('PAY-2026-0001')).toBeUndefined();
    expect(t.refundBtn('PAY-2026-0003')).toBeTruthy();
  });
});
