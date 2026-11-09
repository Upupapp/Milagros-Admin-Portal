import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import { FilesApi } from '../../core/files-api';
import { RequestDetail, ServicesApi } from '../../core/services-api';
import { until } from '../../../testing/until';
import { LiveRequestPage } from './request-page';
import { LiveDokyuPickup } from './dokyu-pickup';
import { LiveDokyuCatalogueReference } from './dokyu-catalogue-reference';

/** E2E2 Dokyu fixes (E2E-FINDINGS.md): the cashier rule, refusals that keep the page, reissue, access text, live lists. */
const who = (roleKey: string, scope: Person['scope'], items: Record<string, string[]> = { 'Barangay Clearance': ['View', 'Process', 'Approve', 'Release'] }): Person =>
  ({ id: roleKey, name: 'Synthetic ' + roleKey, role: roleKey, roleKey, superAdmin: false, scope, tabs: { dokyu: { subs: ['request-queue', 'release-and-pickup', 'fees', 'requirements-and-forms'], items } } });
const detail = (over: Partial<RequestDetail> = {}) => ({
  id: 'req-1', reference_no: 'DR-2026-0001', kind: 'dokyu', service_key: 'dokyu_brgy_clearance', item: 'Barangay Clearance', type_name: 'Barangay Clearance',
  applicant_name: 'Synthetic Resident', barangay: 'Tawad', status: 'Approved', stage: 3, submitted_at: '2026-11-09T01:00:00Z', source: 'Mobile App', handled_by: 'barangay',
  claimed_by_user_id: null, claimed_by_name: null, open_flags: 0, requires_payment: true, paid: false, appeal_state: null, can_work: true, version: 4,
  answers: [], history: [], missing_actions: [], wrong_level: false, appeal: null, release: null, rejection: null, requirements: [], steps: [],
  payment: { required: true, fee: '₱50', needs_fee: false, paid: false, method: 'Onsite', reference: null },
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
  const button = (text: string | RegExp) => [...el.querySelectorAll('button')].find((b) => (typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  return { fixture, el, tick, button, text };
}

describe('E2E2-02 the counter payment follows the server cashier rule', () => {
  it('offers "Record ₱50" to the Barangay Treasurer of the request\'s barangay', async () => {
    const t = page(who('barangay-treasurer', ['Tawad'], { 'Barangay Clearance': ['View'] }), { request: vi.fn().mockResolvedValue(detail()) });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click(); t.tick();
    expect(t.button('Record ₱50')).toBeTruthy();
  });
  it('does not offer it to the Barangay Secretary or the Punong Barangay, and says who records it', async () => {
    for (const role of ['barangay-secretary', 'punong-barangay']) {
      TestBed.resetTestingModule();
      const t = page(who(role, ['Tawad']), { request: vi.fn().mockResolvedValue(detail()) });
      await until(() => !!t.button('Payment'), t.tick);
      t.button('Payment')!.click(); t.tick();
      expect(t.button('Record ₱50'), role).toBeUndefined();
      expect(t.text()).toContain('The Barangay Treasurer, or the municipal Treasurer\'s Office, records this payment at the counter.');
    }
  });
  it('keeps "Set the fee" with Process on the item: assessing a fee is office work, not cashiering', async () => {
    const t = page(who('barangay-secretary', ['Tawad']), { request: vi.fn().mockResolvedValue(detail({ payment: { required: true, fee: 'Assessed by the office', needs_fee: true, paid: false, method: 'Onsite', reference: null } } as Partial<RequestDetail>)) });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click(); t.tick();
    expect(t.button('Set the fee')).toBeTruthy();
  });
});

describe('E2E2-03 a refused action keeps the request on screen', () => {
  it('shows the cashier refusal next to the request, hides the action, and does not say the request is not here', async () => {
    const pay = vi.fn().mockRejectedValue(new ApiError(403, 'CASHIER_ROLE_REQUIRED', "Only the Treasurer's Office records payments"));
    const t = page(who('treasurer-staff', 'lgu'), { request: vi.fn().mockResolvedValue(detail()), pay });
    await until(() => !!t.button('Payment'), t.tick);
    t.button('Payment')!.click(); t.tick();
    t.button('Record ₱50')!.click();
    await until(() => pay.mock.calls.length === 1 && t.text().includes("Only the Treasurer's office records payments"), t.tick);
    expect(t.text()).toContain('DR-2026-0001');
    expect(t.text()).not.toContain('is not here');
    expect(t.button('Record ₱50')).toBeUndefined();
  });
});

describe('E2E2-14 claim-code reissue asks first', () => {
  it('sends a new code only after the confirmation', async () => {
    const reissueClaimCode = vi.fn().mockResolvedValue(detail({ status: 'Mark to Release' } as Partial<RequestDetail>));
    const t = page(who('barangay-secretary', ['Tawad']), { request: vi.fn().mockResolvedValue(detail({ status: 'Mark to Release', payment: { required: true, fee: '₱50', needs_fee: false, paid: true, method: 'Onsite', reference: 'PAY-1' } } as Partial<RequestDetail>)), reissueClaimCode });
    await until(() => !!t.button('Send the resident a new claim code'), t.tick);
    t.button('Send the resident a new claim code')!.click(); t.tick();
    expect(reissueClaimCode).not.toHaveBeenCalled();
    const dialog = t.el.ownerDocument.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain("The resident's current claim code stops working");
    [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click(); t.tick();
    expect(reissueClaimCode).not.toHaveBeenCalled();
    t.button('Send the resident a new claim code')!.click(); t.tick();
    [...t.el.ownerDocument.querySelectorAll('[role=alertdialog] button')].find((b) => b.textContent?.trim() === 'Send new code')!.dispatchEvent(new Event('click'));
    await until(() => reissueClaimCode.mock.calls.length === 1, t.tick);
  });
});

describe('E2E2-15 another office\'s request reads as an access boundary', () => {
  it('names the item and who handles it, with no "Try again"', async () => {
    const t = page(who('civil-registrar-staff', 'lgu', { 'Live Birth (copy)': ['View', 'Process'] }), { request: vi.fn().mockRejectedValue(new ApiError(403, 'MISSING_ACTION', 'Needs the View action on Barangay Clearance', { tab: 'dokyu', item: 'Barangay Clearance', action: 'View' })) });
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
  it('Release & pickup lists the server\'s waiting documents and leads to each request to release it', async () => {
    const get = vi.fn().mockResolvedValue({ items: [{ id: 'req-1', reference_no: 'DR-2026-0001', kind: 'dokyu', item: 'Barangay Clearance', type_name: 'Barangay Clearance', applicant_name: 'Synthetic Resident', barangay: 'Tawad', barangay_id: 'b', status: 'Mark to Release', pickup: 'Barangay hall', since: '2026-11-09T01:00:00Z', released_to: null, released_by: null, can_release: true }], next_cursor: null });
    const t = listPage(LiveDokyuPickup, get);
    await until(() => t.text().includes('DR-2026-0001'), t.tick);
    expect(get).toHaveBeenCalledWith('/staff/pickup', expect.objectContaining({ query: expect.objectContaining({ kind: 'dokyu', status: 'waiting', limit: 10 }) }));
    expect(t.el.querySelector('a.btn[href="/requests/dokyu/req-1"]')?.textContent).toContain('Release');
    expect(t.text()).not.toContain('Sample');
  });
  it('Fees shows the published catalogue\'s fees, Requirements & forms its requirements', async () => {
    const catalog = { dokyu: [{ key: 'dokyu_brgy_business', name: 'Brgy Business Clearance', office: 'Barangay hall', group: 'Barangay', item: 'Business Clearance', fee: '₱100.00', days: '1 day', handledBy: 'barangay', status: 'Published', requirements_detail: [{ label: 'DTI registration', mandatory: true }, { label: 'Lease contract', mandatory: false }], payment: { required: true, amount: 100, methods: ['GCash', 'Onsite'] } }] };
    let t = listPage(LiveDokyuCatalogueReference, vi.fn().mockResolvedValue(catalog), 'fees');
    await until(() => t.text().includes('Brgy Business Clearance'), t.tick);
    expect(t.text()).toContain('₱100.00');
    expect(t.text()).toContain('GCash, Onsite');
    TestBed.resetTestingModule();
    t = listPage(LiveDokyuCatalogueReference, vi.fn().mockResolvedValue(catalog), 'requirements');
    await until(() => t.text().includes('DTI registration'), t.tick);
    expect(t.text()).toContain('Lease contract (optional)');
  });
});
