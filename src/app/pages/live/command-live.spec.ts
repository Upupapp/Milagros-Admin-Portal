import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { CommandApi, CommandBundle, CommandCase, CommandOverview, CommandResourceBundle } from '../../core/command-api';
import { ApiError } from '../../core/api-client';
import { IncidentRegisterApi } from '../../core/incident-register-api';
import {
  LiveCommandPage,
  TRIAGE_CHECKS,
  definiteRefusal,
  freshReadinessTimes,
  savedText,
  suggestedNeeds,
  unitCount,
  virusScanText,
} from './command-live';
import { DispatchDrafts } from '../../core/dispatch-draft';
import { commandPendingKey } from '../../core/command-pending';
import { API_CONFIG } from '../../core/api-config';
import { Toasts } from '../../core/toast';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { until } from '../../../testing/until';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const person = (actions: string[] = [], scope: Person['scope'] = 'lgu'): Person => ({
  id: 'staff',
  name: 'Synthetic',
  role: 'test',
  superAdmin: false,
  scope,
  tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': actions } } },
});
function setup(view = 'intake') {
  const current = signal(person());
  const api = {
    context: vi.fn().mockResolvedValue({ offices: [], barangays: [] }),
    events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    overview: vi.fn(),
    closure: vi.fn(),
    review: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [LiveCommandPage],
    providers: [
      { provide: AccessService, useValue: { current, viewingAs: () => false } },
      { provide: CommandApi, useValue: api },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap({})) } },
    ],
  }).overrideComponent(LiveCommandPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(LiveCommandPage);
  fixture.detectChanges();
  return { page: fixture.componentInstance, fixture, current, api };
}
/**
 * A server with these reports, oldest first, a page at a time. An older one doesn't know `open_only` and sends the closed
 * ones too.
 */
const queueServer = (all: CommandCase[], older = false) =>
  vi.fn().mockImplementation(async (q: { phase?: string; open_only?: string; cursor?: string; limit?: number }) => {
    const rows = all.filter((x) => (q.phase ? x.phase === q.phase : older || !q.open_only || x.phase !== 'closed')),
      from = Number(q.cursor ?? 0),
      to = from + (q.limit ?? 25);
    return { items: rows.slice(from, to), next_cursor: to < rows.length ? String(to) : null };
  });
describe('S03 protected command state', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('does not restore an overview response after authority is cleared', async () => {
    const { page, fixture, current, api } = setup('command');
    const pending = deferred<CommandOverview>();
    api.overview.mockReturnValue(pending.promise);
    current.set(person(['View']));
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    expect(api.overview).toHaveBeenCalled();
    current.set(person());
    fixture.detectChanges();
    pending.resolve({
      phases: { received: 99 },
      scope: { office_ids: null, barangay_ids: [], event_ids: null },
      resources: null,
      centres: null,
      stock: null,
      advisory_coverage: null,
      dependencies: [],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(page.overview()).toBeNull();
    expect(page.context()).toBeNull();
    expect(page.canView()).toBe(false);
  });
  it('uses a stable UUID for identical retry and replaces it when the payload changes', () => {
    const { page } = setup();
    const first = page['uuid']('edit', { expected_version: 2, title: 'A' });
    expect(page['uuid']('edit', { expected_version: 2, title: 'A' })).toBe(first);
    expect(page['uuid']('edit', { expected_version: 2, title: 'B' })).not.toBe(first);
  });
  it('invalidates suitability and readiness on material input changes and reversions', () => {
    const { page } = setup();
    page.suitability.set(true);
    page.setDispatch('instructions', 'changed');
    expect(page.suitability()).toBe(false);
    page.suitability.set(true);
    page.setDispatch('instructions', '');
    expect(page.suitability()).toBe(false);
    page.readiness.update((r) => ({ ...r, roster_checked: true, equipment_checked: true, comms_checked: true }));
    page.setResource('name', 'changed');
    expect(page.readiness()).toMatchObject({ roster_checked: false, equipment_checked: false, comms_checked: false });
  });
  it('requires municipal resource authority even when barangay staff hold Edit', async () => {
    const { page, current } = setup();
    current.set(person(['View', 'Edit'], ['barangay']));
    page.busy.set(false);
    expect(page['canWrite']('Edit', true)).toBe(false);
    expect(page.error()).toContain('don’t have access');
  });
  it('submits closure with Respond and reserves independent review for Close', () => {
    const { page } = setup();
    // The response has a photo, so the closure needs no reason for missing proof (E2E 11 Dec 2026).
    page.bundle.set({ incident: { id: 'case', version: 3, response_evidence_ids: ['r1'] } } as unknown as CommandBundle);
    page.setClosure('summary', 'Sample: family moved to higher ground.');
    page.setClosure('people', 4);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.proposeClosure();
    expect(execute.mock.calls[0][1]).toBe('Respond');
    page.reviewDecision.set('return');
    page.reviewReason.set('Sample: the photo does not show the house.');
    page.review();
    expect(execute.mock.calls[1][1]).toBe('Close');
  });
  it('freezes uncertain intake and retries only its original UUID/body, then opens the saved report', async () => {
    const { page, current, fixture, api } = setup();
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    vi.spyOn(page as unknown as { applyCase: (b: CommandBundle) => void }, 'applyCase').mockImplementation(() => {});
    const create = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockResolvedValue({ incident: { id: 'synthetic-case', version: 1 } });
    Object.assign(api, { create });
    page.reporter.set('PRIVATE REPORTER');
    page.officeId.set('office-1');
    page.barangayId.set('barangay-1');
    page.fields.update((f) => ({
      ...f,
      title: 'PRIVATE ORIGINAL',
      description: 'Sample: water on the road.',
      location: { ...f.location, description: 'Sample: Purok 3' },
    }));
    await page.create();
    const original = structuredClone(create.mock.calls[0][0]);
    expect(page.pending()?.client_uuid).toBe(original.client_uuid);
    expect(page.retryAvailable()).toBe(true);
    expect(JSON.stringify(localStorage)).not.toContain('PRIVATE');
    page.fields.update((f) => ({ ...f, title: 'CHANGED' }));
    page.newIntake();
    await page.create();
    expect(create).toHaveBeenCalledTimes(1);
    await page.retryPending();
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][0]).toEqual(original);
    expect(page.pending()).toBeNull();
    // QA (10 Dec 2026): the saved intake opens its own report page, so nothing waits on a manual reload.
    expect(page.requiresReload()).toBe(false);
  });
  it('retains an unknown outcome after a later rejection and loses executable recovery on scope change', async () => {
    const { page, current, fixture } = setup();
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'unknown'));
    await page['command']('resource-create', null, 'same-reference', send, () => {});
    await page.retryPending();
    expect(send).toHaveBeenCalledTimes(2);
    expect(page.pending()?.client_uuid).toBe('same-reference');
    current.set({ ...person(['View', 'Edit']), id: 'different-actor' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.pending()).toBeNull();
    expect(page.retryAvailable()).toBe(false);
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.pending()?.client_uuid).toBe('same-reference');
    expect(page.retryAvailable()).toBe(false);
    await page.retryPending();
    expect(send).toHaveBeenCalledTimes(2);
    expect(page['canWrite']('Edit')).toBe(false);
  });
  it('blocks before dispatch when reference storage fails and retains malformed-success uncertainty', async () => {
    const { page, current, fixture } = setup();
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    const send = vi.fn().mockResolvedValue(null),
      apply = vi.fn();
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('unavailable');
    });
    await page['command']('resource-create', null, 'reference', send, apply);
    expect(send).not.toHaveBeenCalled();
    expect(page.pendingStorageError()).toBe(true);
    storage.mockRestore();
    await page['command']('resource-create', null, 'reference', send, apply);
    expect(send).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    expect(page.pending()).not.toBeNull();
    expect(page.retryAvailable()).toBe(true);
  });
  it('names the triage field a 400 rejects by its visible label, with the current and a friendlier server message', async () => {
    const { page, current, fixture } = setup('validate');
    current.set(person(['View', 'Verify']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    const reject = (message: string) =>
      page['command'](
        'verify',
        'case',
        'reference',
        () => Promise.reject(new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [{ path: '/triage/notes', message }])),
        () => {},
      );
    await reject('Too small: expected string to have >=1 characters');
    expect(page.error()).toBe('Some details need fixing. Note for staff: fill this in.');
    await reject('Add private triage notes');
    expect(page.error()).toBe('Some details need fixing. Note for staff: add private triage notes.');
    expect(page.pending()).toBeNull();
  });
  it('releases a first explicit version rejection without enabling an automatic retry', async () => {
    const { page, current, fixture } = setup();
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    const conflict = vi.fn();
    await page['command'](
      'resource-edit',
      'resource',
      'reference',
      () => Promise.reject(new ApiError(409, 'VERSION_CONFLICT', 'changed')),
      () => {},
      conflict,
    );
    expect(page.pending()).toBeNull();
    expect(page.retryAvailable()).toBe(false);
    expect(conflict).toHaveBeenCalledTimes(1);
  });

  it('requires current admission revision and separate MDRRMO authority for transported approval', () => {
    const { page } = setup();
    page.bundle.set({
      incident: {
        id: 'case',
        version: 5,
        phase: 'closure_review',
        evacuees_transported: true,
        closure: { exception: 'Synthetic fixture exception', evidence_ids: [], admission_revision: 2 },
      },
      evidence: [],
      evidence_digest: 'digest',
    } as unknown as CommandBundle);
    page.reviewDecision.set('approve');
    page.reviewReason.set('Sample: photo and summary match.');
    page.reviewAttested.set(true);
    page.admissionAttested.set(true);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.admissionReview.set({ revision: 2, ready: true, can_review: false });
    page.review();
    expect(execute).not.toHaveBeenCalled();
    page.admissionReview.set({ revision: 2, ready: false, can_review: true });
    page.review();
    expect(execute).not.toHaveBeenCalled();
    page.admissionReview.set({ revision: 2, ready: true, can_review: true });
    expect(page.closureEligible()).toBe(false);
    page.review();
    expect(execute).toHaveBeenCalledWith(
      'review',
      'Close',
      expect.objectContaining({ expected_admission_revision: 2, admission_review_attested: true }),
      expect.any(Function),
    );
  });
  it('invalidates MDRRMO admission attestation when current proof is reloaded', () => {
    const { page } = setup();
    page.admissionAttested.set(true);
    page.setAdmissionReview({ revision: 3, ready: true, can_review: true });
    expect(page.admissionAttested()).toBe(false);
  });

  it('allows a Respond proposal with complete admission proof without granting MDRRMO review authority', () => {
    const { page } = setup();
    // The response has a photo, so no reason for missing proof is needed (E2E 11 Dec 2026).
    page.bundle.set({
      incident: { id: 'case', version: 6, phase: 'responding', evacuees_transported: true, response_evidence_ids: ['r1'] },
    } as unknown as CommandBundle);
    page.setClosure('summary', 'Sample: family moved to higher ground.');
    page.setClosure('people', 4);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.proposeClosure();
    expect(execute).not.toHaveBeenCalled();
    page.admissionReview.set({ revision: 3, ready: true, can_review: false });
    expect(page.closureEligible()).toBe(true);
    page.proposeClosure();
    expect(execute).toHaveBeenCalledWith(
      'closure',
      'Respond',
      expect.objectContaining({ expected_admission_revision: 3 }),
      expect.any(Function),
    );
  });
  it('S8 (26 Dec 2026): people taken to several places: the closure names them, in place of one center’s check-in', () => {
    const { page } = setup();
    page.bundle.set({
      incident: {
        id: 'case',
        version: 6,
        phase: 'responding',
        evacuees_transported: true,
        response_evidence_ids: ['r1'],
        last_response: { action: 'evacuees_transported', people: 5, notes: '', occurred_at: '2026-12-26T01:00:00Z' },
      },
    } as unknown as CommandBundle);
    page.setClosure('summary', 'Sample: two families moved.');
    page.setClosure('people', 5);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    // An older server takes only a center's check-in, so the choice isn't there.
    page.admissionReview.set({ revision: 0, ready: false, can_review: false });
    expect(page.placesOffered()).toBe(false);
    page.admissionReview.set({ revision: 0, ready: false, can_review: false, by_places: true });
    expect(page.placesOffered()).toBe(true);
    expect(page.closureEligible()).toBe(false);
    page.setByPlaces(true);
    expect(page.closure().arrival_places).toEqual([{ place: '', people: 5 }]);
    expect(page.closureEligible()).toBe(true);
    page.proposeClosure();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toContain('Where the team took them: name each place and how many people are there.');
    page.setPlace(0, { place: ' Tawad Elementary School ', people: 3 });
    page.addPlace();
    page.setPlace(1, { place: 'Rural Health Unit', people: 1 });
    expect(page.placesLine()).toBe('4 people named. The team’s latest update says 5.');
    page.setPlace(1, { people: 2 });
    expect(page.placesLine()).toBe('5 people named.');
    page.proposeClosure();
    const [, , payload] = execute.mock.calls[0] as unknown as [string, string, Record<string, Record<string, unknown>>];
    expect(payload['closure']['arrival_places']).toEqual([
      { place: 'Tawad Elementary School', people: 3 },
      { place: 'Rural Health Unit', people: 2 },
    ]);
    expect(payload).not.toHaveProperty('expected_admission_revision');
    // Back to one center: the places are not sent.
    page.setByPlaces(false);
    expect(page.closureEligible()).toBe(false);
    page.admissionReview.set({ revision: 3, ready: true, can_review: false, by_places: true });
    page.proposeClosure();
    const [, , one] = execute.mock.calls[1] as unknown as [string, string, Record<string, Record<string, unknown>>];
    expect(one['closure']).not.toHaveProperty('arrival_places');
    expect(one['expected_admission_revision']).toBe(3);
  });
  it('S8: the MDRRMO officer approves the places after checking with them, without a center’s check-in', () => {
    const { page } = setup();
    page.bundle.set({
      incident: {
        id: 'case',
        version: 5,
        phase: 'closure_review',
        evacuees_transported: true,
        closure: {
          exception: 'Synthetic fixture exception',
          evidence_ids: [],
          arrival_places: [
            { place: 'Rural Health Unit', people: 1 },
            { place: 'Tawad Elementary School', people: 3 },
          ],
        },
      },
      evidence: [],
      evidence_digest: 'digest',
    } as unknown as CommandBundle);
    expect(page.placesText(page.sentPlaces()!)).toBe('Rural Health Unit (1 person), Tawad Elementary School (3 people)');
    page.reviewDecision.set('approve');
    page.reviewReason.set('Sample: called both places.');
    page.reviewAttested.set(true);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.admissionReview.set({ revision: 0, ready: false, can_review: true, by_places: true });
    expect(page.reviewEligible()).toBe(false);
    expect(page.reviewWait()).toBe('To approve this closure, tick both boxes.');
    page.admissionAttested.set(true);
    page.admissionReview.set({ revision: 0, ready: false, can_review: false, by_places: true });
    expect(page.reviewEligible()).toBe(false);
    page.admissionReview.set({ revision: 0, ready: false, can_review: true, by_places: true });
    page.review();
    const [, , payload] = execute.mock.calls[0] as unknown as [string, string, Record<string, unknown>];
    expect(payload['arrival_places_attested']).toBe(true);
    expect(payload).not.toHaveProperty('expected_admission_revision');
  });
  it('blocks approval when the saved closure targets an older admission revision', () => {
    const { page } = setup();
    page.bundle.set({
      incident: { id: 'case', version: 7, phase: 'closure_review', evacuees_transported: true, closure: { admission_revision: 1 } },
    } as CommandBundle);
    page.admissionReview.set({ revision: 2, ready: true, can_review: true });
    page.admissionAttested.set(true);
    page.reviewDecision.set('approve');
    expect(page.reviewEligible()).toBe(false);
  });
  it('S3.19: says before anything is filled in why approving a transport’s closure is not theirs, and still lets it go back', () => {
    const { page, current } = setup();
    current.set(person(['View', 'Close']));
    page.bundle.set({
      incident: {
        id: 'case',
        version: 5,
        phase: 'closure_review',
        evacuees_transported: true,
        closure: { exception: 'Synthetic fixture exception', evidence_ids: [], admission_revision: 2 },
      },
      evidence: [],
      evidence_digest: 'digest',
    } as unknown as CommandBundle);
    expect(page.transportReviewBlock()).toBeNull();
    expect(page.approverIsSomeoneElse()).toBe(false);
    expect(page.stepLine('closure-review')).toBe('Open the proof, then approve or send it back.');
    page.admissionReview.set({
      revision: 2,
      ready: true,
      can_review: false,
      review: {
        allowed: false,
        reasons: ['MDRRMO_ASSIGNMENT_SUPER_ADMIN'],
        mdrrmo_assignment: { held: false, office_id: 'mdrrmo', can_assign: true },
      },
    });
    const block = page.transportReviewBlock()!;
    // Live run R-A7.5 (25 Dec 2026): the step above agrees with the review: it waits for another officer, not "Your turn".
    expect(page.approverIsSomeoneElse()).toBe(true);
    expect(page.stepLine('closure-review')).toContain('Someone else approves it: press View to see who.');
    expect(block.why).toEqual(['A Super Admin can’t hold the MDRRMO assignment, so an MDRRMO officer approves it.']);
    expect(block.assignment).toBe(true);
    // Live run L2.5 (25 Dec 2026): the review says it in one note, with what this person can still do.
    expect(page.reviewerNeeded()).toMatchObject({ why: block.why, assignment: true, sendBack: true });
    // Sending it back needs no MDRRMO assignment (the server's rule), and sends no admission fields.
    page.reviewDecision.set('return');
    page.reviewReason.set('Sample: add the photo of the drop-off.');
    expect(page.reviewEligible()).toBe(true);
    expect(page.reviewWait()).toBe('');
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.review();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][2]).not.toHaveProperty('expected_admission_revision');
    page.reviewDecision.set('approve');
    expect(page.reviewEligible()).toBe(false);
    // Reasons about the closure itself, not the person, add no empty "You can’t approve this closure." beside the real one.
    const reasoned = (reasons: string[]) => ({
      revision: 2,
      ready: true,
      can_review: false,
      review: { allowed: false, reasons: reasons as never, mdrrmo_assignment: { held: false, office_id: null, can_assign: false } },
    });
    const stage = ['ADMISSION_REVIEW_REQUIRED', 'CENTRE_ADMISSION_DEPENDENCY_UNAVAILABLE'];
    page.admissionReview.set(reasoned(['MDRRMO_ASSIGNMENT_SUPER_ADMIN', ...stage]));
    expect(page.transportReviewBlock()!.why).toEqual(block.why);
    page.admissionReview.set(reasoned(stage));
    expect(page.transportReviewBlock()!.why).toEqual(['You can’t approve this closure.']);
    // An older server sends no reasons: the review says it in general words.
    page.admissionReview.set({ revision: 2, ready: true, can_review: false });
    expect(page.transportReviewBlock()!.why).toEqual(['You don’t have a current MDRRMO review assignment for this incident.']);
  });

  it('keeps the last overview totals (greyed) while a refresh is in flight, and clears them on a failed read', async () => {
    const { page, fixture, current, api } = setup('command');
    const overview = {
      phases: { responding: 2 },
      scope: { office_ids: null, barangay_ids: [], event_ids: null },
      resources: null,
      centres: null,
      stock: null,
      advisory_coverage: null,
      dependencies: [],
    } as CommandOverview;
    api.overview.mockResolvedValue(overview);
    current.set(person(['View']));
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.overview()).toEqual(overview));
    api.overview.mockRejectedValue(new ApiError(503, 'SOURCE_UNAVAILABLE', 'Overview unavailable'));
    const refresh = page.load();
    // FI-7 (24 Dec 2026): while the read is on its way the last totals stay (the page greys them and says so)...
    expect(page.busy()).toBe(true);
    expect(page.overview()).toEqual(overview);
    await refresh;
    // ...but a failed read clears them, and they stay cleared (owner: old figures never pass for current ones).
    expect(page.overview()).toBeNull();
    expect(page.busy()).toBe(false);
    expect(page.error()).not.toBe('');
  });
});
describe('P1-PRE-05 command queue and overview auto-refresh', () => {
  const c = (id: string, phase = 'received') =>
    ({
      id,
      ref: 'IR-2026-' + String(parseInt(id, 36)).padStart(4, '0'),
      assessment: {
        title: 'Synthetic ' + id,
        reported_urgency: 'high',
        people: null,
        households: null,
        location: { mode: 'described', description: 'Sample' },
      },
      barangay: 'Tawad',
      phase,
      triage: null,
      version: 1,
    }) as unknown as CommandCase;
  const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  const ids = (rows: CommandCase[]) => rows.map((r) => r.id);
  const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => c('r' + (from + i)));
  /** A timer tick: the page last read longer ago than AUTO_REFRESH.minGapMs. */
  const tick = (page: LiveCommandPage) => {
    page.liveCheckedAt.set('2000-01-01T00:00:00Z');
    return page.poll();
  };
  async function open(view: string, list: ReturnType<typeof vi.fn>, more: object = {}) {
    const s = setup(view);
    Object.assign(s.api, { list, ...more });
    s.api.context.mockResolvedValue({ offices: [{ id: 'office', name: 'Sample office' }], barangays: [] });
    s.current.set(person(['View']));
    s.fixture.detectChanges();
    await settle();
    return s;
  }
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('re-reads a short queue whole, updates phases, appends new incidents in place and marks them until seen', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [c('a'), c('b')], next_cursor: null });
    const { page } = await open('queue', list);
    expect(ids(page.cases())).toEqual(['a', 'b']);
    expect(page.freshText()).toBe('');
    page.search.set('synthetic');
    list.mockResolvedValueOnce({ items: [c('a'), c('b', 'validated'), c('n')], next_cursor: null });
    expect(await tick(page)).toBe(true);
    expect(list.mock.calls.at(-1)![0]).toEqual({ open_only: 'true' });
    expect(ids(page.cases())).toEqual(['a', 'b', 'n']);
    expect(page.cases()[1].phase).toBe('validated');
    expect(page.arrivalIds().has('n')).toBe(true);
    expect(page.arrivalsBeyond()).toEqual([]);
    expect(page.freshText()).toBe('1 new incident since you looked');
    expect(page.search()).toBe('synthetic');
    expect(page.busy()).toBe(false);
    expect(page.liveCheckedAt()).not.toBeNull();
    list.mockResolvedValueOnce({ items: [c('a'), c('b'), c('n')], next_cursor: null });
    await tick(page);
    expect(page.arrivals()).toHaveLength(1);
    page.markSeen();
    expect(page.freshText()).toBe('');
    expect(ids(page.cases())).toEqual(['a', 'b', 'n']);
  });
  it('shows a case that comes back into a filtered queue mid-list as new, and drops one that left (QA item 1)', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [c('a'), c('b'), c('d')], next_cursor: null });
    const { page } = await open('queue', list);
    page.phase.set('received');
    // b is triaged out of "received"...
    list.mockResolvedValueOnce({ items: [c('a'), c('d'), c('e')], next_cursor: null });
    await tick(page);
    expect(ids(page.cases())).toEqual(['a', 'd', 'e']);
    expect(ids(page.arrivals())).toEqual(['e']);
    page.markSeen();
    // ...and returned for information: it keeps its older place in the server order, before d and e.
    list.mockResolvedValueOnce({ items: [c('a'), c('b'), c('d'), c('e')], next_cursor: null });
    await tick(page);
    expect(ids(page.cases())).toEqual(['a', 'b', 'd', 'e']);
    expect(ids(page.arrivals())).toEqual(['b']);
    expect(page.freshText()).toBe('1 new incident since you looked');
    expect(list.mock.calls.at(-1)![0].phase).toBe('received');
  });
  it('on a longer queue finds its end once and lists all of it, then marks new incidents in the list', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: [c('a', 'closed'), c('b', 'closed')], next_cursor: 'p2' })
      .mockResolvedValueOnce({ items: [c('c', 'validated')], next_cursor: null });
    const { page } = await open('queue', list);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1][0].cursor).toBe('p2');
    // Test matrix S2.33: the open report past the server's first page is in the list, on top; no "Load more" is left.
    await vi.waitFor(() => expect(ids(page.cases())).toEqual(['a', 'b', 'c']));
    expect(ids(page.filteredCases())[0]).toBe('c');
    expect(page.firstClosedId()).not.toBe('c');
    expect(page.closedShown()).toBe(2);
    expect(page.caseCursor()).toBeNull();
    expect(page.freshText()).toBe('');
    // Still short (3 rows): re-read whole, both pages.
    list
      .mockResolvedValueOnce({ items: [c('a', 'closed'), c('b', 'closed')], next_cursor: 'p2' })
      .mockResolvedValueOnce({ items: [c('c', 'validated'), c('n')], next_cursor: null });
    await tick(page);
    expect(list).toHaveBeenCalledTimes(4);
    expect(list.mock.calls[2][0].cursor).toBeUndefined();
    expect(list.mock.calls[3][0].cursor).toBe('p2');
    expect(ids(page.cases())).toEqual(['a', 'b', 'c', 'n']);
    expect(page.arrivalsBeyond()).toEqual([]);
    expect(page.arrivalIds().has('n')).toBe(true);
    expect(page.freshText()).toBe('1 new incident since you looked');
    // A filter change or Reload queue is a fresh look.
    list.mockResolvedValueOnce({ items: [c('a')], next_cursor: null });
    page.phase.set('received');
    await page.loadCases();
    expect(page.arrivals()).toEqual([]);
    expect(page.freshText()).toBe('');
  });
  it('on a queue past three pages reads the last page each cycle and the whole queue every second cycle', async () => {
    const first = rows(25),
      rest = rows(55, 25);
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: first, next_cursor: 'p2' })
      .mockResolvedValueOnce({ items: rest, next_cursor: null });
    const { page } = await open('queue', list);
    expect(list).toHaveBeenCalledTimes(2);
    list.mockResolvedValueOnce({ items: rest, next_cursor: null });
    await tick(page);
    expect(list).toHaveBeenCalledTimes(3);
    expect(list.mock.calls[2][0].cursor).toBe('p2');
    const changed = [...first];
    changed[3] = c('r3', 'validated');
    list.mockResolvedValueOnce({ items: changed, next_cursor: 'p2' }).mockResolvedValueOnce({ items: rest, next_cursor: null });
    await tick(page);
    expect(list).toHaveBeenCalledTimes(5);
    expect(list.mock.calls[3][0].cursor).toBeUndefined();
    expect(page.cases()[3].phase).toBe('validated');
    // S2.33: the whole queue is listed (its first look read it to the end).
    expect(page.cases()).toHaveLength(80);
    expect(page.freshText()).toBe('');
  });
  it('S2.33: a phase’s queue past the page cap lists what it read and keeps Load more for the rest', async () => {
    const all = rows(300),
      list = queueServer(all);
    const { page } = await open('queue', list);
    page.setPhase('received');
    await vi.waitFor(() => expect(page.tailTooLong()).toBe(true));
    // The first page and the ten pages the look walked, with no row twice; Load more goes on from the next page.
    expect(new Set(ids(page.cases())).size).toBe(275);
    expect(page.cases()).toHaveLength(275);
    expect(page.caseCursor()).toBe('275');
    // Not watched while its newest reports are missing...
    const calls = list.mock.calls.length;
    await tick(page);
    expect(list.mock.calls.length).toBe(calls);
    // ...and watched again once it is loaded to its end (CMD-2, 25 Dec 2026).
    await page.loadCases(true);
    expect(page.caseCursor()).toBeNull();
    all.push(c('sos'));
    for (let i = 0; i < 3; i++) await tick(page);
    expect(ids(page.arrivals())).toEqual(['sos']);
    expect(page.tailTooLong()).toBe(false);
  });
  const closed = (n: number) => Array.from({ length: n }, (_, i) => c('k' + i, 'closed'));
  it('CMD-2: behind 300 closed reports a new SOS is on the list and counts as new; only open reports are asked for', async () => {
    const all = [...closed(300), ...rows(3)],
      list = queueServer(all),
      overview = vi.fn().mockResolvedValue({ phases: { received: 3, closed: 300 } });
    const { page } = await open('queue', list, { overview });
    await vi.waitFor(() => expect(page.queueNumbers()).toBe('3 open · 300 closed'));
    expect(list.mock.calls[0][0]).toEqual({ open_only: 'true' });
    expect(ids(page.cases())).toEqual(['r0', 'r1', 'r2']);
    all.push(c('sos'));
    await tick(page);
    expect(ids(page.arrivals())).toEqual(['sos']);
    expect(page.queueNumbers()).toBe('4 open · 300 closed');
    expect(page.tailTooLong()).toBe(false);
    // The totals in the banner and the Phase box are read again when the list changed.
    await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2));
  });
  it('CMD-2: on an older server, which sends the closed ones first, the open reports are read one phase at a time', async () => {
    const all = [...closed(300), ...rows(2), c('v', 'validated')],
      list = queueServer(all, true);
    const { page } = await open('queue', list);
    await vi.waitFor(() => expect(page.queueNumbers()).toBe('3 open'));
    expect(ids(page.cases())).toEqual(['r0', 'r1', 'v']);
    expect(page.tailTooLong()).toBe(false);
    // The first read is a look: nothing is new.
    expect(page.arrivals()).toEqual([]);
    all.push(c('sos'));
    await tick(page);
    expect(ids(page.arrivals())).toEqual(['sos']);
    expect(page.queueNumbers()).toBe('4 open');
  });
  it('CMD-2: read phase by phase, a report sent back a step between two reads stays listed and doesn’t ring again', async () => {
    const back = c('r1', 'responding'),
      all = [...closed(300), c('r0'), back],
      list = queueServer(all, true);
    const { page } = await open('queue', list);
    await vi.waitFor(() => expect(page.queueNumbers()).toBe('2 open'));
    all.pop();
    await tick(page);
    expect(ids(page.cases())).toEqual(['r0', 'r1']);
    all.push(back);
    await tick(page);
    expect(page.arrivals()).toEqual([]);
    // Closed for good, it goes with the second read it is missing from.
    all.pop();
    await tick(page);
    await tick(page);
    expect(ids(page.cases())).toEqual(['r0']);
  });
  it('CMD-2: when the rest of a long list can’t be read at first, no number is said, and the next refresh finishes the look', async () => {
    const first = rows(25),
      at = (id: string, created_at: string) => ({ ...c(id), created_at }) as CommandCase;
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: first, next_cursor: 'p2' })
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    const { page } = await open('queue', list);
    await vi.waitFor(() => expect(page.liveFailing()).toBe(true));
    expect(page.queueNumbers()).toBe('Reading the list…');
    list.mockResolvedValueOnce({ items: first, next_cursor: 'p2' }).mockResolvedValueOnce({
      items: [at('old', '2000-01-01T00:00:00Z'), at('new', '2999-01-01T00:00:00Z')],
      next_cursor: null,
    });
    await tick(page);
    expect(page.queueNumbers()).toBe('27 open');
    // Only the one reported after the look is new.
    expect(ids(page.arrivals())).toEqual(['new']);
  });
  it('runs one queue read at a time and does not read again straight after a look (QA item 2)', async () => {
    let release!: (v: unknown) => void;
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: [c('a')], next_cursor: 'p2' })
      .mockImplementationOnce(() => new Promise((r) => (release = r)));
    const { page } = await open('queue', list);
    expect(list).toHaveBeenCalledTimes(2);
    expect(await page.poll()).toBe(true);
    expect(list).toHaveBeenCalledTimes(2); // just looked
    expect(await tick(page)).toBe(true);
    expect(list).toHaveBeenCalledTimes(2); // the look's baseline walk is still reading
    release({ items: [c('b')], next_cursor: null });
    await settle();
    list.mockResolvedValueOnce({ items: [c('a')], next_cursor: 'p2' }).mockResolvedValueOnce({ items: [c('b')], next_cursor: null });
    await tick(page);
    expect(list).toHaveBeenCalledTimes(4);
  });
  it('stops watching a queue longer than the page cap and says so', async () => {
    // More reports wait for validation than ten pages of 50 hold.
    const list = queueServer(rows(600));
    const { page } = await open('queue', list);
    await vi.waitFor(() => expect(page.tailTooLong()).toBe(true));
    expect(page.cases()).toHaveLength(500);
    expect(page.firstPart()).toBe(false);
    const calls = list.mock.calls.length;
    await tick(page);
    expect(list.mock.calls.length).toBe(calls);
  });
  it('keeps the queue on a failed re-read and backs off; lost access clears it', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [c('a')], next_cursor: null });
    const { page } = await open('queue', list);
    list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    expect(await tick(page)).toBe(false);
    expect(ids(page.cases())).toEqual(['a']);
    expect(page.liveFailing()).toBe(true);
    expect(page.error()).toBe('');
    list.mockRejectedValueOnce(new ApiError(403, 'COMMAND_SCOPE_REQUIRED', 'revoked'));
    expect(await tick(page)).toBe(true);
    expect(page.cases()).toEqual([]);
    expect(page.context()).toBeNull();
  });
  it('does not re-read while the page is loading or sending a command', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [c('a')], next_cursor: null });
    const { page } = await open('queue', list);
    page.writing.set(true);
    expect(await tick(page)).toBe(true);
    page.writing.set(false);
    page.busy.set(true);
    expect(await tick(page)).toBe(true);
    expect(list).toHaveBeenCalledTimes(1);
  });
  it('re-reads the overview without hiding it and counts new incidents from the phase totals', async () => {
    const o = (phases: Record<string, number>) =>
      ({
        phases,
        scope: { office_ids: null, barangay_ids: [], event_ids: null },
        resources: null,
        centres: null,
        stock: null,
        advisory_coverage: null,
        dependencies: [],
      }) as unknown as CommandOverview;
    const s = setup('command');
    s.api.context.mockResolvedValue({ offices: [], barangays: [] });
    s.api.overview.mockResolvedValueOnce(o({ received: 1, closed: 4 }));
    s.current.set(person(['View']));
    s.fixture.detectChanges();
    await settle();
    const { page, api } = s;
    expect(page.overview()?.phases).toEqual({ received: 1, closed: 4 });
    let resolve!: (v: CommandOverview) => void;
    api.overview.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = tick(page);
    expect(page.overview()).not.toBeNull();
    expect(page.busy()).toBe(false);
    resolve(o({ received: 2, validated: 1, closed: 5 }));
    await task;
    expect(page.newOnOverview()).toBe(3);
    expect(page.freshText()).toBe('3 new incidents since you looked');
    page.markSeen();
    expect(page.freshText()).toBe('');
  });
});

describe('AC 1.3 office assignment hint on the incident queue', () => {
  const incident = {
    id: 'a',
    ref: 'IR-2026-0010',
    assessment: {
      title: 'Synthetic a',
      reported_urgency: 'high',
      people: null,
      households: null,
      location: { mode: 'described', description: 'Sample' },
    },
    barangay: 'Sample barangay',
    phase: 'received',
    triage: null,
    version: 1,
  } as unknown as CommandCase;
  const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
  const context = {
    person_id: 'staff',
    offices: [],
    barangays: [],
    event_ids: null,
    server_time: '2026-11-09T00:00:00Z',
    media: {
      citizen: files,
      staff: files,
      video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
      originals: 'private',
      malware_scan: 'sample',
    },
  };
  async function render(offices: number, items: CommandCase[] = [], view = 'queue') {
    const current = signal(person(['View'])),
      hint = officeHint({ offices, extra: null });
    const totals = {
      phases: {},
      scope: { office_ids: [], barangay_ids: [], event_ids: null },
      resources: null,
      centres: null,
      stock: null,
      advisory_coverage: null,
      dependencies: [],
    };
    const api = {
      context: vi.fn().mockResolvedValue(context),
      events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items, next_cursor: null }),
      legacy: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      ...(view === 'command' ? { overview: vi.fn().mockResolvedValue(totals) } : {}),
    };
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: CommandApi, useValue: api },
        hint.provider,
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap({})) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCommandPage);
    const el = fixture.nativeElement as HTMLElement;
    const drawn = () => {
      if (view === 'command') return !!el.querySelector('app-command-overview');
      if (view === 'resources') return el.textContent!.includes('No response teams or assets');
      return api.list.mock.calls.length > 0 && el.textContent!.includes(items.length ? 'IR-2026-0010' : 'No open reports');
    };
    await until(
      () => !fixture.componentInstance.busy() && drawn(),
      () => fixture.detectChanges(),
    );
    if (!items.length) await settleHint(fixture, hint.asked);
    else {
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, hint };
  }
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('explains an empty queue to staff with Command & response but no office', async () => {
    const { fixture, hint } = await render(0);
    expect(hint.asked).toEqual(['command']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain('incident queue (Incident reports) shows only records from the offices assigned to you');
  });
  it('stays hidden once an office is assigned', async () => {
    const { fixture } = await render(1);
    expect(hintText(fixture)).toBe('');
  });
  it('is not on a queue that has incidents', async () => {
    const { fixture } = await render(0, [incident]);
    expect(hintText(fixture)).toBe('');
  });
  it('25 Dec 2026: the overview’s 0 incidents and the empty Resources list are explained too', async () => {
    const overview = (await render(0, [], 'command')).fixture,
      el = overview.nativeElement as HTMLElement;
    expect(hintText(overview)).toContain('Why does it say 0 incidents? The count shows only records from the offices assigned to you');
    // It stands above the figures.
    const figures = el.querySelector('app-command-overview')!;
    expect(figures.compareDocumentPosition(el.querySelector('.assignment-hint')!)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    TestBed.resetTestingModule();
    const teams = (await render(0, [], 'resources')).fixture;
    expect(hintText(teams)).toContain('Why is this list empty? This list shows only records from the offices assigned to you');
    TestBed.resetTestingModule();
    expect(hintText((await render(1, [], 'command')).fixture)).toBe('');
  });
});
describe('Final-QA L-1, L-3, L-4 and L-6 on command pages', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const ticked = (page: LiveCommandPage) => {
    for (const [key] of TRIAGE_CHECKS) page.setTriage(key, true);
  };
  it('S2.39: a report starts with the needs its type and the caller’s words point to', () => {
    const at = (type: string, description = '', people: number | null = null) =>
      suggestedNeeds({ type: type as never, title: 'Sample', description, people });
    expect(at('road', 'Sample: the driver is injured.', 1)).toEqual(['medical', 'transport']);
    expect(at('road', 'Sample: a fallen tree blocks the road.')).toEqual(['assessment']);
    expect(at('flood', 'Sample: a family is trapped on the roof, one is bleeding.')).toEqual(['rescue', 'medical']);
    expect(at('other', 'Sample: needs a ride to the hospital.')).toEqual(['transport']);
    expect(at('other')).toEqual(['general']);
    expect(suggestedNeeds(undefined)).toEqual(['general']);
  });
  it('S2.39: another need starts on one not listed yet', () => {
    const { page } = setup('validate');
    page.addNeed('triage');
    page.addNeed('triage');
    expect(page.triage().requirements.map((n) => n.capability)).toEqual(['rescue', 'medical']);
  });
  it('keeps the four review boxes when a capability requirement is added, changed or removed, or a triage choice changes', () => {
    const { page } = setup('validate');
    page.setTriage('decision', 'validate');
    ticked(page);
    page.addNeed('triage');
    page.setNeed('triage', 0, 'quantity', 2);
    page.setTriage('decision', 'validate');
    page.setTriage('severity', 'high');
    page.removeNeed('triage', 0);
    expect(TRIAGE_CHECKS.map(([key]) => page.triage()[key])).toEqual([true, true, true, true]);
    page.setFields(page.fields());
    expect(TRIAGE_CHECKS.map(([key]) => page.triage()[key])).toEqual([false, false, false, false]);
  });
  it('QA (1 Dec 2026): each screen opens on its own step; a resource without a current readiness check opens on the check', () => {
    expect(setup('incident').page.openStep()).toBe('What the resident reported');
    TestBed.resetTestingModule();
    expect(setup('dispatch').page.openStep()).toBe('Choose teams');
    TestBed.resetTestingModule();
    const { page } = setup('resource-edit');
    expect(page.openStep()).toBe('Details and readiness');
    page.resource.set({ id: 'r1' } as never);
    page.resourceStatus.set({ readiness_current: false } as never);
    expect(page.openStep()).toBe('Check the resource');
    page.resourceStatus.set({ readiness_current: true } as never);
    expect(page.openStep()).toBe('Details and readiness');
    // E2E (11 Dec 2026): a saved check makes the check current, and the page stays on the check, where its note is.
    page.resourceStatus.set({ readiness_current: false } as never);
    page.saved.set({ view: 'resource-check', text: 'Readiness check for Sample team saved.' });
    page.resourceStatus.set({ readiness_current: true } as never);
    expect(page.openStep()).toBe('Check the resource');
    // A new resource saved on Details stays there, though its check is still to do.
    page.saved.set({ view: 'resource-edit', text: 'Sample team added. Check its readiness before it can be sent.' });
    page.resourceStatus.set({ readiness_current: false } as never);
    expect(page.openStep()).toBe('Details and readiness');
  });
  it('names every missing triage item by its label in one message, sends nothing and keeps the entries', () => {
    const { page, current, fixture } = setup('validate');
    current.set(person(['View', 'Verify']));
    fixture.detectChanges();
    page.bundle.set({ incident: { id: 'case', version: 2, phase: 'received' } } as CommandBundle);
    page.setTriage('decision', 'validate');
    page.setTriage('location_reviewed', true);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.verify();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Some details need fixing. Nothing was sent; your entries are kept. Severity: choose how serious it is. Who confirmed it: say who or what confirmed the report. Note for staff: add your notes. I checked the place, who reported it, what is needed and that it isn’t reported already: tick this box.',
    );
    expect(page.triage().location_reviewed).toBe(true);
    ticked(page);
    page.setTriage('severity', 'high');
    page.addNeed('triage');
    page.verify();
    expect(execute).not.toHaveBeenCalled(); // QA (1 Dec 2026): source and notes are required too, named in the same message
    expect(page.error()).toBe(
      'Some details need fixing. Nothing was sent; your entries are kept. Who confirmed it: say who or what confirmed the report. Note for staff: add your notes.',
    );
    page.setTriage('source', 'Barangay focal person by phone');
    page.setTriage('notes', 'Sample note: road blocked near the bridge.');
    page.verify();
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('names server-refused review boxes by their labels, not their keys', async () => {
    const { page, current, fixture } = setup('validate');
    current.set(person(['View', 'Verify']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    await page['command'](
      'verify',
      'case',
      'reference',
      () =>
        Promise.reject(
          new ApiError(400, 'DUPLICATE_REVIEW_REQUIRED', 'Confirm duplicates were checked before recording triage', [
            { path: '/triage/duplicates_checked', message: 'Confirm duplicates were checked' },
          ]),
        ),
      () => {},
    );
    expect(page.error()).toBe('Some details need fixing. I checked that it isn’t reported already: confirm duplicates were checked.');
  });
  it("a new readiness check never starts before the resource's last change (QA, 10 Dec 2026)", () => {
    const now = Date.parse('2026-12-10T10:07:30.400Z');
    // Changed long ago: the check starts five seconds back, on the second. E2E round 7: it runs exactly 24 hours, so the
    // expiry is the bar's "24 h limit".
    expect(freshReadinessTimes(now, '2026-12-10T09:00:00.000Z')).toEqual({
      checked_at: '2026-12-10T10:07:25.000Z',
      expires_at: '2026-12-11T10:07:25.000Z',
    });
    // Changed two seconds ago: the check starts the second after that change, still not later than now.
    const t = freshReadinessTimes(now, '2026-12-10T10:07:28.400Z');
    expect(t.checked_at).toBe('2026-12-10T10:07:29.000Z');
    expect(Date.parse(t.checked_at)).toBeLessThanOrEqual(now);
    expect(Date.parse(t.expires_at) - Date.parse(t.checked_at)).toBeLessThanOrEqual(24 * 3_600_000);
  });
  it('says the incident panels are loading until they arrive, and holds Cancel meanwhile (QA, 10 Dec 2026)', async () => {
    const { page, api } = setup('dispatch');
    const history = deferred<{ items: never[]; next_cursor: null }>();
    Object.assign(api, {
      history: vi.fn(() => history.promise),
      assignments: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      getHandoff: vi.fn().mockResolvedValue({ handoff: null, current: false }),
      resources: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    page.bundle.set({ incident: { id: 'case', version: 1, active_assignment_id: null } } as unknown as CommandBundle);
    const run = page.supporting();
    expect(page.supportingLoading()).toBe(true);
    page.cancel();
    expect(page.error()).toBe("This incident's teams are still loading. Try again in a moment.");
    history.resolve({ items: [], next_cursor: null });
    await run;
    expect(page.supportingLoading()).toBe(false);
  });
  it('offers dispatch leads by name, never by person ID', async () => {
    const { page, api } = setup('dispatch');
    (api as unknown as { person: ReturnType<typeof vi.fn> }).person = vi.fn(async (id: string) => ({
      person_id: id,
      name: id === 'invited-lead' ? 'Sample Responder 1' : 'Sample Responder 2',
    }));
    const r = {
      resource: {
        id: 'res',
        version: 1,
        kind: 'team',
        office_id: 'office',
        lead_person_id: 'invited-lead',
        member_person_ids: ['invited-lead', 'invited-member'],
      },
      readiness_current: true,
      reason: null,
      available_quantity: 1,
    } as unknown as Parameters<LiveCommandPage['selectResource']>[0];
    page.resources.set([r]);
    page.selectResource(r, true);
    await vi.waitFor(() =>
      expect(page.dispatchPeople().map((id, i) => page.dispatchPersonLabel(id, i))).toEqual(['Sample Responder 1', 'Sample Responder 2']),
    );
    // DR-11: only the team's registered lead may lead it, so the member is never offered and the lead is set.
    expect(page.dispatchLeads()).toEqual(['invited-lead']);
    expect(page.leadToSend()).toBe('invited-lead');
    page.people.set({});
    expect(page.dispatchPersonLabel('invited-member', 1)).toBe('Team member 2 (name not found)');
  });
  it('DR-11: several ticked teams offer only their leads; a vehicle alone has no team lead to send', () => {
    const { page } = setup('dispatch');
    const res = (id: string, kind: string, lead: string, members: string[]) =>
      ({
        resource: {
          id,
          name: 'Sample ' + id,
          version: 1,
          kind,
          office_id: 'office',
          lead_person_id: lead,
          member_person_ids: members,
          reserved_quantity: 0,
        },
        readiness_current: true,
        reason: null,
        available_quantity: 1,
      }) as unknown as Parameters<LiveCommandPage['selectResource']>[0];
    const a = res('a', 'team', 'lead-a', ['lead-a', 'member-a']),
      b = res('b', 'team', 'lead-b', ['lead-b', 'member-b']),
      boat = res('boat', 'vehicle', 'driver', []);
    page.resources.set([a, b, boat]);
    page.selectResource(boat, true);
    expect(page.dispatchLeads()).toEqual([]);
    expect(page.dispatchProblems()).toContain('Team lead: tick a team too; a vehicle or equipment has no team lead.');
    page.selectResource(a, true);
    page.selectResource(b, true);
    expect(page.dispatchLeads()).toEqual(['lead-a', 'lead-b']);
    expect(page.leadToSend()).toBe('lead-a');
    page.setDispatch('lead', 'member-b');
    expect(page.leadToSend()).toBe('');
    page.setDispatch('lead', 'lead-b');
    expect(page.leadToSend()).toBe('lead-b');
  });
  it('marks a lead who is out with another team, and says when every lead is (QA, 10 Dec 2026)', () => {
    const { page } = setup('dispatch');
    const team = (id: string, reserved: number) =>
      ({
        resource: {
          id,
          name: 'Team ' + id,
          version: 1,
          kind: 'team',
          office_id: 'office',
          lead_person_id: 'lead',
          member_person_ids: ['lead'],
          reserved_quantity: reserved,
        },
        readiness_current: true,
        reason: null,
        available_quantity: reserved ? 0 : 1,
      }) as unknown as Parameters<LiveCommandPage['selectResource']>[0];
    const free = team('free', 0),
      out = team('out', 1);
    page.resources.set([free, out]);
    page.selectResource(free, true);
    expect(page.busyWith('lead')).toBe('Team out');
    expect(page.allLeadsBusy()).toBe(true);
    page.resources.set([free]);
    expect(page.busyWith('lead')).toBe('');
    expect(page.allLeadsBusy()).toBe(false);
  });
  it('says why the closure form or its proposal is locked', () => {
    const { page, current, fixture } = setup('closure');
    current.set(person(['View']));
    fixture.detectChanges();
    page.busy.set(false);
    expect(page.formLock('Respond')).toBe('Your access does not include Respond for Command & response.');
    current.set(person(['View', 'Respond']));
    fixture.detectChanges();
    page.busy.set(false);
    page.bundle.set({ incident: { id: 'case', version: 2, phase: 'validated', evacuees_transported: false } } as CommandBundle);
    expect(page.formLock('Respond')).toBe('');
    expect(page.closureWait()).toContain('once the response has started');
    // E2E (11 Dec 2026): no photo or file from the response or for the closure: the proof reason is asked for first.
    page.bundle.set({
      incident: { id: 'case', version: 3, phase: 'responding', evacuees_transported: false, response_evidence_ids: [] },
    } as unknown as CommandBundle);
    expect(page.closureWait()).toBe(
      'Fill in “Why some proof is missing” first. There are no photos or files from the response or for this closure, so say why there is no proof.',
    );
    page.bundle.set({
      incident: { id: 'case', version: 3, phase: 'responding', evacuees_transported: false, response_evidence_ids: ['r1'] },
    } as unknown as CommandBundle);
    expect(page.closureWait()).toBe('');
  });
});
describe('QA follow-up: the closure review form says why it is locked', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('names the missing Close permission; before a proposal the page says only that none is proposed', () => {
    const { page, current, fixture } = setup('closure-review');
    current.set(person(['View', 'Respond', 'Verify', 'Dispatch']));
    fixture.detectChanges();
    page.busy.set(false);
    expect(page.formLock('Close')).toBe('Your access does not include Close for Command & response.');
    current.set(person(['View', 'Close']));
    fixture.detectChanges();
    page.busy.set(false);
    page.bundle.set({ incident: { id: 'case', version: 4, phase: 'responding', evacuees_transported: false } } as CommandBundle);
    expect(page.formLock('Close')).toBe('');
    expect(page.reviewWait()).toBe('');
    page.bundle.set({ incident: { id: 'case', version: 5, phase: 'closure_review', evacuees_transported: false } } as CommandBundle);
    expect(page.reviewWait()).toBe('');
  });
});

describe('Sakuna step 6: link a report to a disaster from its detail page', () => {
  const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
  const context = {
    person_id: 'staff',
    offices: [{ id: 'office', name: 'Sample office' }],
    barangays: [{ id: 'b1', name: 'Tawad' }],
    event_ids: null,
    server_time: '2026-11-09T00:00:00Z',
    media: {
      citizen: files,
      staff: files,
      video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
      originals: 'private',
      malware_scan: 'sample',
    },
  };
  const location = { mode: 'manual', description: 'Sample reported area', lat: null, lng: null, accuracy_m: null, observed_at: null };
  const fields = {
    type: 'flood',
    title: 'Sample flood report (test)',
    reported_urgency: 'high',
    description: 'Sample',
    people: null,
    households: 2,
    location,
    relation: { kind: 'none', reported_id: '', source: '' },
    evidence_ids: [],
  };
  const caseAt = (phase: string, event_id: string | null, version = 1) =>
    ({
      id: 'a',
      version,
      created_at: '2026-11-09T00:00:00Z',
      updated_at: '2026-11-09T00:00:00Z',
      incident_id: 'a',
      ref: 'IR-2026-0010',
      owner_user_id: null,
      office_id: 'office',
      barangay_id: 'b1',
      barangay: 'Tawad',
      event_id,
      intake: fields,
      assessment: fields,
      reporter: 'Sample reporter',
      intake_source: 'hotline',
      phase,
      legacy_origin: null,
      content_revision: 1,
      verified_revision: 1,
      triage: null,
      response_revision: 0,
      receiving_status: 'not_requested',
      evacuees_transported: false,
      closure: null,
      active_assignment_id: null,
      response_evidence_ids: [],
      retained_evidence_ids: [],
      public_updates: [],
    }) as unknown as CommandCase;
  const bundleOf = (c: CommandCase) => ({ incident: c, evidence: [], evidence_digest: 'd', dependencies: {} }) as unknown as CommandBundle;
  const events = [
    { id: 'e-old', version: 1, name: 'Sample flood (test)', started_on: '2026-09-24' },
    { id: 'e-new', version: 1, name: 'Sample typhoon (test)', started_on: '2026-11-01' },
  ];
  async function render(
    actions: string[],
    start: CommandCase,
    view = 'incident',
    ready = '#cl-disaster-now',
    extra: object = {},
    scope: Person['scope'] = 'lgu',
    address: object = {},
  ) {
    localStorage.clear();
    const current = signal<Person>({
      id: 'staff',
      name: 'Synthetic',
      role: 'test',
      superAdmin: false,
      scope,
      tabs: { sakuna: { subs: ['incident-reports', 'command-and-response'], items: { 'Command & response': actions } } },
    });
    const api = {
      context: vi.fn().mockResolvedValue(context),
      events: vi.fn().mockResolvedValue({ items: events, next_cursor: null }),
      get: vi.fn().mockResolvedValue(bundleOf(start)),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      assignments: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      getHandoff: vi.fn().mockResolvedValue(null),
      linkDisaster: vi
        .fn()
        .mockImplementation(async (_id: string, b: { event_id: string | null; expected_version: number }) =>
          bundleOf(caseAt(start.phase, b.event_id, b.expected_version + 1)),
        ),
      ...extra,
    };
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: CommandApi, useValue: api },
        // The queue's address names no incident, and the Teams list's no team.
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { view }, ...address },
            paramMap: of(convertToParamMap(['queue', 'resources'].includes(view) ? {} : { id: 'a' })),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveCommandPage);
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => !fixture.componentInstance.busy() && !!el.querySelector(ready),
      () => fixture.detectChanges(),
    );
    const save = () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent!.trim() === 'Save' && b.closest('.raildisaster'),
      );
    return { fixture, el, api, page: fixture.componentInstance, save };
  }
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('links a closed report to a disaster, keeping its phase, and says so', async () => {
    const { fixture, el, api, save } = await render(['View', 'Edit'], caseAt('closed', null));
    expect(el.querySelector('#cl-disaster-now')!.textContent).toBe('Not linked to a disaster');
    const select = el.querySelector<HTMLSelectElement>('#cl-disaster')!;
    expect(Array.from(select.options).map((o) => o.textContent!.trim())).toEqual([
      'Not linked to a disaster',
      // The newest first, whatever order the server sent.
      'Sample typhoon (test) · 1 Nov 2026',
      'Sample flood (test) · 24 Sep 2026',
    ]);
    // Nothing to save until a different disaster is chosen.
    expect(save()!.disabled).toBe(true);
    // 29 Dec 2026: the box says the same, so the line above it is only for screen readers until another one is chosen.
    const now = () => el.querySelector('#cl-disaster-now')!.classList.contains('sr-only');
    expect(now()).toBe(true);
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(save()!.disabled).toBe(false);
    expect(now()).toBe(false);
    save()!.click();
    await until(
      () => (el.textContent ?? '').includes('Linked to Sample typhoon (test).'),
      () => fixture.detectChanges(),
    );
    expect(api.linkDisaster).toHaveBeenCalledTimes(1);
    expect(api.linkDisaster).toHaveBeenCalledWith('a', { client_uuid: expect.any(String), expected_version: 1, event_id: 'e-new' });
    expect(el.querySelector('#cl-disaster-now')!.textContent).toBe('Sample typhoon (test)');
    expect(fixture.componentInstance.bundle()!.incident.phase).toBe('closed');
  });
  it('desk check I2 (25 Dec 2026): after someone else’s change both versions show, and what was typed can be kept', async () => {
    const { fixture, el, page } = await render(['View', 'Edit'], caseAt('received', null));
    page.fields.update((f) => ({ ...f, title: 'Sample: the title typed here' }));
    page.editReason.set('Sample: the caller rang back.');
    page.touchedForm();
    const theirs = caseAt('validated', 'e-new', 2);
    page.latest.set(bundleOf({ ...theirs, assessment: { ...theirs.assessment, description: 'Sample: words saved by the other desk' } }));
    fixture.detectChanges();
    expect(el.textContent).toContain('Someone updated this incident');
    expect(el.textContent).toContain('Sample: words saved by the other desk');
    const buttons = () => Array.from(el.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons().some((b) => b.textContent!.trim() === 'Use their version instead')).toBe(true);
    buttons()
      .find((b) => b.textContent!.trim() === 'Keep what I typed')!
      .click();
    await until(
      () => page.bundle()?.incident.version === 2 && !page.busy(),
      () => fixture.detectChanges(),
    );
    expect(page.fields().title).toBe('Sample: the title typed here');
    expect(page.fields().description).toBe('Sample: words saved by the other desk');
    expect(page.editReason()).toBe('Sample: the caller rang back.');
    expect(page.eventId()).toBe('e-new');
    expect(el.textContent).not.toContain('Someone updated this incident');
  });
  it('26 Dec 2026: “Use their version instead” waits while the person’s own save has no answer yet, instead of doing nothing', async () => {
    const { fixture, el, page } = await render(['View', 'Edit'], caseAt('received', null));
    const theirs = () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Use their version instead')!;
    page.latest.set(bundleOf(caseAt('validated', 'e-new', 2)));
    fixture.detectChanges();
    expect(theirs().disabled).toBe(false);
    page.pendingStorageError.set(true);
    fixture.detectChanges();
    expect(theirs().disabled).toBe(true);
  });
  it('unlinks a report with null and says it is no longer linked', async () => {
    const { fixture, el, api, save } = await render(['View', 'Edit'], caseAt('responding', 'e-old'));
    expect(el.querySelector('#cl-disaster-now')!.textContent).toBe('Sample flood (test)');
    const select = el.querySelector<HTMLSelectElement>('#cl-disaster')!;
    select.selectedIndex = 0;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    save()!.click();
    await until(
      () => (el.textContent ?? '').includes('No longer linked to a disaster.'),
      () => fixture.detectChanges(),
    );
    expect(api.linkDisaster).toHaveBeenCalledWith('a', { client_uuid: expect.any(String), expected_version: 1, event_id: null });
    expect(el.querySelector('#cl-disaster-now')!.textContent).toBe('Not linked to a disaster');
  });
  it('shows read-only staff the disaster only, and a linked disaster missing from the list is not shown by its id', async () => {
    const { el } = await render(['View'], caseAt('validated', 'e-unlisted'));
    expect(el.querySelector('#cl-disaster-now')!.textContent).toBe('Linked to a disaster not in your list');
    expect(el.querySelector('#cl-disaster')).toBeNull();
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Save' && b.closest('.raildisaster'))).toBe(
      false,
    );
    expect(el.textContent).not.toContain('e-unlisted');
  });
  // Redesign 2 (designer, 8 Dec 2026, boards RD2-07 to RD2-13b).
  const click = (el: HTMLElement, name: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim().startsWith(name))!
      .click();
  const heads = (el: HTMLElement) => Array.from(el.querySelectorAll('h2')).map((h) => h.textContent!.trim());
  it('Redesign A: opens on a plain header with the incident name, a back link and its steps one under the other', async () => {
    const { el } = await render(['View', 'Edit'], caseAt('received', null));
    expect(el.querySelector('app-page-frame')).toBeNull();
    expect(el.querySelector('.pagehead h1')!.textContent).toBe('Sample flood report (test)');
    expect(el.querySelector('.pagehead .csub')!.textContent).toContain('IR-2026-0010 · Brgy. Tawad');
    // Title, pills, reference and time sit in one row; the reference line is not a line of its own.
    expect(el.querySelector('.pagehead .ctitle > .csub')).not.toBeNull();
    expect(el.querySelector('.pagehead .csub')!.textContent).not.toContain('Live data');
    expect(el.querySelector('app-page-parts')).toBeNull();
    const steps = el.querySelector('ol.csteps')!;
    const items = Array.from(steps.querySelectorAll('li.cstep'));
    // A received report: the report is done (a tick), checking it is the step it waits for; later steps say when they open.
    expect(items.map((li) => li.querySelector('.stx h2')!.textContent!.trim())).toEqual([
      'Report received',
      'Check the reportYour turn',
      'Send a team',
      'Team on the way and on site',
      'Close the incident',
      'Approve the closure',
    ]);
    expect(items.map((li) => ['done', 'now', 'later', 'skipped'].find((c) => li.classList.contains(c)))).toEqual([
      'done',
      'now',
      'later',
      'later',
      'later',
      'later',
    ]);
    expect(items[0].classList).toContain('open');
    expect(items[0].querySelector('.sbody')).not.toBeNull();
    expect(items[0].querySelector('.sn app-icon')).not.toBeNull();
    expect(items[2].querySelector('.stx p')!.textContent).toBe('Opens after “Check the report”.');
    // A later step has no button; the step to do says Continue.
    expect(items[2].querySelector('a.btn')).toBeNull();
    expect(items[1].querySelector('a.btn.primary')!.textContent!.trim()).toBe('Continue');
    // Timeline and Chat sit in the header; the next step is not a second button there.
    expect(el.querySelector('.pagehead .phact button.btn.small')!.textContent!.trim()).toBe('Timeline');
    expect(el.querySelector('.pagehead a.btn.primary')).toBeNull();
  });
  it('Redesign 2: Correct details swaps the report for its form, and closing it brings the report back', async () => {
    const { fixture, el } = await render(['View', 'Edit'], caseAt('received', null));
    expect(heads(el)).toContain('What was reported');
    expect(heads(el)).not.toContain('Correct the report details');
    click(el, 'Correct details');
    fixture.detectChanges();
    expect(heads(el)).toContain('Correct the report details');
    expect(heads(el)).not.toContain('What was reported');
    expect(el.querySelector('app-command-fields')).not.toBeNull();
    el.querySelector<HTMLButtonElement>('button[aria-label="Close without saving"]')!.click();
    fixture.detectChanges();
    expect(heads(el)).toContain('What was reported');
  });
  it('CMD-5 (25 Dec 2026): while a team is out, new facts go to Response as an Update, never through calling it off', async () => {
    const card = async (phase: string, actions: string[]) => {
      TestBed.resetTestingModule();
      const { el } = await render(actions, caseAt(phase, null)),
        box = el.querySelector('.fixcta');
      return {
        text: box?.textContent ?? '',
        link: box?.querySelector('a.btn')?.getAttribute('href') ?? '',
        buttons: box?.querySelectorAll('button').length,
      };
    };
    for (const phase of ['dispatched', 'responding']) {
      const { text, link, buttons } = await card(phase, ['View', 'Edit', 'Respond']);
      expect(text).toContain('Radio the team, then post it as an Update.');
      expect(link).toBe('/sakuna/command-and-response/response/a?action=update');
      expect(buttons).toBe(0);
    }
    // Without the right to post, the words alone.
    expect(await card('responding', ['View', 'Edit'])).toMatchObject({ text: expect.stringContaining('Radio the team'), link: '' });
    expect((await card('closure_review', ['View', 'Edit', 'Close'])).text).toBe('');
    expect((await card('closed', ['View', 'Edit'])).text).toBe('');
    const closed = await card('closed', ['View', 'Edit', 'Close']);
    expect(closed.text).toContain('To correct it, reopen it first.');
    expect(closed.link).toBe('/sakuna/command-and-response/closure-review/a');
  });
  it('CMD-5: opened from there, Response has Update chosen, not the usual next one, and posts nothing by itself', async () => {
    const queryParamMap = convertToParamMap({ action: 'update' }),
      response = vi.fn(),
      left = { id: 'h1', action: 'response:en_route', source: 'Sample', occurred_at: '2026-11-09T00:00:00Z' },
      history = vi.fn().mockResolvedValue({ items: [left], next_cursor: null }),
      extra = { response, history };
    const { page, fixture } = await render(['View', 'Respond'], caseAt('responding', null), 'response', '#cl-people', extra, 'lgu', {
      queryParamMap,
    });
    await until(
      () => page.history().length === 1,
      () => fixture.detectChanges(),
    );
    expect(page.nextResponseAction()).toBe('arrived');
    expect(page.response().action).toBe('update');
    expect(response).not.toHaveBeenCalled();
    // 28 Dec 2026: a team that is there already isn’t on its way, also when En route was never posted.
    page.history.set([{ ...page.history()[0], action: 'response:arrived' }]);
    expect(page.nextResponseAction()).toBe('update');
  });
  it('Timeline A (16 Dec 2026): Timeline swaps the steps for one plain list of events, and Back returns to them', async () => {
    const { fixture, el, api } = await render(['View', 'Edit'], caseAt('received', null));
    expect(el.querySelector('section.tline')).toBeNull();
    click(el, 'Timeline');
    fixture.detectChanges();
    await until(
      () => !!el.querySelector('section.tline ol.tl'),
      () => fixture.detectChanges(),
    );
    // No raw copies of every field and no separate assignment records any more.
    expect(heads(el)).not.toContain('Incident history');
    expect(heads(el)).not.toContain('Assignment and release history');
    expect(el.querySelector('section.tline app-plain-record')).toBeNull();
    expect(heads(el)).not.toContain('What was reported');
    expect(api.history).toHaveBeenCalled();
    click(el, 'Back to Report');
    fixture.detectChanges();
    expect(heads(el)).toContain('What was reported');
  });
  it('Look check P2 (25 Dec 2026): the first tab of a finished response is Updates, not Post an update', async () => {
    const closure = { outcome: 'resolved', summary: 'Sample', people: 0, evidence_ids: [], proposed_at: '2026-11-09T00:00:00Z' },
      done = { ...caseAt('closure_review', null), closure } as unknown as CommandCase;
    const { el } = await render(['View', 'Respond'], done, 'response', 'section.stepdone');
    const names = Array.from(el.querySelectorAll('[aria-label="Response panels"] button')).map((b) => b.textContent!.trim());
    expect(names).toEqual(['Updates', 'Hand over', 'Receiving inbox']);
  });
  it('Redesign 2: Response shows one panel at a time: post an update, hand over, or the receiving inbox', async () => {
    const { fixture, el } = await render(['View', 'Respond'], caseAt('responding', null), 'response');
    const panels = el.querySelector('[aria-label="Response panels"]')!;
    expect(Array.from(panels.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual([
      'Post an update',
      'Hand over',
      'Receiving inbox',
    ]);
    expect(el.querySelector('#cl-people')).not.toBeNull();
    expect(heads(el)).not.toContain('Hand over to another office');
    click(panels as HTMLElement, 'Hand over');
    fixture.detectChanges();
    expect(heads(el)).toContain('Hand over to another office');
    expect(heads(el)).toContain('Sent to you');
    expect(el.querySelector('#cl-people')).toBeNull();
    // Owner (13 Dec 2026): the coordination reference is required (the backend refuses a blank one); the receiver's note is optional.
    const fieldOf = (text: string) =>
      Array.from(el.querySelectorAll('label.field')).find((l) => l.textContent!.includes(text)) as HTMLElement;
    expect(fieldOf('Coordination reference').querySelector('.req-mark')).not.toBeNull();
    expect(fieldOf('Coordination reference').querySelector('input')!.getAttribute('aria-required')).toBe('true');
    expect(fieldOf('Coordination reference').textContent).not.toContain('Optional');
    expect(fieldOf('Note for your confirmation').querySelector('.req-mark')).toBeNull();
    expect(fieldOf('Note for your confirmation').textContent).toContain('(Optional)');
    click(panels as HTMLElement, 'Receiving inbox');
    fixture.detectChanges();
    expect(heads(el)).toEqual(expect.arrayContaining(['Sent to you']));
    expect(heads(el)).not.toContain('Hand over to another office');
    expect(heads(el)).toContain('So far');
  });
  it('Redesign 2: the people count steps from blank to one and back to blank', async () => {
    const { fixture, el, page } = await render(['View', 'Respond'], caseAt('responding', null), 'response');
    el.querySelector<HTMLButtonElement>('button[aria-label="One more person"]')!.click();
    fixture.detectChanges();
    expect(page.response().people).toBe(1);
    el.querySelector<HTMLButtonElement>('button[aria-label="One fewer person"]')!.click();
    el.querySelector<HTMLButtonElement>('button[aria-label="One fewer person"]')!.click();
    expect(page.response().people).toBeNull();
  });
  const words = (nodes: Iterable<Element>) => Array.from(nodes).map((n) => n.textContent!.trim());
  it('Inc-A: validate says it in fewer words, with Decision and Severity as two rows and one tick that names what was checked', async () => {
    const { fixture, el } = await render(['View', 'Verify'], caseAt('received', null), 'validate');
    const card = el.querySelector('section.tv')!;
    expect(card.querySelector('.cardhead .muted')!.textContent).toBe('People not given · resident says High');
    expect(words(card.querySelectorAll('.tvrows > .lt'))).toEqual(['Decision', 'Severity']);
    expect(words(card.querySelectorAll('.ichecked .chk'))).toEqual([
      'I checked the place, who reported it, what is needed and that it isn’t reported already',
    ]);
    expect(card.textContent).not.toContain('Choosing Duplicate');
    expect(card.querySelector('input[required]')).not.toBeNull();
    click(card as HTMLElement, 'Add need');
    fixture.detectChanges();
    expect(card.querySelectorAll('.needs .needrow').length).toBe(1);
    expect(card.querySelector('.needs .addneed')!.textContent!.trim()).toBe('Add another need');
  });
  it('28 Dec 2026: a real request shows who can go, with the quick check, lead and instructions in the same card', async () => {
    const boat = {
        resource: {
          id: 't1',
          version: 3,
          name: 'Sample rescue boat',
          kind: 'team',
          office_id: 'office',
          quantity: 1,
          reserved_quantity: 0,
          capabilities: [{ capability: 'rescue', quantity: 4, unit: 'persons' }],
          lead_person_id: 'p1',
          member_person_ids: ['p1'],
          barangay_ids: ['b1'],
          notes: '',
          readiness: null,
          updated_at: '2026-11-08T00:00:00Z',
        },
        readiness_current: false,
        reason: 'readiness_missing_or_expired',
        available_quantity: 0,
      },
      { fixture, el, page } = await render(['View', 'Verify', 'Dispatch'], caseAt('received', null), 'validate', 'section.tv', {
        resources: vi.fn().mockResolvedValue({ items: [boat], next_cursor: null }),
        person: vi.fn().mockResolvedValue({ person_id: 'p1', name: 'MDRRMO Staff 7' }),
      }),
      card = el.querySelector<HTMLElement>('section.tv')!,
      part = () => card.querySelector<HTMLElement>('.sendpart.who');
    // Nothing about a team before the report reads as a real request; the severity says where it comes from.
    expect(part()).toBeNull();
    expect(card.querySelector('.sevcell .hint')!.textContent).toBe('From the report. Change it if it is more or less serious.');
    click(card, 'Validate');
    await until(
      () => !!part()?.querySelector('article.team'),
      () => fixture.detectChanges(),
    );
    expect(part()!.textContent).toContain('Needs a quick check');
    expect(words(card.querySelectorAll('.actions .btn'))).toEqual(['Check only, send later', 'Check and send the team']);
    // Pressed with nothing ticked: it says what is missing, and which button does the other thing.
    click(card, 'Check and send the team');
    fixture.detectChanges();
    expect(card.querySelector('.vmissing[role="alert"]')!.textContent).toContain('Team: tick the team that goes.');
    expect(page.errorShownInline()).toBe(true);
    const box = part()!.querySelector<HTMLInputElement>('input[aria-label="Send Sample rescue boat"]')!;
    box.click();
    await until(
      () => (part()!.querySelector('.leadname')?.textContent ?? '').includes('MDRRMO Staff 7'),
      () => fixture.detectChanges(),
    );
    expect(part()!.querySelector('.incheck')!.textContent).toContain('Its people, equipment and radio are ready');
    expect(part()!.querySelectorAll('.formgrid, textarea')).toHaveLength(2);
    expect(card.querySelector('.ichecked')!.textContent).toContain('and the team I send');
    // A grey tick says why.
    const readiness = {
      state: 'maintenance',
      source: 'Sample: mechanic',
      checked_at: '2026-11-08T00:00:00Z',
      expires_at: '2126-11-09T00:00:00Z',
    };
    page.selectedResources.set([]);
    page.resources.set([{ ...boat, readiness_current: true, reason: 'maintenance', resource: { ...boat.resource, readiness } }] as never);
    await until(
      () => part()!.querySelector<HTMLInputElement>('article.team input')!.disabled,
      () => fixture.detectChanges(),
    );
    expect(part()!.querySelector('article.team')!.textContent).toContain('Recorded as being repaired');
  });
  it('Inc-A: after a save the page shows one bar with its Reload', async () => {
    const { fixture, el, page, api } = await render(['View', 'Verify'], caseAt('received', null), 'validate');
    page.requiresReload.set(true);
    fixture.detectChanges();
    const bar = el.querySelector('.savebar[role="status"]')!;
    expect(bar.textContent).toContain('Saved. Reload to continue.');
    const calls = api.get.mock.calls.length;
    bar.querySelector<HTMLButtonElement>('button')!.click();
    await until(
      () => api.get.mock.calls.length > calls,
      () => fixture.detectChanges(),
    );
  });
  it('Disp-B: ready teams come first, the others are folded and named, and Send them sits in the same card', async () => {
    const { fixture, el, page } = await render(['View', 'Dispatch'], caseAt('validated', null), 'dispatch');
    const team = (id: string, name: string, current: boolean, free: number) => ({
      resource: {
        id,
        name,
        kind: 'team',
        office_id: 'office',
        quantity: 1,
        reserved_quantity: 1 - free,
        capabilities: [{ capability: 'medical', quantity: 4, unit: 'persons' }],
        lead_person_id: '',
        member_person_ids: [],
        barangay_ids: [],
        notes: '',
        readiness: current ? { checked_at: new Date().toISOString() } : null,
      },
      readiness_current: current,
      reason: current ? null : 'readiness_missing_or_expired',
      available_quantity: free,
    });
    page.resources.set([
      team('t1', 'Sample rescue boat', false, 1),
      team('t2', 'Sample team out', true, 0),
      team('t3', 'Sample medical team', true, 1),
    ] as never);
    fixture.detectChanges();
    const card = el.querySelector('section.disp')!;
    expect(card.querySelector('.tgroup')!.textContent).toContain('Ready to send');
    expect(card.querySelector('.tgroup .gn')!.textContent).toBe('1');
    // Flow 2 review (16 Dec 2026): ready teams, then teams to check, then (folded, last) teams out on other incidents.
    expect(words(card.querySelectorAll(':scope > .team .tinfo b'))).toEqual(['Sample medical team']);
    const [fold, away] = Array.from(card.querySelectorAll('details.tfold'));
    expect(fold!.querySelector('summary')!.textContent).toContain('Needs a readiness check · 1');
    expect(fold!.querySelector('summary small')!.textContent).toBe('Sample rescue boat');
    expect(fold!.querySelector('button.btn')!.textContent!.trim()).toBe('Check readiness');
    expect(away!.querySelector('summary b')!.textContent).toBe('In use on other incidents · 1');
    expect(away!.hasAttribute('open')).toBe(false);
    expect(words(away!.querySelectorAll('.team .tinfo b'))).toEqual(['Sample team out']);
    // The check opens in the team's card, on Dispatch: it starts as Available.
    // Without Verify the person can't record a check, so the button is off; the check itself opens in the card.
    expect((fold!.querySelector('button.btn') as HTMLButtonElement).disabled).toBe(true);
    page.openCheck(page.resources()[0]!);
    fixture.detectChanges();
    expect(fold!.querySelector('fieldset.incheck legend')!.textContent).toBe('Readiness check');
    expect(page.readiness().state).toBe('available');
    expect(Array.from(fold!.querySelectorAll('a')).map((a) => a.textContent!.trim())).not.toContain('Check readiness');
    expect(card.querySelector('.sendpart h3')!.textContent).toBe('Send them');
    expect(card.querySelector('.sendhead .muted')!.textContent).toBe('No team chosen yet');
    page.selectedResources.set([{ resource_id: 't3', expected_version: 1, quantity: 1 }]);
    fixture.detectChanges();
    expect(card.querySelector('.sendhead .muted')!.textContent).toBe('1 team · Sample medical team');
    expect(card.querySelector('.sendpart button.primary')!.textContent!.trim()).toBe('Send the team');
    // A team chosen on Check the report that still needs its check is named, and its group stands open.
    expect(card.textContent).not.toContain('You chose');
    expect(fold!.hasAttribute('open')).toBe(false);
    page.keptTeams.set([{ resource_id: 't1', quantity: 1 }]);
    fixture.detectChanges();
    expect(card.querySelector(':scope > p.note.warn[role="status"]')!.textContent).toContain('You chose Sample rescue boat.');
    expect(fold!.hasAttribute('open')).toBe(true);
  });
  it('Edge matrix M13 (25 Dec 2026): limited staff with Verify are told why they can’t check a team on Dispatch, before pressing', async () => {
    const team = {
      resource: {
        id: 't1',
        name: 'Sample rescue boat',
        kind: 'team',
        office_id: 'office',
        quantity: 1,
        reserved_quantity: 0,
        capabilities: [{ capability: 'medical', quantity: 4, unit: 'persons' }],
        lead_person_id: '',
        member_person_ids: [],
        barangay_ids: [],
        notes: '',
        readiness: null,
      },
      readiness_current: false,
      reason: 'readiness_missing_or_expired',
      available_quantity: 1,
    };
    const words = 'Readiness checks are done by staff who cover the whole municipality.';
    const dispatchAs = async (scope: Person['scope']) => {
      const { fixture, el, page } = await render(
        ['View', 'Dispatch', 'Verify'],
        caseAt('validated', null),
        'dispatch',
        undefined,
        {},
        scope,
      );
      page.resources.set([team] as never);
      fixture.detectChanges();
      return { el, check: el.querySelector<HTMLButtonElement>('details.tfold button.btn')! };
    };
    const town = await dispatchAs('lgu');
    expect(town.check.textContent!.trim()).toBe('Check readiness');
    expect(town.check.disabled).toBe(false);
    expect(town.el.textContent).not.toContain(words);
    TestBed.resetTestingModule();
    const limited = await dispatchAs(['Tawad']);
    expect(limited.check.disabled).toBe(true);
    expect(limited.el.querySelector('details.tfold')!.textContent).toContain(words);
  });
  it('Close-B: the closure review shows the report, then the decision under it in the same step', async () => {
    const proposed = {
      ...caseAt('closure_review', null),
      closure: {
        outcome: 'resolved',
        summary: 'Sample: family moved to higher ground.',
        people: 6,
        evidence_ids: [],
        exception: 'Sample drill, no photos.',
        handoff_required: false,
        no_handoff_reason: 'No other office needed',
        followup_owner_person_id: null,
        followup: '',
        response_revision: 1,
        proposed_by_user_id: 'other',
        proposed_at: '2026-11-09T06:55:00Z',
      },
    } as unknown as CommandCase;
    const { fixture, el, page } = await render(['View', 'Close'], proposed, 'closure-review', '.rpanel');
    const report = el.querySelector('section.crev')!;
    expect(report.querySelector('h2')!.textContent).toBe('What the responder reported');
    expect(words(report.querySelectorAll('.ctiles dd'))).toEqual(['Resolved', '6', '9 Nov 2026, 2:55 PM']);
    expect(report.querySelector('.crows')!.textContent).toContain('missing: Sample drill, no photos');
    const panel = el.querySelector('.cstep.open .rpanel')!;
    expect(panel.querySelector('h2')!.textContent).toBe('Your review');
    expect(panel.querySelector('button.primary')!.textContent!.trim()).toBe('Choose a decision first');
    // S8 (25 Dec 2026): a decision with no Reason marks the box and ties the words to it, until one is typed.
    const reason = panel.querySelector('textarea')!;
    expect(reason.getAttribute('aria-invalid')).toBeNull();
    page.reviewDecision.set('return');
    fixture.detectChanges();
    page.review();
    fixture.detectChanges();
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(panel.querySelector('#' + reason.getAttribute('aria-describedby'))!.textContent).toContain('Write the reason for your decision');
    page.reviewReason.set('Sample: add the photo of the house.');
    fixture.detectChanges();
    expect(reason.getAttribute('aria-invalid')).toBeNull();
    expect(panel.querySelector('#review-why')).toBeNull();
    // Live run L2.1 (25 Dec 2026): the report's place, people and disaster are always there, above the steps.
    expect(el.querySelector('#cl-rail #cl-disaster-now')).not.toBeNull();
    // This person can approve: nothing says someone else must.
    expect(panel.querySelector('#review-who')).toBeNull();
  });
  it('live run L2.1 (25 Dec 2026): one column: "About this report" is a strip above the steps, and nothing stands beside them', async () => {
    const { el } = await render(['View', 'Respond'], caseAt('responding', null), 'response');
    const strip = el.querySelector('aside#cl-rail')!,
      steps = el.querySelector('ol.csteps')!;
    expect(strip.nextElementSibling).toBe(steps);
    expect(el.querySelector('.bsplit')).toBeNull();
    expect(words(strip.querySelectorAll('dt'))).toEqual(['Location', 'People · households']);
    // What was done so far belongs to the open step, under its form.
    const open = steps.querySelector('.cstep.open .sbody')!;
    expect(open.lastElementChild!.querySelector('h2')!.textContent).toBe('So far');
    expect(open.lastElementChild!.textContent).toContain('Full timeline');
  });
  it('live run L2.1: the closure’s answers stand two a row, and Send for approval is at the foot', async () => {
    const reviewed = { ...caseAt('responding', null), triage: { decision: 'validate' } } as unknown as CommandCase;
    const { fixture, el, page } = await render(['View', 'Respond'], reviewed, 'closure', 'label.filepick');
    const rows = () => Array.from(el.querySelectorAll('fieldset > .formgrid')).map((r) => r.children.length);
    expect(rows()).toEqual([2, 2, 2, 2]);
    expect(el.querySelector('fieldset > .actions:last-child')!.textContent).toContain('Send for approval');
    // The message goes to the resident before the approval, so it stands beside what staff read, not under the proof.
    const said = Array.from(el.querySelectorAll('fieldset > .formgrid')).find((r) => r.textContent!.includes('What was done'))!;
    expect(said.textContent).toContain('Closing message for the resident');
    page.answerHandoff(true);
    page.setClosure('outcome', 'unable_to_complete');
    fixture.detectChanges();
    // A Yes needs no reason, so the question takes its row alone; the follow-up comes right under the outcome that asks for it.
    expect(rows()).toEqual([2, 2, 2, 2, 1]);
    expect(el.querySelectorAll('fieldset > .formgrid')[1].textContent).toContain('What still needs to be done');
  });
  describe('Coordinator (25 Dec 2026): who follows up a closure is picked by name, on both servers', () => {
    const STAFF_ID = '5b0d6c1e-0000-4000-8000-00000000a3f1';
    const closing = async (responders: ReturnType<typeof vi.fn>) => {
      const reviewed = { ...caseAt('responding', null), triage: { decision: 'validate' } } as unknown as CommandCase;
      const r = await render(['View', 'Respond'], reviewed, 'closure', 'label.filepick', {
        responders,
        person: vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x')),
      });
      r.page.setClosure('outcome', 'unable_to_complete');
      await until(
        () => ['ready', 'unread'].includes(r.page.followersState()),
        () => r.fixture.detectChanges(),
      );
      r.fixture.detectChanges();
      const field = () => r.el.querySelector('label[for="fu-who"]')!.closest<HTMLElement>('.field')!;
      const press = (words: string) => {
        Array.from(field().querySelectorAll('button'))
          .find((b) => b.textContent!.trim() === words)!
          .click();
        r.fixture.detectChanges();
      };
      return { ...r, field, press };
    };
    it('the list is there: a name is chosen and shown, never the ID', async () => {
      const { fixture, page, field, press } = await closing(
        vi.fn().mockResolvedValue({ items: [{ person_id: STAFF_ID, name: 'MDRRMO Staff 3', role: 'Dispatcher' }] }),
      );
      const box = field().querySelector<HTMLInputElement>('app-person-pick input#fu-who')!;
      expect(box.placeholder).toBe('Search the staff by name');
      box.click();
      fixture.detectChanges();
      const option = field().querySelector<HTMLElement>('li[role="option"]')!;
      expect(words(option.querySelectorAll('span'))).toEqual(['MDRRMO Staff 3', 'Dispatcher · Sample office']);
      option.click();
      fixture.detectChanges();
      expect(page.closure().followup_owner_person_id).toBe(STAFF_ID);
      expect(page.typed.dirty()).toBe(true);
      expect(field().querySelector('.tname')!.textContent).toContain('MDRRMO Staff 3');
      // CMD-3 (25 Dec 2026): nothing tells them but a call.
      expect(field().textContent).toContain('The portal doesn’t message this person. Call them.');
      expect(field().textContent).not.toContain(STAFF_ID);
      expect(field().querySelector('input')).toBeNull();
      // Refused by the server: in red with the reason, and Change offers the others.
      page.cannotFollow.set({ [STAFF_ID]: 'isn’t an active staff member' });
      fixture.detectChanges();
      expect(field().querySelector('.tname.missing')).not.toBeNull();
      expect(field().querySelector('.note.bad')!.textContent).toBe('MDRRMO Staff 3 isn’t an active staff member. Choose someone else.');
      press('Change');
      expect(page.closure().followup_owner_person_id).toBeNull();
      expect(field().querySelector('app-person-pick')).not.toBeNull();
    });
    it('no list on the server: the ID is typed, with where to find it, and is kept', async () => {
      const responders = vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x'));
      const { fixture, page, field, press } = await closing(responders);
      expect(field().querySelector('app-person-pick')).toBeNull();
      const box = field().querySelector<HTMLInputElement>('input#fu-who')!;
      expect(field().querySelector('#' + box.getAttribute('aria-describedby'))!.textContent).toBe(
        'The staff names can’t be shown right now. Whoever manages Admin users can tell you a person’s staff ID.',
      );
      box.value = STAFF_ID;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      expect(page.closure().followup_owner_person_id).toBe(STAFF_ID);
      expect(page.typed.dirty()).toBe(true);
      expect(field().textContent).toContain('Call them.');
      press('I will follow it up');
      expect(page.closure().followup_owner_person_id).toBe('staff');
      expect(field().textContent).not.toContain('Call them.');
      press('Try the names again');
      expect(responders).toHaveBeenCalledTimes(2);
    });
    it('the reviewer reads the name too', async () => {
      const sent = {
        ...caseAt('closure_review', null),
        closure: {
          ...closureOf('Sample: no photos.'),
          outcome: 'unable_to_complete',
          followup_owner_person_id: STAFF_ID,
          followup: 'Sample: the bridge.',
        },
      } as unknown as CommandCase;
      const { fixture, el } = await render(['View', 'Close'], sent, 'closure-review', '.rpanel', {
        person: vi.fn().mockResolvedValue({ person_id: STAFF_ID, name: 'MDRRMO Staff 3' }),
      });
      const who = () => Array.from(el.querySelectorAll('.crows > div')).find((d) => d.textContent!.includes('Who follows it up'))!;
      await until(
        () => who().textContent!.includes('MDRRMO Staff 3'),
        () => fixture.detectChanges(),
      );
      expect(who().textContent).not.toContain(STAFF_ID);
      expect(who().textContent).toContain('MDRRMO Staff 3. The portal doesn’t message this person. Call them.');
    });
  });
  describe('live run L2.5 (25 Dec 2026): who must review the closure is said once, in plain words', () => {
    const proposed = () => ({ ...caseAt('closure_review', null), closure: closureOf('Sample: no photos.') }) as unknown as CommandCase;
    const note = (el: HTMLElement) => el.querySelector('.rpanel #review-who');
    const lines = (el: HTMLElement) => words(note(el)!.querySelectorAll('p'));
    /** 28 Dec 2026: who that is. Without the server's names, in roles. */
    const WHO = 'Who can approve it: the MDRRMO head, or a Super Admin who didn’t send it.';
    it('to the person who proposed it: another officer must, and it can still go back', async () => {
      const { fixture, el, page } = await render(['View', 'Respond', 'Close'], proposed(), 'closure-review', '.rpanel', {
        history: vi.fn().mockResolvedValue({
          items: [
            {
              id: 'h1',
              action: 'closure',
              acting_person_id: 'staff',
              occurred_at: '2026-11-09T06:55:00Z',
              recorded_at: '2026-11-09T06:55:00Z',
              snapshot: { phase: 'closure_review' },
            },
          ],
          next_cursor: null,
        }),
      });
      await until(
        () => !!note(el),
        () => fixture.detectChanges(),
      );
      // One note; that it can still go back stands in the step's own line, above it.
      expect(lines(el)).toEqual(['You proposed this closure, so someone else approves it. ' + WHO]);
      // No words for whoever tests the portal, and no codes.
      expect(el.textContent).not.toMatch(/second staff account|To try it yourself|Evidence check code|signed-in user/);
      expect(el.querySelector('li.cstep.open .nowtag')!.textContent).toBe('Waiting for another officer');
      expect(page.stepLine('closure-review')).toBe('It waits for approval: see who below. You can still send it back.');
      const choice = (name: string) =>
        Array.from(el.querySelectorAll<HTMLButtonElement>('.rpanel [role="radio"]')).find((b) => b.textContent!.trim() === name)!;
      expect(choice('Approve and close').disabled).toBe(true);
      expect(choice('Send it back').disabled).toBe(false);
    });
    it('to someone whose role can’t close incidents: the same note, and no form that can’t be used', async () => {
      const { el } = await render(['View', 'Respond'], proposed(), 'closure-review', '.rpanel #review-who');
      expect(lines(el)).toEqual(['Your role can’t close incidents on Command & response. ' + WHO]);
      expect(el.querySelector('.rpanel fieldset')).toBeNull();
      expect(el.querySelector('#review-lock')).toBeNull();
      expect(el.querySelector('li.cstep.open .nowtag')!.textContent).toBe('Waiting for another officer');
    });
    it('to someone who can’t close incidents, with no closure sent: one line, not a card with only its heading', async () => {
      const { el, fixture } = await render(['View', 'Respond'], caseAt('responding', null), 'closure-review', '.rpanel');
      fixture.detectChanges();
      const card = el.querySelector('.rpanel')!;
      expect(words(card.querySelectorAll(':scope > p'))).toEqual(['Nothing is waiting for approval here.']);
      expect(card.querySelector('fieldset')).toBeNull();
    });
    it('to someone who can close incidents, the same step keeps its form as it was', async () => {
      const { el } = await render(['View', 'Close'], caseAt('responding', null), 'closure-review', '.rpanel fieldset');
      expect(el.querySelector('.rpanel')!.textContent).not.toContain('Nothing is waiting for approval here.');
    });
  });
  it('Owner (17 Dec 2026): the People pickers offer the office’s staff by name, from the server, to any officer', async () => {
    const resource = {
      id: 'a',
      version: 3,
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 0,
      capabilities: [],
      notes: '',
      readiness: null,
      readiness_fingerprint: null,
    };
    const responders = vi.fn().mockResolvedValue({
      items: [
        { person_id: 'p1', name: 'Sample Team Lead', role: 'MDRRMO staff' },
        { person_id: 'p2', name: 'Sample Responder', role: 'MDRRMO staff' },
        { person_id: 'p3', name: 'Sample Responder', role: null },
      ],
    });
    const { fixture, el } = await render(['View', 'Edit', 'Verify'], caseAt('validated', null), 'resource-edit', '.tside', {
      getResource: vi.fn().mockResolvedValue({ resource, readiness_current: false, reason: null, available_quantity: 1 }),
      resourceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      responders,
    });
    await until(
      () => responders.mock.calls.length > 0 && !!el.querySelector('#tc-member'),
      () => fixture.detectChanges(),
    );
    const rows = () => Array.from(el.querySelectorAll('app-person-pick li[role=option]')).map((li) => li.textContent!.trim());
    await until(
      () => rows().length === 3,
      () => {
        el.querySelector('#tc-member')?.dispatchEvent(new Event('focus'));
        fixture.detectChanges();
      },
    );
    expect(el.querySelector<HTMLInputElement>('#tc-member')!.placeholder).toBe('Add a member: search by name');
    expect(responders).toHaveBeenCalledWith('office', expect.anything());
    // The lead is already a member, so only the others are offered, with the person using the page as "You"; two with
    // one name are told apart by staff ID.
    expect(rows()).toEqual(['Sample ResponderMDRRMO staff · Staff ID p2', 'Sample ResponderStaff ID p3', 'SyntheticYou']);
  });
  it('Res-A, team page A: a team out on an incident is locked with one banner, and its check cannot be opened', async () => {
    const checked = Date.now() - 3_600_000;
    const resource = {
      id: 'a',
      version: 3,
      name: 'Sample transport team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 1,
      capabilities: [],
      notes: '',
      readiness: {
        state: 'available',
        source: 'Sample roll call',
        checked_at: new Date(checked).toISOString(),
        expires_at: new Date(checked + 12 * 3_600_000).toISOString(),
        roster_checked: true,
        equipment_checked: true,
        comms_checked: true,
      },
      readiness_fingerprint: null,
    };
    const { fixture, el, page } = await render(['View', 'Edit', 'Verify'], caseAt('validated', null), 'resource-edit', '.tside', {
      getResource: vi.fn().mockResolvedValue({ resource, readiness_current: true, reason: null, available_quantity: 0 }),
      resourceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    const bar = el.querySelector('.lockbar[role="status"]')!;
    expect(bar.textContent).toContain('In use on an incident. Release it there to edit or recheck.');
    const main = el.querySelector<HTMLFieldSetElement>('fieldset.tmain')!;
    await until(
      () => main.disabled,
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('.tside .tag')!.textContent).toContain('Out on an incident');
    const open = Array.from(el.querySelectorAll<HTMLButtonElement>('.tside button')).find((x) =>
      x.textContent?.includes('Check readiness'),
    )!;
    expect(open.disabled).toBe(true);
    expect(page.readinessWindow()!.text).toBe('Ready for 12 h 0 m');
    page.readiness.update((r) => ({ ...r, source: 'Changed', expires_at: new Date(checked + 30 * 3_600_000).toISOString() }));
    expect(page.readinessWindow()!.text).toBe('Longer than 24 hours');
    page.discardReadiness();
    fixture.detectChanges();
    expect(page.readiness().source).toBe('Sample roll call');
    expect(page.readiness().roster_checked).toBe(true);
  });
  it('live run H1.6: every open report is listed; the closed ones are folded under their line, and a search finds them', async () => {
    const c = (n: number, phase: string) => ({ ...caseAt(phase, null), id: 'q' + n, ref: 'IR-2026-00' + n }) as unknown as CommandCase;
    const closed = Array.from({ length: 12 }, (_, i) => c(50 + i, 'closed'));
    const list = vi.fn().mockResolvedValue({ items: [...closed, c(10, 'received'), c(11, 'validated')], next_cursor: null });
    const { page, fixture, el } = await render(['View'], caseAt('received', null), 'queue', '.blist', { list });
    const shown = () => el.querySelectorAll('.blist tbody button.rowpick').length;
    const line = () => el.querySelector('.blist tr.qsep th')!;
    const press = (within: Element, label: string) => {
      Array.from(within.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent!.trim() === label)!
        .click();
      fixture.detectChanges();
    };
    expect(shown()).toBe(2);
    expect(el.querySelector('#cq-h .bnote')!.textContent).toBe('2 open · 12 closed');
    expect(line().textContent).toContain('Closed reports · 12');
    // A short list has the panel under it, not beside it.
    expect(el.querySelector('.bsplit.few > .bpanel')).not.toBeNull();
    press(line(), 'Show');
    expect(shown()).toBe(12);
    press(el.querySelector('section[aria-labelledby="cq-h"] .bfoot')!, 'Show more closed reports');
    expect(shown()).toBe(14);
    press(line(), 'Hide');
    expect(shown()).toBe(2);
    page.search.set('IR-2026-0050');
    fixture.detectChanges();
    expect(shown()).toBe(1);
  });
  describe('CMD-2 (25 Dec 2026): a newer server leaves the closed reports out of the queue', () => {
    const c = (n: number, phase: string) => ({ ...caseAt(phase, null), id: 'q' + n, ref: 'IR-2026-00' + n }) as unknown as CommandCase;
    const twelve = Array.from({ length: 12 }, (_, i) => c(50 + i, 'closed'));
    const open = async (list: ReturnType<typeof vi.fn>, phases: Record<string, number>) => {
      const overview = vi.fn().mockResolvedValue({ phases });
      const s = await render(['View'], caseAt('received', null), 'queue', '.blist', { list, overview });
      const card = () => s.el.querySelector('section[aria-labelledby="cq-h"]')!;
      return {
        ...s,
        card,
        shown: () => s.el.querySelectorAll('.blist tbody button.rowpick').length,
        line: () => s.el.querySelector('.blist tr.qsep th')?.textContent ?? '',
        press: (label: string) =>
          Array.from(card().querySelectorAll<HTMLButtonElement>('button'))
            .find((b) => b.textContent!.trim() === label)!
            .click(),
        when: (ready: () => boolean) => until(ready, () => s.fixture.detectChanges()),
      };
    };
    it('the closed line counts them, and Show reads them', async () => {
      const list = queueServer([...twelve, c(10, 'received'), c(11, 'validated')]);
      const { page, el, shown, line, press, when } = await open(list, { received: 1, validated: 1, closed: 12 });
      await when(() => line().includes('Closed reports · 12'));
      expect(shown()).toBe(2);
      expect(el.querySelector('#cq-h .bnote')!.textContent).toBe('2 open · 12 closed');
      expect(list.mock.calls.some(([q]) => q.phase === 'closed')).toBe(false);
      press('Show');
      await when(() => shown() === 12);
      press('Show more closed reports');
      await when(() => shown() === 14);
      press('Hide');
      await when(() => shown() === 2);
      page.search.set('IR-2026-0050');
      await when(() => shown() === 1);
    });
    it('a search looks in them too, and says when it could not', async () => {
      const server = queueServer([...twelve, c(10, 'received')]);
      let down = true;
      const list = vi.fn().mockImplementation(async (q: { phase?: string }) => {
        if (down && q.phase === 'closed') throw new ApiError(0, 'NETWORK', 'offline');
        return server(q);
      });
      const { page, card, shown, line, press, when } = await open(list, { received: 1, closed: 12 });
      page.search.set('IR-2026-0050');
      await when(() => line().includes('They could not be read, so this search left them out.'));
      expect(card().textContent).toContain('No open report matches.');
      down = false;
      press('Try again');
      await when(() => shown() === 1);
      expect(card().textContent).not.toContain('No open report matches.');
    });
    it('30 Dec 2026: a list that could not be read is not "0 open" nor "No open reports", and Try again reads it', async () => {
      const server = queueServer([c(10, 'received')]);
      let down = true;
      const list = vi.fn().mockImplementation(async (q: { phase?: string }) => {
        if (down) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'x');
        return server(q);
      });
      const overview = vi.fn().mockResolvedValue({ phases: { received: 1 } });
      const { el, fixture } = await render(['View'], caseAt('received', null), 'queue', '#cq-h', { list, overview });
      const card = () => el.querySelector('section[aria-labelledby="cq-h"]')!.textContent!.replace(/\s+/g, ' ');
      const when = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
      await when(() => card().includes('The list couldn’t be read, so reports may be waiting.'));
      expect(el.querySelector('#cq-h .bnote')!.textContent).toBe('Could not be read');
      expect(card()).not.toContain('No open reports');
      down = false;
      Array.from(el.querySelectorAll<HTMLButtonElement>('section[aria-labelledby="cq-h"] button'))
        .find((b) => b.textContent!.trim() === 'Try again')!
        .click();
      await when(() => el.querySelectorAll('.blist tbody button.rowpick').length === 1);
      expect(el.querySelector('#cq-h .bnote')!.textContent).toBe('1 open');
    });
    it('30 Dec 2026: "could not be read" goes with the next good read, also when that one is empty', async () => {
      const list = vi.fn().mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'x'));
      const { el, fixture, page } = await render(['View'], caseAt('received', null), 'queue', '#cq-h', { list });
      const card = () => el.querySelector('section[aria-labelledby="cq-h"]')!.textContent!.replace(/\s+/g, ' ');
      const when = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
      await when(() => card().includes('The list couldn’t be read, so reports may be waiting.'));
      list.mockImplementation(queueServer([]));
      await page.loadCases();
      await when(() => card().includes('No open reports in the offices and barangays you can see.'));
      expect(card()).not.toContain('couldn’t be read');
      expect(page.error()).toBe('');
      // Another failure on the page is not the list's.
      page.error.set('The service is not available right now.');
      fixture.detectChanges();
      expect(card()).toContain('No open reports in the offices and barangays you can see.');
    });
    it('with no open report the queue says so; more closed ones than are read here open in Incident reports', async () => {
      const list = queueServer([]);
      const { page, el, card, line, when } = await open(list, { closed: 620 });
      const link = () => el.querySelector('.blist tr.qsep a');
      await when(() => !!link());
      expect(card().textContent).toContain('No open reports in the offices and barangays you can see.');
      expect(line()).toContain('Closed reports · 620');
      expect(link()!.getAttribute('href')).toBe('/sakuna/incident-reports?phase=closed');
      page.search.set('IR-2026-0050');
      await when(() => line().includes('This search didn’t look in them.'));
      expect(list.mock.calls.some(([q]) => q.phase === 'closed')).toBe(false);
    });
    it('a list too long to read whole says the newest are missing and offers the ones waiting for validation', async () => {
      const { page, card, press, when } = await open(queueServer([c(10, 'received'), c(11, 'validated')]), { received: 1, validated: 1 });
      const note = () => card().querySelector('.note.warn')?.textContent ?? '';
      page.tailTooLong.set(true);
      await when(() => note().includes('The newest reports are not on this list.'));
      press('Show reports waiting for validation');
      await when(() => page.phase() === 'received' && !page.busy());
      expect(page.cases().map((x) => x.phase)).toEqual(['received']);
      expect(note()).toBe('');
    });
  });
  it('H1.10 (25 Dec 2026): a team in use links the incident that holds it, and See its history goes to the history, newest first', async () => {
    const event = (id: string, action: string, incident?: [string, string]) => ({
      id,
      action,
      recorded_at: '2026-12-24T14:0' + id + ':00Z',
      snapshot: { readiness: null },
      incident_id: incident?.[0] ?? null,
      incident_ref: incident?.[1] ?? null,
    });
    const resource = {
      id: 'a',
      version: 3,
      name: 'Sample water rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 1,
      capabilities: [],
      notes: '',
      readiness: null,
      readiness_fingerprint: null,
    };
    // The server pages from the oldest event: the incident the team is on is on the second page.
    const resourceHistory = vi.fn(async (_id: string, cursor?: string) =>
      cursor
        ? { items: [event('4', 'allocated:x2', ['case-18', 'IR-2026-0018'])], next_cursor: null }
        : {
            items: [
              event('1', 'create'),
              event('2', 'allocated:x1', ['case-13', 'IR-2026-0013']),
              event('3', 'released:x1', ['case-13', 'IR-2026-0013']),
            ],
            next_cursor: 'next',
          },
    );
    const { fixture, el, page } = await render(['View', 'Edit', 'Verify'], caseAt('validated', null), 'resource-edit', '.tside', {
      getResource: vi.fn().mockResolvedValue({ resource, readiness_current: false, reason: null, available_quantity: 0 }),
      resourceHistory,
    });
    await until(
      () => page.holding().length > 0,
      () => fixture.detectChanges(),
    );
    const bar = el.querySelector('.lockbar[role="status"]')!;
    const links = Array.from(bar.querySelectorAll('a')).map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(links).toEqual([['Open IR-2026-0018', '/sakuna/command-and-response/incident/case-18']]);
    expect(Array.from(el.querySelectorAll('.thist .thline b')).map((b) => b.textContent)).toEqual([
      'Sent to incident IR-2026-0018',
      'Back from incident IR-2026-0013 · readiness to be checked again',
      'Sent to incident IR-2026-0013',
      'Added',
    ]);
    page.historyOpen.set(false);
    fixture.detectChanges();
    Array.from(bar.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('See its history'))!
      .click();
    await until(
      () => document.activeElement?.id === 'cl-thist-h',
      () => fixture.detectChanges(),
    );
    expect(page.historyOpen()).toBe(true);
  });
  // E2E (11 Dec 2026): the last fixes from the final run.
  it('E2E (11 Dec 2026): a saved action’s note stays on the screen the page opens next, until the next action', async () => {
    const validated = { ...caseAt('validated', null, 2), triage: { decision: 'validate', requirements: [] } } as unknown as CommandCase;
    const { page, api } = await render(['View', 'Verify', 'Dispatch'], caseAt('received', null), 'validate', '#cl-disaster-now', {
      resources: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    await page.executeCase('verify', 'Verify', { decision: 'validate' }, async () => bundleOf(validated));
    const said = 'Incident report IR-2026-0010 moved to Validated. Dispatch a team next.';
    expect(page.saved()).toEqual({ view: 'validate', kind: 'verify', text: said });
    // Validate then opens Dispatch for the same incident, a new screen: the note is there, in the Choose teams card.
    api.get.mockResolvedValue(bundleOf(validated));
    TestBed.inject(ActivatedRoute).snapshot.data['view'] = 'dispatch';
    const next = TestBed.createComponent(LiveCommandPage);
    const el = next.nativeElement as HTMLElement;
    await until(
      () => !next.componentInstance.busy() && !!el.querySelector('section.disp .did-note'),
      () => next.detectChanges(),
    );
    expect(el.querySelector('section.disp .did-note[role="status"]')!.textContent).toBe(said);
    // The next action replaces it.
    const dispatched = { ...caseAt('dispatched', null, 3), triage: { decision: 'validate', requirements: [] } } as unknown as CommandCase;
    await next.componentInstance.executeCase('dispatch', 'Dispatch', { lead_person_id: 'lead' }, async () => bundleOf(dispatched));
    next.detectChanges();
    // Live run (23 Dec 2026): with the team out, the step reads as done, and the note is on that card.
    expect(el.querySelector('section.stepdone .did-note[role="status"]')!.textContent).toBe(
      'Incident report IR-2026-0010 dispatched. The portal doesn’t message the team: call or radio the team lead now. Post its updates under “Team on the way and on site”.',
    );
    expect(el.textContent).not.toContain(said);
    // CMD-3: the note asks for the call, so the card doesn't ask a second time.
    expect(el.textContent!.match(/call or radio/g)).toHaveLength(1);
  });
  it('CMD-3 (25 Dec 2026): opened again, Dispatch asks to call the team until its first update', async () => {
    const out = { ...caseAt('dispatched', null), active_assignment_id: 'as1' } as unknown as CommandCase;
    const sent = { id: 'as1', state: 'active', lead_person_id: 'p7', instructions: '', resources: [], created_at: '2026-11-09T00:00:00Z' };
    const { fixture, el, page } = await render(['View', 'Dispatch'], out, 'dispatch', 'section.stepdone', {
      assignments: vi.fn().mockResolvedValue({ items: [sent], next_cursor: null }),
      resources: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    const card = () => el.querySelector('section.stepdone')!.textContent!;
    expect(card()).toContain('The portal doesn’t message the team: call or radio the team lead now.');
    // By name where this page knows it already.
    page.people.set({ 'office|p7': 'MDRRMO Staff 7' });
    await until(
      () => card().includes('call or radio MDRRMO Staff 7 now.'),
      () => fixture.detectChanges(),
    );
    page.bundle.set(bundleOf({ ...out, phase: 'responding' }));
    fixture.detectChanges();
    expect(card()).not.toContain('call or radio');
  });
  it('E2E (11 Dec 2026): a posted update is confirmed on Response, on every panel, until the next action', async () => {
    const { fixture, el, page } = await render(['View', 'Respond'], caseAt('dispatched', null), 'response');
    await page.executeCase('response', 'Respond', { action: 'update' }, async () => bundleOf(caseAt('responding', null, 2)));
    await until(
      () => !!el.querySelector('.did-note[role="status"]'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('.did-note[role="status"]')!.textContent).toBe('Update for IR-2026-0010 posted. It moved to Responding.');
    click(el.querySelector('[aria-label="Response panels"]') as HTMLElement, 'Hand over');
    fixture.detectChanges();
    expect(el.querySelector('.did-note[role="status"]')!.textContent).toBe('Update for IR-2026-0010 posted. It moved to Responding.');
  });
  describe('CMD-6 (25 Dec 2026): the usual next update is chosen beforehand, so the page says what a press posts', () => {
    const line = (phase: string, kind?: string) => ({
      phase,
      message: 'Sample',
      occurred_at: '2026-11-09T00:00:00Z',
      recorded_at: '2026-11-09T00:00:00Z',
      ...(kind ? { kind } : {}),
    });
    /** A report made in the app; its team posted these kinds of update since it was sent. */
    const sent = (kinds: string[], more: object = {}) =>
      ({
        ...caseAt(kinds.length ? 'responding' : 'dispatched', null),
        owner_user_id: 'resident',
        intake_source: 'citizen',
        public_updates: [line('received'), line('dispatched'), ...kinds.map((k) => line('responding', k))],
        ...more,
      }) as unknown as CommandCase;
    const form = async (kinds: string[], more: object = {}) => {
      const items = kinds.map((k, n) => ({
        id: 'h' + n,
        action: 'response:' + k,
        source: 'Sample',
        occurred_at: `2026-11-09T00:0${n}:00Z`,
      }));
      const s = await render(['View', 'Respond'], sent(kinds, more), 'response', '#cl-people', {
        history: vi.fn().mockResolvedValue({ items, next_cursor: null }),
      });
      const next = kinds.includes('en_route') ? 'arrived' : 'en_route';
      await until(
        () => s.page.response().action === next,
        () => s.fixture.detectChanges(),
      );
      s.fixture.detectChanges();
      const primary = () => Array.from(s.el.querySelectorAll<HTMLButtonElement>('button.btn.primary'));
      return {
        ...s,
        button: () => primary().find((b) => b.textContent!.trim().startsWith('Post'))!,
        told: () => s.el.querySelector('#rs-hears')?.textContent ?? '',
        choose: (label: string) => {
          Array.from(s.el.querySelectorAll<HTMLButtonElement>('button[role="radio"]'))
            .find((b) => b.textContent!.trim() === label)!
            .click();
          s.fixture.detectChanges();
        },
      };
    };
    it('after En route the button reads “Post: Arrived”, with the words the resident gets by themselves', async () => {
      const { button, told, choose } = await form(['en_route']);
      expect(button().textContent!.trim()).toBe('Post: Arrived');
      expect(told()).toBe('The resident’s app will say: “Responders have arrived at the reported location.”');
      expect(button().getAttribute('aria-describedby')).toBe('rs-hears');
      // An update sends nothing by itself; En route was told once since this team was sent.
      choose('Update');
      expect(button().textContent!.trim()).toBe('Post update');
      expect(told()).toBe('');
      choose('En route');
      expect(button().textContent!.trim()).toBe('Post: En route');
      expect(told()).toBe('');
    });
    it('a report staff wrote down tells no resident', async () => {
      const { button, told } = await form([], { owner_user_id: null, intake_source: 'hotline' });
      expect(button().textContent!.trim()).toBe('Post: En route');
      expect(told()).toBe('');
    });
    it('the step says the team is on its way until Arrived is posted', async () => {
      const { page } = await form([]);
      const says = (kinds: string[], more: object = {}) => {
        page.bundle.set(bundleOf(sent(kinds, more)));
        return page.stepLine('response');
      };
      const work = 'Post what it does; when the work is done, go to Close the incident below.';
      expect(says([])).toBe('Post En route when the team leaves, then Arrived when it gets there.');
      expect(says(['en_route'])).toBe('The team is on its way. Post Arrived when it gets there.');
      expect(says(['en_route', 'arrived'])).toBe('The team is on site. ' + work);
      expect(says(['update'])).toBe('The team is out. ' + work);
      // An older record doesn't name its updates.
      expect(says(['update'], { public_updates: [] })).toBe('The team is out. ' + work);
    });
  });
  describe('CMD-4 (25 Dec 2026): a team that asks for more help is seen on the queue and on the report', () => {
    const need = 'Sample: 2 more boats, 15 people on roofs.',
      long = need + ' Sample.'.repeat(40);
    const team = (notes: string, action = 'escalation') => {
      const at = new Date(Date.now() - 12.5 * 60_000).toISOString();
      return {
        ...caseAt('responding', null),
        last_response: { action, people: null, notes, occurred_at: at },
        public_updates: [{ phase: 'responding', kind: action, message: 'Sample', occurred_at: at, recorded_at: at }],
      } as unknown as CommandCase;
    };
    it('its row says what it needs and since when, above a report that waits', async () => {
      const waiting = { ...caseAt('received', null), id: 'b', ref: 'IR-2026-0011' } as unknown as CommandCase,
        list = vi.fn().mockResolvedValue({ items: [waiting, team(long)], next_cursor: null });
      const { fixture, el, page } = await render(['View'], waiting, 'queue', '.blist', { list });
      const rows = () => Array.from(el.querySelectorAll('.blist tbody tr')).filter((r) => r.querySelector('a.ref')),
        refs = () => rows().map((r) => r.querySelector('a.ref')!.textContent),
        said = () => rows().map((r) => r.querySelector('.s.wait')?.textContent ?? '');
      expect(refs()).toEqual(['IR-2026-0010', 'IR-2026-0011']);
      expect(said()[0]).toContain('Asks for more help, 12 min ago: ' + need);
      // A long note is cut on the row.
      expect(said()[0]).toHaveLength('Asks for more help, 12 min ago: '.length + 121);
      expect(said()[1]).toBe('');
      page.cases.set([waiting, team('')]);
      fixture.detectChanges();
      expect(said()[0]).toBe('Asks for more help, 12 min ago');
      page.cases.set([waiting, team('Sample: the boats are here.', 'update')]);
      fixture.detectChanges();
      expect(refs()).toEqual(['IR-2026-0011', 'IR-2026-0010']);
      expect(said()).toEqual(['', '']);
    });
    it('Response shows the whole of it, and the Escalate choice says to call the command desk too', async () => {
      const { fixture, el, page } = await render(['View', 'Respond'], team(long), 'response', '#cl-people');
      const asks = () => el.querySelector('.sofar .note.warn')?.textContent ?? '';
      expect(asks()).toBe('The team asks for more help, 12 min ago: ' + long);
      // What the team asks for stands once in the card.
      expect(page.stepLine('response')).toBe('Post an Update once help is arranged.');
      expect(el.textContent).not.toContain('Call the command desk too.');
      Array.from(el.querySelectorAll<HTMLButtonElement>('button[role="radio"]'))
        .find((b) => b.textContent!.trim() === 'Escalate')!
        .click();
      fixture.detectChanges();
      expect(el.textContent).toContain('Write in the note what the team needs.');
      expect(el.textContent).toContain('Call the command desk too.');
      page.bundle.set(bundleOf(team('Sample: the boats are here.', 'update')));
      fixture.detectChanges();
      expect(asks()).toBe('');
      expect(page.stepLine('response')).toContain('The team is out.');
    });
  });
  it('CMD-7 (25 Dec 2026): a duplicate links the report it repeats, on Validate, its finished card and the approval', async () => {
    const closure = { outcome: 'resolved', summary: 'Sample', people: 0, evidence_ids: [], proposed_at: '2026-11-09T00:00:00Z' };
    const links = async (phase: string, view: string, ready: string, triage: object) => {
      TestBed.resetTestingModule();
      const start = { ...caseAt(phase, null), triage, closure: phase === 'closure_review' ? closure : null } as unknown as CommandCase,
        s = await render(['View', 'Verify', 'Close'], start, view, ready);
      // The other report is never read for this: that would mark it as seen.
      expect(s.api.get.mock.calls.every(([id]) => id === 'a')).toBe(true);
      return Array.from(s.el.querySelectorAll('a[target="_blank"]'))
        .filter((a) => a.textContent === 'Open it')
        .map((a) => a.getAttribute('href'));
    };
    const duplicate = { decision: 'duplicate', duplicate_of: 'first', severity: 'unknown', requirements: [], notes: '' },
      other = ['/sakuna/command-and-response/incident/first?view=report'];
    expect(await links('received', 'validate', '#cl-disaster-now', duplicate)).toEqual(other);
    expect(await links('closure_review', 'validate', 'section.stepdone', duplicate)).toEqual(other);
    expect(await links('closure_review', 'closure-review', 'section.crev dl.ctiles', duplicate)).toEqual(other);
    const none = { ...duplicate, decision: 'not_actionable', duplicate_of: null };
    expect(await links('closure_review', 'closure-review', 'section.crev dl.ctiles', none)).toEqual([]);
  });
  describe('CMD-7 (25 Dec 2026): the report a duplicate repeats goes by its number, from the register’s list', () => {
    const ID = '7b1f0a52-0c5e-4a36-9d0e-3a1f5f2b9c11',
      other = {
        kind: 'command',
        id: ID,
        ref: 'IR-2026-0012',
        title: 'Sample flood',
        type: 'flood',
        barangay_id: 'b2',
        phase: 'responding',
        decision: 'validate',
        received_at: '2026-11-08T23:00:00Z',
      },
      triage = {
        decision: 'duplicate',
        duplicate_of: ID,
        severity: 'unknown',
        source: 'Sample: barangay tanod',
        notes: 'Sample: the same flood.',
        requirements: [],
        duplicates_checked: true,
        recorded_at: '2026-11-09T02:00:00Z',
      },
      closure = { outcome: 'resolved', summary: 'Sample', people: 0, evidence_ids: [], proposed_at: '2026-11-09T03:00:00Z' };
    /** The register's list, by the barangay it is asked for ('' for all of them). */
    const register = (rows: (barangay: string) => object[]) =>
      vi
        .spyOn(IncidentRegisterApi.prototype, 'list')
        .mockImplementation(async (f) => ({ items: rows(f.barangay_id ?? ''), next_cursor: null }) as never);
    const open = async (phase: string, view: string, ready: string) => {
      const start = { ...caseAt(phase, null), triage, closure: phase === 'closure_review' ? closure : null } as unknown as CommandCase,
        s = await render(['View', 'Verify', 'Respond', 'Close'], start, view, ready);
      const line = () =>
          Array.from(s.el.querySelectorAll('p, dd'))
            .map((x) => x.textContent!.trim())
            .find((x) => x.startsWith('It repeats')) ?? '',
        box = () =>
          Array.from(s.el.querySelectorAll('label.field'))
            .find((l) => l.textContent!.startsWith('Duplicate of incident'))!
            .querySelector('input')!;
      return { ...s, line, box, settle: (ok: () => boolean) => until(ok, () => s.fixture.detectChanges()) };
    };
    it.each([
      ['Validate', 'received', 'validate', '#cl-disaster-now'],
      ['its finished card', 'closure_review', 'validate', 'section.stepdone'],
      ['the closing', 'received', 'closure', '#cl-handoff-q'],
      ['the approval', 'closure_review', 'closure-review', 'section.crev dl.ctiles'],
    ])('%s says its number and status, and the other report is never opened for it', async (_where, phase, view, ready) => {
      const list = register((barangay) => (barangay ? [] : [other])),
        s = await open(phase, view, ready);
      await s.settle(() => s.line().includes('IR-2026-0012'));
      expect(s.line()).toBe('It repeats IR-2026-0012 · Responding');
      const a = Array.from(s.el.querySelectorAll('a')).find((x) => x.textContent === 'IR-2026-0012')!;
      expect([a.getAttribute('href'), a.getAttribute('target')]).toEqual([
        '/sakuna/command-and-response/incident/' + ID + '?view=report',
        '_blank',
      ]);
      expect(s.api.get.mock.calls.every(([id]) => id === 'a')).toBe(true);
      // Its own barangay first, then the others; up to the day it was reviewed.
      const dates = { from: '2026-08-11', to: '2026-11-09' };
      expect(list.mock.calls.map(([f]) => f)).toEqual(expect.arrayContaining([{ ...dates, barangay_id: 'b1' }, dates]));
    });
    it('the box on Validate shows the number, not the long code, and what is saved stays the id', async () => {
      register(() => [other]);
      const { page, line, box, settle } = await open('received', 'validate', '#cl-disaster-now');
      await settle(() => box().value === 'IR-2026-0012');
      expect(line()).toBe('It repeats IR-2026-0012 · Responding');
      const execute = vi.spyOn(page as unknown as { executeCase: () => Promise<void> }, 'executeCase').mockResolvedValue();
      await page.verify();
      expect((execute.mock.calls[0] as unknown[])[2]).toMatchObject({ triage: { decision: 'duplicate', duplicate_of: ID } });
    });
    it('a number that can’t be found reads “another report”, with its link; what is typed in the box stays', async () => {
      const list = register(() => []);
      const { page, fixture, line, box, settle } = await open('received', 'validate', '#cl-disaster-now');
      await settle(() => list.mock.calls.some(([f]) => !f.barangay_id));
      await settle(() => line() !== '');
      expect([box().value, box().placeholder]).toEqual(['', 'Another report']);
      expect(line()).toBe('It repeats another report · Open it');
      // The review can still be saved as it is.
      expect(page.triageProblems()).toEqual([]);
      const input = box();
      input.value = 'IR-2026-0009';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      expect(page.triage().duplicate_of).toBe('IR-2026-0009');
      expect(line()).toBe('');
      page['duplicateRow'].set(other as never);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(box().value).toBe('IR-2026-0009');
    });
  });
  it('E2E (11 Dec 2026): a report reviewed as not actionable shows what the resident’s app says now', async () => {
    const reviewed = {
      ...caseAt('received', null),
      intake_source: 'citizen',
      triage: { decision: 'not_actionable' },
    } as unknown as CommandCase;
    const { el } = await render(['View', 'Verify', 'Respond'], reviewed);
    // Owner (16 Dec 2026): no "Resident app" pill beside the title any more.
    expect(el.querySelector('.ctitle .rsees')).toBeNull();
    // The steps lead on to closure, not to Validate report.
    expect(el.querySelector('li.cstep.now .stx h2')!.textContent).toContain('Close the incident');
  });
  describe('the incident page says what the resident’s app shows (edge check U4, 25 Dec 2026)', () => {
    const update = (phase: string) => ({ phase, message: '', occurred_at: '2026-11-09T00:00:00Z', recorded_at: '2026-11-09T00:00:00Z' });
    const fromApp = (phase: string, more: object = {}) =>
      ({
        ...caseAt(phase, null),
        owner_user_id: 'resident',
        intake_source: 'citizen',
        public_updates: [update('received')],
        ...more,
      }) as unknown as CommandCase;
    const shown = (el: HTMLElement) => {
      const row = Array.from(el.querySelectorAll('#cl-rail dl > div')).find(
        (d) => d.querySelector('dt')!.textContent!.trim() === 'Resident’s app shows',
      );
      return row ? row.querySelector('dd')!.textContent!.replace(/\s+/g, ' ').trim() : null;
    };
    it('seen, with the time when the server gives it and without one when it doesn’t', async () => {
      const timed = await render(['View'], fromApp('received', { seen_at: '2026-11-09T01:05:00Z' }));
      expect(shown(timed.el)).toBe('SubmittedSeen by the MDRRMO on 9 Nov 2026, 9:05 AM. Staff have not checked it yet.');
      TestBed.resetTestingModule();
      const older = await render(['View'], fromApp('received'));
      expect(shown(older.el)).toBe('SubmittedSeen by the MDRRMO. Staff have not checked it yet.');
      TestBed.resetTestingModule();
      // The server says nobody has opened it yet (as when viewing the portal as someone else).
      const unseen = await render(['View'], fromApp('received', { seen_at: null }));
      expect(shown(unseen.el)).toBe('SubmittedReport received. Staff have not checked it yet.');
    });
    it('a reopened report is back in the queue', async () => {
      const { el } = await render(
        ['View'],
        fromApp('received', { public_updates: ['received', 'validated', 'closed', 'received'].map(update) }),
      );
      expect(shown(el)).toBe('SubmittedYour report is back in the MDRRMO queue for another look.');
    });
    it('a later phase has its own line, and a report staff wrote down has none', async () => {
      const later = await render(['View'], fromApp('responding'));
      expect(shown(later.el)).toBe('ProcessingResponders are working on your report.');
      TestBed.resetTestingModule();
      const call = await render(['View'], caseAt('received', null));
      expect(call.el.querySelector('#cl-rail')).not.toBeNull();
      expect(shown(call.el)).toBeNull();
    });
  });
  it('E2E (11 Dec 2026): closing a report no team was sent to asks why there is no proof before the send', async () => {
    const reviewed = { ...caseAt('received', null), triage: { decision: 'not_actionable' } } as unknown as CommandCase;
    const { fixture, el, page } = await render(['View', 'Respond'], reviewed, 'closure', '#closure-exception-why');
    expect(el.querySelector('#closure-exception-why')!.textContent).toBe('No team was sent, so say why there is no proof of a response.');
    expect(el.querySelector('textarea[required][aria-describedby="closure-exception-why"]')).not.toBeNull();
    // Owner (17 Dec 2026): said once, under its own field; the note above the form does not repeat it.
    expect(el.querySelector('#closure-wait')).toBeNull();
    const send = Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Send for approval')!;
    // Test matrix A6: the button stays pressable; pressed, it names what is missing.
    expect(send.disabled).toBe(false);
    expect(send.getAttribute('aria-describedby')).toBe('closure-exception-why');
    page.setClosure('exception', 'Synthetic: nothing a response team could act on.');
    fixture.detectChanges();
    expect(send.disabled).toBe(false);
    expect(el.querySelector('#closure-wait')).toBeNull();
    // The closure's own files use the portal's file picker, not the browser's bare "Choose Files".
    const pick = Array.from(el.querySelectorAll('label.filepick')).find((l) =>
      l.textContent!.includes('Photos and files for the closure'),
    )!;
    expect(pick.querySelector('.fplabel')!.textContent!.trim()).toBe('Add photo or file');
    expect(pick.querySelector('input[type="file"]')).not.toBeNull();
  });
  it('owner (16 Dec 2026): no access and file limits footer and no older-app adoption box', async () => {
    const { el } = await render(['View'], caseAt('received', null), 'incident', '#cl-disaster-now');
    expect(el.querySelector('.bmeta')).toBeNull();
    expect(el.textContent).not.toContain('Older-app reports waiting to be adopted');
  });
  // E2E round 7 (11 Dec 2026): the fixes from the screenshot run.
  const closureOf = (exception = '') => ({
    outcome: 'resolved',
    summary: 'Sample: family moved to higher ground.',
    people: 6,
    evidence_ids: [],
    exception,
    handoff_required: false,
    no_handoff_reason: 'No other office needed',
    followup_owner_person_id: null,
    followup: '',
    response_revision: 1,
    proposed_by_user_id: 'other',
    proposed_at: '2026-11-09T06:55:00Z',
  });
  const closedCase = () =>
    ({ ...caseAt('closed', null, 6), response_evidence_ids: ['r1'], closure: closureOf() }) as unknown as CommandCase;
  const approvedEntry = (c: CommandCase) => ({
    id: 'h-review',
    version: 1,
    created_at: '2026-11-09T08:00:00Z',
    updated_at: '2026-11-09T08:00:00Z',
    incident_id: 'a',
    actor_user_id: 'u-reviewer',
    acting_person_id: 'reviewer',
    occurred_at: '2026-11-09T08:00:00Z',
    recorded_at: '2026-11-09T08:00:00Z',
    action: 'review',
    source: 'Sample: proof checked.',
    snapshot: c,
  });
  const proofFile = {
    id: 'r1',
    mime: 'image/jpeg',
    size: 2048,
    sha256: 'x',
    available: true,
    original_name: 'rescue.jpg',
    representation: 'original',
  };
  it('E2E round 7: a closed incident shows its closure decision read only: who, when and the outcome, with no form', async () => {
    const closed = closedCase();
    const person = vi.fn().mockResolvedValue({ person_id: 'reviewer', name: 'MDRRMO Staff 2' });
    const review = vi.fn().mockResolvedValue(bundleOf(caseAt('received', null, 7)));
    const { fixture, el, page } = await render(['View', 'Close'], closed, 'closure-review', '.rpanel .rdone', {
      get: vi.fn().mockResolvedValue({ ...bundleOf(closed), evidence: [proofFile] }),
      history: vi.fn().mockResolvedValue({ items: [approvedEntry(closed)], next_cursor: null }),
      person,
      review,
    });
    const panel = el.querySelector('.cstep.open .rpanel')!;
    await until(
      () => panel.querySelector('.rdone')!.textContent!.includes('MDRRMO Staff 2'),
      () => fixture.detectChanges(),
    );
    expect(panel.querySelector('h2')!.textContent).toBe('Closure decision');
    expect(words(panel.querySelectorAll('.rdone dt'))).toEqual(['Decision', 'Decided by', 'When', 'Reason']);
    expect(words(panel.querySelectorAll('.rdone dd'))).toEqual([
      'Approved · closed as resolved',
      'MDRRMO Staff 2',
      '9 Nov 2026, 4:00 PM',
      'Sample: proof checked.',
    ]);
    expect(person).toHaveBeenCalledWith('reviewer', 'office', expect.anything());
    // No decision form, nothing chosen, nothing to record.
    expect(panel.querySelector('select')).toBeNull();
    expect(page.reviewDecision()).toBe('');
    expect(words(panel.querySelectorAll('button'))).not.toContain('Approve and close');
    // The report's files are counted, not "Opened 0 of 1", and none asks to be opened before approving.
    const report = el.querySelector('section.crev')!;
    expect(report.querySelector('.crows')!.textContent).toContain('1 photo or file');
    expect(report.textContent).not.toContain('Opened 0 of 1');
    expect(report.textContent).not.toContain('open it before approving');
    // Reopening is its own, deliberate action: a form of its own, and nothing is sent without a reason.
    expect(panel.querySelector('fieldset.reopen')).toBeNull();
    click(panel as HTMLElement, 'Reopen this incident');
    fixture.detectChanges();
    const form = panel.querySelector('fieldset.reopen')!;
    expect(form.querySelector('legend')!.textContent).toBe('Reopen this incident');
    expect(form.querySelector('#reopen-what')!.textContent).toContain('back to Received');
    const send = () =>
      Array.from(form.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Reopen the incident')!;
    // Test matrix E3.1 (24 Dec 2026): never greyed with no words; a press without a reason marks the box and says so.
    expect(send().disabled).toBe(false);
    send().click();
    fixture.detectChanges();
    expect(review).not.toHaveBeenCalled();
    expect(form.querySelector('textarea')!.getAttribute('aria-invalid')).toBe('true');
    expect(form.querySelector('#reopen-why')!.textContent).toContain('Write why you are reopening it');
    page.reviewReason.set('Sample: the water is rising again.');
    fixture.detectChanges();
    expect(form.querySelector('#reopen-why')).toBeNull();
    expect(send().disabled).toBe(false);
    send().click();
    await until(
      () => !!el.querySelector('.rpanel .did-note'),
      () => fixture.detectChanges(),
    );
    expect(review).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ decision: 'reopen', reason: 'Sample: the water is rising again.', evidence_attested: false }),
    );
    expect(el.querySelector('.rpanel .did-note')!.textContent).toBe(
      'Incident report IR-2026-0010 reopened. It is back to Received, to be validated again.',
    );
  });
  it('E2E round 7: someone who cannot Close sees a closed incident’s decision without a way to reopen it', async () => {
    const closed = closedCase();
    const { el } = await render(['View'], closed, 'closure-review', '.rpanel .rdone', {
      history: vi.fn().mockResolvedValue({ items: [approvedEntry(closed)], next_cursor: null }),
      person: vi.fn().mockResolvedValue({ person_id: 'reviewer', name: 'MDRRMO Staff 2' }),
    });
    const panel = el.querySelector('.cstep.open .rpanel')!;
    expect(panel.querySelector('h2')!.textContent).toBe('Closure decision');
    expect(words(panel.querySelectorAll('button'))).not.toContain('Reopen this incident');
    expect(panel.querySelector('select')).toBeNull();
  });
  it('E2E round 7 and 9: a report reviewed as not actionable says so in its pill, Validate is done and Dispatch and Response skipped', async () => {
    const reviewed = { ...caseAt('received', null), triage: { decision: 'not_actionable' } } as unknown as CommandCase;
    const { el } = await render(['View', 'Verify', 'Respond'], reviewed);
    const pill = el.querySelector('.pagehead .ctitle .ctags .tag.dot')!;
    expect(pill.textContent).toBe('Not actionable');
    expect(pill.className).toContain('tone-slate');
    const items = Array.from(el.querySelectorAll('ol.csteps > li.cstep'));
    const states = items.map((li) => [
      (li.querySelector('.stx h2')!.textContent! + ' | ' + li.querySelector('.stx p')!.textContent!).replace(/\s+/g, ' ').trim(),
      ['done', 'now', 'later', 'skipped'].find((c) => li.classList.contains(c)),
    ]);
    expect(states).toEqual([
      [expect.stringContaining('Report received |'), 'done'],
      // E2E round 9 (11 Dec 2026): the not-actionable decision was recorded on Validate, so it is done, not skipped.
      ['Check the report | Reviewed: not actionable. It closes without a team.', 'done'],
      ['Send a team | Skipped: no team was sent.', 'skipped'],
      ['Team on the way and on site | Skipped: no team was sent.', 'skipped'],
      ['Close the incidentYour turn | Say why no team was sent, then send it for approval.', 'now'],
      ['Approve the closure | Opens after “Close the incident”.', 'later'],
    ]);
    expect(el.querySelectorAll('li.cstep.skipped .sn app-icon').length).toBe(2);
  });
  it('E2E round 7: once its closure is sent, a report closed without a team still names what staff recorded and why proof is missing', async () => {
    const sent = {
      ...caseAt('closure_review', null, 4),
      triage: { decision: 'not_actionable' },
      closure: closureOf('Synthetic: nothing a response team could act on.'),
    } as unknown as CommandCase;
    const { el } = await render(['View', 'Close'], sent, 'closure-review', '.rpanel');
    expect(el.querySelector('section.crev h2')!.textContent).toBe('What staff recorded');
    // Nothing was ticked as done that never happened.
    expect(el.querySelectorAll('li.cstep.skipped').length).toBe(2);
    expect(el.querySelector('li.cstep.now')!.textContent).toContain('Approve the closure');
    // The pill shows the phase it is in now.
    expect(el.querySelector('.pagehead .ctags .tag.dot')!.textContent).toBe('Closure review');
  });
  it('E2E round 7: the sent closure of a report no team went to keeps “Why some proof is missing” as required', async () => {
    const sent = {
      ...caseAt('closure_review', null, 4),
      triage: { decision: 'not_actionable' },
      closure: closureOf('Synthetic: nothing a response team could act on.'),
    } as unknown as CommandCase;
    const { el } = await render(['View', 'Respond'], sent, 'closure', '#closure-wait');
    expect(el.querySelector('#closure-exception-why')!.textContent).toBe('No team was sent, so say why there is no proof of a response.');
    expect(el.textContent).not.toContain('Why some proof is missing (if any)');
    // E2E round 9 (11 Dec 2026): sent, the closure reads only: no file to add, nothing to send again.
    expect(el.querySelector<HTMLFieldSetElement>('#closure-wait ~ fieldset')!.disabled).toBe(true);
    expect(el.querySelector('label.filepick')).toBeNull();
  });
  it('E2E round 7: the remove button stays on its need’s row; only the fields wrap', async () => {
    const { fixture, el, page } = await render(['View', 'Verify'], caseAt('received', null), 'validate');
    page.addNeed('triage');
    fixture.detectChanges();
    const row = el.querySelector('.needs .needrow')!;
    const fields = row.querySelector('.needfields')!;
    expect(fields.parentElement).toBe(row);
    expect(fields.querySelectorAll('select, input').length).toBe(3);
    const remove = row.querySelector('button.iconbtn')!;
    expect(remove.parentElement).toBe(row);
    expect(remove.getAttribute('aria-label')).toBe('Remove requirement 1');
  });
  it('E2E round 7: a note is shown only on the screen it was meant for, and a new error replaces it', async () => {
    const { fixture, page } = await render(['View', 'Respond'], caseAt('dispatched', null), 'response');
    await page.executeCase('response', 'Respond', { action: 'update' }, async () => bundleOf(caseAt('responding', null, 2)));
    expect(page.saved()?.text).toBe('Update for IR-2026-0010 posted. It moved to Responding.');
    // A refusal on the same screen replaces the note.
    page.error.set('Some details need fixing. Nothing was sent; your entries are kept.');
    await until(
      () => page.saved() === null,
      () => fixture.detectChanges(),
    );
    // Posted again, then the Closure step is opened: the update's note stays on Response.
    page.error.set('');
    await page.executeCase('response', 'Respond', { action: 'update' }, async () => bundleOf(caseAt('responding', null, 3)));
    expect(page.saved()).not.toBeNull();
    TestBed.inject(ActivatedRoute).snapshot.data['view'] = 'closure';
    const next = TestBed.createComponent(LiveCommandPage);
    const el = next.nativeElement as HTMLElement;
    await until(
      () => !next.componentInstance.busy() && !!el.querySelector('#closure-wait'),
      () => next.detectChanges(),
    );
    expect(next.componentInstance.saved()).toBeNull();
    expect(el.textContent).not.toContain('Update for IR-2026-0010 posted.');
  });
  it('E2E round 7: the uploads card shows only while a file is uploading or was refused', async () => {
    const { fixture, el, page } = await render(['View', 'Respond'], caseAt('responding', null), 'response');
    const file = (name: string) => new File(['SYNTHETIC'], name, { type: 'image/jpeg' });
    page.uploads.set([
      { id: 'u1', file: file('sent.jpg'), stage: 'response', state: 'uploaded', message: 'Uploaded.' },
      { id: 'u2', file: file('refused.jpg'), stage: 'response', state: 'failed', message: 'This file is not allowed.' },
    ]);
    fixture.detectChanges();
    const card = () => Array.from(el.querySelectorAll('section.card')).find((s) => /Files (being|not) uploaded/.test(s.textContent!));
    expect(card()!.querySelector('h2')!.textContent).toBe('Files not uploaded');
    expect(card()!.textContent).not.toContain('sent.jpg');
    expect(card()!.textContent).toContain('refused.jpg · Response update · This file is not allowed.');
    expect(words(card()!.querySelectorAll('button'))).toEqual(['Retry the uploads']);
    page.uploads.set([{ id: 'u1', file: file('sent.jpg'), stage: 'response', state: 'uploaded', message: 'Uploaded.' }]);
    fixture.detectChanges();
    expect(card()).toBeUndefined();
    expect(el.textContent).not.toContain('Retry the uploads');
  });
  it('E2E round 7: a saved readiness check keeps its ticks, is timed at the save, and its history names what was checked', async () => {
    const changed = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const base = {
      id: 'a',
      version: 3,
      created_at: changed,
      updated_at: changed,
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 0,
      capabilities: [],
      notes: '',
      readiness: null as Record<string, unknown> | null,
      readiness_fingerprint: null,
    };
    let now = base;
    const readiness = vi.fn(async (_id: string, body: { readiness: Record<string, unknown> }) => {
      const at = new Date().toISOString();
      now = {
        ...base,
        version: 4,
        updated_at: at,
        readiness: { ...body.readiness, actor_user_id: 'u', acting_person_id: 'staff', recorded_at: at },
      };
      return now;
    });
    const { fixture, el, page } = await render(['View', 'Edit', 'Verify'], caseAt('validated', null), 'resource-edit', '.tside', {
      getResource: vi.fn(async () => ({
        resource: now,
        readiness_current: now !== base,
        reason: now === base ? 'readiness_missing_or_expired' : null,
        available_quantity: 1,
      })),
      resourceHistory: vi.fn(async () => ({
        items:
          now === base
            ? []
            : [
                {
                  id: 'h1',
                  version: 1,
                  created_at: now.updated_at,
                  updated_at: now.updated_at,
                  resource_id: 'a',
                  actor_user_id: 'u',
                  acting_person_id: 'staff',
                  recorded_at: now.updated_at,
                  action: 'check',
                  snapshot: now,
                },
              ],
        next_cursor: null,
      })),
      readiness,
    });
    // A refusal of an earlier save is not about this check, and doesn't take the reader away from it.
    page.error.set('An earlier refusal.');
    page.openTeamCheck();
    expect(page.error()).toBe('');
    fixture.detectChanges();
    const check = el.querySelector('fieldset.tcheck')!;
    // Two labels, two names: the check's time (folded under "Checked earlier?"), and what was checked.
    expect(check.querySelector('.ttime label.field')!.firstChild!.textContent).toBe('Checked at');
    expect(check.querySelector('#rc-checked')!.textContent).toBe('I checked');
    // The expiry is the bar's "24 h limit" itself.
    const d = page.readiness();
    expect(Date.parse(d.expires_at) - Date.parse(d.checked_at)).toBe(24 * 3_600_000);
    expect(page.readinessWindow()!.text).toBe('Ready for 24 h 0 m');
    // The page was opened ten minutes before the check is saved; nobody set the time by hand.
    page.readiness.update((r) => ({
      ...r,
      checked_at: new Date(Date.now() - 600_000).toISOString(),
      expires_at: new Date(Date.now() - 600_000 + 24 * 3_600_000).toISOString(),
    }));
    page.setReadiness('state', 'available');
    page.setReadiness('source', 'Sample roll call');
    page.setReadiness('roster_checked', true);
    page.setReadiness('equipment_checked', true);
    page.setReadiness('comms_checked', true);
    (page as unknown as { fromIncident: string }).fromIncident = 'a';
    const before = Date.now();
    await page.saveResource(true);
    const sent = readiness.mock.calls[0][1].readiness as { checked_at: string; expires_at: string };
    expect(Date.parse(sent.checked_at)).toBeGreaterThanOrEqual(before - 6_000);
    expect(Date.parse(sent.expires_at) - Date.parse(sent.checked_at)).toBe(24 * 3_600_000);
    // After the save the check shows what was saved: its ticks stay, and its history names them.
    expect(page.readiness()).toMatchObject({ roster_checked: true, equipment_checked: true, comms_checked: true });
    await until(
      () => (el.textContent ?? '').includes('Roster, Equipment, Communications'),
      () => fixture.detectChanges(),
    );
    expect(el.textContent).toContain('Roster, Equipment, Communications · confirmed by Sample roll call');
    // The way back to dispatch is on a line of its own, not run into the sentence before it.
    const note = el.querySelector('.tside .did-note')!;
    expect(note.textContent).toContain('Readiness check for Sample rescue team saved. Go back to dispatch to send it.');
    expect(note.querySelector('br + a')!.textContent).toBe('Back to dispatch');
  });

  // E2E round 9 (11 Dec 2026): the last fixes from the screenshot run.
  const team = (id: string, name: string, current: boolean, free: number) => ({
    resource: {
      id,
      version: 1,
      name,
      kind: 'team',
      office_id: 'office',
      quantity: 1,
      reserved_quantity: 1 - free,
      capabilities: [{ capability: 'medical', quantity: 4, unit: 'persons' }],
      lead_person_id: 'p1',
      member_person_ids: [],
      // The server always sends the barangays a team serves (at least one); by default it serves the incident's own.
      barangay_ids: ['b1'],
      readiness: current ? { checked_at: new Date().toISOString() } : null,
    },
    readiness_current: current,
    reason: current ? null : 'readiness_missing_or_expired',
    available_quantity: free,
  });
  it('E2E round 9: Dispatch says it is loading until the incident and its own barangay’s teams are in, never the first barangay', async () => {
    localStorage.clear();
    const current = signal<Person>(person(['View', 'Dispatch']));
    const incident = deferred<CommandBundle>(),
      teams = deferred<{ items: unknown[]; next_cursor: null }>();
    const resources = vi.fn(() => teams.promise);
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        {
          provide: CommandApi,
          useValue: {
            // Bacolod comes first A to Z; the incident is in Tawad.
            context: vi.fn().mockResolvedValue({
              ...context,
              barangays: [
                { id: 'b1', name: 'Tawad' },
                { id: 'b0', name: 'Bacolod' },
              ],
            }),
            events: vi.fn().mockResolvedValue({ items: events, next_cursor: null }),
            get: vi.fn(() => incident.promise),
            history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
            assignments: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
            getHandoff: vi.fn().mockResolvedValue(null),
            resources,
          },
        },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'dispatch' } }, paramMap: of(convertToParamMap({ id: 'a' })) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCommandPage);
    const el = fixture.nativeElement as HTMLElement;
    const card = () => el.querySelector('section.disp');
    const text = () => (card()?.textContent ?? '').replace(/\s+/g, ' ');
    await until(
      () => text().includes('Loading the incident…'),
      () => fixture.detectChanges(),
    );
    expect(card()!.getAttribute('aria-busy')).toBe('true');
    expect(text()).not.toContain('Serving');
    expect(text()).not.toContain('No response teams');
    incident.resolve(bundleOf(caseAt('validated', null)));
    await until(
      () => text().includes('Loading the teams that serve this barangay…'),
      () => fixture.detectChanges(),
    );
    expect(text()).not.toContain('Bacolod');
    expect(text()).not.toContain('No response teams');
    expect(resources).toHaveBeenCalledWith('b1', undefined, expect.anything());
    expect(resources).not.toHaveBeenCalledWith('b0', expect.anything(), expect.anything());
    teams.resolve({ items: [], next_cursor: null });
    await until(
      () => text().includes('No response teams or assets serve this barangay yet.'),
      () => fixture.detectChanges(),
    );
    expect(card()!.querySelector('.servechip')!.textContent).toContain('Brgy. Tawad');
    expect(card()!.getAttribute('aria-busy')).toBe('false');
    // There is no barangay to choose on this screen, so it does not ask for one.
    expect(text()).not.toContain('Choose another barangay');
  });
  it('S2.39: with no team for its barangay, Dispatch lists the teams of other barangays and adds this barangay to one in one press', async () => {
    let served = ['b2'],
      version = 1;
    const alpha = () => {
      const t = team('t9', 'Rescue Team Alpha', version === 1, 1);
      return { ...t, resource: { ...t.resource, version, barangay_ids: served, notes: 'Sample' } };
    };
    const resources = vi.fn(async (b: string) => ({ items: served.includes(b) ? [alpha()] : [], next_cursor: null }));
    const editResource = vi.fn(async (_id: string, body: { data: { barangay_ids: string[] } }) => {
      served = body.data.barangay_ids;
      version = 2;
      return alpha().resource;
    });
    const needs = {
      ...caseAt('validated', null),
      triage: { decision: 'validate', requirements: [{ capability: 'medical', quantity: 1, unit: 'persons' }] },
    } as unknown as CommandCase;
    const { fixture, el, page } = await render(['View', 'Dispatch', 'Edit'], needs, 'dispatch', 'section.disp', {
      context: vi.fn().mockResolvedValue({
        ...context,
        barangays: [
          { id: 'b1', name: 'Tawad' },
          { id: 'b2', name: 'Bara' },
        ],
      }),
      resources,
      editResource,
      person: vi.fn().mockResolvedValue({ name: 'Sample lead', person_id: 'p1' }),
    });
    const card = () => el.querySelector('section.disp')!;
    const text = () => (card().textContent ?? '').replace(/\s+/g, ' ');
    await until(
      () => text().includes('Teams from other barangays'),
      () => fixture.detectChanges(),
    );
    expect(text()).toContain('No response teams or assets serve this barangay yet.');
    expect(text()).toContain('A team is sent only to the barangays it serves. Add Brgy. Tawad to one of these');
    expect(text()).toContain('Serves Bara · can do medical');
    // Bara's teams were read on their own (by barangay, whatever else the call carries).
    expect(resources.mock.calls.map(([b]) => b)).toContain('b2');
    // The team's own page, which comes back to this dispatch.
    const open = card().querySelector<HTMLAnchorElement>('.othert a[aria-label="Open Rescue Team Alpha"]')!;
    expect(open.getAttribute('href')).toBe('/sakuna/command-and-response/resource-edit/t9?from=a');
    card().querySelector<HTMLButtonElement>('.othert button[aria-label="Add Brgy. Tawad to Rescue Team Alpha"]')!.click();
    await until(
      () => page.checkingTeam() === 't9',
      () => fixture.detectChanges(),
    );
    expect(editResource.mock.calls[0][1].data.barangay_ids).toEqual(['b2', 'b1']);
    // It serves Tawad now: it is listed with the teams here, its readiness check open, and no longer as from elsewhere.
    expect(page.resources().map((r) => r.resource.id)).toEqual(['t9']);
    expect(page.otherTeamsShown()).toEqual([]);
  });
  it('S2.39: on a server that sends teams outside their barangays, a ready one is sent here as it is, with why', async () => {
    const t = team('t9', 'Rescue Team Alpha', true, 1);
    const alpha = { ...t, resource: { ...t.resource, barangay_ids: ['b2'], notes: 'Sample' } };
    const resources = vi.fn(async (_b: string, _c?: string, _s?: AbortSignal, area?: string) => ({
      items: area === 'other' ? [alpha] : [],
      next_cursor: null,
    }));
    const needs = {
      ...caseAt('validated', null),
      triage: { decision: 'validate', requirements: [{ capability: 'medical', quantity: 1, unit: 'persons' }] },
    } as unknown as CommandCase;
    const { fixture, el, page } = await render(['View', 'Dispatch'], needs, 'dispatch', 'section.disp', {
      context: vi.fn().mockResolvedValue({
        ...context,
        barangays: [
          { id: 'b1', name: 'Tawad' },
          { id: 'b2', name: 'Bara' },
        ],
      }),
      resources,
      person: vi.fn().mockResolvedValue({ name: 'Sample lead', person_id: 'p1' }),
    });
    const send = () => el.querySelector<HTMLButtonElement>('.othert button[aria-label="Send Rescue Team Alpha here"]');
    await until(
      () => !!send(),
      () => fixture.detectChanges(),
    );
    expect(page.outsideDispatch()).toBe(true);
    // The server listed them itself: no read barangay by barangay.
    expect(resources.mock.calls.map(([b]) => b)).not.toContain('b2');
    expect(el.querySelector('.othert')!.textContent).toContain('Send a ready one here as it is');
    send()!.click();
    fixture.detectChanges();
    expect(page.selectedResources().map((s) => s.resource_id)).toEqual(['t9']);
    expect(el.querySelector('section.disp .team .outside')!.textContent).toBe('Outside its barangays · usually serves Bara');
    expect(el.querySelector('.othert')).toBeNull();
    page.setDispatch('instructions', 'Sample: go to the crash site.');
    page.suitability.set(true);
    expect(page.dispatchProblems()).toEqual(['Why send Rescue Team Alpha outside its barangays: fill this in.']);
    page.outsideReason.set('Sample: no team serves Brgy. Tawad.');
    expect(page.dispatchProblems()).toEqual([]);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.dispatch();
    expect(execute.mock.calls[0][2]).toMatchObject({
      resources: [{ resource_id: 't9', expected_version: 1, quantity: 1, outside_area_reason: 'Sample: no team serves Brgy. Tawad.' }],
    });
    // A reload of the team list keeps the team chosen from outside.
    await page.loadResources();
    expect(page.resources().map((r) => r.resource.id)).toEqual(['t9']);
  });
  it('S2.39: the needs change on Dispatch itself, keeping the rest of the validation', async () => {
    const triage = {
      decision: 'validate',
      severity: 'high',
      source: 'Hotline call',
      notes: 'Sample',
      location_reviewed: true,
      source_checked: true,
      needs_reviewed: true,
      duplicates_checked: true,
      duplicate_of: null,
      requirements: [{ capability: 'assessment', quantity: 1, unit: 'persons' }],
    };
    const start = { ...caseAt('validated', null), triage } as unknown as CommandCase;
    const verify = vi.fn(async (_id: string, body: { triage: object }) =>
      bundleOf({ ...start, version: 2, triage: body.triage } as unknown as CommandCase),
    );
    const { fixture, el, page } = await render(['View', 'Dispatch', 'Verify'], start, 'dispatch', 'section.disp', {
      verify,
      resources: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    const card = () => el.querySelector('section.disp') as HTMLElement;
    click(card(), 'Change the needs');
    fixture.detectChanges();
    expect(card().querySelector('fieldset.needsedit')).not.toBeNull();
    expect(page.needsDraft()).toEqual(triage.requirements);
    page.setDraftNeed(0, 'capability', 'medical');
    page.addDraftNeed();
    expect(page.needsDraft().map((n) => n.capability)).toEqual(['medical', 'rescue']);
    page.setDraftNeed(1, 'capability', 'medical');
    await page.saveNeeds();
    expect(verify).not.toHaveBeenCalled();
    expect(page.needsDraftProblems()).toEqual(['Each need once: two lines ask for the same thing.']);
    page.setDraftNeed(1, 'capability', 'transport');
    await page.saveNeeds();
    expect(verify.mock.calls[0][1].triage).toEqual({
      ...triage,
      requirements: [
        { capability: 'medical', quantity: 1, unit: 'persons' },
        { capability: 'transport', quantity: 1, unit: 'persons' },
      ],
    });
    fixture.detectChanges();
    expect(page.needsEditing()).toBe(false);
    expect(card().querySelector('.did-note')!.textContent).toBe('Needs of IR-2026-0010 changed: medical, 1 person; transport, 1 person.');
  });
  it('a need another desk added while the needs were being changed is said before Save, never taken away without a word (25 Dec 2026)', async () => {
    const need = (capability: string, quantity = 1) => ({ capability, quantity, unit: 'persons' }),
      triage = { decision: 'validate', severity: 'high', source: 'Hotline call', notes: 'Sample', duplicate_of: null },
      start = { ...caseAt('validated', null), triage: { ...triage, requirements: [need('rescue')] } } as unknown as CommandCase,
      theirs = {
        ...start,
        version: 2,
        triage: { ...triage, requirements: [need('rescue'), need('medical', 2)] },
      } as unknown as CommandCase;
    const verify = vi.fn(async (_id: string, body: { expected_version: number; triage: object }) =>
      bundleOf({ ...theirs, version: 3, triage: body.triage } as unknown as CommandCase),
    );
    const { fixture, el, page } = await render(['View', 'Dispatch', 'Verify'], start, 'dispatch', 'section.disp', {
      verify,
      resources: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    const box = () => el.querySelector('fieldset.needsedit') as HTMLElement;
    click(el, 'Change the needs');
    fixture.detectChanges();
    page.setDraftNeed(0, 'quantity', 4);
    // The incident is read again by itself; the box stays as it was.
    page['applyCase'](bundleOf(theirs));
    fixture.detectChanges();
    click(box(), 'Save the needs');
    fixture.detectChanges();
    expect(verify).not.toHaveBeenCalled();
    expect(box().querySelector('[role="alert"]')!.textContent).toBe(
      'Someone else changed the needs while this was open. Saved now: rescue, 1 person; medical, 2 persons. Your list isn’t saved yet: check it, then press Save the needs again.',
    );
    // Seen, and the list put right: the next press saves it on the newer version.
    page.addDraftNeed();
    page.setDraftNeed(1, 'capability', 'medical');
    page.setDraftNeed(1, 'quantity', 2);
    await page.saveNeeds();
    expect(verify.mock.calls[0][1]).toMatchObject({
      expected_version: 2,
      triage: { requirements: [need('rescue', 4), need('medical', 2)] },
    });
    expect(page.needsEditing()).toBe(false);
  });
  it('S2.39: someone who can’t edit teams is told who can, with no button', async () => {
    const other = team('t9', 'Rescue Team Alpha', true, 1);
    const { fixture, el } = await render(['View', 'Dispatch'], caseAt('validated', null), 'dispatch', 'section.disp', {
      context: vi.fn().mockResolvedValue({
        ...context,
        barangays: [
          { id: 'b1', name: 'Tawad' },
          { id: 'b2', name: 'Bara' },
        ],
      }),
      resources: vi.fn(async (b: string) => ({
        items: b === 'b2' ? [{ ...other, resource: { ...other.resource, barangay_ids: ['b2'] } }] : [],
        next_cursor: null,
      })),
    });
    const card = () => el.querySelector('section.disp')!;
    await until(
      () => !!card().querySelector('.othert'),
      () => fixture.detectChanges(),
    );
    expect(card().querySelector('.othert')!.textContent).toContain('Someone who edits teams for the whole town can add Brgy. Tawad');
    expect(card().querySelectorAll('.othert button, .othert a')).toHaveLength(0);
  });
  it('E2E round 9: Dispatch says the report must be validated only before it is; never once teams are sent', async () => {
    const { fixture, el, page } = await render(['View', 'Dispatch'], caseAt('validated', null), 'dispatch', 'section.disp');
    const note = () => (el.querySelector('section.disp')!.textContent ?? '').includes('must be validated');
    // Live run (23 Dec 2026): with teams out, the step reads as done; Send another team opens the form again.
    page.bundle.set(bundleOf(caseAt('dispatched', null)));
    fixture.detectChanges();
    expect(el.querySelector('section.disp')).toBeNull();
    click(el.querySelector('section.stepdone') as HTMLElement, 'Send another team');
    fixture.detectChanges();
    expect(note()).toBe(false);
    expect(page.dispatchNeedsValidation()).toBe(false);
    page.bundle.set(bundleOf(caseAt('received', null)));
    fixture.detectChanges();
    expect(note()).toBe(true);
    // Validated, then changed: it needs validating again.
    page.bundle.set(bundleOf({ ...caseAt('validated', null), content_revision: 2 } as unknown as CommandCase));
    expect(page.dispatchNeedsValidation()).toBe(true);
    page.bundle.set(bundleOf(caseAt('validated', null)));
    expect(page.dispatchNeedsValidation()).toBe(false);
  });
  it('E2E round 9: an empty dispatch names what is missing in an alert and marks each of those fields until it is filled in', async () => {
    const { fixture, el, page } = await render(['View', 'Dispatch'], caseAt('validated', null), 'dispatch', 'section.disp');
    page.resources.set([team('t3', 'Sample medical team', true, 1)] as never);
    fixture.detectChanges();
    const card = el.querySelector('section.disp')!;
    const invalid = (sel: string) => card.querySelector(sel)!.getAttribute('aria-invalid');
    // 28 Dec 2026: the instructions are filled in from the checked report; here somebody emptied them.
    page.setDispatch('instructions', '');
    fixture.detectChanges();
    // DR-11 (24 Dec 2026): with no team ticked there is no lead to choose, so the team lead is a hint, red once Send is pressed.
    const leadMarked = () => card.querySelector('.sendpart [aria-labelledby="cl-lead-l"] .hint')!.classList.contains('ferr');
    expect(card.querySelector('.sendpart select')).toBeNull();
    expect(leadMarked()).toBe(false);
    click(card as HTMLElement, 'Send the team');
    fixture.detectChanges();
    // Owner (16 Dec 2026): what is missing is listed in an alert right above Send, not repeated at the top of the page.
    const alert = card.querySelector('ul.vmissing[role="alert"]')!;
    expect(alert.textContent).toContain('Still needed before sending:');
    expect(el.querySelector('p.note.bad[role="alert"]')).toBeNull();
    expect(invalid('.team input[type="checkbox"]')).toBe('true');
    expect(leadMarked()).toBe(true);
    expect(invalid('.sendpart textarea[required]')).toBe('true');
    expect(invalid('input[name="dispatch-suitability"]')).toBe('true');
    // Each field loses its mark as it is filled in; the others keep theirs.
    page.setDispatch('instructions', 'Sample: go to the evacuation point.');
    fixture.detectChanges();
    expect(invalid('.sendpart textarea[required]')).toBe('false');
    expect(leadMarked()).toBe(true);
  });
  it('E2E round 9: teams in use are under a heading of their own, never counted as ready to send', async () => {
    const { fixture, el, page } = await render(['View', 'Dispatch'], caseAt('validated', null), 'dispatch', 'section.disp');
    page.resources.set([team('t2', 'Sample team out', true, 0)] as never);
    fixture.detectChanges();
    const card = el.querySelector('section.disp')!;
    const groups = () => Array.from(card.querySelectorAll('.tgroup, details.inuse summary')).map((g) => g.querySelector('b')!.textContent);
    expect(groups()).toEqual(['In use on other incidents · 1']);
    expect(card.textContent).not.toContain('Ready to send');
    page.resources.set([team('t2', 'Sample team out', true, 0), team('t3', 'Sample medical team', true, 1)] as never);
    fixture.detectChanges();
    expect(groups()).toEqual(['Ready to send', 'In use on other incidents · 1']);
    expect(Array.from(card.querySelectorAll('.tgroup .gn')).map((g) => g.textContent)).toEqual(['1']);
  });
  it('E2E round 9: once its closure is sent, the form shows what was sent, read only, under a status line', async () => {
    const reviewed = { ...caseAt('responding', null, 3), triage: { decision: 'validate' } } as unknown as CommandCase;
    const sent = { ...caseAt('closure_review', null, 4), closure: { ...closureOf(), evidence_ids: ['r1'] } } as unknown as CommandCase;
    const closure = vi.fn().mockResolvedValue({ ...bundleOf(sent), evidence: [proofFile] });
    const { fixture, el, page } = await render(['View', 'Respond'], reviewed, 'closure', 'label.filepick', { closure });
    expect(page.closureSent()).toBe(false);
    page.setClosure('summary', 'Sample: family moved to higher ground.');
    // People helped is required before a closure is sent (CLOSURE_COUNT_REQUIRED, 24 Dec 2026).
    page.setClosure('people', 4);
    page.setClosure('no_handoff_reason', 'No other office needed');
    page.setClosure('exception', 'Sample: the photos are on the responder’s phone.');
    fixture.detectChanges();
    Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Send for approval')!
      .click();
    await until(
      () => closure.mock.calls.length > 0 && !!el.querySelector('fieldset.sent') && !page.writing() && !page.supportingLoading(),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('fieldset.sent')!.parentElement!.querySelector('.did-note[role="status"]')!.textContent).toBe(
      'Closure of IR-2026-0010 proposed. Someone else approves it next: press View at “Approve the closure” to see who.',
    );
    expect(page.closureSent()).toBe(true);
    const form = el.querySelector<HTMLFieldSetElement>('fieldset.sent')!;
    expect(form.disabled).toBe(true);
    // What was sent stays to read; nothing can be removed, added or sent again.
    expect(form.textContent).toContain('rescue.jpg');
    expect(Array.from(form.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual([]);
    expect(form.querySelector('label.filepick')).toBeNull();
    // The step's own code never shows ("admission.confirm" in So far).
    expect(page.historyWord('admission.confirm')).toBe('Center admission confirmed');
    // Live run H1.6: the outcome and the people helped stand side by side.
    expect(Array.from(form.querySelectorAll('.formgrid > label.field select, .formgrid > label.field input')).length).toBe(2);
  });
  describe('30 Dec 2026: a list that could not be read is never "none"', () => {
    const down = () => new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.');
    const again = (box: Element) => Array.from(box.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Try again')!;
    it('Dispatch: the teams of the barangay, with a Try again', async () => {
      const resources = vi.fn().mockRejectedValue(down());
      const { fixture, el } = await render(['View', 'Respond'], caseAt('validated', null), 'dispatch', 'section.disp', { resources });
      const card = () => el.querySelector('section.disp')!;
      await until(
        () => card().textContent!.includes('The teams couldn’t be read just now.'),
        () => fixture.detectChanges(),
      );
      expect(card().textContent).not.toContain('No response teams or assets');
      resources.mockResolvedValue({ items: [], next_cursor: null });
      again(card()).click();
      await until(
        () => card().textContent!.includes('No response teams or assets serve this barangay yet.'),
        () => fixture.detectChanges(),
      );
      expect(card().textContent).not.toContain('couldn’t be read');
    });
    it('the timeline', async () => {
      const { fixture, el, page } = await render(['View', 'Respond'], caseAt('responding', null), 'response', '#cl-disaster-now', {
        history: vi.fn().mockRejectedValue(down()),
      });
      page.timeline.set(true);
      await until(
        () => el.textContent!.includes('The timeline couldn’t be read just now.'),
        () => fixture.detectChanges(),
      );
      expect(el.textContent).not.toContain('Nothing has happened on this incident yet.');
    });
    it('a timeline that was read stays "nothing yet" when only the teams could not be read', async () => {
      const { fixture, el, page } = await render(['View', 'Respond'], caseAt('responding', null), 'response', '#cl-disaster-now', {
        history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
        assignments: vi.fn().mockRejectedValue(down()),
      });
      page.timeline.set(true);
      await until(
        () => !!page.supportingError() && el.textContent!.includes('Nothing has happened on this incident yet.'),
        () => fixture.detectChanges(),
      );
      expect(el.textContent).not.toContain('The timeline couldn’t be read just now.');
    });
    it('the other closures that wait', async () => {
      const list = vi.fn().mockRejectedValue(down());
      const { fixture, el, page } = await render(['View', 'Close'], caseAt('closure_review', null), 'closure-review', '.rpanel', { list });
      await page.findNextReview();
      fixture.detectChanges();
      expect(el.querySelector('.nextrev')!.textContent).toContain('Whether other closures are waiting couldn’t be read just now.');
      expect(el.querySelector('.nextrev')!.textContent).not.toContain('No other closures');
      list.mockResolvedValue({ items: [], next_cursor: null });
      await page.findNextReview();
      fixture.detectChanges();
      expect(el.querySelector('.nextrev')!.textContent).toContain('No other closures are waiting for approval.');
    });
  });
  it('E2E round 9: a readiness time is to the minute in its field', async () => {
    const changed = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const resource = {
      id: 'a',
      version: 3,
      created_at: changed,
      updated_at: changed,
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 0,
      capabilities: [],
      notes: '',
      readiness: null,
      readiness_fingerprint: null,
    };
    const { el, page, fixture } = await render(['View', 'Edit', 'Verify'], caseAt('validated', null), 'resource-edit', '.tside', {
      getResource: vi.fn(async () => ({
        resource,
        readiness_current: false,
        reason: 'readiness_missing_or_expired',
        available_quantity: 1,
      })),
      resourceHistory: vi.fn(async () => ({ items: [], next_cursor: null })),
    });
    page.openTeamCheck();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const check = el.querySelector('fieldset.tcheck')!;
    const inputs = Array.from(check.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]'));
    expect(inputs.length).toBe(2);
    for (const input of inputs) {
      expect(input.getAttribute('step')).toBe('60');
      expect(input.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    }
  });
  it('E2E round 9: a closure decision the viewer recorded names them, with “(you)” after the name', async () => {
    const closed = closedCase();
    const { fixture, el } = await render(['View', 'Close'], closed, 'closure-review', '.rpanel .rdone', {
      history: vi.fn().mockResolvedValue({ items: [{ ...approvedEntry(closed), acting_person_id: 'staff' }], next_cursor: null }),
    });
    const by = () => el.querySelectorAll('.rpanel .rdone dd')[1]?.textContent;
    await until(
      () => by() === 'Synthetic (you)',
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('.rpanel .rdone')!.textContent).not.toMatch(/\bYou\b/);
  });
  it('E2E round 9: a closed report reviewed as not actionable or a duplicate says it was closed without a response', async () => {
    for (const [decision, word] of [
      ['not_actionable', 'not actionable'],
      ['duplicate', 'duplicate'],
    ]) {
      const closed = { ...closedCase(), triage: { decision } } as unknown as CommandCase;
      const { fixture, el } = await render(['View', 'Close'], closed, 'closure-review', '.rpanel .rdone', {
        history: vi.fn().mockResolvedValue({ items: [approvedEntry(closed)], next_cursor: null }),
        person: vi.fn().mockResolvedValue({ person_id: 'reviewer', name: 'MDRRMO Staff 2' }),
      });
      await until(
        () => el.querySelector('.rpanel .rdone')!.textContent!.includes('MDRRMO Staff 2'),
        () => fixture.detectChanges(),
      );
      const tile = Array.from(el.querySelectorAll('section.crev .ctiles > div')).find(
        (d) => d.querySelector('dt')!.textContent === 'Outcome',
      )!;
      expect(tile.querySelector('dd')!.textContent).toBe('Closed without a response: ' + word);
      expect(tile.querySelector('dd')!.className).not.toContain('good');
      expect(el.querySelectorAll('.rpanel .rdone dd')[0].textContent).toBe('Approved · closed without a response: ' + word);
      expect(el.textContent).not.toContain('closed as resolved');
      expect(el.querySelectorAll('li.cstep')[1].className).toContain('done');
      expect(el.querySelectorAll('li.cstep.skipped').length).toBe(2);
      TestBed.resetTestingModule();
    }
  });
  it('RG16h (25 Dec 2026): New resource shows to town-wide staff who can edit teams, not to staff of one barangay', async () => {
    const resource = {
      id: 't1',
      version: 1,
      updated_at: '2026-11-09T00:00:00Z',
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 0,
      capabilities: [],
      notes: '',
      readiness: null,
    };
    const items = [{ resource, readiness_current: false, reason: 'readiness_missing_or_expired', available_quantity: 1 }];
    const shown = async (scope: Person['scope']) => {
      const resources = vi.fn().mockResolvedValue({ items, next_cursor: null });
      const { el } = await render(['View', 'Edit'], caseAt('validated', null), 'resources', '#rs-h', { resources }, scope);
      return Array.from(el.querySelectorAll('a')).some((a) => a.textContent!.trim() === 'New resource');
    };
    expect(await shown('lgu')).toBe(true);
    TestBed.resetTestingModule();
    expect(await shown(['Tawad'])).toBe(false);
  });
  it('Look check P2 (25 Dec 2026): the Teams list says a team is out and where, never that it is ready to send', async () => {
    const resource = {
      id: 't1',
      version: 1,
      updated_at: '2026-11-09T00:00:00Z',
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 1,
      capabilities: [],
      notes: '',
      readiness: null,
    };
    const { fixture, el } = await render(['View', 'Verify'], caseAt('validated', null), 'resources', '#rs-h', {
      resources: vi.fn().mockResolvedValue({
        items: [
          {
            resource,
            readiness_current: true,
            reason: 'allocated_to_incident',
            available_quantity: 0,
            allocated_to: [{ incident_id: 'x', reference: 'IR-2026-0018', unit_reserved: true, responder_person_ids: [] }],
          },
        ],
        next_cursor: null,
      }),
    });
    await until(
      () => !!el.querySelector('.bpanel .tag'),
      () => fixture.detectChanges(),
    );
    const row = el.querySelector('table.blist tbody tr')!,
      panel = el.querySelector('.bpanel')!;
    expect(row.querySelector('.tag')!.textContent).toBe('Out on IR-2026-0018');
    expect(row.querySelector('.r .s')!.textContent).toBe('1 out');
    expect(panel.querySelector('.tag')!.textContent).toBe('Out on IR-2026-0018');
    expect(panel.textContent).toContain('Check it when it is back');
    for (const part of [row, panel]) expect(part.textContent).not.toMatch(/ready|allocated|reserved/i);
  });
  it('25 Dec 2026: the shift check asks before it is left once something on it was changed, and not after Close', async () => {
    const resource = {
      id: 't1',
      version: 1,
      updated_at: '2026-11-09T00:00:00Z',
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'office',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 0,
      capabilities: [],
      notes: '',
      readiness: null,
    };
    const { fixture, el, page } = await render(['View', 'Verify'], caseAt('validated', null), 'resources', '#rs-h', {
      resources: vi.fn().mockResolvedValue({
        items: [{ resource, readiness_current: false, reason: 'readiness_missing_or_expired', available_quantity: 1 }],
        next_cursor: null,
      }),
    });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const press = async (name: string) => {
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent!.trim() === name)!
        .click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await press('Check teams for this shift');
    // It opens with nothing ticked, so nobody is asked about that.
    expect(el.querySelector<HTMLInputElement>('.shiftname input')!.checked).toBe(false);
    expect(page.typed.leave()).toBe(true);
    const who = el.querySelector<HTMLInputElement>('.shift label.field input')!;
    who.value = 'Team leads, at the roll call';
    who.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you entered isn’t saved. Leave this page and discard it?');
    await press('Close');
    expect(el.querySelector('.shift')).toBeNull();
    expect(page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockRestore();
  });
});

describe('UI review FE-02: an unconfirmed command can be settled', () => {
  const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
  const context = {
    person_id: 'staff',
    offices: [],
    barangays: [],
    event_ids: null,
    server_time: '2026-11-09T00:00:00Z',
    media: {
      citizen: files,
      staff: files,
      video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
      originals: 'private',
      malware_scan: 'sample',
    },
  };
  async function render(lookup: () => Promise<unknown>) {
    const current = signal(person(['View', 'Edit', 'Close']));
    const api = {
      context: vi.fn().mockResolvedValue(context),
      events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      legacy: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      overview: vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline')),
      commandResult: vi.fn().mockImplementation(lookup),
    };
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: CommandApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'queue' } }, paramMap: of(convertToParamMap({})) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCommandPage);
    const page = fixture.componentInstance;
    await until(
      () => api.list.mock.calls.length > 0 && !page.busy(),
      () => fixture.detectChanges(),
    );
    // A reference left by an earlier visit: a closure review the page could not confirm on 1 Dec.
    localStorage.setItem(
      page['pendingKey'](),
      JSON.stringify({
        action: 'review',
        target: 'case',
        client_uuid: 'kept-reference',
        started_at: '2026-12-01T09:23:31Z',
        ref: 'IR-2026-0004',
      }),
    );
    page['readPending']();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toasts = TestBed.inject(Toasts);
    const check = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.includes('Check whether it was saved'));
    return { fixture, page, api, el, toasts, check };
  }
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('says the action and time in words, and keeps the reference in a details for support', async () => {
    const { el } = await render(() => Promise.resolve({ found: false }));
    const card = el.querySelector('[aria-labelledby="pending-command-title"]')!;
    expect(card.textContent).toContain('Your closure review of IR-2026-0004, sent 1 Dec 2026, 5:23 PM');
    expect(card.textContent).not.toContain('PHT');
    expect(card.querySelector('details summary')!.textContent).toBe('Reference for support');
    expect(card.querySelector('details')!.textContent).toContain('kept-reference');
    expect(card.textContent).not.toContain('You can’t retry it from here');
  });
  it('clears the reference, says it was saved and reloads when the server kept the command', async () => {
    const { page, api, toasts, check, fixture } = await render(() =>
      Promise.resolve({ found: true, result_kind: 'incident', result_id: 'case', incident_id: 'case', created_at: '2026-12-01T09:23:32Z' }),
    );
    const success = vi.spyOn(toasts, 'success');
    const loads = api.context.mock.calls.length;
    check()!.click();
    await until(
      () => page.pending() === null && !page.busy() && api.context.mock.calls.length > loads,
      () => fixture.detectChanges(),
    );
    expect(api.commandResult).toHaveBeenCalledWith('kept-reference');
    expect(success).toHaveBeenCalledWith('Your closure review of IR-2026-0004 was saved.');
    expect(localStorage.getItem(page['pendingKey']())).toBeNull();
  });
  it('keeps the reference when the server has no record yet, and Discard clears it', async () => {
    const { page, el, toasts, check, fixture } = await render(() => Promise.resolve({ found: false }));
    const info = vi.spyOn(toasts, 'info');
    check()!.click();
    await until(
      () => page.notSavedYet(),
      () => fixture.detectChanges(),
    );
    // BE-01: not found can mean the server is still working on it, so nothing is cleared by the check itself.
    expect(page.pending()?.client_uuid).toBe('kept-reference');
    const card = el.querySelector('[aria-labelledby="pending-command-title"]')!;
    expect(card.textContent).toContain('Not saved yet.');
    const buttons = () => Array.from(card.querySelectorAll('button')).map((b) => b.textContent!.trim());
    // After a reload the submitted body is gone, so there is no Try again; Check again and Discard remain.
    expect(buttons()).toEqual(['Check again', 'Discard']);
    Array.from(card.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Discard')!
      .click();
    fixture.detectChanges();
    expect(page.pending()).toBeNull();
    expect(info).toHaveBeenCalledWith('Your closure review of IR-2026-0004 was discarded. You can do it again.');
    expect(localStorage.getItem(page['pendingKey']())).toBeNull();
  });
  it('offers Try again with the same reference when the action is still in memory', async () => {
    const { page, current, fixture } = setup();
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    Object.assign(TestBed.inject(CommandApi), { commandResult: vi.fn().mockResolvedValue({ found: false }) });
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockResolvedValue({ id: 'resource', version: 1 });
    await page['command']('resource-create', null, 'same-reference', send, () => {});
    await page.checkPending();
    expect(page.notSavedYet()).toBe(true);
    expect(page.pending()?.client_uuid).toBe('same-reference');
    expect(page.retryAvailable()).toBe(true);
    await page.retryPending();
    expect(send).toHaveBeenCalledTimes(2);
    expect(page.pending()).toBeNull();
    expect(page.notSavedYet()).toBe(false);
  });
  it('keeps the reference when the check itself fails', async () => {
    const { page, check, fixture } = await render(() => Promise.reject(new ApiError(0, 'NETWORK', 'offline')));
    check()!.click();
    await until(
      () => !page.checking() && !!page.error(),
      () => fixture.detectChanges(),
    );
    expect(page.pending()?.client_uuid).toBe('kept-reference');
    expect(page.error()).toContain("Couldn't check whether it was saved.");
  });
});

describe('UI review FE-02: a definite refusal never leaves a pending card', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const refusals: [number, string][] = [
    [403, 'INDEPENDENT_CLOSURE_REVIEW_REQUIRED'],
    [409, 'EVIDENCE_REVIEW_CHANGED'],
    [422, 'VALIDATION_FAILED'],
    [404, 'NOT_FOUND'],
  ];
  for (const [status, code] of refusals) {
    it(`clears the reference on a first ${status} ${code}`, async () => {
      const { page, current, fixture } = setup();
      current.set(person(['View', 'Close']));
      fixture.detectChanges();
      await fixture.whenStable();
      page.busy.set(false);
      await page['command'](
        'review',
        'case',
        'refused',
        () => Promise.reject(new ApiError(status, code, 'Refused by the server')),
        () => {},
      );
      expect(page.pending()).toBeNull();
      expect(page.retryAvailable()).toBe(false);
      expect(page.error()).not.toBe('');
    });
  }
  const unknowns: [string, ApiError][] = [
    ['a network failure', new ApiError(0, 'NETWORK', 'offline')],
    ['a timeout', new ApiError(408, 'TIMEOUT', 'slow')],
    ['a 503', new ApiError(503, 'UNAVAILABLE', 'down')],
  ];
  for (const [what, e] of unknowns) {
    it(`keeps the reference after ${what}`, async () => {
      const { page, current, fixture } = setup();
      current.set(person(['View', 'Close']));
      fixture.detectChanges();
      await fixture.whenStable();
      page.busy.set(false);
      await page['command'](
        'review',
        'case',
        'unknown',
        () => Promise.reject(e),
        () => {},
      );
      expect(page.pending()?.client_uuid).toBe('unknown');
      expect(page.retryAvailable()).toBe(true);
    });
  }
  it('counts only coded 4xx replies as definite', () => {
    expect(definiteRefusal(new ApiError(403, 'INDEPENDENT_CLOSURE_REVIEW_REQUIRED', ''))).toBe(true);
    expect(definiteRefusal(new ApiError(409, '', ''))).toBe(false);
    expect(definiteRefusal(new ApiError(500, 'INTERNAL', ''))).toBe(false);
    expect(definiteRefusal(new Error('offline'))).toBe(false);
  });
});

describe('Round 5 boards 38 B and 39 A: staff intake in two columns, Sent to you in one row', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
  const context = {
    person_id: 'staff',
    offices: [{ id: 'o1', name: 'Sample office' }],
    barangays: [{ id: 'b1', name: 'Sample barangay' }],
    event_ids: null,
    server_time: '2026-11-09T00:00:00Z',
    media: {
      citizen: files,
      staff: files,
      video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
      originals: 'private',
      malware_scan: 'sample',
    },
  };
  async function render(view: string, actions = ['View', 'Edit', 'Respond'], pending: false | object = false) {
    const current = signal(person(actions));
    const api = {
      context: vi.fn().mockResolvedValue(context),
      events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      legacy: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      overview: vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline')),
      commandResult: vi.fn().mockResolvedValue({ found: false }),
    };
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: CommandApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap({})) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCommandPage);
    const page = fixture.componentInstance;
    await until(
      () => api.context.mock.calls.length > 0 && !page.busy() && !!page.context(),
      () => fixture.detectChanges(),
    );
    if (pending) {
      localStorage.setItem(page['pendingKey'](), JSON.stringify({ client_uuid: 'kept', started_at: '2026-12-01T09:23:31Z', ...pending }));
      page['readPending']();
    }
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, page, el: fixture.nativeElement as HTMLElement };
  }
  // A label's own words: its first text, without the words of an "i" beside it (round 6).
  const labels = (root: Element) =>
    Array.from(root.querySelectorAll('label.field')).map((l) => {
      const first = l.childNodes[0].cloneNode(true) as Element;
      first.querySelectorAll?.('app-info').forEach((n) => n.remove());
      return (first.textContent ?? '').trim();
    });

  it('keeps every intake field and option, what happened on the left and who, where and the location on the right', async () => {
    const { el, page, fixture } = await render('intake');
    const card = el.querySelector('details.intake')!;
    expect(card.querySelector('summary h2')!.textContent).toBe('Add a report from a call or a visit');
    const [left, right] = Array.from(card.querySelectorAll('.icols > .icol'));
    expect(left.querySelector('h3')!.textContent).toBe('What happened');
    // Owner (16 Dec 2026): plain questions; the family or household number is folded under "More".
    expect(labels(left)).toEqual([
      'Type of incident',
      'How urgent',
      'Short title',
      'What did they say?',
      'People · blank if not known',
      'Households · blank if not known',
      'Which',
    ]);
    expect(left.querySelector('p.fnote')).toBeNull();
    expect(right.querySelector('h3')!.textContent).toBe('Who and where');
    // Owner (17 Dec 2026): no disaster is recorded here, so there is no Disaster field that could only say "Not linked".
    expect(labels(right)).toEqual([
      'Office handling it',
      'Barangay',
      'How it came in',
      'Who reported it',
      'Place or landmark',
      'Where the position came from',
      'Latitude',
      'Longitude',
    ]);
    page.events.set([{ id: 'e1', version: 1, name: 'Synthetic typhoon', started_on: '2026-12-13' }]);
    fixture.detectChanges();
    expect(labels(right)).toContain('Disaster (Optional)');
    const source = Array.from(right.querySelectorAll('label.field')).find((l) => l.textContent!.startsWith('How it came in'))!;
    expect(Array.from(source.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      'A call to the hotline',
      'Someone came in',
      'From the barangay',
      'From a responder',
      'Other',
    ]);
    // Proof and Submit share one foot row; the form is open, so nothing says it is locked.
    const foot = card.querySelector('.ifoot')!;
    expect(foot.textContent).toContain('Proof (Optional)');
    expect(foot.querySelector('input[type=file]')!.getAttribute('accept')).toBe(
      'image/jpeg,image/png,image/webp,video/mp4,application/pdf',
    );
    expect(foot.querySelector<HTMLButtonElement>('button.primary')!.textContent!.trim()).toBe('Add the report');
    expect(card.querySelector<HTMLFieldSetElement>('fieldset.intakeform')!.disabled).toBe(false);
    expect(card.querySelector('summary .pill')).toBeNull();
    expect(foot.querySelector('.iwhy')).toBeNull();
  });
  it('CMD-7 (26 Dec 2026): what is already in stands above Add, which says how many there are; typing on moves and reads nothing', async () => {
    const received_at = new Date(Date.now() - 12 * 60_000).toISOString(),
      row = (id: string) => ({
        kind: 'command',
        id,
        ref: 'IR-2026-' + id,
        title: 'Sample',
        type: 'flood',
        barangay_id: 'b1',
        phase: 'dispatched',
        received_at,
      }),
      answer = (...ids: string[]) => ({ items: ids.map(row), next_cursor: null }) as never,
      list = vi.spyOn(IncidentRegisterApi.prototype, 'list').mockResolvedValue(answer('0012'));
    const { el, page, fixture } = await render('intake'),
      card = () => el.querySelector('details.intake')!,
      dup = () => card().querySelector('.pdup'),
      add = () => card().querySelector<HTMLButtonElement>('.ifoot button.primary')!,
      said = () => card().querySelector('.ifoot .ilike')?.textContent?.trim(),
      settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges()),
      after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    page.setFields({ ...page.fields(), type: 'flood' });
    await settle(() => !!dup()?.textContent?.includes('IR-2026-0012'));
    expect(dup()!.textContent).toContain('12 minutes ago · Dispatched');
    // Below the button it was passed. Now it comes first, and the button itself says it once more, right above it.
    expect(after(dup()!, add())).toBe(true);
    expect(said()).toBe('1 open report looks like this one.');
    expect(add().previousElementSibling!.classList.contains('ilike')).toBe(true);
    expect(el.querySelector('#' + add().getAttribute('aria-describedby'))!.textContent!.trim()).toBe(said());
    // Every box one types in or chooses from comes before it, so none of them moves when it comes in.
    const boxes = Array.from(card().querySelectorAll('.icols input, .icols textarea, .icols select'));
    expect(boxes.length).toBeGreaterThan(8);
    expect(boxes.filter((box) => !after(box, dup()!))).toEqual([]);
    expect(Array.from(card().querySelectorAll('input, textarea, select')).filter((box) => after(dup()!, box))).toEqual([
      card().querySelector('.ifoot input[type=file]'),
    ]);
    // Outside the form's locked parts, so "Try again" and "Show more" work while the form waits.
    expect(dup()!.closest('fieldset')).toBeNull();
    const reads = list.mock.calls.length;
    page.setFields({ ...page.fields(), title: 'Sample: water at the chapel' });
    fixture.detectChanges();
    expect(list.mock.calls.length).toBe(reads);
    expect(said()).toBe('1 open report looks like this one.');
    // Another kind: two are open.
    list.mockResolvedValue(answer('0012', '0013'));
    page.setFields({ ...page.fields(), type: 'other' });
    await settle(() => said() === '2 open reports look like this one.');
    // None: one quiet line in its place, and nothing at the button.
    list.mockResolvedValue(answer());
    page.setFields({ ...page.fields(), type: 'fire' });
    await settle(() => !!dup()?.textContent?.includes('No open report of this kind'));
    expect(dup()!.querySelector('h3')).toBeNull();
    expect(dup()!.querySelectorAll('p')).toHaveLength(1);
    expect(said()).toBeUndefined();
    expect(add().getAttribute('aria-describedby')).toBeNull();
    // No barangay chosen: nothing to compare with yet.
    page.barangayId.set('');
    fixture.detectChanges();
    expect(dup()).toBeNull();
  });
  it('asks for the reference ID and its source when an identity link is chosen', async () => {
    const { el, page, fixture } = await render('intake');
    page.setFields({ ...page.fields(), relation: { kind: 'household', reported_id: '', source: '' } });
    fixture.detectChanges();
    const left = el.querySelector('details.intake .icol')!;
    expect(labels(left)).toEqual(expect.arrayContaining(['The number', 'Who gave it']));
  });
  it('stays locked while the last action is unconfirmed, and the disabled Submit says why in a few words', async () => {
    // An unconfirmed new staff intake holds the next one back (it could be a duplicate).
    const { el, page } = await render('intake', ['View', 'Edit'], { action: 'create', target: null });
    const card = el.querySelector('details.intake')!;
    expect(card.querySelector<HTMLFieldSetElement>('fieldset.intakeform')!.disabled).toBe(true);
    expect(card.querySelector('summary .pill')!.textContent).toBe('Locked · last action unconfirmed');
    expect(card.querySelector('.iwhy')!.textContent).toBe('Check your last action first');
    const submit = card.querySelector<HTMLButtonElement>('.ifoot button.primary')!;
    expect(el.querySelector('#' + submit.getAttribute('aria-describedby'))!.textContent).toBe(page.formLock('Edit'));
    // The recovery card is one row: its words, Reference for support, then the check.
    const rec = el.querySelector('section.recovery')!;
    expect(Array.from(rec.children).map((c) => c.className)).toEqual(['ricon', 'rtext', 'rref', 'ractions']);
  });
  it('QA flow 05: an unconfirmed action on another incident leaves the intake open and names its incident', async () => {
    const { el, page } = await render('intake', ['View', 'Edit'], { action: 'review', target: 'case', ref: 'IR-2026-0004' });
    expect(page.pendingHere()).toBeNull();
    expect(page.intakeLock()).toBeNull();
    expect(el.querySelector<HTMLFieldSetElement>('details.intake fieldset.intakeform')!.disabled).toBe(false);
    const rec = el.querySelector('section.recovery')!;
    expect(rec.textContent).toContain('Your closure review of IR-2026-0004, sent 1 Dec 2026, 5:23 PM, got no clear answer.');
    expect(rec.textContent).toContain('Actions on IR-2026-0004 wait until you check; other incidents stay open.');
  });
  it('says no Edit access when the person cannot submit', async () => {
    const { el } = await render('intake', ['View']);
    expect(el.querySelector('details.intake summary .pill')!.textContent).toBe('Locked · no Edit access');
    expect(el.querySelector('details.intake .iwhy')!.textContent).toBe('Needs Edit for Command & response');
  });
  it('shows Sent to you on the overview as one row with the note and Show handovers', async () => {
    const { el } = await render('command');
    const sent = el.querySelector('#inbox.sentrow')!;
    const row = sent.querySelector('.srow')!;
    expect(row.querySelector('h2')!.textContent).toBe('Sent to you');
    expect(row.querySelector('input')!.getAttribute('placeholder')).toBe('Note for your confirmation (Optional)');
    expect(row.querySelector('label')!.textContent).toContain('Note for your confirmation (Optional)');
    expect(row.querySelector('button')!.textContent!.trim()).toBe('Show handovers');
  });
});

describe('QA flow 05: an unconfirmed action locks only its own record, and old ones are checked on load', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
  const ref = (client_uuid: string, target: string | null, started_at: string, extra: object = {}) =>
    JSON.stringify({ action: 'review', target, client_uuid, started_at, ...extra });
  async function render(view: string, id: string | null, seed: (base: string) => void, lookup: (uuid: string) => Promise<unknown>) {
    const current = signal(person(['View', 'Edit', 'Respond', 'Close']));
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [],
        barangays: [],
        event_ids: null,
        server_time: '2026-12-10T00:00:00Z',
        media: {
          citizen: files,
          staff: files,
          video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
          originals: 'private',
          malware_scan: 'sample',
        },
      }),
      events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      legacy: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      overview: vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline')),
      get: vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline')),
      commandResult: vi.fn().mockImplementation(lookup),
    };
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: CommandApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap(id ? { id } : {})) } },
      ],
    });
    seed(commandPendingKey(TestBed.inject(API_CONFIG).baseUrl ?? 'local', 'staff', 'staff'));
    const toasts = TestBed.inject(Toasts);
    const success = vi.spyOn(toasts, 'success'),
      info = vi.spyOn(toasts, 'info');
    const fixture = TestBed.createComponent(LiveCommandPage);
    const page = fixture.componentInstance;
    await until(
      () => api.context.mock.calls.length > 0 && !page.busy(),
      () => fixture.detectChanges(),
    );
    return { fixture, page, api, success, info, el: fixture.nativeElement as HTMLElement };
  }

  it('clears old saved and never-saved actions on load, keeps a recent one and one it could not check', async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const { page, api, success, info, fixture } = await render(
      'queue',
      null,
      (base) => {
        // The 1 Dec closure review from the end-to-end test, kept under the single key older pages used.
        localStorage.setItem(base, ref('saved', 'case-a', '2026-12-01T09:23:31Z', { ref: 'IR-2026-0004' }));
        localStorage.setItem(base + '|case-b', ref('never', 'case-b', '2026-12-02T01:00:00Z', { ref: 'IR-2026-0005' }));
        localStorage.setItem(base + '|case-c', ref('unclear', 'case-c', '2026-12-03T01:00:00Z'));
        localStorage.setItem(base + '|case-d', ref('recent', 'case-d', recent));
      },
      (uuid) =>
        uuid === 'saved'
          ? Promise.resolve({ found: true })
          : uuid === 'never'
            ? Promise.resolve({ found: false })
            : Promise.reject(new ApiError(0, 'NETWORK', 'offline')),
    );
    await until(
      () => page.pendingAll().length === 2,
      () => fixture.detectChanges(),
    );
    expect(api.commandResult.mock.calls.map((c) => c[0]).sort()).toEqual(['never', 'saved', 'unclear']);
    expect(page.pendingAll().map((p) => p.client_uuid)).toEqual(['recent', 'unclear']);
    expect(success).toHaveBeenCalledWith('Your closure review of IR-2026-0004 was saved.');
    expect(info).toHaveBeenCalledWith(
      'Your closure review of IR-2026-0005, sent 2 Dec 2026, 9:00 AM, was not saved, so it was cleared. You can do it again.',
    );
    expect(localStorage.length).toBe(2);
  });
  it('locks the forms of its own incident only', async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const seed = (base: string) => localStorage.setItem(base + '|case-a', ref('kept', 'case-a', recent, { ref: 'IR-2026-0004' }));
    const here = await render('closure', 'case-a', seed, () => Promise.resolve({ found: false }));
    expect(here.page.pendingHere()?.client_uuid).toBe('kept');
    expect(here.page.formLock('Respond')).toContain('still unconfirmed');
    TestBed.resetTestingModule();
    localStorage.clear();
    const other = await render('closure', 'case-b', seed, () => Promise.resolve({ found: false }));
    expect(other.page.pendingHere()).toBeNull();
    expect(other.page.formLock('Respond')).not.toContain('unconfirmed');
    // The card still shows it, by its incident, with its check.
    const rec = other.el.querySelector('section.recovery')!;
    expect(rec.textContent).toContain('Actions on IR-2026-0004 wait until you check; other incidents stay open.');
    expect(Array.from(rec.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual(['Check whether it was saved']);
    // An action on another incident is sent, and only a second one on the same incident is held back.
    const send = vi.fn().mockResolvedValue({ incident: { id: 'case-b', version: 2 } });
    await other.page['command']('closure', 'case-b', 'other-reference', send, () => {});
    expect(send).toHaveBeenCalledTimes(1);
    const again = vi.fn();
    await other.page['command']('review', 'case-a', 'second', again, () => {});
    expect(again).not.toHaveBeenCalled();
    expect(other.page.pendingAll().map((p) => p.client_uuid)).toEqual(['kept']);
  });
});

describe('QA flow 05: a team out on another incident says so, and a shortfall names what is missing', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const team = (extra: Partial<CommandResourceBundle> = {}, reserved = 1): CommandResourceBundle =>
    ({
      resource: { id: 'alpha', name: 'Rescue team Alpha', reserved_quantity: reserved, quantity: 1 },
      readiness_current: false,
      reason: 'readiness_missing_or_expired',
      available_quantity: 0,
      ...extra,
    }) as CommandResourceBundle;
  it('names the other incident when the API lists it, and this incident when the team is already here', () => {
    const { page } = setup('dispatch');
    page.bundle.set({ incident: { id: 'case', version: 3 } } as CommandBundle);
    const out = { incident_id: 'other', reference: 'IR-2026-0010', unit_reserved: true, responder_person_ids: [] };
    expect(page.busyElsewhere(team({ reason: 'allocated_to_incident', allocated_to: [out] }))).toBe('On another incident: IR-2026-0010');
    expect(page.busyElsewhere(team({ allocated_to: [{ ...out, incident_id: 'case' }] }))).toBe('Already sent to this incident');
    expect(page.busyElsewhere(team({ allocated_to: [] }))).toBeNull();
    // Without allocated_to (older replies), a fully reserved team still reads as out, without a number.
    expect(page.busyElsewhere(team())).toBe('On another incident');
    // Not reserved: the readiness reason stays.
    expect(page.busyElsewhere(team({}, 0))).toBeNull();
  });
  it('Look check P2 (25 Dec 2026): where a team is, and what is left to do for it', () => {
    const { page } = setup('dispatch');
    const at = { incident_id: 'other', reference: 'IR-2026-0010', unit_reserved: true, responder_person_ids: [] };
    const says = (r: CommandResourceBundle) => [page.outOn(r), page.teamToDo(r)];
    expect(says(team({ readiness_current: true, reason: 'allocated_to_incident', allocated_to: [at] }))).toEqual([
      'Out on IR-2026-0010',
      'Check it when it is back',
    ]);
    // Only its people are out, with another team: its own check still counts once they are back.
    const crew = { ...at, unit_reserved: false, responder_person_ids: ['p1'] };
    expect(says(team({ readiness_current: true, reason: 'allocated_to_incident', allocated_to: [crew] }, 0))).toEqual([
      'Its people are out on IR-2026-0010',
      'Wait until its people are back',
    ]);
    // An older server gives no incident; a team that is free says nothing about one.
    expect(says(team())).toEqual(['Out on an incident', 'Check it when it is back']);
    expect(says(team({ readiness_current: true, reason: null, available_quantity: 1, allocated_to: [] }, 0))).toEqual(['', 'Nothing']);
  });
  it('names each capability, quantity and unit a dispatch is short of', () => {
    const { page } = setup('dispatch');
    page.bundle.set({
      incident: { id: 'case', version: 3, triage: { requirements: [{ capability: 'water_rescue', quantity: 4, unit: 'people' }] } },
    } as unknown as CommandBundle);
    page['handle'](new ApiError(409, 'CAPABILITY_SHORTFALL', 'short', { capability: 'water_rescue', unit: 'people' }));
    expect(page.error()).toBe(
      "The teams you chose don't cover what this incident needs. Not covered: water rescue (needs 4 people). Add a team, or change the needs.",
    );
    page['handle'](
      new ApiError(409, 'CAPABILITY_SHORTFALL', 'short', {
        capability: 'water_rescue',
        unit: 'people',
        shortfalls: [{ capability: 'water_rescue', unit: 'people', needed: 4, selected: 2, missing: 2 }],
      }),
    );
    expect(page.error()).toContain('Not covered: water rescue (needs 4 people, chosen 2).');
  });
});

describe('E2E 10 Dec 2026: evidence, refusals, units and feedback on Command & response', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const photo = {
    id: 'p1',
    mime: 'image/jpeg',
    size: 2048,
    sha256: 'x',
    available: true,
    original_name: 'flood.jpg',
    representation: 'original' as const,
  };
  const proof = { ...photo, id: 'r1', original_name: 'rescue.jpg' };
  const team = (capabilities: { capability: string; quantity: number; unit: string }[], extra: Record<string, unknown> = {}) =>
    ({
      resource: {
        id: 'alpha',
        name: 'Rescue team Alpha',
        version: 2,
        kind: 'team',
        office_id: 'o',
        quantity: 1,
        reserved_quantity: 0,
        lead_person_id: 'lead',
        member_person_ids: ['lead'],
        capabilities,
        readiness: null,
      },
      readiness_current: true,
      reason: null,
      available_quantity: 1,
      ...extra,
    }) as unknown as CommandResourceBundle;
  const validated = (unit = 'units') =>
    ({
      incident: {
        id: 'case',
        ref: 'IR-2026-0004',
        version: 3,
        phase: 'validated',
        triage: { requirements: [{ capability: 'rescue', quantity: 1, unit }] },
      },
    }) as unknown as CommandBundle;

  it('lists every photo and file on the incident for closure review, the proof first, and counts what was opened', () => {
    const { page } = setup('closure-review');
    page.bundle.set({
      incident: {
        id: 'case',
        version: 5,
        phase: 'closure_review',
        intake_source: 'citizen',
        intake: { evidence_ids: ['p1'] },
        response_evidence_ids: ['r1'],
        closure: { evidence_ids: [], exception: '' },
      },
      evidence: [photo, proof],
      evidence_digest: 'd',
    } as unknown as CommandBundle);
    expect(page.closureFiles().map((f) => [f.file.id, f.required, f.from])).toEqual([
      ['r1', true, 'Response proof'],
      ['p1', false, 'From the resident’s report'],
    ]);
    expect(page.closureChecked()).toEqual({ all: 0, proof: 0 });
    page.originalInspected({ id: 'p1', sha256: 'x' });
    expect(page.closureChecked()).toEqual({ all: 1, proof: 0 });
    expect(page.evidenceReady()).toBe(false);
    page.originalInspected({ id: 'r1', sha256: 'x' });
    expect(page.closureChecked()).toEqual({ all: 2, proof: 1 });
    expect(page.evidenceReady()).toBe(true);
    // The report's own photo is what the incident screen opens.
    expect(page.reportFiles().map((e) => e.id)).toEqual(['p1']);
    expect(page.filesWord(1)).toBe('1 photo or file');
    // An attached file is named, never shown by its ID.
    expect(page.fileLabel('p1')).toBe('flood.jpg (2 KB)');
    expect(page.fileLabel('unknown')).toBe('Attached file');
  });

  it('names everything an empty dispatch lacks at once, and sends nothing', () => {
    const { page } = setup('dispatch');
    page.bundle.set(validated());
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.dispatch();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Some details need fixing. Nothing was sent; your entries are kept. Choose teams: tick at least one team to send. ' +
        'Team lead: choose one from the teams you tick. ' +
        'Instructions: fill this in. I checked the team, how many are sent, the team lead and the instructions: tick this box.',
    );
  });

  it('says a need in units is not met by a team that counts in persons, in the singular, before and after sending', () => {
    const { page } = setup('dispatch');
    page.bundle.set(validated('units'));
    page.resources.set([team([{ capability: 'rescue', quantity: 4, unit: 'persons' }])]);
    page.selectedResources.set([{ resource_id: 'alpha', expected_version: 2, quantity: 1 }]);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.dispatch();
    expect(execute).not.toHaveBeenCalled();
    // DR-11: one ticked team's lead is that team's lead, so the lead is never named as missing.
    expect(page.error()).not.toContain('Team lead');
    expect(page.error()).toContain('Not covered: rescue (needs 1 unit, chosen 0).');
    expect(page.error()).toContain('This need counts rescue in units, but the teams you chose give it in persons');
    // The server's refusal says the same.
    page['handle'](
      new ApiError(409, 'CAPABILITY_SHORTFALL', 'short', {
        capability: 'rescue',
        unit: 'units',
        shortfalls: [{ capability: 'rescue', unit: 'units', needed: 1, selected: 0, missing: 1 }],
      }),
    );
    expect(page.error()).toContain('Not covered: rescue (needs 1 unit, chosen 0).');
    expect(page.error()).toContain('give it in persons; only the same unit counts');
    expect(unitCount(1, 'units')).toBe('1 unit');
    expect(unitCount(1, 'persons')).toBe('1 person');
    expect(unitCount(4, 'persons')).toBe('4 persons');
    // Filled in and covered: it is sent.
    page.resources.set([team([{ capability: 'rescue', quantity: 1, unit: 'units' }])]);
    page.dispatchLead.set('lead');
    page.dispatchInstructions.set('Synthetic: go to the sample chapel.');
    page.suitability.set(true);
    page.dispatch();
    expect(execute).toHaveBeenCalledWith('dispatch', 'Dispatch', expect.objectContaining({ lead_person_id: 'lead' }), expect.any(Function));
  });

  it('names every field of a refused dispatch, the team list included', () => {
    const { page } = setup('dispatch');
    page['handle'](
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
        { path: '/resources', message: 'Too small: expected array to have >=1 items' },
        { path: '/lead_person_id', message: 'Too small: expected string to have >=1 characters' },
        { path: '/instructions', message: 'Required' },
      ]),
    );
    expect(page.error()).toBe(
      'Some details need fixing. Choose teams: add at least 1. Team lead: fill this in. Instructions: fill this in.',
    );
  });

  it('labels the next step for the triage decision: a not actionable report goes on to closure', () => {
    const { page, current, fixture } = setup('incident');
    current.set(person(['View', 'Verify', 'Respond']));
    fixture.detectChanges();
    expect(page.caseNext('received', 'not_actionable')).toBe('closure');
    expect(page.nextLabel('closure', 'not_actionable')).toBe('Propose closure');
    expect(page.caseNext('received', null)).toBe('validate');
    expect(page.nextLabel('validate', null)).toBe('Validate report');
    current.set(person(['View', 'Verify']));
    fixture.detectChanges();
    expect(page.caseNext('received', 'not_actionable')).toBe('validate');
    expect(page.nextLabel('validate', 'not_actionable')).toBe('Change the decision');
  });

  it('confirms a saved action in its own card with what comes next', () => {
    const i = (phase: string, decision?: string) => ({ ref: 'IR-2026-0004', phase, triage: decision ? { decision } : null }) as never;
    expect(savedText('closure', i('closure_review'), 'responding')).toBe(
      'Closure of IR-2026-0004 proposed. Someone else approves it next: press View at “Approve the closure” to see who.',
    );
    expect(savedText('verify', i('validated', 'validate'), 'validated')).toBe('Validation of IR-2026-0004 saved.');
    expect(savedText('verify', i('received', 'not_actionable'), 'received')).toBe(
      'Incident report IR-2026-0004 saved as not actionable. Closure can be proposed next.',
    );
    expect(savedText('review', i('closed'), 'closure_review')).toBe('Closure approved. Incident report IR-2026-0004 is closed.');
    // E2E (11 Dec 2026): a dispatch and a posted update say what was done.
    expect(savedText('dispatch', i('dispatched', 'validate'), 'validated')).toBe(
      'Incident report IR-2026-0004 dispatched. The portal doesn’t message the team: call or radio the team lead now. Post its updates under “Team on the way and on site”.',
    );
    expect(savedText('response', i('responding'), 'dispatched')).toBe('Update for IR-2026-0004 posted. It moved to Responding.');
    expect(savedText('response', i('responding'), 'responding')).toBe('Update for IR-2026-0004 posted.');
    // CMD-6 (25 Dec 2026): the note names the kind of update that was posted.
    const posted = (action: string) => ({ ref: 'IR-2026-0004', phase: 'responding', triage: null, last_response: { action } }) as never;
    expect(savedText('response', posted('en_route'), 'dispatched')).toBe('“En route” posted for IR-2026-0004. It moved to Responding.');
    expect(savedText('response', posted('arrived'), 'responding')).toBe('“Arrived” posted for IR-2026-0004.');
    expect(savedText('response', posted('update'), 'responding')).toBe('Update for IR-2026-0004 posted.');
    // CMD-4: a call for more help also asks for a phone call.
    expect(savedText('response', posted('escalation'), 'responding')).toBe(
      '“Escalate” posted for IR-2026-0004. It is at the top of the incident queue now. Call the command desk too.',
    );
    // After a proposal the closure form no longer says closure "can be proposed once…".
    const { page } = setup('closure');
    page.bundle.set({
      incident: { id: 'case', version: 4, phase: 'closure_review', closure: { proposed_at: '2026-12-10T07:42:00Z' } },
    } as unknown as CommandBundle);
    expect(page.closureWait()).toContain('Closure was proposed');
    expect(page.closureWait()).toContain('Someone else approves it: press View at “Approve the closure” to see who.');
  });

  it('starts the closure decision on no choice, and refuses to send without one', () => {
    const { page } = setup('closure-review');
    expect(page.reviewDecision()).toBe('');
    page.bundle.set({
      incident: { id: 'case', version: 5, phase: 'closure_review', closure: { exception: 'x', evidence_ids: [] } },
    } as unknown as CommandBundle);
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.review();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toContain('Decision: choose Approve and close, or Send it back.');
  });

  it('refuses to send a closure decision without a reason (live Flow 2, 14 Dec 2026)', () => {
    const { page } = setup('closure-review');
    page.bundle.set({
      incident: { id: 'case', version: 5, phase: 'closure_review', closure: { exception: 'x', evidence_ids: [] } },
      evidence: [],
      evidence_digest: 'digest',
    } as unknown as CommandBundle);
    page.reviewDecision.set('approve');
    page.reviewAttested.set(true);
    page.reviewReason.set('   ');
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.review();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toContain('Nothing was sent');
    expect(page.error()).toContain('Reason: fill this in.');
    page.reviewReason.set('Sample: photo and summary match. Family is safe.');
    page.review();
    expect(execute).toHaveBeenCalledWith(
      'review',
      'Close',
      expect.objectContaining({ decision: 'approve', reason: 'Sample: photo and summary match. Family is safe.' }),
      expect.any(Function),
    );
  });

  it('words readiness truthfully after a team comes back, and resource history in plain words', () => {
    const { page } = setup('resources');
    const back = team([], { readiness_current: false, reason: 'readiness_missing_or_expired' });
    expect(page.readinessWord(back)).toBe('Check readiness again before the next dispatch.');
    const old = team([], { readiness_current: false, reason: 'readiness_missing_or_expired' });
    (old.resource as { readiness: unknown }).readiness = { expires_at: '2026-01-01T00:00:00Z' };
    expect(page.readinessWord(old)).toContain('The readiness check expired');
    const h = (action: string, extra: Record<string, unknown> = {}) => ({ action, ...extra }) as never;
    expect(page.resourceHistoryWord(h('allocated:d162ebb3-0000-4000-8000-000000000000'))).toBe('Sent to an incident');
    expect(page.resourceHistoryWord(h('allocated:x', { incident_ref: 'IR-2026-0004' }))).toBe('Sent to incident IR-2026-0004');
    expect(page.resourceHistoryWord(h('released:x'))).toBe('Back from an incident · readiness to be checked again');
    expect(page.resourceHistoryWord(h('check'))).toBe('Readiness checked');
    expect(page.size(52428800)).toBe('50 MB');
    // E2E (11 Dec 2026): every allowed type in words, the video too ("video/mp4" was shown as it is).
    expect(page.typesText(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'application/pdf'])).toBe(
      'JPEG photo, PNG photo, WebP photo, MP4 video, PDF',
    );
    expect(page.plural(1, 'office', 'offices')).toBe('1 office');
    expect(page.plural(3, 'barangay', 'barangays')).toBe('3 barangays');
    expect(virusScanText('skipped')).toBe('Not scanned for viruses: no virus scanner is set up on this server.');
    expect(virusScanText('clean')).toBe('Scanned for viruses: none found.');
    expect(virusScanText('pending')).toBe('The virus scan has not finished yet.');
  });

  it('keeps the dispatch draft while a team is checked, and gives it back on Dispatch', () => {
    const first = setup('dispatch');
    first.page.bundle.set(validated('persons'));
    first.page.selectedResources.set([{ resource_id: 'alpha', expected_version: 2, quantity: 1 }]);
    first.page.dispatchLead.set('lead');
    first.page.dispatchInstructions.set('Synthetic: bring the rope.');
    first.page.destination.set('Sample chapel');
    first.page.keepDispatchDraft();
    const drafts = TestBed.inject(DispatchDrafts);
    expect(drafts.peek('someone-else', 'case')).toBeNull();
    const second = TestBed.createComponent(LiveCommandPage);
    second.detectChanges();
    const again = second.componentInstance;
    again['restoreDispatchDraft']('case');
    expect(again.dispatchInstructions()).toBe('Synthetic: bring the rope.');
    expect(again.destination()).toBe('Sample chapel');
    // The team was checked meanwhile, so its version moved on; it is chosen again at its current version.
    again.resources.set([
      team([{ capability: 'rescue', quantity: 2, unit: 'persons' }], { resource: { ...team([]).resource, version: 3 } }),
    ]);
    again['applyKeptSelection']();
    expect(again.selectedResources()).toEqual([{ resource_id: 'alpha', expected_version: 3, quantity: 1 }]);
    expect(again.dispatchLead()).toBe('lead');
    expect(drafts.peek('staff', 'case')).toBeNull();
  });

  it('says a person lookup is under way, then the name, beside the field', async () => {
    const { page, api } = setup('resource-edit');
    const answer = deferred<{ person_id: string; name: string }>();
    Object.assign(api, {
      person: vi
        .fn()
        .mockReturnValueOnce(answer.promise)
        .mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x')),
    });
    const pending = page.resolvePerson('lead', 'o');
    expect(page.personLookup('lead', 'o')).toEqual({ state: 'busy', text: 'Looking up lead…' });
    answer.resolve({ person_id: 'lead', name: 'MDRRMO Staff 2' });
    await pending;
    expect(page.personLookup('lead', 'o')).toEqual({ state: 'found', text: 'MDRRMO Staff 2' });
    await page.resolvePerson('nobody', 'o');
    expect(page.personLookup('nobody', 'o').state).toBe('missing');
    expect(page.error()).toBe('');
  });

  it('says a saved team is saved, on the page', async () => {
    const { page, api, current, fixture } = setup('resource-edit');
    current.set(person(['View', 'Edit']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    // Test matrix E1.1 (24 Dec 2026): a new team is sent only with every box filled (what it can do, barangays, about it).
    page.resourceFields.update((r) => ({
      ...r,
      name: 'Rescue team Alpha',
      office_id: 'o',
      lead_person_id: 'lead',
      member_person_ids: ['lead'],
      barangay_ids: ['b'],
      capabilities: [{ capability: 'rescue', quantity: 2, unit: 'persons' }],
      notes: 'Sample water rescue team.',
    }));
    page.people.set({ 'o|lead': 'MDRRMO Staff 2' });
    const saved = {
      ...team([]).resource,
      barangay_ids: [],
      notes: '',
      created_at: '2026-12-10T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
      readiness_fingerprint: null,
    };
    Object.assign(api, {
      createResource: vi.fn().mockResolvedValue(saved),
      getResource: vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline')),
      resourceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await page.saveResource();
    expect(page.saved()).toEqual({ view: 'resource-edit', text: 'Rescue team Alpha added. Check its readiness before it can be sent.' });
    // Test matrix E1.10 (24 Dec 2026): the new resource then opens on its own page, where the same note shows.
    expect(navigate).toHaveBeenCalledWith(['/sakuna/command-and-response', 'resource-edit', saved.id], { replaceUrl: true });
  });

  it('E2E (11 Dec 2026): an uploaded closure photo goes in the proposal, and a report no team was sent to still needs the reason', async () => {
    const { page, api, current, fixture } = setup('closure');
    current.set(person(['View', 'Respond']));
    fixture.detectChanges();
    await fixture.whenStable();
    page.busy.set(false);
    const bytes = new TextEncoder().encode('SYNTHETIC CLOSURE PHOTO');
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    page.context.set({
      person_id: 'staff',
      offices: [],
      barangays: [],
      event_ids: null,
      server_time: '2026-12-11T00:00:00Z',
      media: { staff: { count: 5, per_file_bytes: 1024, total_bytes: 4096, mimes: ['image/jpeg'] } },
    } as never);
    page.bundle.set({
      incident: { id: 'case', version: 3, phase: 'received', triage: { decision: 'not_actionable' }, response_evidence_ids: [] },
      evidence: [],
    } as unknown as CommandBundle);
    Object.assign(api, {
      upload: vi.fn().mockResolvedValue({
        id: 'up1',
        mime: 'image/jpeg',
        size: bytes.length,
        sha256,
        original_name: 'proof.jpg',
        scan_status: 'skipped',
        attached: false,
      }),
    });
    await page.chooseFiles({ target: { files: [new File([bytes], 'proof.jpg', { type: 'image/jpeg' })] } } as unknown as Event, 'closure');
    expect(page.closure().evidence_ids).toEqual(['up1']);
    expect(page.uploadLine(page.uploads()[0])).toBe(
      'proof.jpg · Closure · Uploaded. Not scanned for viruses: no virus scanner is set up on this server.',
    );
    // E2E round 7: nothing is left uploading or refused, so the uploads card is gone; the file's line on the form says it
    // is not sent yet.
    expect(page.uploadsLeft()).toEqual([]);
    expect(page.unsentNote('closure', 'up1')).toBe(
      'Not sent yet: attached when you save or send this step. Not scanned for viruses: no virus scanner is set up on this server.',
    );
    // No team was sent, so the photo does not replace the reason: the send button says so, and nothing is sent without it.
    expect(page.exceptionNeed()).toBe('No team was sent, so say why there is no proof of a response.');
    expect(page.closureEligible()).toBe(false);
    expect(page.closureWait()).toBe(
      'Fill in “Why some proof is missing” first. No team was sent, so say why there is no proof of a response.',
    );
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.proposeClosure();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Some details need fixing. Nothing was sent; your entries are kept. What was done: say what the team did. People helped: enter how many, or 0 if none. Why some proof is missing: No team was sent, so say why there is no proof of a response.',
    );
    page.setClosure('summary', 'Sample: checked; nothing to act on.');
    page.setClosure('people', 0);
    page.setClosure('exception', 'Synthetic: nothing a response team could act on.');
    expect(page.closureEligible()).toBe(true);
    page.proposeClosure();
    expect(execute.mock.calls[0][2]).toMatchObject({
      closure: { evidence_ids: ['up1'], exception: 'Synthetic: nothing a response team could act on.' },
    });
    // After a response, a closure file is enough; with no file anywhere the reason is needed again.
    page.bundle.set({
      incident: { id: 'case', version: 4, phase: 'responding', response_evidence_ids: [] },
      evidence: [],
    } as unknown as CommandBundle);
    expect(page.exceptionNeed()).toBe('');
    page.removeEvidence('closure', 'up1');
    expect(page.exceptionNeed()).toBe('There are no photos or files from the response or for this closure, so say why there is no proof.');
  });
});
describe('Bug seen in passing (24 Dec 2026): People helped is checked before a closure is sent', () => {
  it('names the missing count, marks the box, and sends once a number (0 included) is entered', () => {
    const { page } = setup();
    page.bundle.set({
      incident: { id: 'case', version: 3, phase: 'responding', evacuees_transported: false, response_evidence_ids: ['r1'] },
    } as unknown as CommandBundle);
    page.setClosure('summary', 'Sample: family moved to higher ground.');
    const execute = vi.spyOn(page, 'executeCase').mockResolvedValue();
    page.proposeClosure();
    expect(execute).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Some details need fixing. Nothing was sent; your entries are kept. People helped: enter how many, or 0 if none.',
    );
    expect(page.closureTried()).toBe(true);
    expect(page.closurePeopleOk()).toBe(false);
    page.setClosure('people', 1.5);
    expect(page.closurePeopleOk()).toBe(false);
    page.setClosure('people', 0);
    expect(page.closurePeopleOk()).toBe(true);
    page.proposeClosure();
    expect(execute.mock.calls[0][2]).toMatchObject({ closure: { people: 0 } });
  });
});
describe('Sakuna review (23 Dec 2026): a step the incident passed reads as done', () => {
  it('Validate, Dispatch and Response say what was done instead of a blank form', () => {
    for (const view of ['validate', 'dispatch', 'response'] as const) {
      const { page } = setup(view);
      page.bundle.set({ incident: { id: 'case', version: 2, phase: 'received', triage: null } } as unknown as CommandBundle);
      expect(page.stepDone()).toBeNull();
      page.bundle.set({
        incident: {
          id: 'case',
          version: 9,
          phase: 'closed',
          triage: { decision: 'validate', severity: 'high', notes: '', recorded_at: '2026-12-17T01:53:00Z' },
          last_response: null,
        },
      } as unknown as CommandBundle);
      expect(page.stepDone()).toBe(view);
      TestBed.resetTestingModule();
    }
  });
  it('Validate is done once the report left Received; Dispatch reads as done while the team responds, until Send another team', () => {
    const v = setup('validate');
    v.page.bundle.set({ incident: { id: 'case', version: 3, phase: 'responding', triage: null } } as unknown as CommandBundle);
    expect(v.page.stepDone()).toBe('validate');
    TestBed.resetTestingModule();
    const d = setup('dispatch');
    d.page.bundle.set({ incident: { id: 'case', version: 3, phase: 'responding', triage: null } } as unknown as CommandBundle);
    expect(d.page.stepDone()).toBe('dispatch');
    d.page.moreTeams.set(true);
    expect(d.page.stepDone()).toBeNull();
  });
});
describe('Test matrix A (23 Dec 2026): forms name what is missing; a sent-back closure says why', () => {
  afterEach(() => vi.restoreAllMocks());
  it('Add the report with empty boxes names each one and sends nothing', async () => {
    const { page, current, api } = setup();
    current.set(person(['View', 'Edit']));
    page.busy.set(false);
    const create = vi.fn();
    Object.assign(api, { create });
    await page.create();
    expect(create).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Fill in the boxes in red: Office handling it, Barangay, Short title, What they said, Who reported it, Place or landmark.',
    );
    expect([...page.intakeBad()]).toEqual(['office', 'barangay', 'title', 'description', 'reporter', 'place']);
    page.newIntake();
    expect(page.intakeBad().size).toBe(0);
  });
  it('the duplicate box takes the report number and sends that report’s id', async () => {
    const { page } = setup('validate');
    page.bundle.set({ incident: { id: 'case-11', version: 2, phase: 'received' } } as unknown as CommandBundle);
    const list = vi
      .spyOn(page['registerApi'], 'list')
      .mockResolvedValue({ items: [{ kind: 'command', id: 'case-10', ref: 'IR-2026-0010' }] } as never);
    const execute = vi.spyOn(page as unknown as { executeCase: () => Promise<void> }, 'executeCase').mockResolvedValue();
    page.setTriage('decision', 'duplicate');
    page.setTriage('source', 'Sample: barangay tanod');
    page.setTriage('notes', 'Sample: same flood as the earlier report.');
    page.setTriage('duplicates_checked', true);
    page.setDupRef('ir-2026-0010');
    await page.verify();
    expect(list).toHaveBeenCalledWith({ q: 'ir-2026-0010', from: '2025-12-31' }, null, 10);
    expect((execute.mock.calls[0] as unknown[])[2]).toMatchObject({ triage: { duplicate_of: 'case-10' } });
    list.mockResolvedValue({ items: [] } as never);
    page.setDupRef('IR-2026-0999');
    await page.verify();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(page.error()).toContain('no report numbered IR-2026-0999 was found');
  });
  it('FI-40: a report offered as possibly the same is marked a duplicate, with its number, in one press', () => {
    const { page } = setup('validate');
    page.bundle.set({
      incident: {
        id: 'case-11',
        version: 2,
        phase: 'received',
        barangay_id: 'b-tawad',
        created_at: '2026-12-24T02:00:00.000Z',
        assessment: { type: 'fire' },
      },
    } as unknown as CommandBundle);
    expect(page.dupSubject()).toEqual({ id: 'case-11', barangay_id: 'b-tawad', type: 'fire', created_at: '2026-12-24T02:00:00.000Z' });
    page.markDuplicate('IR-2026-0010');
    expect(page.triage()).toMatchObject({ decision: 'duplicate', duplicate_of: 'IR-2026-0010', duplicates_checked: true });
    expect(page.dupRef()).toBe('IR-2026-0010');
  });
  /** The closure step of an incident whose closure was sent back; `arrives()` is its history coming in. */
  function sentBackCase(incident: object = {}, answers: object = {}) {
    const { page, api } = setup('closure');
    const triage = { decision: 'validate' };
    page.bundle.set({
      incident: { id: 'case', version: 7, phase: 'responding', closure: null, triage, ...incident },
      evidence: [],
    } as unknown as CommandBundle);
    page.closure.set(page['closureOf'](page.bundle()!));
    const prev = {
      outcome: 'resolved',
      summary: 'Sample: moved the family to the center.',
      people: 4,
      evidence_ids: ['gone'],
      exception: '',
      handoff_required: false,
      no_handoff_reason: 'Sample: no other office',
      followup_owner_person_id: null,
      followup: '',
      ...answers,
    };
    const items = [
      {
        id: 'h1',
        action: 'closure',
        source: 'closure',
        recorded_at: '2026-12-23T01:00:00Z',
        occurred_at: '2026-12-23T01:00:00Z',
        snapshot: { phase: 'closure_review', closure: prev, triage },
      },
      {
        id: 'h2',
        action: 'review',
        source: 'Sample: add where the family will stay.',
        recorded_at: '2026-12-23T02:00:00Z',
        occurred_at: '2026-12-23T02:00:00Z',
        snapshot: { phase: 'responding', closure: null, triage },
      },
    ];
    Object.assign(api, { history: vi.fn().mockResolvedValue({ items, next_cursor: null }) });
    return { page, arrives: () => page.loadHistory() };
  }
  it('25 Dec 2026: a page that clears itself while staff names are being read does not stay on "Loading staff…"', () => {
    const { page, api } = setup('response');
    Object.assign(api, { responders: vi.fn(() => new Promise(() => {})) });
    void page.loadReceivers('o1');
    expect(page.receiversLoading()).toBe(true);
    page['clear']();
    expect(page.receiversLoading()).toBe(false);
  });
  it('after a send-back the closure step gives the reason and starts from the earlier answers', async () => {
    const { page, arrives } = sentBackCase();
    await arrives();
    expect(page.sentBack()?.reason).toBe('Sample: add where the family will stay.');
    expect(page.closure()).toMatchObject({ summary: 'Sample: moved the family to the center.', people: 4, evidence_ids: [] });
  });
  it('25 Dec 2026: what was typed before the earlier answers arrive stays, and only the other boxes take them', async () => {
    const { page, arrives } = sentBackCase();
    page.setClosure('people', 6);
    await arrives();
    expect(page.closure()).toMatchObject({ people: 6, summary: 'Sample: moved the family to the center.' });
    // A box emptied afterwards stays empty when the history is read again.
    page.setClosure('summary', '');
    await arrives();
    expect(page.closure()).toMatchObject({ people: 6, summary: '' });
  });
  it('25 Dec 2026: "What was done" typed first keeps its words, and the other boxes still take the earlier answers', async () => {
    const { page, arrives } = sentBackCase();
    page.setClosure('summary', 'Sample: the family stays at the barangay hall.');
    await arrives();
    expect(page.closure()).toMatchObject({
      summary: 'Sample: the family stays at the barangay hall.',
      people: 4,
      no_handoff_reason: 'Sample: no other office',
    });
  });
  it('25 Dec 2026: an answer pressed before the earlier ones arrive stays, also when it is the one the form opened on', async () => {
    const { page, arrives } = sentBackCase({}, { outcome: 'referred', handoff_required: true, no_handoff_reason: '' });
    page.setClosure('outcome', 'unable_to_complete');
    page.setClosure('outcome', 'resolved');
    page.answerHandoff(false);
    await arrives();
    expect(page.closure()).toMatchObject({ outcome: 'resolved', handoff_required: false, people: 4 });
    // "No" keeps the reason it came with, so nothing turns red on sending.
    expect(page.whyNotMissing()).toBe(false);
  });
  it('25 Dec 2026: handed over after the send-back, the closure stays on "Yes", which the server asks for', async () => {
    const { page, arrives } = sentBackCase({ receiving_status: 'acknowledged' });
    await arrives();
    expect(page.closure()).toMatchObject({ handoff_required: true, people: 4 });
  });
});

describe('Edge case N10 (25 Dec 2026): a link to a report or a team that is not there', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());
  async function render(view: string, error: ApiError) {
    const current = signal(person(['View', 'Edit', 'Respond']));
    const read = vi.fn().mockRejectedValue(error);
    const api = {
      context: vi.fn().mockResolvedValue({ person_id: 'staff', offices: [], barangays: [], event_ids: null, server_time: '' }),
      events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      get: read,
      getResource: read,
    };
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: CommandApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap({ id: 'abc' })) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCommandPage);
    await until(
      () => read.mock.calls.length > 0 && !fixture.componentInstance.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }
  it('an id the server can’t read says the report isn’t here, with the way back and no "enter a valid ID"', async () => {
    const { el, page } = await render(
      'validate',
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid uuid' }]),
    );
    expect(page.missing()).toBe(true);
    expect(page.error()).toBe('');
    expect(el.querySelector('app-not-here')!.textContent).toContain('That report is not here');
    expect(el.querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/incident-reports');
    expect(el.querySelectorAll('h1').length).toBe(1);
  });
  it('a team that is gone leads back to the teams', async () => {
    const { el } = await render('resource-edit', new ApiError(404, 'NOT_FOUND', 'Not found'));
    expect(el.querySelector('app-not-here')!.textContent).toContain('That response team or asset is not here');
    expect(el.querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/command-and-response/resources');
  });
  it('a team that could not be read shows no empty form, only what happened and Try again (30 Dec 2026)', async () => {
    const { page, el } = await render('resource-edit', new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    expect(page.missing()).toBe(false);
    expect(el.textContent).toContain('This team or asset couldn’t be read just now');
    expect(el.querySelector('.teampage')).toBeNull();
    expect(el.textContent).not.toContain('No members yet.');
    expect([...el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Try again').length).toBe(1);
  });
  it('a report of a disaster this person isn’t assigned to says whom to ask, without a "Try again" that can’t work', async () => {
    const { page, el } = await render('incident', new ApiError(403, 'COMMAND_EVENT_OUT_OF_SCOPE', 'no'));
    expect(page.missing()).toBe(false);
    expect(el.textContent).toContain(
      'This incident is part of a disaster you are not assigned to. Ask the Super Admin to assign you to it.',
    );
    expect(el.textContent).not.toContain('This page could not be loaded');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent!.trim() === 'Try again')).toBe(false);
  });
  it('a lost connection keeps the page and says so', async () => {
    const { page } = await render('incident', new ApiError(0, 'NETWORK', 'offline'));
    expect(page.missing()).toBe(false);
    expect(page.notMine()).toBe(false);
    expect(page.error()).not.toBe('');
  });
});
