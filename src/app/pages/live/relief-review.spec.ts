import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import {
  ReliefReviewApi,
  ReliefReviewDetail,
  ReliefReviewOutcome,
  RecordReliefReview,
  StaffReliefReview,
} from '../../core/relief-review-api';
import { ReliefReviewPage } from './relief-review';

const staff = (id = 'reviewer', actions = ['View', 'Approve relief']): Person => ({
  id,
  name: id,
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
function detail(version = 3, reviewVersion = 0): ReliefReviewDetail {
  return {
    contract: 'S07-REVIEW-1',
    family_label: 'Generated family',
    item_label: 'Rice',
    cycle_label: 'Proposed cycle',
    warehouse_label: 'Test store',
    review_version: reviewVersion,
    latest_review: null,
    capabilities: { record_review: true },
    server_time: '2026-10-17T12:00:00Z',
    request: {
      id: 'request-one',
      version,
      created_at: '',
      updated_at: '',
      warehouse_id: 'warehouse',
      item_id: 'item',
      cycle_id: 'cycle',
      target: { kind: 'family', family_id: 'family' },
      quantity: '1.25',
      need: 'Reported need',
      source: 'Staff intake',
      citizen_note: '',
      private_note: 'Private generated note',
      owner_account_id: 'account',
      owner_user_id: 'citizen',
      recipient_barangay_id: 'barangay',
      phase: 'draft',
      quantity_atoms: null,
      unit_code: null,
      precision: null,
      identity_fingerprint: 'fingerprint',
      person_keys: [],
      policy_revision: null,
      approved_by: null,
      approved_at: null,
      lot_id: null,
      reservation_expires_at: null,
      issued_by: null,
      issued_at: null,
      received_by: null,
      received_at: null,
      received_atoms: null,
      damaged_atoms: null,
      returned_atoms: '0',
      variance: null,
      follow_up: null,
      origin: 'local_reference',
    },
  };
}
function review(body: RecordReliefReview): StaffReliefReview {
  return {
    id: 'review-one',
    request_id: 'request-one',
    reviewed_request_version: body.expected_request_version,
    review_version: body.expected_review_version + 1,
    disposition: body.disposition,
    reason: body.reason,
    source: body.source,
    actor_user_id: 'auth-user',
    acting_person_id: 'reviewer',
    recorded_at: '2026-10-17T12:00:00Z',
    command_uuid: body.client_uuid,
  };
}
function outcome(body: RecordReliefReview): ReliefReviewOutcome {
  const original = review(body);
  return { original, current: { ...detail(body.expected_request_version, original.review_version), latest_review: original } };
}
async function setup() {
  const current = signal(staff()),
    signedIn = signal(staff()),
    viewingAs = signal(false);
  const api = {
    queue: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    detail: vi.fn().mockResolvedValue(detail()),
    history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    record: vi.fn(),
    recover: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [ReliefReviewPage],
    providers: [
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: API_CONFIG, useValue: { baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefReviewApi, useValue: api },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({}) } } },
    ],
  }).overrideComponent(ReliefReviewPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(ReliefReviewPage);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  const page = fixture.componentInstance;
  await page.open('request-one');
  return { fixture, page, api, current, signedIn, viewingAs };
}
function input(page: ReliefReviewPage) {
  page.reason.set('  Need a dated needs assessment  ');
  page.source.set('  Staff interview  ');
}

describe('staff administrative relief review', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('only records on explicit save with request/review versions and a protected UUID, without transitioning the draft', async () => {
    const { page, api } = await setup();
    input(page);
    expect(api.record).not.toHaveBeenCalled();
    api.record.mockImplementation(async (_id: string, body: RecordReliefReview) => {
      expect(page.pending()?.uuid).toBe(body.client_uuid);
      expect(sessionStorage.length).toBe(1);
      return outcome(body);
    });
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
    expect(api.record.mock.calls[0]).toEqual([
      'request-one',
      {
        client_uuid: expect.stringMatching(/^[0-9a-f-]{36}$/i),
        expected_request_version: 3,
        expected_review_version: 0,
        disposition: 'needs_information',
        reason: 'Need a dated needs assessment',
        source: 'Staff interview',
      },
    ]);
    expect(page.detail()?.request.phase).toBe('draft');
    expect(page.detail()?.request.version).toBe(3);
    expect(page.receipt()?.review_version).toBe(1);
    expect(page.pending()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it('retains conflicting input until explicit comparison and reconsideration, never automatically reposting', async () => {
    const { page, api } = await setup();
    input(page);
    api.record.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'Changed'));
    await page.save();
    expect(page.conflict()).toBe(true);
    expect(page.reason()).toContain('dated needs assessment');
    expect(page.source()).toContain('Staff interview');
    expect(page.pending()).toBeNull();
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
    api.detail.mockResolvedValue(detail(4, 2));
    await page.open('request-one', true);
    expect(page.detail()?.request.version).toBe(3);
    expect(page.latest()?.request.version).toBe(4);
    expect(page.reason()).not.toBe('');
    await page.reconsider();
    expect(page.detail()?.request.version).toBe(4);
    expect(page.detail()?.review_version).toBe(2);
    expect(page.reason()).toBe('');
    expect(page.conflict()).toBe(false);
  });

  it('restores uncertain status on a full component reload and recovers using GET only', async () => {
    const first = await setup();
    input(first.page);
    first.api.record.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost response'));
    await first.page.save();
    const body = first.api.record.mock.calls[0][1] as RecordReliefReview;
    expect(first.page.pending()?.uuid).toBe(body.client_uuid);
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const second = await setup();
    expect(second.page.pending()?.uuid).toBe(body.client_uuid);
    await second.page.save();
    expect(second.api.record).not.toHaveBeenCalled();
    second.api.recover.mockResolvedValue(outcome(body));
    await second.page.recover();
    expect(second.api.recover.mock.calls[0][0]).toBe(body.client_uuid);
    expect(second.api.record).not.toHaveBeenCalled();
    expect(second.page.receipt()?.command_uuid).toBe(body.client_uuid);
    expect(second.page.pending()).toBeNull();
  });

  it('keeps a not-found uncertain save pending rather than treating 404 as proof of no execution', async () => {
    const { page, api } = await setup();
    input(page);
    api.record.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost'));
    await page.save();
    const pending = page.pending();
    api.recover.mockRejectedValue(new ApiError(404, 'RELIEF_REVIEW_COMMAND_NOT_FOUND', 'Unknown'));
    await page.recover();
    await page.save();
    expect(page.pending()).toEqual(pending);
    expect(page.notice()).toContain('does not prove');
    expect(api.record).toHaveBeenCalledTimes(1);
  });

  it('blocks writes without the actual current actor action or while viewing as another actor', async () => {
    const { page, api, current, viewingAs, fixture } = await setup();
    input(page);
    viewingAs.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    await page.open('request-one');
    input(page);
    await page.save();
    expect(api.record).not.toHaveBeenCalled();
    viewingAs.set(false);
    current.set(staff('reviewer', ['View']));
    fixture.detectChanges();
    await fixture.whenStable();
    await page.open('request-one');
    input(page);
    await page.save();
    expect(api.record).not.toHaveBeenCalled();
    expect(page.canReview()).toBe(false);
  });

  it('marks prior reviews stale when their reviewed request version differs', async () => {
    const { page } = await setup();
    const r = review({
      client_uuid: crypto.randomUUID(),
      expected_request_version: 3,
      expected_review_version: 0,
      disposition: 'recommendation',
      reason: 'Review',
      source: 'Record',
    });
    expect(page.stale(r, 3)).toBe(false);
    expect(page.stale(r, 4)).toBe(true);
  });

  it('ignores a delayed save response belonging to the previous actor', async () => {
    const { page, api, current, signedIn, fixture } = await setup();
    input(page);
    let finish!: (value: ReliefReviewOutcome) => void;
    api.record.mockImplementation(
      () =>
        new Promise<ReliefReviewOutcome>((resolve) => {
          finish = resolve;
        }),
    );
    const saving = page.save();
    const body = api.record.mock.calls[0][1] as RecordReliefReview;
    current.set(staff('other-reviewer'));
    signedIn.set(staff('other-reviewer'));
    fixture.detectChanges();
    await fixture.whenStable();
    finish(outcome(body));
    await saving;
    expect(page.receipt()).toBeNull();
    expect(page.detail()).toBeNull();
    expect(page.reason()).toBe('');
    expect(page.pending()).toBeNull();
    expect(sessionStorage.length).toBe(1);
  });

  it('clears protected details, notes, receipt and history on current history denial', async () => {
    const { page, api } = await setup();
    input(page);
    const r = review({
      client_uuid: crypto.randomUUID(),
      expected_request_version: 3,
      expected_review_version: 0,
      disposition: 'recommendation',
      reason: 'Private',
      source: 'Record',
    });
    page.history.set([r]);
    page.receipt.set(r);
    api.history.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Scope revoked'));
    await page.loadHistory();
    expect(page.detail()).toBeNull();
    expect(page.history()).toEqual([]);
    expect(page.receipt()).toBeNull();
    expect(page.reason()).toBe('');
    expect(page.source()).toBe('');
    expect(page.rows()).toEqual([]);
  });

  it('retains pending protection when a successful response carries the wrong command receipt', async () => {
    const { page, api } = await setup();
    input(page);
    api.record.mockImplementation(async (_id: string, body: RecordReliefReview) => {
      const result = outcome(body);
      result.original.command_uuid = crypto.randomUUID();
      return result;
    });
    await page.save();
    expect(page.pending()).not.toBeNull();
    expect(sessionStorage.length).toBe(1);
    expect(page.receipt()).toBeNull();
    expect(page.notice()).not.toBe('Administrative review recorded.');
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
  });

  it('refreshes an existing queue summary from the saved current review without duplicating the row', async () => {
    const { page, api } = await setup();
    page.rows.set([
      {
        id: 'request-one',
        version: 3,
        family_label: 'Generated family',
        item_label: 'Rice',
        cycle_label: 'Proposed cycle',
        warehouse_label: 'Test store',
        quantity: '1.25',
        updated_at: '',
        latest_review: null,
      },
    ]);
    input(page);
    api.record.mockImplementation(async (_id: string, body: RecordReliefReview) => outcome(body));
    await page.save();
    expect(page.rows()).toHaveLength(1);
    expect(page.rows()[0].latest_review).toEqual(page.receipt());
    expect(page.rows()[0].latest_review?.review_version).toBe(1);
  });

  it('clears the previous operation receipt and success notice when another draft is selected', async () => {
    const { page, api } = await setup();
    input(page);
    api.record.mockImplementation(async (_id: string, body: RecordReliefReview) => outcome(body));
    await page.save();
    expect(page.receipt()).not.toBeNull();
    expect(page.notice()).toBe('Administrative review recorded.');
    const other = detail(5);
    other.request.id = 'request-two';
    other.family_label = 'Other generated family';
    api.detail.mockResolvedValue(other);
    await page.open('request-two');
    expect(page.detail()?.request.id).toBe('request-two');
    expect(page.receipt()).toBeNull();
    expect(page.notice()).toBe('');
    expect(api.record).toHaveBeenCalledTimes(1);
  });

  it('ignores an old draft history denial after a different draft has been loaded', async () => {
    const { page, api } = await setup();
    let deny!: (error: unknown) => void;
    api.history.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          deny = reject;
        }),
    );
    const oldHistory = page.loadHistory();
    const other = detail(5);
    other.request.id = 'request-two';
    other.request.private_note = 'New draft private note';
    api.detail.mockResolvedValue(other);
    await page.open('request-two');
    input(page);
    deny(new ApiError(403, 'FORBIDDEN', 'Old draft scope revoked'));
    await oldHistory;
    expect(page.detail()?.request.id).toBe('request-two');
    expect(page.detail()?.request.private_note).toBe('New draft private note');
    expect(page.reason()).toContain('dated needs assessment');
    expect(page.error()).toBe('');
  });

  it('releases only a freshly rejected review marker after exact missing-action denial and requires a new explicit save', async () => {
    const { page, api } = await setup();
    input(page);
    api.record.mockRejectedValueOnce(
      new ApiError(403, 'MISSING_ACTION', 'Action revoked', { tab: 'sakuna', item: 'Relief & logistics', action: 'Approve relief' }),
    );
    await page.save();
    const rejectedUuid = api.record.mock.calls[0][1].client_uuid;
    expect(page.loaded()).toBe(false);
    expect(page.cursor()).toBeNull(); // Redacted rows are not a verified empty query.
    expect(page.pending()).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(page.detail()).toBeNull();
    expect(page.history()).toEqual([]);
    expect(page.receipt()).toBeNull();
    expect(page.reason()).toBe('');
    expect(page.source()).toBe('');
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
    await page.open('request-one');
    expect(api.record).toHaveBeenCalledTimes(1);
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
    input(page);
    api.record.mockImplementation(async (_id: string, body: RecordReliefReview) => outcome(body));
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(2);
    expect(api.record.mock.calls[1][1].client_uuid).not.toBe(rejectedUuid);
    expect(page.receipt()?.command_uuid).toBe(api.record.mock.calls[1][1].client_uuid);
    expect(page.pending()).toBeNull();
  });

  it('retains an uncertain network marker through exact recovery denial and subsequent not-found status', async () => {
    const { page, api } = await setup();
    input(page);
    api.record.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost response'));
    await page.save();
    const marker = page.pending();
    api.recover.mockRejectedValueOnce(
      new ApiError(403, 'MISSING_ACTION', 'Revoked', { tab: 'sakuna', item: 'Relief & logistics', action: 'Approve relief' }),
    );
    await page.recover();
    expect(page.pending()).toEqual(marker);
    expect(sessionStorage.length).toBe(1);
    expect(page.detail()).toBeNull();
    api.recover.mockRejectedValueOnce(new ApiError(404, 'RELIEF_REVIEW_COMMAND_NOT_FOUND', 'Not found'));
    await page.recover();
    expect(page.pending()).toEqual(marker);
    await page.open('request-one');
    input(page);
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
    expect(page.locked()).toBe(true);
  });

  it('does not release a restored uncertain marker when recovery loses its review action', async () => {
    const first = await setup();
    input(first.page);
    first.api.record.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost'));
    await first.page.save();
    const marker = first.page.pending();
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const second = await setup();
    expect(second.page.pending()).toEqual(marker);
    second.api.recover.mockRejectedValue(
      new ApiError(403, 'MISSING_ACTION', 'Revoked', { tab: 'sakuna', item: 'Relief & logistics', action: 'Approve relief' }),
    );
    await second.page.recover();
    expect(second.page.pending()).toEqual(marker);
    expect(sessionStorage.length).toBe(1);
    await second.page.open('request-one');
    input(second.page);
    await second.page.save();
    expect(second.api.record).not.toHaveBeenCalled();
    expect(second.page.locked()).toBe(true);
  });

  it.each([
    ['FORBIDDEN', { tab: 'sakuna', item: 'Relief & logistics', action: 'Approve relief' }],
    ['MISSING_ACTION', { tab: 'access', item: 'Relief & logistics', action: 'Approve relief' }],
    ['MISSING_ACTION', { tab: 'sakuna', item: 'Command & response', action: 'Approve relief' }],
    ['MISSING_ACTION', { tab: 'sakuna', item: 'Relief & logistics', action: 'View' }],
    ['MISSING_ACTION', undefined],
  ])('retains a fresh uncertain marker for unbound denial %s with details %j', async (code, details) => {
    const { page, api } = await setup();
    input(page);
    api.record.mockRejectedValue(new ApiError(403, code, 'Denied', details));
    await page.save();
    expect(page.pending()).not.toBeNull();
    expect(sessionStorage.length).toBe(1);
    expect(page.detail()).toBeNull();
    await page.open('request-one');
    input(page);
    await page.save();
    expect(api.record).toHaveBeenCalledTimes(1);
    expect(page.locked()).toBe(true);
  });
});
