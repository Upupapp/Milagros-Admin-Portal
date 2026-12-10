import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { ContentImages } from '../../core/content-image';
import { ResidentsApi, Submission, VerificationDetail } from '../../core/residents-api';
import { RESIDENT_DETAILS } from '../../../testing/residents.fixtures';
import { until } from '../../../testing/until';
import { LiveVerifyReview } from './verify-review';

/** E2E 10 Dec 2026: an attempt where staff only asked for more information reads Info requested, and a revoked one Revoked. */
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
const attempt = (o: Partial<Submission>): Submission => ({
  id: 'v1',
  attempt: 1,
  status: 'Rejected',
  id_type: 'Synthetic ID',
  id_scan_file_id: null,
  selfie_file_id: null,
  submitted_at: '2026-12-01T01:00:00Z',
  decided_at: '2026-12-02T01:00:00Z',
  decided_by: 'Synthetic verifier',
  checks: null,
  rejection: null,
  info_request: null,
  ...o,
});
const asked = attempt({
  rejection: { reason: 'ID photo is blurry', fixes: 'Please upload again' },
  info_request: {
    reason: 'ID photo is blurry',
    message: 'Please upload again',
    requested_at: '2026-12-02T01:00:00Z',
    requested_by: 'Staff',
  },
});

function setup(current: Submission, history: Submission[]) {
  const detail = {
    submission: {
      ...current,
      resident_id: 'r1',
      resident_no: 'R-1',
      name: 'Synthetic citizen',
      barangay: 'Jamorawon',
      account_status: '',
      blocked: false,
      waiting_days: 0,
      can_review: false,
    },
    resident: { ...Object.values(RESIDENT_DETAILS)[0], name: 'Synthetic citizen' },
    history,
    checks: [],
    rejections: [],
  } as unknown as VerificationDetail;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: current.id })) } },
      { provide: AccessService, useValue: { current: signal(verifier), signedIn: signal(verifier) } },
      { provide: ResidentsApi, useValue: { verification: vi.fn().mockResolvedValue(detail) } },
      { provide: ContentImages, useValue: { url: vi.fn().mockResolvedValue(''), forget: vi.fn() } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveVerifyReview);
  const el = fixture.nativeElement as HTMLElement;
  return () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
}

it('lists an earlier attempt that only asked for more information as Info requested', async () => {
  const text = setup(attempt({ id: 'v2', attempt: 2, status: 'Pending Review', decided_at: null }), [
    asked,
    attempt({ id: 'v2', attempt: 2 }),
  ]);
  await until(() => text().includes('Earlier attempts'));
  expect(text()).toContain('Attempt 1 · Info requested');
  expect(text()).not.toContain('Attempt 1 · Rejected');
});

it('heads a revoked verification Revoked, not Rejected', async () => {
  const revoked = attempt({ status: 'Revoked', rejection: { reason: 'Verification revoked: synthetic reason', fixes: 'Submit again' } });
  const text = setup(revoked, [revoked]);
  await until(() => text().includes('Verification revoked: synthetic reason'));
  expect(text()).toContain('Revoked');
  expect(text()).not.toContain('Rejected');
});

/** An open verification with both photos and every check ticked, so Approve is ready. */
function openForApproval(decide: () => Promise<unknown>) {
  const detail = (status: string) =>
    ({
      submission: {
        ...attempt({
          status,
          decided_at: status === 'Pending Review' ? null : '2026-12-10T01:00:00Z',
          id_scan_file_id: 'f-id',
          selfie_file_id: 'f-selfie',
          checks: { id_ok: true },
        }),
        resident_id: 'r1',
        resident_no: 'R-1',
        name: 'Synthetic citizen',
        barangay: 'Jamorawon',
        account_status: '',
        blocked: false,
        waiting_days: 0,
        can_review: status === 'Pending Review',
      },
      resident: { ...Object.values(RESIDENT_DETAILS)[0], name: 'Synthetic citizen' },
      history: [],
      checks: [{ key: 'id_ok', step: 'Valid ID', label: 'The ID is valid' }],
      rejections: [],
    }) as unknown as VerificationDetail;
  let saved = false;
  const api = {
    verification: vi.fn(async () => detail(saved ? 'Approved' : 'Pending Review')),
    decide: vi.fn(async () => {
      saved = true;
      return decide();
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'v1' })) } },
      { provide: AccessService, useValue: { current: signal(verifier), signedIn: signal(verifier) } },
      { provide: ResidentsApi, useValue: api },
      { provide: ContentImages, useValue: { url: vi.fn().mockResolvedValue('blob:synthetic'), forget: vi.fn() } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveVerifyReview);
  const el = fixture.nativeElement as HTMLElement;
  const text = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  const approve = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Approve') as HTMLButtonElement;
  return { api, text, approve };
}

it('sends one decision request when Approve is clicked twice', async () => {
  let release!: () => void;
  const s = openForApproval(() => new Promise<void>((r) => (release = r)));
  await until(() => !!s.text() && !!s.approve() && !s.approve().disabled);
  s.approve().click();
  s.approve().click();
  release();
  await until(() => s.text().includes('is now verified'));
  expect(s.api.decide).toHaveBeenCalledTimes(1);
});

it('a repeat refused as already decided, after the approval was saved, reads as saved', async () => {
  const s = openForApproval(() => Promise.reject(new ApiError(409, 'NOT_OPEN', 'This verification is already Approved')));
  await until(() => !!s.text() && !!s.approve() && !s.approve().disabled);
  s.approve().click();
  await until(() => s.text().includes('is now verified'));
  expect(s.text()).toContain('Approved. Synthetic citizen is now verified.');
  expect(s.text()).not.toContain('already');
});
