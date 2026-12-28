import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { ContentImages } from '../../core/content-image';
import { RecordTab } from '../../core/resident-groups';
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

function setup(current: Submission, history: Submission[], person: Person = verifier) {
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
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
      { provide: ResidentsApi, useValue: { verification: vi.fn().mockResolvedValue(detail) } },
      { provide: ContentImages, useValue: { url: vi.fn().mockResolvedValue(''), forget: vi.fn() } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveVerifyReview);
  const el = fixture.nativeElement as HTMLElement;
  shown = el;
  return () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
}
/** The page the last setup() opened. */
let shown: HTMLElement;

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

/** E2E 10 Dec 2026: attempt 1 of a resident whose attempt 3 was approved. */
const approved3 = attempt({ id: 'v3', attempt: 3, status: 'Approved', submitted_at: '2026-12-05T01:00:00Z' });
const rejected2 = attempt({
  id: 'v2',
  attempt: 2,
  submitted_at: '2026-12-03T01:00:00Z',
  rejection: { reason: 'Selfie is blurry', fixes: 'Send a clearer selfie' },
});
const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const page = () => shown;

it('lists the attempts after this one as Later attempts, newest first, not as earlier ones', async () => {
  const text = setup(asked, [asked, rejected2, approved3]);
  await until(() => text().includes('Later attempts'));
  expect(text()).not.toContain('Earlier attempts');
  expect(text().indexOf('Attempt 3 · Approved')).toBeGreaterThan(-1);
  expect(text().indexOf('Attempt 3 · Approved')).toBeLessThan(text().indexOf('Attempt 2 · Rejected'));
  // The question was answered by a later attempt: the page does not say it is still waiting for one.
  expect(text()).toContain('Info requested');
  expect(text()).not.toContain('The resident answers in the app');
});

it('splits later and earlier attempts around the one opened', async () => {
  const text = setup(rejected2, [asked, rejected2, approved3]);
  await until(() => text().includes('Later attempts') && text().includes('Earlier attempts'));
  expect(text().indexOf('Later attempts')).toBeLessThan(text().indexOf('Attempt 3 · Approved'));
  expect(text().indexOf('Earlier attempts')).toBeLessThan(text().indexOf('Attempt 1 · Info requested'));
  expect(text().indexOf('Attempt 3 · Approved')).toBeLessThan(text().indexOf('Earlier attempts'));
});

/** E2E 11 Dec 2026: an earlier attempt showed only the day it was sent ("2 Nov 2026") beside a revoke reason added on 11 Dec. */
const revokedLater = attempt({
  status: 'Revoked',
  submitted_at: '2026-11-02T01:00:00Z',
  decided_at: '2026-12-11T01:00:00Z',
  rejection: { reason: 'Verification revoked: synthetic reason', fixes: 'Submit again', when: '2026-12-11T01:00:00Z' },
});

it('dates an earlier attempt by when it was revoked, and labels the day it was sent', async () => {
  const text = setup(attempt({ id: 'v2', attempt: 2, status: 'Pending Review', decided_at: null }), [
    revokedLater,
    attempt({ id: 'v2', attempt: 2 }),
  ]);
  await until(() => text().includes('Earlier attempts'));
  const line = Array.from(page().querySelectorAll('.line')).find((l) => (l.textContent ?? '').includes('Attempt 1'));
  // E2E 11 Dec 2026: the line also names who decided it, as the attempt on screen does.
  expect(words(line ?? null)).toContain(
    'Submitted 2 Nov 2026 · Revoked on 11 Dec 2026 by Synthetic verifier · Verification revoked: synthetic reason',
  );
});

it('gives every other attempt its own decision line, from its own date and decider (E2E 11 Dec 2026)', async () => {
  const approvedBy = attempt({ ...approved3, decided_at: '2026-12-06T01:00:00Z', decided_by: 'Synthetic approver' });
  const text = setup(rejected2, [asked, rejected2, approvedBy]);
  await until(() => text().includes('Later attempts') && text().includes('Earlier attempts'));
  const lineOf = (n: number) =>
    words(Array.from(page().querySelectorAll('.line')).find((l) => (l.textContent ?? '').includes(`Attempt ${n}`)) ?? null);
  expect(lineOf(3)).toContain('Approved on 6 Dec 2026 by Synthetic approver');
  expect(lineOf(1)).toContain('Info requested on 2 Dec 2026 by Synthetic verifier');
  // The attempt still waiting has no decision line.
  TestBed.resetTestingModule();
  const waiting = setup(attempt({ id: 'v2', attempt: 2, status: 'Pending Review', decided_at: null, decided_by: null }), [
    rejected2,
    asked,
  ]);
  await until(() => waiting().includes('Earlier attempts'));
  expect(waiting()).not.toContain('Pending Review on');
});

it('round 9 (11 Dec 2026): a revocation kept apart names who approved and who revoked, each with its date', async () => {
  const apart = attempt({
    status: 'Revoked',
    submitted_at: '2026-11-02T01:00:00Z',
    decided_at: '2026-11-03T01:00:00Z',
    decided_by: 'Synthetic approver',
    revoked_at: '2026-12-11T01:00:00Z',
    revoked_by: 'Synthetic revoker',
    rejection: { reason: 'Verification revoked: synthetic reason', fixes: 'Submit again', when: '2026-12-11T01:00:00Z' },
  });
  // On screen: two lines, the approval and then the revocation.
  const text = setup(apart, [apart]);
  await until(() => text().includes('Verification revoked: synthetic reason'));
  const said = Array.from(page().querySelectorAll('section.card p.muted')).map((p) => words(p));
  expect(said).toContain('Approved on 3 Nov 2026 by Synthetic approver.');
  expect(said).toContain('Revoked on 11 Dec 2026 by Synthetic revoker.');
  expect(text()).not.toContain('Revoked on 11 Dec 2026 by Synthetic approver');
  // As an earlier attempt: both on its line.
  TestBed.resetTestingModule();
  const later = setup(attempt({ id: 'v2', attempt: 2, status: 'Pending Review', decided_at: null }), [
    apart,
    attempt({ id: 'v2', attempt: 2 }),
  ]);
  await until(() => later().includes('Earlier attempts'));
  const line = Array.from(page().querySelectorAll('.line')).find((l) => (l.textContent ?? '').includes('Attempt 1'));
  expect(words(line ?? null)).toContain(
    'Submitted 2 Nov 2026 · Approved on 3 Nov 2026 by Synthetic approver · Revoked on 11 Dec 2026 by Synthetic revoker',
  );
  // An older server (no revoked_at, or null on one revoked before): decided_* is the revocation, one line, as before.
  TestBed.resetTestingModule();
  const older = attempt({
    ...apart,
    decided_at: '2026-12-11T01:00:00Z',
    decided_by: 'Synthetic revoker',
    revoked_at: null,
    revoked_by: null,
  });
  const before = setup(older, [older]);
  await until(() => before().includes('Verification revoked: synthetic reason'));
  expect(before().replace(/\s+/g, ' ')).toContain('Revoked on 11 Dec 2026 by Synthetic revoker.');
  expect(before()).not.toContain('Approved on');
});

it('says when the verification on screen was revoked, and by whom', async () => {
  const text = setup(revokedLater, [revokedLater]);
  await until(() => text().includes('Verification revoked: synthetic reason'));
  expect(text().replace(/\s+/g, ' ')).toContain('Revoked on 11 Dec 2026 by Synthetic verifier.');
});

it('says when the verification on screen was approved, and by whom, as it does for a revoked one (E2E 11 Dec 2026)', async () => {
  const approved = attempt({ status: 'Approved', decided_at: '2026-12-11T01:00:00Z', decided_by: 'Synthetic verifier' });
  const text = setup(approved, [approved]);
  await until(() => text().includes('Synthetic citizen') && !!page().querySelector('h1'));
  expect(text().replace(/\s+/g, ' ')).toContain('Approved on 11 Dec 2026 by Synthetic verifier.');
  // E2E 11 Dec 2026: the review's to-do hint is gone once the attempt is decided.
  expect(text()).not.toContain('Check the sectors');
  // E2E 11 Dec 2026: the review shows the sitio / purok beside the address, as the resident record does.
  const purok = Array.from(page().querySelectorAll('.facts dt')).find((dt) => dt.textContent === 'Sitio / Purok');
  expect(purok?.nextElementSibling?.textContent).toBe('Purok 2');
  TestBed.resetTestingModule();
  const plain = setup(
    attempt({ decided_at: '2026-12-11T01:00:00Z', rejection: { reason: 'Synthetic reason', fixes: 'Synthetic fix' } }),
    [],
  );
  await until(() => plain().includes('Synthetic reason'));
  expect(plain().replace(/\s+/g, ' ')).toContain('Rejected on 11 Dec 2026 by Synthetic verifier.');
});

it('titles a decided verification "Verification of", and one still waiting "Verify"', async () => {
  let text = setup(approved3, [asked, rejected2, approved3]);
  await until(() => text().includes('Synthetic citizen') && !!page().querySelector('h1'));
  expect(words(page().querySelector('h1'))).toBe('Verification of Synthetic citizen');
  TestBed.resetTestingModule();
  text = setup(attempt({ id: 'v4', attempt: 4, status: 'Resubmitted', decided_at: null }), [asked, attempt({ id: 'v4', attempt: 4 })]);
  await until(() => text().includes('Synthetic citizen') && !!page().querySelector('h1'));
  expect(words(page().querySelector('h1'))).toBe('Verify Synthetic citizen');
});

describe('the tab and the way back follow where the verification belongs', () => {
  const withAppeals: Person = {
    ...verifier,
    tabs: { residents: { ...verifier.tabs['residents'], subs: ['resident-registry', 'verification-queue', 'rejected-and-appeals'] } },
  };
  const back = () => page().querySelector<HTMLAnchorElement>('a.back')!;
  const tabOf = (id: string) => TestBed.inject(RecordTab).tabFor('/residents/verification/' + id);

  it('one waiting for review stays under To review', async () => {
    const waiting = attempt({ id: 'v4', attempt: 4, status: 'Pending Review', decided_at: null });
    const text = setup(waiting, [asked, waiting], withAppeals);
    await until(() => text().includes('Synthetic citizen') && tabOf('v4') !== undefined);
    expect(tabOf('v4')).toBe('/residents/verification-queue');
    expect([words(back()), back().getAttribute('href')]).toEqual(['Verification queue', '/residents/verification-queue']);
  });

  it("the resident's latest attempt, rejected, is under Rejected & appeals", async () => {
    const text = setup(rejected2, [asked, rejected2], withAppeals);
    await until(() => text().includes('Synthetic citizen') && tabOf('v2') !== undefined);
    expect(tabOf('v2')).toBe('/residents/rejected-and-appeals');
    expect([words(back()), back().getAttribute('href')]).toEqual(['Rejected & appeals', '/residents/rejected-and-appeals']);
  });

  it('an approved one, or a rejection a later attempt replaced, is under To review (its status filter) and goes back there', async () => {
    let text = setup(approved3, [asked, rejected2, approved3], withAppeals);
    await until(() => text().includes('Synthetic citizen') && tabOf('v3') !== undefined);
    expect(tabOf('v3')).toBe('/residents/verification-queue');
    expect(back().getAttribute('href')).toBe('/residents/verification-queue?status=Approved');
    TestBed.resetTestingModule();
    text = setup(asked, [asked, rejected2, approved3], withAppeals);
    await until(() => text().includes('Synthetic citizen') && tabOf('v1') !== undefined);
    expect(tabOf('v1')).toBe('/residents/verification-queue');
    expect(back().getAttribute('href')).toBe('/residents/verification-queue?status=Rejected');
  });

  it('without Rejected & appeals, a latest rejection goes back to the rejected list of the queue', async () => {
    const text = setup(rejected2, [asked, rejected2]);
    await until(() => text().includes('Synthetic citizen') && tabOf('v2') !== undefined);
    expect(tabOf('v2')).toBe('/residents/verification-queue');
    expect(back().getAttribute('href')).toBe('/residents/verification-queue?status=Rejected');
  });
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
  return { api, text, approve, el, page: fixture.componentInstance };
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

it('shows the review hint while the attempt can be decided, and drops it once approved (E2E 11 Dec 2026)', async () => {
  const s = openForApproval(() => Promise.resolve());
  await until(() => !!s.text() && !!s.approve() && !s.approve().disabled);
  expect(s.text()).toContain('Check them against the ID and papers.');
  s.approve().click();
  await until(() => s.text().includes('is now verified'));
  expect(s.text()).not.toContain('Check them against the ID');
  expect(s.text().replace(/\s+/g, ' ')).toContain('Approved on 10 Dec 2026 by Synthetic verifier.');
});

it('a repeat refused as already decided, after the approval was saved, reads as saved', async () => {
  const s = openForApproval(() => Promise.reject(new ApiError(409, 'NOT_OPEN', 'This verification is already Approved')));
  await until(() => !!s.text() && !!s.approve() && !s.approve().disabled);
  s.approve().click();
  await until(() => s.text().includes('is now verified'));
  expect(s.text()).toContain('Approved. Synthetic citizen is now verified.');
  expect(s.text()).not.toContain('already');
});

it('says what Reject still needs, and asks before the typed reason is left behind', async () => {
  const s = openForApproval(() => Promise.resolve());
  await until(() => !!s.text() && !!s.approve());
  const button = (label: string) =>
    Array.from(s.el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  button('Reject').click();
  expect(s.text()).toContain('Still needed: a reason and what to fix.');
  expect(s.page.typed.leave()).toBe(true);
  const box = s.el.querySelector('textarea')!;
  box.dispatchEvent(new Event('pointerdown'));
  box.value = 'Upload a clearer photo.';
  box.dispatchEvent(new Event('input'));
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
  expect(s.page.typed.leave()).toBe(false);
  expect(ask).toHaveBeenCalledWith('This isn’t saved yet. Leave it and discard what you entered?');
  ask.mockRestore();
});
