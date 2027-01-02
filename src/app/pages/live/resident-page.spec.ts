import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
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

function setup(status: string, person: Person = verifier) {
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
    correct: vi.fn().mockResolvedValue({}),
    residentId: vi.fn().mockResolvedValue(null),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: r.id })) } },
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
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

it('28 Dec 2026: whoever checks IDs but can’t correct the record reads just that; whoever only reads, reads that', async () => {
  const words = (s: ReturnType<typeof setup>) => s.el.querySelector('app-who-can')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const checks = setup('Rejected');
  await until(() => checks.pill() !== '' && !!words(checks));
  expect(words(checks)).toContain('You can check this resident’s ID, but not correct the record. Who can correct it: the Super Admin.');
  TestBed.resetTestingModule();
  const reads = setup('Rejected', {
    ...verifier,
    tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } },
  });
  await until(() => reads.pill() !== '' && !!words(reads));
  expect(words(reads)).toContain('You can read this record, but not change it.');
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

/** E2E 11 Dec 2026: the header kept "Verified" after a revoke until the page was reloaded. */
it('after Revoke verification the header reads Revoked from the reply at once, and a re-read still saying Verified does not undo it', async () => {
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
  s.api.revoke.mockResolvedValue({
    submission: { id: 'v1', attempt: 1, status: 'Revoked' },
    resident: { id: verified.id, status: 'Rejected', queue: 'Rejected' },
  });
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
  // The reply is in; the re-read has not landed yet: the header already says Revoked.
  await until(() => s.api.resident.mock.calls.length === 2 && s.pill() === 'Revoked');
  expect(el.textContent).not.toContain('Loading the resident');
  expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Revoke verification')).toBe(false);
  // A re-read that started before the revoke was saved still has the resident Verified: the header keeps Revoked.
  reread(verified);
  await until(() => (el.textContent ?? '').includes('Verification revoked.'));
  expect(s.pill()).toBe('Revoked');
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
  // An older server's empty reply: the account is stored Rejected and the badge reads Revoked, before the re-read lands.
  expect(s.pill()).toBe('Revoked');
  expect(el.textContent).not.toContain('Loading the resident');
  reread({ ...verified, status: 'Rejected', queue: 'Rejected' });
  await until(() => s.pill() === 'Revoked' && (el.textContent ?? '').includes('Verification revoked.'));
  expect(el.textContent).not.toContain('Loading the resident');
});

/** E2E 11 Dec 2026: "History · 12" stayed the same after a revoke and an approval: History held only profile changes. */
it('counts and lists the verification steps in History, newest first, beside the profile changes', async () => {
  const s = setup('Approved');
  s.api.resident.mockResolvedValue({
    ...Object.values(RESIDENT_DETAILS)[0],
    name: 'Synthetic citizen',
    source: 'Mobile App',
    status: 'Verified',
    queue: 'Approved',
    blocked: false,
    latest_verification_id: 'v2',
    history: [{ what: 'Occupation changed', by: 'Synthetic staff', at: '2026-11-02T00:00:00.000Z' }],
  } as ResidentDetail);
  const decided = { decided_by: 'Synthetic verifier', info_request: null };
  s.api.verification.mockResolvedValue({
    submission: { id: 'v2', attempt: 2, status: 'Approved', info_request: null, can_review: false },
    history: [
      {
        ...decided,
        id: 'v1',
        attempt: 1,
        status: 'Revoked',
        submitted_at: '2026-12-01T01:00:00Z',
        decided_at: '2026-12-11T01:00:00Z',
        rejection: { reason: 'Verification revoked: synthetic reason', fixes: 'Submit again', when: '2026-12-11T01:00:00Z' },
      },
      {
        ...decided,
        id: 'v2',
        attempt: 2,
        status: 'Approved',
        submitted_at: '2026-12-11T02:00:00Z',
        decided_at: '2026-12-11T03:00:00Z',
        rejection: null,
      },
    ],
  });
  const tabs = () => {
    s.pill();
    return Array.from(s.el.querySelectorAll('[role=tab]')).map((b) => b.textContent!.trim());
  };
  await until(() => tabs().includes('History · 5'));
  (s.el.querySelector('#t-hi') as HTMLButtonElement).click();
  s.pill();
  const lines = Array.from(s.el.querySelectorAll('#p-hi .line b')).map((b) => b.textContent!.trim());
  expect(lines).toEqual([
    'Verification approved (attempt 2)',
    'Verification sent (attempt 2)',
    'Verification revoked (attempt 1)',
    'Verification sent (attempt 1)',
    'Occupation changed',
  ]);
  expect(s.el.querySelector('#p-hi .line small')!.textContent).toContain('Synthetic verifier');
});

it('round 9 (11 Dec 2026): a revocation kept apart lists its approval and its revocation, each by its own person; an older one stays one entry', async () => {
  for (const apart of [true, false]) {
    const s = setup('Approved');
    s.api.resident.mockResolvedValue({
      ...Object.values(RESIDENT_DETAILS)[0],
      name: 'Synthetic citizen',
      source: 'Mobile App',
      status: 'Verified',
      queue: 'Approved',
      blocked: false,
      latest_verification_id: 'v1',
      history: [],
    } as ResidentDetail);
    const revoked = {
      id: 'v1',
      attempt: 1,
      status: 'Revoked',
      submitted_at: '2026-12-01T01:00:00Z',
      info_request: null,
      rejection: { reason: 'Verification revoked: synthetic reason', fixes: 'Submit again', when: '2026-12-11T01:00:00Z' },
      // A server that keeps the revocation apart: decided_* is the approval. An older one: decided_* is the revocation.
      ...(apart
        ? {
            decided_at: '2026-12-02T01:00:00Z',
            decided_by: 'Synthetic approver',
            revoked_at: '2026-12-11T01:00:00Z',
            revoked_by: 'Synthetic revoker',
          }
        : { decided_at: '2026-12-11T01:00:00Z', decided_by: 'Synthetic revoker' }),
    };
    s.api.verification.mockResolvedValue({ submission: { ...revoked, can_review: false }, history: [revoked] });
    const tabs = () => {
      s.pill();
      return Array.from(s.el.querySelectorAll('[role=tab]')).map((b) => b.textContent!.trim());
    };
    await until(() => tabs().includes(apart ? 'History · 3' : 'History · 2'));
    (s.el.querySelector('#t-hi') as HTMLButtonElement).click();
    s.pill();
    const lines = Array.from(s.el.querySelectorAll('#p-hi .line')).map((l) => [
      l.querySelector('b')!.textContent!.trim(),
      l.querySelector('small')!.textContent!.trim(),
    ]);
    expect(lines).toEqual([
      ['Verification revoked (attempt 1)', 'Synthetic revoker 11 Dec 2026'],
      ...(apart ? [['Verification approved (attempt 1)', 'Synthetic approver 2 Dec 2026']] : []),
      ['Verification sent (attempt 1)', '1 Dec 2026'],
    ]);
    TestBed.resetTestingModule();
  }
});

/** E2E 11 Dec 2026: Home read "Purok 1, Purok 2": the address and the sitio / purok joined into one line. */
it('shows the sitio / purok and the address under their own names on Home', async () => {
  const s = setup('Approved');
  s.api.resident.mockResolvedValue({
    ...Object.values(RESIDENT_DETAILS)[0],
    name: 'Synthetic citizen',
    source: 'Mobile App',
    purok: 'Purok 2',
    address: 'Purok 1',
  } as ResidentDetail);
  const facts = () => {
    s.pill();
    return Array.from(s.el.querySelectorAll('#hm-h ~ dl > div')).map((d) => [
      d.querySelector('dt')!.textContent!.trim(),
      d.querySelector('dd')!.textContent!.trim(),
    ]);
  };
  await until(() => facts().length > 0);
  expect(facts().slice(0, 2)).toEqual([
    // The address first, over the whole line; the short facts share the next ones (29 Dec 2026).
    ['Address', 'Purok 1'],
    ['Sitio / Purok', 'Purok 2'],
  ]);
  expect(s.el.textContent).not.toContain('Purok 1, Purok 2');
});

/** E2E 11 Dec 2026: the note ran into its link ("…in Duplicate accounts.Open Duplicate accounts"). */
it('keeps the open-pair note and its link apart', async () => {
  const residents = verifier.tabs['residents'];
  const s = setup('Approved', { ...verifier, tabs: { residents: { ...residents, subs: [...residents.subs, 'duplicate-accounts'] } } });
  s.api.resident.mockResolvedValue({
    ...Object.values(RESIDENT_DETAILS)[0],
    name: 'Synthetic citizen',
    duplicate_status: 'open',
  } as ResidentDetail);
  const note = () => {
    s.pill();
    return Array.from(s.el.querySelectorAll('.note')).find((n) => (n.textContent ?? '').includes('open pair'));
  };
  await until(() => !!note()?.querySelector('a'));
  expect(note()!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
    'This account is in an open pair in Duplicate accounts. Open Duplicate accounts to settle it, or to see who can.',
  );
});

/** Testers, 2 Jan 2027: the resident's own page says how their Resident ID stands, and opens it for whoever may open Resident IDs. */
describe('the Resident ID of the resident', () => {
  const first = Object.values(RESIDENT_DETAILS)[0];
  const opener: Person = {
    ...verifier,
    tabs: { ...verifier.tabs, 'digital-id': { subs: ['resident-ids'], items: { 'Milagros Resident ID': ['View'] } } },
  };
  const verified = (o: Partial<ResidentDetail> = {}) =>
    ({
      ...first,
      name: 'Synthetic citizen',
      status: 'Verified',
      queue: 'Approved',
      blocked: false,
      latest_verification_id: null,
      ...o,
    }) as ResidentDetail;
  const card = (o: Record<string, unknown> = {}) => ({
    id: 'card-1',
    number: first.residentNo,
    account_id: first.id,
    status: 'Active',
    valid_until: '2029-01-02',
    ...o,
  });
  const line = (s: ReturnType<typeof setup>) => {
    s.pill();
    return Array.from(s.el.querySelector('.rid')?.children ?? []).map((x) => x.textContent!.trim());
  };

  it('shows its number, how it stands and until when, with a link that opens that ID', async () => {
    const s = setup('Approved', opener);
    s.api.resident.mockResolvedValue(verified());
    s.api.residentId.mockResolvedValue(card());
    await until(() => line(s).length > 0);
    expect(line(s)).toEqual(['Resident ID ' + first.residentNo, 'Active', 'valid until 2 Jan 2029', 'Open the Resident ID']);
    expect(s.el.querySelector('.rid a')!.getAttribute('href')).toBe('/digital-id/resident-ids?open=card-1');
    expect(s.api.residentId).toHaveBeenCalledWith(first.residentNo);
    // The badge beside the name is still the resident's own.
    expect(s.pill()).toBe('Verified');
  });

  it('a suspended ID says it is not valid, without a date, and one that ran out says since when', async () => {
    const s = setup('Revoked', opener);
    s.api.resident.mockResolvedValue(verified({ status: 'Rejected', queue: 'Rejected', latest_verification_status: 'Revoked' }));
    s.api.residentId.mockResolvedValue(card({ status: 'Suspended' }));
    await until(() => line(s).length > 0);
    expect(line(s).slice(1, 3)).toEqual(['Suspended', 'not valid until it is reinstated']);
    TestBed.resetTestingModule();

    const old = setup('Approved', opener);
    old.api.resident.mockResolvedValue(verified());
    old.api.residentId.mockResolvedValue(card({ status: 'Expired', valid_until: '2026-12-01' }));
    await until(() => line(old).length > 0);
    expect(line(old).slice(1, 3)).toEqual(['Expired', 'expired on 1 Dec 2026']);
  });

  it('says nothing when there is no ID, when this person may not see it, and when the answer is somebody else’s', async () => {
    for (const answer of ['none', 'refused', 'other'] as const) {
      const s = setup('Approved', opener);
      s.api.resident.mockResolvedValue(verified());
      if (answer === 'other') s.api.residentId.mockResolvedValue(card({ account_id: 'somebody-else' }));
      else s.api.residentId.mockRejectedValue(new ApiError(answer === 'none' ? 404 : 403, 'SYNTHETIC', ''));
      await until(() => s.pill() === 'Verified' && s.api.residentId.mock.calls.length > 0);
      await Promise.resolve();
      await Promise.resolve();
      expect(line(s), answer).toEqual([]);
      // The list of their requests reads the (missing) server itself: that line is not about the ID.
      expect([...s.el.querySelectorAll('[role=alert]')].filter((x) => !x.closest('app-resident-requests'))).toEqual([]);
      TestBed.resetTestingModule();
    }
  });

  const press = (s: ReturnType<typeof setup>, label: string) => {
    s.pill();
    Array.from(s.el.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === label)!
      .click();
    s.pill();
  };

  it('an ID that couldn’t be read is said, with Try again; only “there is none” takes the line away', async () => {
    const unread = ['The Resident ID couldn’t be read.', 'Try again'];
    const s = setup('Approved', opener);
    s.api.resident.mockResolvedValue(verified());
    s.api.residentId.mockRejectedValueOnce(new ApiError(0, 'NETWORK', ''));
    await until(() => line(s).length > 0);
    expect(line(s)).toEqual(unread);
    s.api.residentId.mockResolvedValue(card());
    press(s, 'Try again');
    await until(() => line(s)[1] === 'Active');
    expect(s.api.residentId).toHaveBeenCalledTimes(2);

    // Read again after a revoke, and lost: the card from before would still say Active.
    s.api.residentId.mockRejectedValue(new ApiError(500, 'INTERNAL', ''));
    press(s, 'Revoke verification');
    const reason = s.el.querySelector('form textarea') as HTMLTextAreaElement;
    reason.value = 'Synthetic reason for revoking';
    reason.dispatchEvent(new Event('input'));
    s.pill();
    (s.el.querySelector('form button[type="submit"]') as HTMLButtonElement).click();
    await until(() => line(s)[0] === unread[0]);
    expect(line(s)).toEqual(unread);

    s.api.residentId.mockRejectedValue(new ApiError(404, 'NOT_FOUND', ''));
    press(s, 'Try again');
    await until(() => line(s).length === 0);
  });

  it('a verification that couldn’t be read is said too, in one line with the ID, and one press reads both', async () => {
    const s = setup('Approved', opener);
    s.api.resident.mockResolvedValue(verified({ latest_verification_id: 'v1' }));
    s.api.verification.mockRejectedValueOnce(new ApiError(0, 'NETWORK', ''));
    s.api.residentId.mockRejectedValueOnce(new ApiError(0, 'NETWORK', ''));
    await until(() => line(s)[0] === 'The verification and the Resident ID couldn’t be read.');
    expect(s.el.querySelectorAll('.rid')).toHaveLength(1);
    const link = () => Array.from(s.el.querySelectorAll('.acts a')).map((a) => a.textContent!.trim());
    expect(link()).toEqual([]);
    s.api.residentId.mockResolvedValue(card());
    press(s, 'Try again');
    await until(() => line(s)[1] === 'Active' && link().length > 0);
    expect(link()).toEqual(['Open the verification']);
    expect(s.el.textContent).not.toContain('couldn’t be read');
  });

  it('asks for it only for somebody who may open Resident IDs, and only when the resident was verified', async () => {
    const without = setup('Approved');
    without.api.resident.mockResolvedValue(verified());
    await until(() => without.pill() === 'Verified');
    expect(without.api.residentId).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const noView = setup('Approved', { ...opener, tabs: { ...opener.tabs, 'digital-id': { subs: ['resident-ids'], items: {} } } });
    noView.api.resident.mockResolvedValue(verified());
    await until(() => noView.pill() === 'Verified');
    expect(noView.api.residentId).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const waiting = setup('Pending Review', opener);
    waiting.api.resident.mockResolvedValue(verified({ status: 'Unverified', queue: 'Pending Review' }));
    await until(() => waiting.pill() === 'Pending Review');
    expect(waiting.api.residentId).not.toHaveBeenCalled();
  });
});

describe('Correct details: Prefer not to say, and 4Ps member since (2 Jan 2027)', () => {
  const editor: Person = {
    ...verifier,
    tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Edit'] } } },
  };
  const first = Object.values(RESIDENT_DETAILS)[0];
  const detail = (o: Partial<ResidentDetail>) =>
    ({
      ...first,
      name: 'Synthetic citizen',
      source: 'Mobile App',
      blocked: false,
      latest_verification_id: null,
      version: 3,
      ...o,
    }) as ResidentDetail;
  const button = (s: ReturnType<typeof setup>, label: string) => {
    s.pill();
    return Array.from(s.el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  };
  const fact = (s: ReturnType<typeof setup>, name: string) => {
    s.pill();
    return Array.from(s.el.querySelectorAll('dl.facts dt'))
      .find((x) => x.textContent!.trim() === name)
      ?.nextElementSibling?.textContent!.trim();
  };
  const choose = (s: ReturnType<typeof setup>, name: string, value: string) => {
    const box = s.el.querySelector<HTMLSelectElement>(`select[name=${name}]`)!;
    box.value = value;
    box.dispatchEvent(new Event('change'));
    s.pill();
  };

  it('offers Choose only while nothing is recorded, and shows the third choice in full', async () => {
    const s = setup('Approved', editor);
    s.api.resident.mockResolvedValue(detail({ sex: null }));
    await until(() => !!button(s, 'Correct details'));
    expect(fact(s, 'Sex')).toBe('Not recorded');
    button(s, 'Correct details').click();
    s.pill();
    const options = () => Array.from(s.el.querySelectorAll('select[name=sex] option')).map((o) => o.textContent!.trim());
    expect(options()).toEqual(['Choose', 'Male', 'Female', 'Prefer not to say']);
    choose(s, 'sex', 'Prefer not');
    s.api.correct.mockResolvedValue({ sex: 'Prefer not', version: 4 });
    button(s, 'Save corrections').click();
    await until(() => fact(s, 'Sex') === 'Prefer not to say');
    expect(s.api.correct).toHaveBeenCalledWith(first.id, { sex: 'Prefer not', expected_version: 3 });

    button(s, 'Correct details').click();
    s.pill();
    expect(options()).toEqual(['Male', 'Female', 'Prefer not to say']);
    expect(s.el.querySelector<HTMLSelectElement>('select[name=sex]')!.value).toBe('Prefer not');
  });

  it('Civil status and Education offer Choose only while nothing is recorded, and keep a recorded word the list doesn’t have', async () => {
    const s = setup('Approved', editor);
    s.api.resident.mockResolvedValue(detail({ civilStatus: 'Married', education: null }));
    await until(() => !!button(s, 'Correct details'));
    button(s, 'Correct details').click();
    s.pill();
    const options = (of: ReturnType<typeof setup>, name: string) =>
      Array.from(of.el.querySelectorAll(`select[name=${name}] option`)).map((o) => o.textContent!.trim());
    const value = (of: ReturnType<typeof setup>, name: string) => of.el.querySelector<HTMLSelectElement>(`select[name=${name}]`)!.value;
    expect(options(s, 'civilStatus')).toEqual(['Single', 'Married', 'Widowed', 'Separated', 'Divorced']);
    expect(value(s, 'civilStatus')).toBe('Married');
    expect(options(s, 'education')[0]).toBe('Choose');
    expect(options(s, 'education')).not.toContain('Not recorded');
    choose(s, 'education', 'College');
    s.api.correct.mockResolvedValue({ education: 'College', version: 4 });
    button(s, 'Save corrections').click();
    await until(() => fact(s, 'Education') === 'College');
    expect(s.api.correct).toHaveBeenCalledWith(first.id, { education: 'College', expected_version: 3 });
    button(s, 'Correct details').click();
    s.pill();
    expect(options(s, 'education')).not.toContain('Choose');
    expect(value(s, 'education')).toBe('College');
    TestBed.resetTestingModule();

    const other = setup('Approved', editor);
    other.api.resident.mockResolvedValue(detail({ civilStatus: 'Live-in' }));
    await until(() => !!button(other, 'Correct details'));
    button(other, 'Correct details').click();
    other.pill();
    expect(options(other, 'civilStatus')[0]).toBe('Live-in');
    expect(value(other, 'civilStatus')).toBe('Live-in');
  });

  it('shows since when, sends a year without its month, and clears it with the 4Ps mark', async () => {
    const s = setup('Approved', editor);
    s.api.resident.mockResolvedValue(detail({ classes: ['4Ps Beneficiary'], fourPsSince: '2019-03' }));
    await until(() => fact(s, '4Ps member since') === 'March 2019');
    button(s, 'Correct details').click();
    s.pill();
    expect(s.el.querySelector<HTMLSelectElement>('select[name=four-ps-year]')!.value).toBe('2019');
    expect(s.el.querySelector<HTMLSelectElement>('select[name=four-ps-month]')!.value).toBe('03');
    choose(s, 'four-ps-year', '2020');
    choose(s, 'four-ps-month', '');
    s.api.correct.mockResolvedValue({ fourPsSince: '2020', version: 4 });
    button(s, 'Save corrections').click();
    await until(() => fact(s, '4Ps member since') === '2020');
    expect(s.api.correct).toHaveBeenLastCalledWith(first.id, { four_ps_since: '2020', expected_version: 3 });
    expect(s.el.textContent).toContain('Saved. Changed: 4Ps member since.');

    button(s, 'Correct details').click();
    s.pill();
    Array.from(s.el.querySelectorAll<HTMLLabelElement>('label.tick'))
      .find((l) => l.textContent!.trim() === '4Ps beneficiary')!
      .querySelector('input')!
      .click();
    s.pill();
    expect(s.el.querySelector('select[name=four-ps-year]')).toBeNull();
    s.api.correct.mockResolvedValue({ classes: [], fourPsSince: null, version: 5 });
    button(s, 'Save corrections').click();
    await until(() => s.api.correct.mock.calls.length === 2 && !!button(s, 'Correct details'));
    expect(s.api.correct).toHaveBeenLastCalledWith(first.id, { classes: [], four_ps_since: null, expected_version: 4 });
    expect(fact(s, '4Ps member since')).toBeUndefined();
  });
});

/**
 * E2E round 9 (11 Dec 2026): "100% Profile complete" beside "Not recorded: Education". The percentage is the mobile app's
 * (personal, family and household details); Email and Education are optional there and are not listed beside it.
 */
describe('the profile card agrees with its percentage', () => {
  const detail = (o: Partial<ResidentDetail>) =>
    ({
      ...Object.values(RESIDENT_DETAILS)[0],
      name: 'Sample Resident 04',
      blocked: false,
      household: { housingOwnership: 'Owned' },
      ...o,
    }) as ResidentDetail;
  const sections = (household: string) => ({ personal: 'Complete', family: 'Complete', household });
  const card = (s: ReturnType<typeof setup>) => {
    s.pill();
    return (s.el.querySelector('.prof')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  };

  it('E2E round 9 (11 Dec 2026): a 100% profile lists nothing as not recorded, with no email and no education', async () => {
    const s = setup('Approved');
    s.api.resident.mockResolvedValue(
      detail({ completeness: 100, email: null, education: null, completenessSections: { overall: 100, sections: sections('Complete') } }),
    );
    await until(() => card(s).includes('100%'));
    expect(card(s)).toContain('Profile complete');
    expect(card(s)).toContain('Every required detail is recorded');
    expect(card(s)).not.toContain('Not recorded');
    expect(card(s)).not.toContain('Education');
    expect(card(s)).not.toContain('Email');
  });

  it('E2E round 9 (11 Dec 2026): lists the details the percentage counts that are not recorded', async () => {
    const s = setup('Approved');
    s.api.resident.mockResolvedValue(
      detail({ completeness: 64, occupation: null, purok: '—', completenessSections: { overall: 64, sections: sections('In Progress') } }),
    );
    await until(() => card(s).includes('64%'));
    expect(card(s)).toContain('Profile not complete');
    expect(card(s)).toContain('Not recorded: Occupation, Sitio / Purok');
  });

  it('E2E round 9 (11 Dec 2026): below 100% with every shown detail recorded, names the parts of the profile not complete', async () => {
    // Every detail this page shows is recorded, but the household's water source (not shown here) is not.
    const t = setup('Approved');
    t.api.resident.mockResolvedValue(
      detail({ completeness: 87, completenessSections: { overall: 87, sections: sections('In Progress') } }),
    );
    await until(() => card(t).includes('87%'));
    expect(card(t)).toContain('Not complete: Household information');
    expect(card(t)).not.toContain('Every required detail is recorded');
  });
});
