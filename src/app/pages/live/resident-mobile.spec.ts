import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { ResidentsApi, ResidentDetail, mobileSourceLabel, phMobile } from '../../core/residents-api';
import { RESIDENT_DETAILS } from '../../../testing/residents.fixtures';
import { until } from '../../../testing/until';
import { LiveResidentPage } from './resident-page';

/** FE-30: the resident record shows how the mobile number reached the LGU; staff with Edit add or change a walk-in's number. */
const editor: Person = {
  id: 'synthetic-editor',
  name: 'Synthetic registry editor',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: ['Jamorawon'],
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Edit'] } } },
};
const viewer: Person = {
  ...editor,
  id: 'synthetic-viewer',
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } },
};
const resident = (o: Partial<ResidentDetail> = {}) =>
  ({ ...Object.values(RESIDENT_DETAILS)[0], name: 'Synthetic citizen', ...o }) as ResidentDetail;

function setup(person: Person, r: ResidentDetail) {
  const current = signal(person),
    actor = signal<Person | null>(person),
    scopeFilter = signal('ALL');
  const api = { resident: vi.fn().mockResolvedValue(r), verification: vi.fn(), correct: vi.fn(), removeMobile: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: r.id })) } },
      { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter } },
      { provide: ResidentsApi, useValue: api },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveResidentPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const text = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  const button = (label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const mobileFact = () =>
    Array.from(el.querySelectorAll('dt'))
      .find((dt) => dt.textContent === 'Mobile')
      ?.nextElementSibling?.textContent?.trim();
  return { fixture, el, api, text, button, mobileFact };
}
afterEach(() => vi.restoreAllMocks());

it('labels the number Verified by the resident, Entered by staff or Unverified, and nothing without a number', () => {
  expect(mobileSourceLabel({ mobile: '09190009077', mobileSource: 'verified' })).toBe('Verified by the resident');
  expect(mobileSourceLabel({ mobile: '09190009077', mobileSource: 'staff' })).toBe('Entered by staff');
  expect(mobileSourceLabel({ mobile: '09190009077', mobileSource: null })).toBe('Unverified');
  expect(mobileSourceLabel({ mobile: '', mobileSource: null })).toBe('');
  expect(phMobile('+63 919 000 9077')).toBe('09190009077');
  expect(phMobile('0919 000 907')).toBeNull();
});

it('shows a verified number with its label; a viewer gets no change button', async () => {
  const s = setup(viewer, resident({ mobile: '09190009077', mobileSource: 'verified' }));
  await until(() => s.text().includes('Synthetic citizen'));
  expect(s.mobileFact()).toBe('09190009077 Verified by the resident');
  expect(s.button('Change mobile number')).toBeUndefined();
  expect(s.button('Remove number')).toBeUndefined();
});

it('an editor adds a walk-in number after a confirmation; the record then reads Entered by staff', async () => {
  const s = setup(editor, resident({ mobile: '', mobileSource: null }));
  await until(() => s.text().includes('Synthetic citizen'));
  expect(s.mobileFact()).toBe('Not recorded');
  s.button('Add mobile number')!.click();
  expect(s.text()).not.toContain('Mobile (contact)');
  const input = s.el.querySelector('input[name=mobile]') as HTMLInputElement;
  input.value = '0919 000 90';
  input.dispatchEvent(new Event('input'));
  expect(s.text()).toContain('Use a PH mobile number');
  expect(s.button('Save number')!.disabled).toBe(true);
  input.value = '+63 919 000 9088';
  input.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  expect(s.button('Save number')!.disabled).toBe(false);
  s.button('Save number')!.click();
  await until(() => s.text().includes('Save this mobile number?'));
  expect(s.text()).toContain("09190009088 becomes Synthetic citizen's mobile number, marked Entered by staff.");
  expect(s.api.correct).not.toHaveBeenCalled();
  s.api.correct.mockResolvedValue({ ...resident(), mobile: '09190009088', mobileSource: 'staff', version: 2 });
  const confirm = Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find(
    (b) => b.textContent?.trim() === 'Save number',
  ) as HTMLButtonElement;
  confirm.click();
  await until(() => s.text().includes('Saved. Mobile number 09190009088'));
  expect(s.api.correct).toHaveBeenCalledWith(resident().id, { mobile: '09190009088', expected_version: 1 });
  expect(s.mobileFact()).toBe('09190009088 Entered by staff');
  expect(s.text()).not.toContain('Save this mobile number?');
});

it('a verified number offers Remove number only: a reason, a confirmation, then the record has no number', async () => {
  const s = setup(editor, resident({ mobile: '09190009077', mobileSource: 'verified' }));
  await until(() => s.text().includes('Synthetic citizen'));
  expect(s.button('Change mobile number')).toBeUndefined();
  expect(s.button('Add mobile number')).toBeUndefined();
  s.button('Remove number')!.click();
  expect(s.text()).toContain('verified 09190009077 in the app, so it cannot be changed here.');
  expect(s.button('Remove number')!.disabled).toBe(true);
  const reason = s.el.querySelector('input[name=reason]') as HTMLInputElement;
  reason.value = 'SIM lost, resident asked at the hall';
  reason.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  s.button('Remove number')!.click();
  await until(() => s.text().includes('Remove this mobile number?'));
  expect(s.api.removeMobile).not.toHaveBeenCalled();
  s.api.removeMobile.mockResolvedValue({ ...resident(), mobile: '', mobileSource: null, version: 2 });
  (
    Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find(
      (b) => b.textContent?.trim() === 'Remove number',
    ) as HTMLButtonElement
  ).click();
  await until(() => s.text().includes('Mobile number removed.'));
  expect(s.api.removeMobile).toHaveBeenCalledWith(resident().id, 'SIM lost, resident asked at the hall', 1);
  expect(s.mobileFact()).toBe('Not recorded');
  expect(s.button('Add mobile number')).toBeDefined();
});

it('names the reason field when the server refuses it, and keeps the form open', async () => {
  const s = setup(editor, resident({ mobile: '09190009077', mobileSource: 'verified' }));
  await until(() => s.text().includes('Synthetic citizen'));
  s.button('Remove number')!.click();
  s.fixture.detectChanges();
  const reason = s.el.querySelector('input[name=reason]') as HTMLInputElement;
  reason.value = 'abc';
  reason.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  s.button('Remove number')!.click();
  s.api.removeMobile.mockRejectedValue(
    new ApiError(400, 'VALIDATION_FAILED', 'synthetic', [{ path: '/reason', message: 'Give the reason for removing the number' }]),
  );
  await until(() => s.text().includes('Remove this mobile number?'));
  (
    Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find(
      (b) => b.textContent?.trim() === 'Remove number',
    ) as HTMLButtonElement
  ).click();
  await until(() => s.text().includes('Reason for removing the number:'));
  expect(s.text()).not.toContain('Remove this mobile number?');
  expect(s.el.querySelector('input[name=reason]')).not.toBeNull();
});

it('a staff-entered number keeps Change, and a refusal names the mobile field', async () => {
  const s = setup(editor, resident({ mobile: '09190009077', mobileSource: 'staff' }));
  await until(() => s.text().includes('Synthetic citizen'));
  expect(s.button('Remove number')).toBeUndefined();
  s.button('Change mobile number')!.click();
  s.fixture.detectChanges();
  const input = s.el.querySelector('input[name=mobile]') as HTMLInputElement;
  input.value = '09190009099';
  input.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  s.button('Save number')!.click();
  s.api.correct.mockRejectedValue(
    new ApiError(400, 'VALIDATION_FAILED', 'synthetic', [{ path: '/mobile', message: 'must be a PH mobile number (09XXXXXXXXX)' }]),
  );
  await until(() => s.text().includes('Save this mobile number?'));
  (
    Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find((b) => b.textContent?.trim() === 'Save number') as HTMLButtonElement
  ).click();
  await until(() => s.text().includes('Mobile number:'));
  expect(s.text()).not.toContain('Save this mobile number?');
  expect(s.el.querySelector('input[name=mobile]')).not.toBeNull();
});

it('when the resident verified a number meanwhile, the change is refused and the record offers Remove number', async () => {
  const s = setup(editor, resident({ mobile: '', mobileSource: null }));
  await until(() => s.text().includes('Synthetic citizen'));
  s.button('Add mobile number')!.click();
  s.fixture.detectChanges();
  const input = s.el.querySelector('input[name=mobile]') as HTMLInputElement;
  input.value = '09190009099';
  input.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  s.button('Save number')!.click();
  s.api.correct.mockRejectedValue(
    new ApiError(409, 'MOBILE_VERIFIED_BY_RESIDENT', 'The resident verified this mobile number, so it cannot be changed here.'),
  );
  s.api.resident.mockResolvedValue(resident({ mobile: '09190009077', mobileSource: 'verified', version: 2 }));
  await until(() => s.text().includes('Save this mobile number?'));
  (
    Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find((b) => b.textContent?.trim() === 'Save number') as HTMLButtonElement
  ).click();
  await until(() => s.text().includes('Verified by the resident'));
  expect(s.button('Remove number')).toBeDefined();
  expect(s.button('Change mobile number')).toBeUndefined();
});
