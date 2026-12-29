import { inZone } from '../../../testing/in-zone';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { BehaviorSubject, of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { Toasts } from '../../core/toast';
import { CentreReadinessApi, RBasis, RCounter, RDecision, RMaterial, ROutcome, RView } from '../../core/centre-readiness-api';
import {
  LiveCentreReadiness,
  localReadinessDate,
  readinessNumber,
  readinessExecutionCopy,
  readinessPresent,
  readinessDecisionLine,
  readinessDoneCopy,
  openingPlanFor,
  openingPlanProblem,
  readinessSubmitBlockers,
} from './centre-readiness';

const id = '11111111-1111-4111-8111-111111111111',
  room = '22222222-2222-4222-8222-222222222222',
  stamp = '2026-10-17T12:00:00.000Z';
const person = (): Person => ({
  id: 'manager-person',
  name: 'Generated manager',
  role: 'Manager',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['centre-readiness'],
      items: {
        'Centre readiness': [
          'View',
          'View readiness private',
          'Prepare centre readiness',
          'Submit centre readiness',
          'Approve centre readiness',
          'View readiness history',
        ],
      },
    },
  },
});
function basis(): RBasis {
  return {
    centre_id: id,
    configuration_id: 'configuration',
    profile_revision: 1,
    configuration_version: 1,
    inventory_revision: 1,
    dependency_revision: 1,
    policy_revision: 1,
    source_hash: 'source-hash',
    membership_hash: 'members',
    needs_hash: 'needs',
    population_hash: 'population',
    basis_hash: 'basis-one',
    counter_version: 0,
    opening_generation: 0,
    rooms: [{ room_id: room, zone_id: 'zone', name: 'Generated room' }],
    evidence: [
      {
        id: 'evidence-one',
        version: 2,
        kind: 'assessment',
        room_id: null,
        subject: 'Generated assessment',
        status: 'Ready',
        source: 'Generated source',
        source_revision: 'r1',
        effective: stamp,
        expires: null,
        withdrawn: false,
        bindings: { profile_revision: 1, inventory_revision: 1, policy_revision: 1 },
        authorization: 'unverified',
        current: true,
        reasons: [],
      },
    ],
    present: [],
    reservations: [],
    scope_centre_ids: [id],
    scope_barangay_ids: [],
    counts: { present: 0, present_families: 0, reserved: 0, reserved_families: 0, rooms: [] },
    checked_at: stamp,
  };
}
function view(): RView {
  return {
    contract: 'S05-READINESS-1',
    centre: { id, name: 'Generated center', profile_revision: 1, configuration_id: 'configuration' },
    actor: { user_id: 'auth-user', person_id: 'manager-person', viewing_as: false },
    assignment: null,
    capabilities: { prepare: true, submit: true, approve: false, view_private: true, view_history: true, assign: false },
    basis: basis(),
    declaration: null,
    counter: null,
    applicability: { available: false, reasons: ['Not approved'], source_authority: 'unavailable', physical_execution: 'unavailable' },
    server_time: stamp,
  };
}
function material(): RMaterial {
  return {
    source: 'Private generated source',
    source_revision: 'r1',
    evidence: [{ id: 'evidence-one', version: 2 }],
    effective: stamp,
    expires: null,
    centre_limit: 0,
    ready: 'yes',
    rooms: [{ room_id: room, limit: 0, ready: 'yes', accessible: 'yes', medical: 'no', assisted: 'yes' }],
    opening: {
      intent: 'establish',
      source: 'Private opening source',
      remaining_present: 0,
      remaining_reserved: 0,
      basis_reviewed: true,
      non_overlap: true,
    },
  };
}
function saved(m = material()): RView {
  const d = view();
  d.declaration = {
    id: 'declaration',
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    centre_id: id,
    material_version: 1,
    material: m,
    material_basis: basis(),
    state: 'draft',
    submission: null,
    decision: null,
  };
  return d;
}
/** Sent for approval by this account and staff person, looked at by someone the server lets approve. */
function submitted(user: string, sender: string): RView {
  const d = saved();
  d.capabilities.approve = true;
  d.declaration!.state = 'submitted';
  d.declaration!.submission = {
    id: 'submission',
    material_version: 1,
    material_hash: 'material-hash',
    basis_hash: 'basis-one',
    preparer_user_id: user,
    preparer_person_id: sender,
    assignment_id: 'assignment',
    assignment_version: 1,
    recorded_at: stamp,
  };
  return d;
}
function outcome(uuid: string, kind: 'material' | 'submit' | 'decision', current: RView): ROutcome {
  return {
    original: {
      namespace: 'S05-READINESS-1',
      client_uuid: uuid,
      kind,
      centre_id: id,
      declaration_id: 'declaration',
      declaration_version: current.declaration?.version ?? 0,
      material_version: 1,
      assignment_target: null,
      assignment_version: 0,
      decision_id: null,
      opening_generation: 0,
      counter_version: 0,
      actor_user_id: 'auth-user',
      acting_person_id: 'manager-person',
      recorded_at: stamp,
    },
    current,
  };
}
/** A view whose center already has an opening count on record, matching the people placed there unless told otherwise. */
function opened(d: RView, matches = true): RView {
  const counter: RCounter = {
    id: 'counter',
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    centre_id: id,
    generation: 1,
    population_hash: matches ? 'population' : 'population-before',
    counts: structuredClone(d.basis!.counts),
  };
  if (!matches) counter.counts.present = 3;
  d.counter = counter;
  d.basis!.opening_generation = 1;
  if (d.declaration?.material_basis) d.declaration.material_basis.opening_generation = 1;
  return d;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('normal center readiness boundaries', () => {
  let fixture: ComponentFixture<LiveCentreReadiness>, page: LiveCentreReadiness;
  let current: ReturnType<typeof signal<Person>>,
    signedIn: ReturnType<typeof signal<Person | null>>,
    viewingAs: ReturnType<typeof signal<string | null>>;
  let api: {
    centres: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    history: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    submit: ReturnType<typeof vi.fn>;
    decide: ReturnType<typeof vi.fn>;
    receipt: ReturnType<typeof vi.fn>;
  };
  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  async function mount() {
    fixture = TestBed.createComponent(LiveCentreReadiness);
    page = fixture.componentInstance;
    await settle();
  }
  function complete() {
    page.update('source', 'Private generated source');
    page.update('source_revision', 'r1');
    page.update('evidence', ['evidence-one']);
    page.update('effective', '2026-10-17T12:00');
    page.update('centre_limit', '0');
    page.update('ready', 'yes');
    page.update('opening_source', 'Private opening source');
    page.update('remaining_present', '0');
    page.update('remaining_reserved', '0');
    page.update('basis_reviewed', true);
    page.update('non_overlap', true);
    page.room(room, 'limit', '0');
    page.room(room, 'ready', 'yes');
    page.room(room, 'accessible', 'yes');
    page.room(room, 'medical', 'no');
    page.room(room, 'assisted', 'yes');
  }
  beforeEach(() => {
    sessionStorage.clear();
    current = signal(person());
    signedIn = signal<Person | null>(person());
    viewingAs = signal<string | null>(null);
    api = {
      centres: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      get: vi.fn().mockResolvedValue(view()),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      save: vi.fn(),
      submit: vi.fn(),
      decide: vi.fn(),
      receipt: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveCentreReadiness],
      providers: [
        { provide: AccessService, useValue: { current, signedIn, viewingAs } },
        { provide: CentreReadinessApi, useValue: api },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id })) } },
      ],
    });
    TestBed.overrideComponent(LiveCentreReadiness, { set: { template: '' } });
  });
  afterEach(() => {
    fixture?.destroy();
    sessionStorage.clear();
  });
  describe('28 Dec 2026: a newer version while check-in is open', () => {
    /** A draft at a center that takes people in; a family came in since it was saved, so who is inside differs. */
    const open = (over: Partial<RView> = {}): RView => {
      const d = saved();
      d.applicability = { ...d.applicability, available: true, reasons: [] };
      d.basis!.basis_hash = 'basis-two';
      return { ...d, ...over };
    };
    const inForce = { approved_at: stamp, expires: null, centre_limit: 80, rooms: [] };
    async function on(d: RView) {
      api.get.mockResolvedValue(d);
      await mount();
      await vi.waitFor(() => expect(page.detail()).not.toBeNull());
      page.reviewed.set({ material: structuredClone(d.declaration!.material!), basis: 'x', version: 1, materialVersion: 1 });
    }
    it('a newer server: check-in goes on meanwhile, and a family that came in doesn’t ask for the draft again', async () => {
      const d = open({ in_force: inForce });
      await on(d);
      expect(page.newerNote()).toContain('Check-in goes on with what was approved');
      expect(page.submitBlock(d)).toBe('');
      // A changed profile or setup does.
      d.basis!.source_hash = 'another-source';
      expect(page.submitBlock(d)).toContain('Save it again, then send it.');
      // Saying that the center isn't ready stops check-in at once, and only a new approval opens it: said before the save.
      page.update('ready', 'no');
      expect(page.newerNote()).toContain('Saving the whole center as not ready stops it until a new version is approved.');
    });
    it('approving goes on when somebody was checked in while the approver read it; a changed setup is refused by the server', async () => {
      const d = { ...submitted('sender-user', 'sender-person'), in_force: inForce, submission_current: true };
      const approve = async (now: RView) => {
        page.detail.set(d);
        page.reason.set('Generated approval explanation');
        page.decisionReviewed.set(true);
        api.get.mockResolvedValue(now);
        await page.decide('approved');
        return (api.decide.mock.lastCall![1] as { expected_basis_hash: string }).expected_basis_hash;
      };
      const read = (over: object) => ({ ...d, basis: { ...d.basis!, basis_hash: 'count-now', ...over } });
      api.get.mockResolvedValue(d);
      await mount();
      await vi.waitFor(() => expect(page.detail()).not.toBeNull());
      api.decide.mockImplementation((_id, body) => Promise.resolve(outcome(body.client_uuid, 'decision', d)));
      expect(await approve(read({}))).toBe('count-now');
      api.decide.mockRejectedValue(new ApiError(409, 'READINESS_BASIS_CHANGED', 'Changed'));
      expect(await approve(read({ source_hash: 'another-source' }))).toBe('basis-one');
      expect(page.error()).toContain('someone was checked in or out, a need was saved or its setup changed');
    });
    it('no approval is sent when the center can’t be read right before it, and nothing stays locked', async () => {
      const d = { ...submitted('sender-user', 'sender-person'), in_force: inForce, submission_current: true };
      api.get.mockResolvedValue(d);
      await mount();
      await vi.waitFor(() => expect(page.detail()).not.toBeNull());
      page.reason.set('Generated approval explanation');
      page.decisionReviewed.set(true);
      api.get.mockRejectedValue(new ApiError(0, 'NETWORK', 'Network'));
      await page.decide('approved');
      expect(api.decide).not.toHaveBeenCalled();
      expect(page.error()).not.toBe('');
      expect(page.notice()).toBe('Nothing was saved.');
      expect(page.locked()).toBe(false);
    });
    it('today’s server: saving a draft is said to stop check-in, and a changed count asks for the draft again', async () => {
      const d = open();
      await on(d);
      expect(page.newerNote()).toContain('Saving a draft here ends this approval: check-in stops');
      expect(page.submitBlock(d)).toContain('Save it again, then send it.');
    });
    it('a room marked not accessible is no longer ready for people who need help', async () => {
      await on(saved());
      expect(page.draft().rooms[0].assisted).toBe('yes');
      page.room(room, 'accessible', 'no');
      expect(page.draft().rooms[0]).toMatchObject({ accessible: 'no', assisted: 'no' });
      page.room(room, 'assisted', 'yes');
      expect(page.draft().rooms[0].assisted).toBe('no');
    });
  });
  it('N24, N25: typed material asks before it is lost, and a refused list keeps it for when the center opens again', async () => {
    await mount();
    await vi.waitFor(() => expect(page.detail()).not.toBeNull());
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    const box = document.createElement('input');
    (fixture.nativeElement as HTMLElement).append(box);
    box.addEventListener('input', () => page.update('source', 'Typed source'));
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you entered for this center’s readiness isn’t saved. Leave this page and discard it?');
    api.centres.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'x'));
    await page.load();
    expect(page.detail()).toBeNull();
    expect(page.draft().source).toBe('');
    await page.open(id);
    expect(page.draft().source).toBe('Typed source');
    expect(page.notice()).toBe('What you typed before is back. Check it before you save or send it.');
    expect(page.typed.dirty()).toBe(true);
    // The newest details replace it only when the person asks for them, and then it still counts as typed.
    page.latest.set(view());
    page.adopt();
    expect(page.draft().source).toBe('Typed source');
    expect(page.typed.dirty()).toBe(true);
    ask.mockRestore();
  });

  it('accepts arrival-only current support without turning approval into admission or another operation', async () => {
    const d = view();
    d.applicability = { available: true, reasons: [], source_authority: 'approved_current', physical_execution: 'arrival_only' };
    api.get.mockResolvedValue(d);
    await mount();
    expect(page.detail()?.applicability.physical_execution).toBe('arrival_only');
    expect(readinessExecutionCopy('arrival_only')).toContain('each one is rechecked when it is recorded');
    expect(readinessExecutionCopy('arrival_only')).not.toContain('approval alone grants no admission');
    // Flow 06 final run (11 Dec 2026): checkout works with an approved readiness; the copy no longer says it is unavailable.
    expect(readinessExecutionCopy('arrival_only')).toContain('Arrivals, transfers and checkouts can be recorded');
    expect(readinessExecutionCopy('arrival_only')).not.toContain('unavailable');
    const unavailable = view();
    api.get.mockResolvedValue(unavailable);
    await page.open(id);
    expect(page.detail()?.applicability.physical_execution).toBe('unavailable');
    expect(readinessExecutionCopy('unavailable')).toBe('New arrivals can’t be recorded until current readiness is approved.');
    expect(api.save).not.toHaveBeenCalled();
    expect(api.decide).not.toHaveBeenCalled();
  });
  it('does not apply an unknown physical operation value to a current view or clear an uncertain receipt marker', async () => {
    await mount();
    complete();
    page.review();
    api.save.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unknown delivery'));
    await page.save();
    const pending = page.pending();
    const malformed = view();
    (malformed.applicability as { physical_execution: string }).physical_execution = 'all_operations';
    api.receipt.mockResolvedValue(outcome(pending!.uuid, 'material', malformed));
    await page.recover();
    expect(page.pending()?.uuid).toBe(pending!.uuid);
    expect(page.receipt()).toBeNull();
    expect(page.detail()?.applicability.physical_execution).toBe('unavailable');
    expect(api.save).toHaveBeenCalledTimes(1);
  });
  it('uses current operation support in the readiness receipt notice without recording a physical operation', async () => {
    await mount();
    complete();
    page.review();
    api.save.mockImplementation((_id, body) => {
      const d = saved(body.material);
      d.applicability = { available: true, reasons: [], source_authority: 'approved_current', physical_execution: 'arrival_only' };
      return Promise.resolve(outcome(body.client_uuid, 'material', d));
    });
    await page.save();
    expect(page.notice()).toContain('Arrivals, transfers and checkouts can be recorded; each one is rechecked when it is recorded');
    expect(page.notice()).not.toContain('physical execution remains unavailable');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('distinguishes unknown and zero and rejects rounded, unsafe or malformed counts/dates', () => {
    expect(readinessNumber('')).toBeNull();
    expect(readinessNumber('0')).toBe(0);
    for (const value of ['01', '-1', '1.5', '1e3', ' 0', '9007199254740992']) expect(() => readinessNumber(value)).toThrow();
    expect(localReadinessDate('2026-10-17T12:00')).toBe('2026-10-17T04:00:00.000Z');
    for (const value of ['', 'not a date', '2026-02-30T12:00', '2026-10-17T25:00']) expect(() => localReadinessDate(value)).toThrow();
  });
  it('J10 (edge check, 25 Dec 2026): names the box whose count can’t be right, opens its tab, and stops a slip', async () => {
    await mount();
    complete();
    page.update('centre_limit', '2.5');
    page.review();
    expect(page.error()).toBe('Center person limit: enter a whole number, 0 or more, or leave it blank if it isn’t known.');
    expect(page.step()).toBe('declaration');
    page.update('centre_limit', '40');
    page.room(room, 'limit', '007');
    page.review();
    expect(page.error()).toBe(
      page.roomName(room) + ' · person limit: enter a whole number, 0 or more, or leave it blank if it isn’t known.',
    );
    page.room(room, 'limit', '5000000');
    page.review();
    expect(page.error()).toBe(page.roomName(room) + ' · person limit: enter 100,000 or less.');
    page.room(room, 'limit', '40');
    page.update('remaining_present', '-1');
    page.review();
    expect(page.error()).toContain('Remaining present people: enter a whole number');
    expect(page.step()).toBe('opening');
    page.update('remaining_present', '');
    page.review();
    expect(page.error()).toBe('');
    expect(page.step()).toBe('review');
  });
  it('J10: a limit saved before the cap can stay as it is', async () => {
    api.get.mockResolvedValue(saved({ ...material(), centre_limit: 250000 }));
    await mount();
    complete();
    page.update('centre_limit', '250000');
    page.review();
    expect(page.error()).toBe('');
    page.step.set('declaration');
    page.update('centre_limit', '250001');
    page.review();
    expect(page.error()).toBe('Center person limit: enter 100,000 or less.');
  });
  it('separates local review, material save, fresh saved review and submission', async () => {
    await mount();
    complete();
    page.review();
    expect(api.save).not.toHaveBeenCalled();
    expect(api.submit).not.toHaveBeenCalled();
    api.save.mockImplementation((_id, body) => Promise.resolve(outcome(body.client_uuid, 'material', saved(body.material))));
    await page.save();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.submit).not.toHaveBeenCalled();
    expect(page.reviewed()).toBeNull();
    await page.submit();
    expect(api.submit).not.toHaveBeenCalled();
    page.review();
    api.submit.mockImplementation((_id, body) => {
      const d = saved();
      d.declaration!.material = structuredClone(page.reviewed()!.material);
      d.declaration!.version = 2;
      d.declaration!.state = 'submitted';
      return Promise.resolve(outcome(body.client_uuid, 'submit', d));
    });
    await page.submit();
    expect(api.submit).toHaveBeenCalledTimes(1);
    expect(api.submit.mock.calls[0][1]).toMatchObject({
      expected_version: 1,
      expected_material_version: 1,
      expected_basis_hash: 'basis-one',
    });
  });
  it('requires actual actor, current bound submission and explicit approval capability', async () => {
    const d = saved();
    d.declaration!.state = 'submitted';
    d.declaration!.submission = {
      id: 'submission',
      material_version: 1,
      material_hash: 'material-hash',
      basis_hash: 'basis-one',
      preparer_user_id: 'sender-user',
      preparer_person_id: 'sender-person',
      assignment_id: 'assignment',
      assignment_version: 1,
      recorded_at: stamp,
    };
    api.get.mockResolvedValue(d);
    await mount();
    page.reason.set('Generated approval explanation');
    page.decisionReviewed.set(true);
    await page.decide('approved');
    expect(api.decide).not.toHaveBeenCalled();
    page.detail.update((v) => ({ ...v!, capabilities: { ...v!.capabilities, approve: true } }));
    viewingAs.set('another-person');
    await settle();
    await page.decide('approved');
    expect(api.decide).not.toHaveBeenCalled();
    viewingAs.set(null);
    await settle();
    page.detail.set({ ...d, capabilities: { ...d.capabilities, approve: true } });
    page.reason.set('Generated approval explanation');
    page.decisionReviewed.set(true);
    api.decide.mockImplementation((_id, body) => Promise.resolve(outcome(body.client_uuid, 'decision', d)));
    await page.decide('approved');
    expect(api.decide).toHaveBeenCalledTimes(1);
  });
  const marks = () => Object.keys(sessionStorage).filter((k) => k.startsWith('milagros.readiness.pending.v1:'));
  /** The center is on the page, its review ticked and a reason written: ready for Approve or Request changes. */
  async function mountReviewed(d: RView) {
    api.get.mockResolvedValue(d);
    await mount();
    await until(
      () => !!page.detail() && page.loaded() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.reason.set('Generated approval explanation');
    page.decisionReviewed.set(true);
  }
  // Final check D1 (25 Dec 2026): the server that is live now accepts it, so the page is what keeps the owner's rule.
  it('D1: whoever sent the center for approval can’t decide it, matched by the staff person or by the account', async () => {
    const own = [submitted('auth-user', 'manager-person'), submitted('other-user', 'manager-person'), submitted('auth-user', 'other')];
    for (const d of own) {
      await mountReviewed(d);
      expect(page.ownSubmission()).toBe(true);
      expect(page.canDecide()).toBe(false);
      await page.decide('approved');
      await page.decide('changes_requested');
      fixture.destroy();
    }
    expect(api.decide).not.toHaveBeenCalled();
    await mountReviewed(submitted('sender-user', 'sender-person'));
    expect(page.ownSubmission()).toBe(false);
    expect(page.canDecide()).toBe(true);
  });
  it('D1: what either server refuses leaves no lock behind, so the page works on without closing the tab', async () => {
    const refusals: [number, string][] = [
      [401, 'SESSION_REVOKED'],
      [403, 'READINESS_SELF_DECISION'],
      [403, 'READINESS_DESIGNATION_CHANGED'],
      [403, 'READINESS_MEMBER_SCOPE'],
      [404, 'READINESS_MANAGED_REQUIRED'],
      [409, 'READINESS_CONFIGURATION_REQUIRED'],
      [409, 'READINESS_SOURCE_CHANGED'],
      [409, 'READINESS_IDENTITY_CHANGED'],
      [409, 'READINESS_ROOM_UNAVAILABLE'],
      [409, 'READINESS_INDEX_INCONSISTENT'],
      [429, 'RATE_LIMITED'],
      [503, 'READINESS_LOCAL_LIMIT'],
    ];
    for (const [status, code] of refusals) {
      await mountReviewed(submitted('sender-user', 'sender-person'));
      api.decide.mockRejectedValue(new ApiError(status, code, 'Refused'));
      await page.decide('approved');
      expect(page.pending(), code).toBeNull();
      expect(marks(), code).toEqual([]);
      // Opened again, the center can be worked on.
      await page.open(id);
      expect(page.locked(), code).toBe(false);
      fixture.destroy();
    }
    expect(api.decide).toHaveBeenCalledTimes(refusals.length);
    // A server error can come after the save was made: that one is still checked first.
    await mountReviewed(submitted('sender-user', 'sender-person'));
    api.decide.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Internal'));
    await page.decide('approved');
    expect(marks()).toHaveLength(1);
    expect(page.locked()).toBe(true);
  });
  it('D1: the newer server’s refusal of one’s own submission keeps the center on the page and says who decides', async () => {
    api.centres.mockResolvedValue({ items: [{ id, name: 'Generated center', barangay: 'Bara', profile_revision: 1 }], next_cursor: null });
    await mountReviewed(submitted('sender-user', 'sender-person'));
    api.decide.mockRejectedValue(new ApiError(403, 'READINESS_SELF_DECISION', 'Server words'));
    await page.decide('approved');
    expect(page.error()).toBe('You sent this center for approval, so another approver decides it. You can still save a new revision.');
    expect(page.detail()).not.toBeNull();
    expect(page.rows()).toHaveLength(1);
    expect(page.reason()).toBe('Generated approval explanation');
    expect(page.locked()).toBe(false);
  });
  it('D1: a refusal that ends the session, or that comes once another center is open, takes its lock away too', async () => {
    const other = '33333333-3333-4333-8333-333333333333',
      params = new BehaviorSubject(convertToParamMap({ id }));
    TestBed.overrideProvider(ActivatedRoute, { useValue: { paramMap: params } });
    api.centres.mockResolvedValue({ items: [{ id, name: 'Generated center', barangay: 'Bara', profile_revision: 1 }], next_cursor: null });
    await mount();
    const onPage = (centre: string) =>
      until(
        () => page.detail()?.centre.id === centre && page.loaded() && !page.busy(),
        () => fixture.detectChanges(),
      );
    /** Saves the center on the page; `no` is the server's answer, given later. */
    const saveUnanswered = () => {
      complete();
      page.review();
      let no!: (e: unknown) => void;
      api.save.mockReturnValueOnce(new Promise<ROutcome>((_, reject) => (no = reject)));
      return { saving: page.save(), no };
    };
    await onPage(id);
    const first = saveUnanswered();
    // Another center is opened while the answer is on its way: the page then says how that save ended.
    api.get.mockResolvedValue({ ...view(), centre: { id: other, name: 'Other center', profile_revision: 1, configuration_id: null } });
    params.next(convertToParamMap({ id: other }));
    await onPage(other);
    expect(page.pending()?.centre).toBe(id);
    first.no(new ApiError(409, 'READINESS_SOURCE_CHANGED', 'Changed'));
    await first.saving;
    expect(page.pending()).toBeNull();
    expect(marks()).toEqual([]);
    expect(page.error()).toContain('Nothing was saved for Generated center: your last save was refused.');
    expect(page.locked()).toBe(false);
    // The session ends with the answer: by then the page belongs to nobody.
    const second = saveUnanswered();
    expect(marks()).toHaveLength(1);
    signedIn.set(null);
    await until(
      () => page.pending() === null,
      () => fixture.detectChanges(),
    );
    second.no(new ApiError(401, 'SESSION_REVOKED', 'Signed out'));
    await second.saving;
    expect(marks()).toEqual([]);
  });
  it('a refusal that comes after its page was closed is told in a message, and frees the center opened since', async () => {
    await mount();
    complete();
    page.review();
    let no!: (e: unknown) => void;
    api.save.mockReturnValueOnce(new Promise<ROutcome>((_, reject) => (no = reject)));
    const saving = page.save();
    expect(marks()).toHaveLength(1);
    // The list and a center are two pages: the center opened next is a new page, which finds the mark of that save.
    fixture.destroy();
    await mount();
    await until(
      () => !!page.detail() && !page.busy(),
      () => fixture.detectChanges(),
    );
    expect(page.locked()).toBe(true);
    no(new ApiError(409, 'READINESS_BASIS_CHANGED', 'Changed'));
    await saving;
    expect(page.pending()).toBeNull();
    expect(page.locked()).toBe(false);
    expect(marks()).toEqual([]);
    const said = TestBed.inject(Toasts)
      .list()
      .map((t) => t.text)
      .join(' ');
    expect(said).toContain('Nothing was saved for ' + view().centre.name + ': your last save was refused.');
  });
  it('retains only a minimal marker through unknown delivery, reload, missing and denied recovery without another write', async () => {
    await mount();
    complete();
    page.review();
    api.save.mockRejectedValue(new ApiError(0, 'NETWORK', 'Network'));
    await page.save();
    const p = page.pending();
    expect(p).not.toBeNull();
    // The card of the unconfirmed save says what to do; no second line of it above (C1, 25 Dec 2026).
    expect(page.error()).toBe('No clear answer came back.');
    expect(page.notice()).toBe('');
    expect(Object.keys(p!).sort()).toEqual(['actor', 'centre', 'kind', 'namespace', 'uuid']);
    const key = Object.keys(sessionStorage).find((k) => k.startsWith('milagros.readiness.pending.v1:'))!,
      bytes = sessionStorage.getItem(key);
    expect(bytes).not.toContain('Private generated source');
    fixture.destroy();
    await mount();
    expect(page.pending()?.uuid).toBe(p!.uuid);
    expect(api.save).toHaveBeenCalledTimes(1);
    for (const error of [new ApiError(0, 'NETWORK', 'Network'), new ApiError(403, 'MISSING_ACTION', 'Denied')]) {
      api.receipt.mockRejectedValue(error);
      await page.recover();
      expect(page.pending()?.uuid).toBe(p!.uuid);
      expect(sessionStorage.getItem(key)).toBe(bytes);
      expect(api.save).toHaveBeenCalledTimes(1);
      expect(page.error() + ' ' + page.notice()).toContain(
        'We still can’t tell if it was saved. Check again in a moment, and don’t record it again.',
      );
    }
    // Someone whose access ended also reads that, as it is why the page emptied.
    expect(page.error()).not.toContain('We still can’t tell');
  });
  it('review no. 1 (25 Dec 2026): a save that never arrived is said, keeps what was typed and can be pressed again', async () => {
    await mount();
    complete();
    page.review();
    api.save.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network'));
    await page.save();
    const typed = JSON.stringify(page.draft());
    api.receipt.mockRejectedValue(new ApiError(404, 'READINESS_COMMAND_NOT_FOUND', 'Missing'));
    // The center can't be read again: nothing is certain, so the lock stays.
    api.get.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network'));
    await page.recover();
    expect(page.pending()).not.toBeNull();
    await page.recover();
    expect(page.pending()).toBeNull();
    expect(Object.keys(sessionStorage).some((k) => k.startsWith('milagros.readiness.pending.v1:'))).toBe(false);
    expect(page.notice()).toBe('It was not saved. Check the details, then press it again.');
    expect(JSON.stringify(page.draft())).toBe(typed);
    expect(api.save).toHaveBeenCalledTimes(1);
  });
  it('clears a newly rejected marker and private input on an initial documented 403', async () => {
    await mount();
    complete();
    page.review();
    api.save.mockRejectedValue(new ApiError(403, 'READINESS_ASSIGNMENT_REQUIRED', 'Denied'));
    await page.save();
    expect(page.pending()).toBeNull();
    expect(page.detail()).toBeNull();
    expect(page.draft().source).toBe('');
    expect(page.reviewed()).toBeNull();
    expect(page.notice()).toBe('Nothing was saved.');
    expect(api.save).toHaveBeenCalledTimes(1);
  });
  it('retains the draft after a stale 409 and requires compare/adopt/review before another command', async () => {
    await mount();
    complete();
    page.review();
    api.save.mockRejectedValue(new ApiError(409, 'READINESS_BASIS_CHANGED', 'Changed', { reasons: ['READINESS_IDENTITY_CHANGED'] }));
    await page.save();
    expect(page.pending()).toBeNull();
    expect(page.conflict()).toBe(true);
    expect(page.draft().source).toBe('Private generated source');
    expect(page.error()).toContain('The family records changed');
    expect(page.notice()).toBe(
      'Nothing was saved. What you entered is kept: compare the latest center details, then press Check what will be sent again.',
    );
    await page.save();
    expect(api.save).toHaveBeenCalledTimes(1);
    const latest = view();
    latest.basis!.basis_hash = 'basis-two';
    api.get.mockResolvedValue(latest);
    await page.open(id, true);
    page.adopt();
    expect(page.draft().source).toBe('Private generated source');
    expect(page.draft().basis_reviewed).toBe(false);
    expect(page.reviewed()).toBeNull();
  });
  it('clears old private material when comparison returns a private-withheld projection', async () => {
    await mount();
    complete();
    const redacted = view();
    redacted.basis = null;
    redacted.capabilities = { ...redacted.capabilities, prepare: false, submit: false, approve: false, view_private: false };
    api.get.mockResolvedValue(redacted);
    await page.open(id, true);
    expect(page.draft().source).toBe('');
    expect(page.reviewed()).toBeNull();
    expect(page.history()).toEqual([]);
    expect(page.detail()?.basis ?? null).toBeNull();
  });
  it('ignores a late successful write after actual actor changes', async () => {
    await mount();
    complete();
    page.review();
    const late = deferred<ROutcome>();
    api.save.mockReturnValue(late.promise);
    const writing = page.save();
    const sent = api.save.mock.calls[0][1];
    current.set({ ...person(), id: 'different-person' });
    signedIn.set({ ...person(), id: 'different-person' });
    api.get.mockResolvedValue({ ...view(), actor: { user_id: 'different-user', person_id: 'different-person', viewing_as: false } });
    await settle();
    late.resolve(outcome(sent.client_uuid, 'material', saved()));
    await writing;
    expect(page.receipt()).toBeNull();
    expect(page.detail()?.actor.person_id).not.toBe('manager-person');
  });
  it('rechecks current private access before history and clears prior input even when history is empty', async () => {
    await mount();
    complete();
    const redacted = view();
    redacted.basis = null;
    redacted.capabilities = { ...redacted.capabilities, view_private: false, prepare: false, submit: false, approve: false };
    api.get.mockResolvedValue(redacted);
    await page.loadHistory();
    expect(page.draft().source).toBe('');
    expect(page.detail()?.basis).toBeNull();
    expect(page.detail()?.capabilities.view_private).toBe(false);
    expect(page.step()).toBe('history');
  });
  it('reads typed times as Manila time in a browser set to New York, sends that instant and echoes it in Manila words', async () => {
    await inZone('America/New_York', async () => {
      // The browser really is in New York: its own local noon is 4 PM UTC.
      expect(new Date(2026, 9, 17, 12).toISOString()).toBe('2026-10-17T16:00:00.000Z');
      expect(localReadinessDate('2026-10-17T12:00')).toBe('2026-10-17T04:00:00.000Z');
      expect(localReadinessDate('2026-10-17T00:00:05.250')).toBe('2026-10-16T16:00:05.250Z');
      await mount();
      complete();
      page.update('expires', '2026-10-18T08:30');
      page.review();
      api.save.mockImplementation((_id, body) => Promise.resolve(outcome(body.client_uuid, 'material', saved(body.material))));
      await page.save();
      expect(api.save).toHaveBeenCalledTimes(1);
      expect(api.save.mock.calls[0][1].material).toMatchObject({
        effective: '2026-10-17T04:00:00.000Z',
        expires: '2026-10-18T00:30:00.000Z',
      });
      await settle();
      const text = fixture.nativeElement.textContent as string;
      expect(text).not.toContain('Time entry zone');
      expect(text).not.toContain('America/New_York');
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    });
  });
  it('fills the time fields from a saved declaration in Manila wall time, whatever the browser zone', async () => {
    await inZone('Europe/London', async () => {
      api.get.mockResolvedValue(saved({ ...material(), effective: '2026-10-17T04:00:00.000Z', expires: '2026-10-18T00:30:00.000Z' }));
      await mount();
      expect(page.draft().effective).toBe('2026-10-17T12:00');
      expect(page.draft().expires).toBe('2026-10-18T08:30');
    });
  });
  // Live test D1.16 (24 Dec 2026): "Enter a source, source revision and opening source…" never named the empty box.
  it('names each empty box by its label, opens the tab that has one, and the line follows the boxes as they are filled', async () => {
    await mount();
    page.step.set('opening');
    page.review();
    expect(page.reviewLine()).toBe(
      'Fill in the boxes in red: Who confirmed this, Version or date of the source, Applies from, Evidence, Source of the opening counts. Nothing was saved.',
    );
    expect([...page.reviewBad()]).toEqual(['source', 'source_revision', 'effective', 'evidence', 'opening_source']);
    expect(page.step()).toBe('declaration');
    expect(page.reviewed()).toBeNull();
    page.update('source', 'Private generated source');
    page.update('source_revision', 'r1');
    page.update('evidence', ['evidence-one']);
    page.update('effective', '2026-10-17T12:00');
    expect(page.reviewLine()).toBe('Fill in the boxes in red: Source of the opening counts. Nothing was saved.');
    page.review();
    expect(page.step()).toBe('opening');
    expect(page.reviewBad().has('source')).toBe(false);
    page.update('opening_source', 'Private opening source');
    expect(page.reviewLine()).toBe('');
    page.review();
    expect(page.reviewed()).not.toBeNull();
    expect(page.error()).toBe('');
    expect(api.save).not.toHaveBeenCalled();
  });
  // Live test D3.0 (24 Dec 2026): the first approval's "Set the first opening count" went through Save and Submit, and
  // only the MDRRMO's Approve was refused (READINESS_OPENING_EXISTS).
  it('steers to the opening plan that fits an opening count on record, and never lets the first one through again', async () => {
    const d = saved();
    d.declaration!.state = 'changes_requested';
    api.get.mockResolvedValue(opened(d));
    await mount();
    expect(page.draft().intent).toBe('preserve');
    expect(page.planProblem()).toBe('');
    page.update('intent', 'establish');
    expect(page.planProblem()).toContain('already on record');
    page.review();
    expect(page.reviewed()).toBeNull();
    expect(page.step()).toBe('opening');
    expect(page.planProblem()).toContain('“Keep the opening count on record”');
    expect(api.save).not.toHaveBeenCalled();
    // The people placed there no longer match it: a new, checked count.
    const moved = opened(saved(), false);
    expect(openingPlanFor(moved)).toBe('reconcile');
    expect(openingPlanProblem('establish', moved)).toContain('“Approve a new, checked opening count”');
    expect(openingPlanProblem('preserve', view())).toContain('No opening count is on record yet');
    expect(openingPlanProblem('establish', view())).toBe('');
  });
  it('greys Approve, with the reason, for a submission that sets the first opening count again', async () => {
    const d = opened(saved());
    d.declaration!.state = 'submitted';
    d.declaration!.submission = {
      id: 'submission',
      material_version: 1,
      material_hash: 'material-hash',
      basis_hash: 'basis-one',
      preparer_user_id: 'auth-user',
      preparer_person_id: 'manager-person',
      assignment_id: 'assignment',
      assignment_version: 1,
      recorded_at: stamp,
    };
    d.capabilities.approve = true;
    api.get.mockResolvedValue(d);
    await mount();
    expect(page.approveBlock(page.detail()!)).toContain('Request changes so the preparer chooses “Keep the opening count on record”');
    page.reason.set('Generated approval explanation');
    page.decisionReviewed.set(true);
    await page.decide('approved');
    expect(api.decide).not.toHaveBeenCalled();
  });
  it('EC-3: compares what was sent with the center as it is now, unless the server says whether it still holds', async () => {
    const sentThen = (over: Partial<RView>): RView => {
      const d = submitted('sender-user', 'sender-person');
      d.declaration!.submission!.basis_hash = 'basis-before';
      return { ...d, ...over };
    };
    api.decide.mockRejectedValue(new ApiError(409, 'READINESS_PREPARER_CHANGED', 'Refused'));
    await mountReviewed(sentThen({}));
    expect(page.currentSubmission()).toBe(false);
    await page.decide('approved');
    expect(api.decide).not.toHaveBeenCalled();
    fixture.destroy();
    await mountReviewed(sentThen({ submission_current: true }));
    expect(page.currentSubmission()).toBe(true);
    await page.decide('approved');
    expect(api.decide).toHaveBeenCalledTimes(1);
    // The approver has no "Check what will be sent" to go back to.
    expect(page.notice()).toBe('Nothing was saved. What you entered is kept: compare the latest center details, then decide again.');
  });
  it('lists only what stops a submission as its blockers', () => {
    expect(
      readinessSubmitBlockers(['EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'APPROVED_MATERIAL_CHANGED', 'ROOM_FACTS_UNKNOWN_OR_NOT_READY']),
    ).toEqual(['ROOM_FACTS_UNKNOWN_OR_NOT_READY']);
  });
});

/** Owner's pick (Readiness B, 8 Dec 2026): the summary card stays on the left whatever tab is open on the right. */
describe('center readiness summary and tabs', () => {
  async function render(d: RView) {
    sessionStorage.clear();
    const me = person();
    TestBed.configureTestingModule({
      imports: [LiveCentreReadiness],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(me), signedIn: signal<Person | null>(me), viewingAs: signal(null) } },
        {
          provide: CentreReadinessApi,
          useValue: {
            centres: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
            get: vi.fn().mockResolvedValue(d),
            history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
            save: vi.fn(),
            submit: vi.fn(),
            decide: vi.fn(),
            receipt: vi.fn(),
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id })) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCentreReadiness);
    await until(
      () => !!fixture.componentInstance.detail() && !fixture.componentInstance.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }
  const tabs = (el: HTMLElement) => Array.from(el.querySelectorAll('[role="tablist"] [role="tab"]')) as HTMLButtonElement[];
  const tab = (el: HTMLElement, name: string) => tabs(el).find((t) => t.textContent!.trim() === name)!;
  function summary(el: HTMLElement) {
    const aside = el.querySelector('.rgrid > aside.rsum') as HTMLElement;
    expect(aside).not.toBeNull();
    expect(aside.querySelector('h2')!.textContent).toBe('Generated center');
    expect(Array.from(aside.querySelectorAll('.tiles dt')).map((t) => t.textContent)).toEqual([
      'Declaration state',
      'In effect now',
      'Opening count',
    ]);
    // Live test D1.21 (24 Dec 2026): no developer words on a staff page.
    for (const word of ['generation', 'Technical diagnostics', 'Lifecycle code', 'Source bindings', 'Proves the original command'])
      expect(aside.textContent).not.toContain(word);
    expect(aside.querySelector('.warnbox')!.textContent).toBe(readinessExecutionCopy('unavailable', 0));
    expect(aside.textContent).toContain('Why');
    return aside;
  }
  afterEach(() => sessionStorage.clear());
  it('C1 (25 Dec 2026): a save with no clear answer is said in plain words, with one button to check it', async () => {
    const { fixture, page, el } = await render(saved());
    const card = () => el.querySelector('#rd-unsure')?.closest('section') ?? null;
    page.pending.set({ namespace: 'S05-READINESS-1', uuid: id, centre: id, kind: 'decision', actor: page.actor() });
    // One still on its way is not in doubt yet.
    page.writing.set(true);
    fixture.detectChanges();
    expect(card()).toBeNull();
    page.writing.set(false);
    fixture.detectChanges();
    expect(card()!.textContent).toContain('We could not confirm your last save');
    expect(card()!.textContent).toContain('MDRRMO decision · Generated center');
    expect(card()!.textContent).toContain('It may have been saved. Check before you record it again. Nothing is sent twice.');
    const check = card()!.querySelector('button')!;
    expect(check.textContent).toBe('Check if it was saved');
    check.click();
    await until(
      () => !!page.error() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')!.textContent).toBe(
      'We still can’t tell if it was saved. Check again in a moment, and don’t record it again.',
    );
    expect(card()).not.toBeNull();
    for (const word of ['Earlier command', 'nonexecution', 'unresolved', 'Check status']) expect(el.textContent).not.toContain(word);
  });
  it('C5 (25 Dec 2026): asks in the words of the center’s own page, from the first box to Send for approval', async () => {
    const none = saved();
    none.basis!.evidence = [];
    const { fixture, page, el } = await render(none);
    const main = () => el.querySelector('.rmain')!.textContent!;
    for (const words of ['Who confirmed this', 'Applies from', 'Applies until (if known)', 'Add it in Setup on the center’s page first.'])
      expect(main()).toContain(words);
    page.step.set('decision');
    fixture.detectChanges();
    expect(main()).toContain('no end date');
    const old = ['Declaration source', 'Applicable', 'sourced', 'proposed material', 'These commands', 'Configuration'];
    for (const word of old) expect(el.textContent).not.toContain(word);
  });
  it('S7 (25 Dec 2026): the arrow keys move between the tabs, and Next and Back take the focus to the step they open', async () => {
    const { fixture, page, el } = await render(saved());
    const key = (name: string, init: KeyboardEventInit) => {
      const from = tab(el, name);
      from.focus();
      from.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      fixture.detectChanges();
    };
    key('Readiness & source', { key: 'ArrowRight' });
    expect(page.step()).toBe('opening');
    expect(document.activeElement).toBe(tab(el, 'Opening counts'));
    // Check and send is off until something was reviewed, so the arrows pass it.
    key('Opening counts', { key: 'ArrowRight' });
    expect(page.step()).toBe('decision');
    key('MDRRMO decision', { key: 'Home' });
    expect(page.step()).toBe('declaration');
    // Alt and an arrow is the browser's own Back and Forward.
    key('Readiness & source', { key: 'ArrowRight', altKey: true });
    expect(page.step()).toBe('declaration');
    const press = (name: string) =>
      (Array.from(el.querySelectorAll('.ract button')).find((b) => b.textContent!.includes(name)) as HTMLButtonElement).click();
    press('Next: Opening counts');
    await until(
      () => document.activeElement === el.querySelector('#ro-h'),
      () => fixture.detectChanges(),
    );
    press('Back');
    await until(
      () => document.activeElement === el.querySelector('#rd-h'),
      () => fixture.detectChanges(),
    );
  });
  it('opens on Readiness & source, gates Check and send until reviewed, and keeps the summary on every tab', async () => {
    const { fixture, page, el } = await render(saved());
    expect(tabs(el).map((t) => t.textContent!.trim())).toEqual([
      'Readiness & source',
      'Opening counts',
      'Check and send',
      'MDRRMO decision',
      'Declaration history',
    ]);
    expect(tab(el, 'Readiness & source').getAttribute('aria-selected')).toBe('true');
    expect(tab(el, 'Check and send').disabled).toBe(true);
    expect(tab(el, 'MDRRMO decision').disabled).toBe(false);
    summary(el);
    expect(el.querySelector('table.facts')).not.toBeNull();
    // 25 Dec 2026: a blank is said in words, never "confirmed by Unverified" or "to Not recorded".
    const evidence = el.querySelector('.eline .fine')!.textContent!;
    expect(evidence).toContain('Assessment · Ready · current · Generated source · r1 · from ');
    expect(evidence).toMatch(/ · no end date$/);
    for (const name of ['Opening counts', 'MDRRMO decision', 'Declaration history', 'Readiness & source']) {
      tab(el, name).click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(tab(el, name).getAttribute('aria-selected')).toBe('true');
      expect(tabs(el).filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1);
      summary(el);
    }
    page.update('source', 'Private generated source');
    page.update('source_revision', 'r1');
    page.update('evidence', ['evidence-one']);
    page.update('effective', '2026-10-17T12:00');
    page.update('centre_limit', '0');
    page.update('ready', 'yes');
    page.update('opening_source', 'Private opening source');
    page.update('remaining_present', '0');
    page.update('remaining_reserved', '0');
    page.update('basis_reviewed', true);
    page.update('non_overlap', true);
    page.room(room, 'limit', '0');
    page.room(room, 'ready', 'yes');
    page.room(room, 'accessible', 'yes');
    page.room(room, 'medical', 'no');
    page.room(room, 'assisted', 'yes');
    tab(el, 'Opening counts').click();
    fixture.detectChanges();
    (Array.from(el.querySelectorAll('.ract button')).find((b) => b.textContent === 'Check what will be sent') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(page.reviewed()).not.toBeNull();
    expect(tab(el, 'Check and send').disabled).toBe(false);
    expect(tab(el, 'Check and send').getAttribute('aria-selected')).toBe('true');
    summary(el);
  });
  it('turns the empty boxes red and names them beside Check what will be sent (D1.16)', async () => {
    const { fixture, el } = await render(view());
    (Array.from(el.querySelectorAll('.ract button')).find((b) => b.textContent === 'Check what will be sent') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('input[aria-invalid="true"]').length).toBeGreaterThanOrEqual(4);
    expect(el.querySelector('.ract .note.bad')!.textContent).toBe(
      'Fill in the boxes in red: Who confirmed this, Version or date of the source, Applies from, Evidence, Source of the opening counts. Nothing was saved.',
    );
  });
  // Live test D1.19 (24 Dec 2026): Submit was offered while Why listed what the server then refused it for.
  it('greys Send for approval with the reason while Why lists what stops a submission', async () => {
    const d = saved();
    d.applicability.reasons = ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'SOURCE_NOT_EFFECTIVE'];
    const { fixture, page, el } = await render(d);
    page.review();
    fixture.detectChanges();
    const submit = () =>
      Array.from(el.querySelectorAll('.ract button')).find((b) => b.textContent === 'Send for approval') as HTMLButtonElement;
    expect(submit().disabled).toBe(true);
    expect(el.querySelector('.rmain')!.textContent).toContain(
      'You can send it once these are fixed: The Applies from date is still ahead. Check it before you send it.',
    );
    page.detail.update((v) => ({ ...v!, applicability: { ...v!.applicability, reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] } }));
    fixture.detectChanges();
    expect(submit().disabled).toBe(false);
    expect(el.querySelector('.rmain')!.textContent).not.toContain('You can send it once');
  });
  // Live test D1.23 (24 Dec 2026): the reviewer's reason was only under Declaration history.
  it('shows the MDRRMO reviewer’s reason with the request for changes', async () => {
    const d = saved();
    d.declaration!.state = 'changes_requested';
    d.declaration!.decision = {
      id: 'decision-one',
      submission_id: 'submission-one',
      kind: 'changes_requested',
      reason: 'Please add the date the inspection sheet was revised',
      actor_user_id: 'approver-user',
      acting_person_id: 'approver-person',
      assignment_id: 'assignment',
      assignment_version: 1,
      material_version: 1,
      source_hash: 'source-hash',
      opening_generation: 0,
      counter_version: 0,
      recorded_at: stamp,
    };
    d.applicability.reasons = ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'];
    const { fixture, el, page } = await render(d);
    // FI-26 (24 Dec 2026): the reason is at the top of step 1, where the preparer starts the changes; Why says it once.
    await until(
      () => !!el.querySelector('.rmain .asked'),
      () => fixture.detectChanges(),
    );
    const asked = el.querySelector('.rmain .asked')!;
    expect(asked.textContent).toContain('The MDRRMO asked for changes');
    expect(asked.textContent).toContain('“Please add the date the inspection sheet was revised”');
    expect(el.querySelector('.whylist')!.textContent).toContain('The MDRRMO asked for changes.');
    expect(el.querySelector('.whylist')!.textContent).not.toContain('Please add the date');
    // It stays while the new draft is prepared, and goes once that draft is sent.
    page.detail.update((v) => ({ ...v!, declaration: { ...v!.declaration!, state: 'draft' } }));
    fixture.detectChanges();
    expect(el.querySelector('.rmain .asked')).not.toBeNull();
    page.detail.update((v) => ({ ...v!, declaration: { ...v!.declaration!, state: 'submitted' } }));
    expect(page.askedChanges(page.detail()!)).toBeNull();
    // Words review (25 Dec 2026): the fix can be in Setup, so nothing has to be changed here before it is sent again.
    page.detail.set(d);
    page.review();
    expect(page.submitBlock(d)).toBe('Save the draft again first, then send it.');
    page.step.set('decision');
    fixture.detectChanges();
    expect(el.querySelector('.rmain')!.textContent).toContain(
      'Fix what the MDRRMO asked for, here or in Setup. Then check it, save it and send it again.',
    );
  });
  it('offers only the opening plans that fit, and says why (D3.0)', async () => {
    const { fixture, el } = await render(opened(saved()));
    tab(el, 'Opening counts').click();
    fixture.detectChanges();
    const options = Array.from(el.querySelectorAll('select[aria-label="Opening plan"] option')) as HTMLOptionElement[];
    expect(options.map((o) => [o.textContent, o.disabled])).toEqual([
      ['Set the first opening count', true],
      ['Keep the opening count on record', false],
      ['Approve a new, checked opening count', false],
    ]);
    expect(el.querySelector('.rmain')!.textContent).toContain(
      'An opening count is already on record (0 people present), so the first one can’t be set again.',
    );
  });
  // Final check D1 (25 Dec 2026): both buttons were on for the sender, and nothing said who decides.
  it('D1: the sender reads who decides and how to go on, with both buttons off; another approver still has them', async () => {
    const { fixture, page, el } = await render(submitted('auth-user', 'manager-person'));
    page.decisionReviewed.set(true);
    page.reason.set('Generated approval explanation');
    fixture.detectChanges();
    const main = () => el.querySelector('.rmain')!.textContent!,
      off = () => (el.querySelector('.actions')!.closest('fieldset') as HTMLFieldSetElement).disabled;
    expect(off()).toBe(true);
    expect(main()).toContain('You sent this, so another approver decides it. If you are its only approver, ask the center’s manager');
    expect(main()).not.toContain('Only the assigned MDRRMO approver can decide.');
    // The manager who sent it can't approve anyway: no word about being its approver.
    page.detail.update((v) => ({ ...v!, capabilities: { ...v!.capabilities, approve: false } }));
    fixture.detectChanges();
    expect(main()).toContain('You sent this, so another approver decides it.');
    expect(main()).not.toContain('If you are its only approver');
    page.detail.set(submitted('sender-user', 'sender-person'));
    fixture.detectChanges();
    expect(off()).toBe(false);
    expect(main()).not.toContain('You sent this');
  });
  it('without a saved declaration the MDRRMO decision tab cannot open', async () => {
    const { el } = await render(view());
    expect(tab(el, 'MDRRMO decision').disabled).toBe(true);
    summary(el);
  });
  // E2E 10 Dec 2026: each message matches the declaration's current state.
  const approval = (material_version: number): RDecision => ({
    id: 'decision-one',
    submission_id: 'submission-one',
    kind: 'approved',
    reason: 'Generated approval reason',
    actor_user_id: 'approver-user',
    acting_person_id: 'approver-person',
    assignment_id: 'assignment',
    assignment_version: 1,
    material_version,
    source_hash: 'source-hash',
    opening_generation: 1,
    counter_version: 1,
    recorded_at: stamp,
  });
  it('counts the people present instead of saying there are no arrivals', async () => {
    const d = saved();
    d.basis!.counts = { present: 1, present_families: 1, reserved: 0, reserved_families: 0, rooms: [] };
    const { el, fixture } = await render(d);
    const box = el.querySelector('.rgrid > aside.rsum .warnbox')!.textContent!;
    expect(box).toBe('1 person present on record. New arrivals can’t be recorded until current readiness is approved.');
    expect(box).not.toContain('No arrivals');
    tab(el, 'Opening counts').click();
    fixture.detectChanges();
    expect(el.querySelector('.tiles.two')!.textContent).toContain('1 person / 1 family');
    expect(el.querySelector('.tiles.two')!.textContent).not.toContain('1 families');
    expect(readinessExecutionCopy('unavailable', 0)).toContain('No one present on record.');
    expect(readinessExecutionCopy('unavailable', 3)).toContain('3 people present on record.');
    expect(readinessPresent({ basis: null, counter: null })).toBeNull();
  });
  it('after a submission over an earlier approval, says it waits for the MDRRMO and the approval was cancelled', async () => {
    const d = saved();
    d.declaration!.material_version = 2;
    d.declaration!.state = 'submitted';
    d.declaration!.submission = {
      id: 'submission-two',
      material_version: 2,
      material_hash: 'material-two',
      basis_hash: 'basis-one',
      preparer_user_id: 'auth-user',
      preparer_person_id: 'manager-person',
      assignment_id: 'assignment',
      assignment_version: 1,
      recorded_at: stamp,
    };
    d.declaration!.decision = approval(1);
    d.applicability.reasons = ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'APPROVED_MATERIAL_CHANGED'];
    const { el } = await render(d);
    const why = el.querySelector('.whylist')!.textContent!;
    expect(why).toContain('Submitted. Waiting for the MDRRMO decision.');
    expect(why).toContain('The earlier approval no longer applies');
    expect(why).not.toContain('send them for approval again');
    expect(tab(el, 'MDRRMO decision').getAttribute('aria-selected')).toBe('true');
    const main = el.querySelector('.rmain')!.textContent!;
    expect(main).toContain('Earlier approval, cancelled when newer details were saved: Approved · Generated approval reason');
    expect(main).not.toContain('Latest decision');
  });
  it('words the decision on record by the material it was made on, and the notice by the command', () => {
    expect(readinessDecisionLine({ material_version: 1, decision: approval(1) })).toMatch(/^Latest decision: Approved · /);
    expect(readinessDecisionLine({ material_version: 2, decision: approval(1) })).toMatch(/^Earlier approval, cancelled/);
    expect(readinessDecisionLine({ material_version: 2, decision: { ...approval(1), kind: 'changes_requested' } })).toMatch(
      /^Earlier request for changes, answered by newer details/,
    );
    expect(readinessDecisionLine({ material_version: 1, decision: null })).toBe('');
    const now = (state: string, more: object = {}, approve = false) =>
      ({
        actor: { user_id: 'u1', person_id: 'p1' },
        capabilities: { approve },
        declaration: { state, submission: { preparer_user_id: 'u1', preparer_person_id: 'p1' }, decision: null, ...more },
      }) as unknown as RView;
    const said = (kind: 'material' | 'submit' | 'decision', v: RView, decision_id: string | null = null) =>
      readinessDoneCopy({ kind, decision_id }, v);
    expect(said('material', now('draft'))).toContain('Draft saved');
    expect(said('submit', now('submitted'))).toBe(
      'Readiness sent for approval. The center’s approver decides it next. If none is chosen yet, the Super Admin chooses one.',
    );
    // 30 Dec 2026: the approver who sends it can't decide it; and a save looked up later goes by what the center says by then.
    expect(said('submit', now('submitted', {}, true))).toContain('You sent this, so another approver decides it.');
    expect(said('submit', now('approved'))).toBe('Readiness was sent for approval.');
    expect(said('material', now('submitted'))).toBe('Readiness details saved.');
    expect(said('decision', now('approved', { decision: { id: 'd1', kind: 'approved' } }), 'd1')).toBe('Readiness approved.');
    expect(said('decision', now('changes_requested', { decision: { id: 'd1', kind: 'changes_requested' } }))).toBe(
      'Changes asked. The center’s manager corrects the readiness and sends it again.',
    );
    expect(said('decision', now('approved', { decision: { id: 'd2', kind: 'approved' } }), 'd1')).toBe(
      'Your decision on the readiness is saved.',
    );
  });
});

/** Owner's pick (Readiness B, round 5, 8 Dec 2026): the list on the left with its empty state; the guide on the right until a center is chosen. */
describe('center readiness list and guide', () => {
  async function render(
    items: { id: string; name: string; barangay: string }[],
    directory: boolean,
    routeId: string | null = null,
    error?: ApiError,
  ) {
    sessionStorage.clear();
    const me = person();
    if (directory) me.tabs['sakuna'].subs.push('centre-profiles');
    const api = {
      centres: vi.fn().mockResolvedValue({ items, next_cursor: null }),
      get: error ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue(view()),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      save: vi.fn(),
      submit: vi.fn(),
      decide: vi.fn(),
      receipt: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveCentreReadiness],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(me), signedIn: signal<Person | null>(me), viewingAs: signal(null) } },
        { provide: CentreReadinessApi, useValue: api },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(routeId ? { id: routeId } : {})) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveCentreReadiness);
    const page = fixture.componentInstance;
    await until(
      () => page.loaded() && !page.busy() && !page.listBusy() && (!routeId || !!error || !!page.detail()),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page, api, el: fixture.nativeElement as HTMLElement };
  }
  const txt = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  afterEach(() => sessionStorage.clear());
  it('with nothing assigned: the list says so and the right side explains the four sections', async () => {
    const { el } = await render([], true);
    expect(txt(el.querySelector('.rempty'))).toContain('No centers are assigned to you yet');
    expect(txt(el.querySelector('.rempty'))).toContain('Readiness is declared for centers you manage or approve for MDRRMO.');
    // Sakuna review (23 Dec 2026): not a dead end; someone who can open the directory gets it as the next step.
    expect(el.querySelector('.rempty a[href="/sakuna/centre-profiles"]')?.textContent).toContain('Open center directory');
    expect(txt(el.querySelector('.rguide h2'))).toBe('Choose a center to declare its readiness');
    expect([...el.querySelectorAll('.rsteps b')].map(txt)).toEqual([
      'Readiness & source',
      'Opening counts',
      'Check and send',
      'MDRRMO decision',
    ]);
    expect(el.querySelector('.rlist a[href="/sakuna/centre-profiles"]')).not.toBeNull();
  });
  it('N14: a link to a center that is not theirs says so beside the list, with the way back', async () => {
    const { el, page } = await render(
      [{ id: 'c1', name: 'Sample hall', barangay: 'Bara' }],
      false,
      'abc',
      new ApiError(404, 'NOT_FOUND', 'x'),
    );
    expect(page.error()).toBe('');
    expect(txt(el.querySelector('.rright app-not-here'))).toContain('That center is not here');
    expect(txt(el.querySelector('.rright app-not-here'))).toContain('It may not be assigned to you, or the link may be wrong.');
    expect(el.querySelector('.rguide')).toBeNull();
    expect(txt(el.querySelector('.rcentres'))).toContain('Sample hall');
  });
  it('a search with no match names the search and offers Clear search and the directory', async () => {
    const { fixture, page, api, el } = await render([], true);
    page.query.set('Tawad');
    await page.load();
    fixture.detectChanges();
    const empty = el.querySelector('.rempty')!;
    expect(txt(empty)).toContain('No assigned centers match “Tawad”');
    expect(txt(empty)).toContain('Only centers assigned to you are listed here.');
    expect(empty.querySelector('a[href="/sakuna/centre-profiles"]')).not.toBeNull();
    const clear = [...empty.querySelectorAll('button')].find((b) => txt(b) === 'Clear search') as HTMLButtonElement;
    clear.click();
    await until(
      () => !page.listBusy(),
      () => fixture.detectChanges(),
    );
    expect(page.query()).toBe('');
    expect(api.centres).toHaveBeenLastCalledWith('', undefined, expect.anything());
  });
  it('EC-5 (25 Dec 2026): after a profile change the page leads to its Setup, for someone who can open it', async () => {
    const { fixture, page, api, el } = await render([], true, id);
    const d = view();
    d.basis = null;
    d.applicability.reasons = ['READINESS_SOURCE_CHANGED'];
    api.get.mockResolvedValue(d);
    await page.open(id);
    fixture.detectChanges();
    expect(txt(el)).toContain('Link its Setup to the new profile first.');
    expect(txt(el)).not.toContain('See Why on the left.');
    expect(el.querySelector('a[href^="/sakuna/centre-configuration"]')).toBeNull();
    const current = TestBed.inject(AccessService).current as unknown as ReturnType<typeof signal<Person>>,
      sakuna = current().tabs['sakuna'];
    current.set({
      ...current(),
      tabs: {
        sakuna: { ...sakuna, subs: [...sakuna.subs, 'centre-configuration'], items: { ...sakuna.items, 'Centre configuration': ['View'] } },
      },
    });
    fixture.detectChanges();
    const link = el.querySelector('a[href^="/sakuna/centre-configuration"]')!;
    expect(txt(link)).toBe('Open its Setup');
    expect(link.getAttribute('href')).toBe('/sakuna/centre-configuration/overview?centre=' + id);
  });
  it('the directory is offered only to someone who can open it', async () => {
    const { fixture, page, el } = await render([], false);
    page.query.set('Tawad');
    await page.load();
    fixture.detectChanges();
    expect(el.querySelector('a[href="/sakuna/centre-profiles"]')).toBeNull();
    expect(txt(el.querySelector('.rempty'))).toContain('Clear search');
  });
  it('a chosen center keeps the list beside its readiness detail, marked as the current one', async () => {
    const { el } = await render([{ id, name: 'Generated center', barangay: 'Tawad' }], true, id);
    expect(el.querySelector('.rguide')).toBeNull();
    expect(el.querySelector('.rright .rgrid > aside.rsum')).not.toBeNull();
    const current = el.querySelector('.rcentres a[aria-current="page"]');
    expect(current?.querySelector('b')?.textContent).toBe('Generated center');
    expect(current?.querySelector('small')?.textContent).toBe('Tawad');
  });
});
