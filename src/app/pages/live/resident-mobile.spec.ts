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
const editor: Person = { id: 'synthetic-editor', name: 'Synthetic registry editor', role: 'Descriptive title only', superAdmin: false, scope: ['Jamorawon'], tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Edit'] } } } };
const viewer: Person = { ...editor, id: 'synthetic-viewer', tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } } };
const resident = (o: Partial<ResidentDetail> = {}) => ({ ...Object.values(RESIDENT_DETAILS)[0], name: 'Synthetic citizen', ...o }) as ResidentDetail;

function setup(person: Person, r: ResidentDetail) {
  const current = signal(person), actor = signal<Person | null>(person), scopeFilter = signal('ALL');
  const api = { resident: vi.fn().mockResolvedValue(r), verification: vi.fn(), correct: vi.fn() };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: r.id })) } }, { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter } }, { provide: ResidentsApi, useValue: api }, { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } }] });
  const fixture = TestBed.createComponent(LiveResidentPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const text = () => { fixture.detectChanges(); return el.textContent ?? ''; };
  const button = (label: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const mobileFact = () => Array.from(el.querySelectorAll('dt')).find((dt) => dt.textContent === 'Mobile')?.nextElementSibling?.textContent?.trim();
  return { fixture, el, api, text, button, mobileFact };
}
afterEach(() => vi.restoreAllMocks());

it('labels the number Verified, Entered by staff or Unverified, and nothing without a number', () => {
  expect(mobileSourceLabel({ mobile: '09190009077', mobileSource: 'verified' })).toBe('Verified');
  expect(mobileSourceLabel({ mobile: '09190009077', mobileSource: 'staff' })).toBe('Entered by staff');
  expect(mobileSourceLabel({ mobile: '09190009077', mobileSource: null })).toBe('Unverified');
  expect(mobileSourceLabel({ mobile: '', mobileSource: null })).toBe('');
  expect(phMobile('+63 919 000 9077')).toBe('09190009077');
  expect(phMobile('0919 000 907')).toBeNull();
});

it('shows a verified number with its label; a viewer gets no change button', async () => {
  const s = setup(viewer, resident({ mobile: '09190009077', mobileSource: 'verified' }));
  await until(() => s.text().includes('Synthetic citizen'));
  expect(s.mobileFact()).toBe('09190009077 Verified');
  expect(s.button('Change mobile number')).toBeUndefined();
});

it('an editor adds a walk-in number after a confirmation; the record then reads Entered by staff', async () => {
  const s = setup(editor, resident({ mobile: '', mobileSource: null }));
  await until(() => s.text().includes('Synthetic citizen'));
  expect(s.mobileFact()).toBe('Not given');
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
  expect(s.text()).toContain('09190009088 becomes Synthetic citizen\'s mobile number, marked Entered by staff.');
  expect(s.api.correct).not.toHaveBeenCalled();
  s.api.correct.mockResolvedValue({ ...resident(), mobile: '09190009088', mobileSource: 'staff', version: 2 });
  const confirm = Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find((b) => b.textContent?.trim() === 'Save number') as HTMLButtonElement;
  confirm.click();
  await until(() => s.text().includes('Saved. Mobile number 09190009088'));
  expect(s.api.correct).toHaveBeenCalledWith(resident().id, { mobile: '09190009088', expected_version: 1 });
  expect(s.mobileFact()).toBe('09190009088 Entered by staff');
  expect(s.text()).not.toContain('Save this mobile number?');
});

it('warns before replacing a verified number, and names the field when the server refuses it', async () => {
  const s = setup(editor, resident({ mobile: '09190009077', mobileSource: 'verified' }));
  await until(() => s.text().includes('Synthetic citizen'));
  s.button('Change mobile number')!.click();
  expect(s.text()).toContain('verified 09190009077 in the app. A new number replaces it and is not verified.');
  const input = s.el.querySelector('input[name=mobile]') as HTMLInputElement;
  input.value = '09190009099';
  input.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  s.button('Save number')!.click();
  s.api.correct.mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'synthetic', [{ path: '/mobile', message: 'must be a PH mobile number (09XXXXXXXXX)' }]));
  await until(() => s.text().includes('Save this mobile number?'));
  (Array.from(s.el.querySelectorAll('app-confirm-dialog button')).find((b) => b.textContent?.trim() === 'Save number') as HTMLButtonElement).click();
  await until(() => s.text().includes('Mobile number:'));
  expect(s.text()).not.toContain('Save this mobile number?');
  expect(s.el.querySelector('input[name=mobile]')).not.toBeNull();
});
