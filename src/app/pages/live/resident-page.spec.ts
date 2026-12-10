import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ResidentDetail, ResidentsApi } from '../../core/residents-api';
import { RESIDENT_DETAILS } from '../../../testing/residents.fixtures';
import { until } from '../../../testing/until';
import { LiveResidentPage } from './resident-page';

/** E2E 10 Dec 2026: after Revoke verification the account is stored as Rejected; the badge reads Revoked, as the queue's filter does. */
const verifier: Person = {
  id: 'synthetic-verifier',
  name: 'Synthetic verifier',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: ['Jamorawon'],
  tabs: {
    residents: {
      subs: ['resident-registry', 'verification-queue'],
      items: { 'Resident registry': ['View'], 'Verification queue': ['View', 'Verify'] },
    },
  },
};

function setup(status: string) {
  const r = {
    ...Object.values(RESIDENT_DETAILS)[0],
    name: 'Synthetic citizen',
    status: 'Rejected',
    queue: 'Rejected',
    blocked: false,
    info_requested: false,
    latest_verification_id: 'v1',
  } as ResidentDetail;
  const api = {
    resident: vi.fn().mockResolvedValue(r),
    verification: vi.fn().mockResolvedValue({ submission: { id: 'v1', attempt: 1, status, info_request: null, can_review: false } }),
    revoke: vi.fn().mockResolvedValue({}),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: r.id })) } },
      { provide: AccessService, useValue: { current: signal(verifier), signedIn: signal(verifier), scopeFilter: signal('ALL') } },
      { provide: ResidentsApi, useValue: api },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveResidentPage);
  const el = fixture.nativeElement as HTMLElement;
  const pill = () => {
    fixture.detectChanges();
    return el.querySelector('.pill')?.textContent?.trim() ?? '';
  };
  return { api, pill, el };
}

it('reads Revoked when the latest verification was revoked', async () => {
  const s = setup('Revoked');
  await until(() => s.api.verification.mock.calls.length > 0 && s.pill() === 'Revoked');
  expect(s.pill()).toBe('Revoked');
});

it('still reads Rejected for a plain rejection', async () => {
  const s = setup('Rejected');
  await until(() => s.api.verification.mock.calls.length > 0 && s.pill() !== '');
  await Promise.resolve();
  expect(s.pill()).toBe('Rejected');
});

it('reads Revoked from the record itself (latest_verification_status), without the verification read', async () => {
  const s = setup('Rejected');
  s.api.resident.mockResolvedValue({
    ...Object.values(RESIDENT_DETAILS)[0],
    status: 'Rejected',
    queue: 'Rejected',
    blocked: false,
    latest_verification_id: null,
    latest_verification_status: 'Revoked',
  } as ResidentDetail);
  await until(() => s.pill() === 'Revoked');
});

it('after Revoke verification the record stays on screen while it is read again, then reads Revoked', async () => {
  const s = setup('Approved');
  const verified = {
    ...Object.values(RESIDENT_DETAILS)[0],
    name: 'Synthetic citizen',
    status: 'Verified',
    queue: 'Approved',
    blocked: false,
    latest_verification_id: 'v1',
  } as ResidentDetail;
  s.api.resident.mockResolvedValue(verified);
  await until(() => s.pill() === 'Verified');
  let reread!: (r: ResidentDetail) => void;
  s.api.resident.mockImplementation(() => new Promise((r) => (reread = r)));
  s.api.verification.mockResolvedValue({ submission: { id: 'v1', attempt: 1, status: 'Revoked', info_request: null, can_review: false } });
  const el = s.el;
  const button = (label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  button('Revoke verification').click();
  s.pill();
  const reason = el.querySelector('form textarea') as HTMLTextAreaElement;
  reason.value = 'Synthetic reason for revoking';
  reason.dispatchEvent(new Event('input'));
  s.pill();
  (el.querySelector('form button[type="submit"]') as HTMLButtonElement).click();
  await until(() => s.api.resident.mock.calls.length === 2);
  expect(s.pill()).toBe('Verified');
  expect(el.textContent).not.toContain('Loading the resident');
  reread({ ...verified, status: 'Rejected', queue: 'Rejected' });
  await until(() => s.pill() === 'Revoked' && (el.textContent ?? '').includes('Verification revoked.'));
  expect(el.textContent).not.toContain('Loading the resident');
});
