import { SakunaAnalyticsApi } from '../../core/sakuna-analytics-api';
import { TestBed } from '@angular/core/testing';
import { WritableSignal, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_SESSION_KEY } from '../../core/session';
import { EvacuationApi, EvacBundle, EvacAssistance, EvacHistory, EvacPreparation, EvacRequest } from '../../core/evacuation-api';
import { Toasts } from '../../core/toast';
import { BarangayIds } from '../../core/incident-register-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { NormalCheckoutApi } from '../../core/normal-checkout-api';
import {
  LiveEvacuees,
  aidNow,
  aidTime,
  centresOf,
  evacFilterOf,
  familyCheckText,
  familyGroups,
  inStatus,
  physicalCounts,
  physicalStateLine,
} from './evacuees';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
const actions = ['View', 'Register evacuees', 'Manage evacuation', 'Record evacuee assistance', 'View evacuee needs'];
const person = (id = 'actor', grants = actions): Person => ({
  id,
  name: 'Synthetic staff',
  role: 'Viewer',
  superAdmin: false,
  scope: ['Bacolod'],
  tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': grants } } },
});
const display = { family_name: 'Synthetic canonical family', members: [{ member_id: 'member-a', name: 'Synthetic head', is_head: true }] };
const family = (version = 1): EvacBundle => ({
  aggregate: {
    id: 'registry-a',
    version,
    created_at: 'now',
    updated_at: 'now',
    family_id: 'family-a',
    household_id: 'household-a',
    owner_account_id: 'owner-a',
    owner_user_id: 'user-a',
    barangay_id: 'barangay-a',
    office_id: 'office-a',
    state: { stays: [], transfers: [] },
  },
  display,
  office: { id: 'office-a', name: 'Canonical assigned office' },
  server_time: '2026-10-16T00:00:00Z',
  freshness: 'server_rechecked',
  dependencies: { admission: 'unavailable', relief: 'unavailable' },
  private_needs: null,
  identity_current: true,
});
const aidFields = {
  kind: 'Administrative support',
  provider: 'Synthetic provider',
  // The "When" picker's Manila date and time (test matrix D7.2); it is sent as 2026-10-15T08:00:00+08:00.
  occurred_at: '2026-10-15T08:00',
  follow_up: 'Synthetic follow-up',
  citizen_summary: 'Safe summary',
  private_note: 'Private retained note',
};
const assistance = (version = 1): EvacAssistance => ({
  id: 'assistance-a',
  version,
  created_at: 'now',
  updated_at: 'now',
  aggregate_id: 'registry-a',
  actor_user_id: 'actor-user',
  ...aidFields,
  state: version === 1 ? 'follow_up_pending' : 'completed',
  completion_source: version === 1 ? null : 'Synthetic completion',
  relief_dependency: 'unavailable',
});
const preparation = (): EvacPreparation => ({
  id: 'draft-a',
  version: 1,
  created_at: 'now',
  updated_at: 'now',
  aggregate_id: 'registry-a',
  actor_user_id: 'actor-user',
  purpose: 'arrival',
  member_ids: ['member-a'],
  placement: null,
  transfer_id: null,
  destination: 'Draft destination',
  follow_up: 'Draft follow-up',
  aggregate_version: 1,
  selection_revision: 1,
  identity_fingerprint: 'current',
  needs_revision: 0,
  confirmation: null,
  confirmation_evidence: null,
  consumed_at: null,
});
async function setup(view = 'family', read?: ApiError) {
  sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 'synthetic-unit-session', sessionId: 'session-a' }));
  const params = new BehaviorSubject(new Map([['id', 'registry-a']])),
    current = signal(person()),
    signedIn = signal<Person | null>(person()),
    viewingAs = signal(false);
  const api = {
    context: vi.fn().mockResolvedValue({
      office_ids: ['office-a'],
      receiving_centre_ids: [],
      admission: 'unavailable',
      relief: 'unavailable',
      server_time: 'now',
    }),
    offices: vi.fn().mockResolvedValue({ items: [{ id: 'office-a', name: 'Canonical assigned office' }], next_cursor: null }),
    identities: vi.fn().mockResolvedValue({ items: [{ family_id: 'family-a', display }], next_cursor: null }),
    identity: vi.fn().mockResolvedValue({
      family_id: 'family-a',
      household_id: 'household-a',
      member_ids: ['member-a'],
      display,
      fingerprint: 'current',
      identity: 'manual_confirmation_required',
      arrival_confirmed: false,
      admission_authorized: false,
    }),
    list: vi.fn().mockResolvedValue({ items: [family()], next_cursor: null }),
    get: read ? vi.fn().mockRejectedValue(read) : vi.fn().mockResolvedValue(family()),
    assistance: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    requests: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    assistanceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    recordAssistance: vi.fn().mockResolvedValue(assistance()),
    completeAssistance: vi.fn().mockResolvedValue(assistance(2)),
    register: vi.fn().mockResolvedValue({ snapshot: family().aggregate, current: family() }),
    createPreparation: vi.fn().mockResolvedValue(preparation()),
    editPreparation: vi.fn().mockResolvedValue(preparation()),
    preparation: vi.fn().mockResolvedValue(preparation()),
    command: vi.fn(),
  };
  /** Where the people checked in are, by the room each is in. */
  const checkout = {
    options: vi.fn(async (_id: string, ids: string[]) => ({
      source: { centre_label: 'Sample hall', room_label: ids.includes('member-b') ? 'Room 2' : 'Main room' },
    })),
  };
  TestBed.configureTestingModule({
    imports: [LiveEvacuees],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { data: { view }, paramMap: new Map([['id', 'registry-a']]) } } },
      {
        provide: AccessService,
        useValue: { current, signedIn, viewingAs, mode: 'api', scopeFilter: signal('ALL'), barangaysFor: () => null },
      },
      { provide: SakunaAnalyticsApi, useValue: { centres: vi.fn().mockReturnValue(new Promise(() => {})) } },
      { provide: EvacuationApi, useValue: api },
      { provide: NormalCheckoutApi, useValue: checkout },
    ],
  });
  const router = TestBed.inject(Router),
    navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(LiveEvacuees);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  return { page: fixture.componentInstance, fixture, api, checkout, params, current, signedIn, viewingAs, navigate };
}
const waitIdle = async (page: LiveEvacuees) => vi.waitFor(() => expect(page.busy()).toBe(false));
describe('S06-I connected staff workflow', () => {
  beforeEach(() => sessionStorage.clear());
  it('shows the family’s recorded needs in plain words, never the raw record (E2E 11 Dec 2026)', async () => {
    const { page, fixture } = await setup();
    await until(
      () => !page.busy() && !!page.record(),
      () => fixture.detectChanges(),
    );
    const none = { status: 'none', help: '' };
    page.record.set({
      ...family(),
      private_needs: {
        owner_account_id: 'owner-uuid-a',
        family_id: 'family-a',
        household_id: 'household-a',
        members: [
          {
            individual_id: 'member-a',
            medical: none,
            mobility: { status: 'required', help: 'Uses a wheelchair (sample)' },
            assisted: none,
            senior: 'unknown',
            pwd: 'unknown',
            infant: 'no',
          },
        ],
        preferences: { pickup: '', transport: '', support: '', centre: '' },
        plan: { pickup: '', transport: '', support: '', centre: '', team: '' },
        validation: { state: 'needs_validation', source: 'citizen', actor_user_id: null, at: null },
      },
    });
    fixture.detectChanges();
    const box = fixture.nativeElement.querySelector('details.needs') as HTMLElement;
    const text = box.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Support needs · staff only 1 of 1 member needs help');
    expect(text).toContain('Synthetic head');
    expect(text).toContain('Help with walking or moving: Uses a wheelchair (sample)');
    expect(text).toContain('Not sure yet: Senior citizen, Person with disability');
    expect(text).toContain('Not checked by staff yet');
    expect(box.querySelector('pre')).toBeNull();
    expect(text).not.toMatch(/owner_account_id|owner-uuid-a|individual_id|household-a|[{}]/);
  });
  it('FE-29: someone who reads and prints the roster only (the MDRRMO) sees no assistance form, only that it needs its action', async () => {
    const { page, fixture, current, signedIn } = await setup();
    const reader = person('mdrrmo1', ['View', 'View evacuee needs', 'Export reports']);
    current.set(reader);
    signedIn.set(reader);
    fixture.detectChanges();
    await until(
      () => !page.busy() && !!page.record(),
      () => fixture.detectChanges(),
    );
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('Save assistance');
    // E2E 11 Dec 2026: said plainly, not as a quoted requirement.
    expect(text).toContain('Read only. To record assistance, you need Record evacuee assistance on Evacuee monitoring.');
    current.set(person());
    signedIn.set(person());
    fixture.detectChanges();
    await until(
      () => !page.busy() && !!page.record(),
      () => fixture.detectChanges(),
    );
    expect(fixture.nativeElement.textContent).toContain('Save assistance');
  });
  it('requires current named actions and actual viewer, without inheriting old Check in/Assist actions', async () => {
    const { page, current, viewingAs } = await setup();
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
    viewingAs.set(true);
    expect(page.canWrite('Record evacuee assistance')).toBe(false);
    viewingAs.set(false);
    current.set(person('actor', ['View', 'Check in', 'Assist']));
    expect(page.canWrite('Register evacuees')).toBe(false);
    expect(page.canWrite('Record evacuee assistance')).toBe(false);
  });
  it('retains exact assistance payload/UUID after uncertain response, prevents replacement and rereads current separately', async () => {
    const { page, api } = await setup();
    api.recordAssistance.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    const first = api.recordAssistance.mock.calls[0];
    expect(page.pendingRef()?.uuid).toBe(first[2].client_uuid);
    page.setAid('private_note', 'Changed');
    page.saveAssistance();
    expect(page.aid().private_note).toBe(aidFields.private_note);
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
    page.retry();
    await waitIdle(page);
    expect(api.recordAssistance.mock.calls[1]).toEqual(first);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(page.aid().private_note).toBe('');
    expect(page.pendingRef()).toBeNull();
    expect(page.receipt()?.version).toBe(1);
  });
  it('assistance typed and not saved asks before the family is left; once saved, nothing does (25 Dec 2026)', async () => {
    const { page, fixture } = await setup(),
      el = fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    asTyped(el, () => page.setAid('kind', 'Sample food pack'));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you typed for this family isn’t saved. Leave this page and discard it?');
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    expect(page.typed.leave()).toBe(true);
    ask.mockRestore();
  });
  it('restores only a session-bound UUID/kind after reload and resolves receipt/current without another POST', async () => {
    const { page, api, fixture } = await setup();
    api.recordAssistance.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    const ref = page.pendingRef()!;
    const stored = JSON.parse(sessionStorage.getItem('milagros-s06-pending:actor:session-a')!);
    expect(Object.keys(stored).sort()).toEqual(['kind', 'uuid']);
    expect(JSON.stringify(stored)).not.toContain(aidFields.private_note);
    fixture.destroy();
    const second = TestBed.createComponent(LiveEvacuees);
    second.detectChanges();
    await second.whenStable();
    await waitIdle(second.componentInstance);
    const reloaded = second.componentInstance;
    expect(reloaded.pendingRef()).toEqual(ref);
    expect(reloaded.canRetry()).toBe(false);
    expect(reloaded.aid().private_note).toBe('');
    api.command.mockResolvedValue({
      client_uuid: ref.uuid,
      kind: 'assistance',
      result_id: 'assistance-a',
      result_version: 1,
      aggregate_id: 'registry-a',
      server_time: 'later',
    });
    api.get.mockResolvedValue(family(3));
    api.assistance.mockResolvedValue({ items: [assistance(4)], next_cursor: null });
    reloaded.recover();
    await waitIdle(reloaded);
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
    expect(reloaded.recovered()?.receipt.result_version).toBe(1);
    expect(reloaded.recovered()?.assistance.version).toBe(4);
    expect(reloaded.record()?.aggregate.version).toBe(3);
    expect(reloaded.pendingRef()).toBeNull();
  });
  it('review no. 1 (25 Dec 2026): a save that never arrived is said, what was typed stays and nothing is sent by itself', async () => {
    const { page, api } = await setup();
    api.recordAssistance.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    api.command.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unknown'));
    page.recover();
    await waitIdle(page);
    expect(page.pendingRef()).toBeNull();
    expect(page.recovered()).toBeNull();
    expect(page.notice()).toBe('It was not saved. Check the details, then save it again.');
    expect(page.aid()).toEqual(aidFields);
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
  });
  it('26 Dec 2026: Check what was saved says so when no reference is typed, or not a whole one', async () => {
    const { page, api, fixture } = await setup();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      check = [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Check what was saved')!;
    expect(check.disabled).toBe(false);
    check.click();
    expect(page.notice()).toBe('Type the save reference first, then check what was saved.');
    page.recoveryInput.set('4f2a');
    check.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('That save reference isn’t complete. Check it, then try again.');
    expect(api.command).not.toHaveBeenCalled();
  });
  it('keeps an unanswered check unresolved with no automatic retry, new UUID or empty successful result', async () => {
    const { page, api } = await setup();
    api.recordAssistance.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    const ref = page.pendingRef();
    api.command.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    page.recover();
    await waitIdle(page);
    expect(page.pendingRef()).toEqual(ref);
    expect(page.recovered()).toBeNull();
    expect(page.canWrite('Record evacuee assistance')).toBe(false);
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
  });
  it('uses the assistance version for completion and freezes the original source during uncertainty', async () => {
    const { page, api } = await setup();
    page.record.set(family(99));
    page.chooseCompletion(assistance(5));
    page.completionSource.set('Original source');
    api.completeAssistance.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    page.complete();
    await waitIdle(page);
    page.completionSource.set('Changed UI field');
    page.retry();
    await waitIdle(page);
    const calls = api.completeAssistance.mock.calls;
    expect(calls[0][2].expected_version).toBe(5);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[0][1]).toBe('Original source');
    expect(page.completionSource()).toBe('');
  });
  it('retains conflicting input until deliberate current comparison and adoption', async () => {
    const { page, api } = await setup();
    api.recordAssistance.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    page.saveAssistance();
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValue(family(4));
    page.compare();
    await waitIdle(page);
    expect(page.record()?.aggregate.version).toBe(1);
    expect(page.aid().private_note).toBe(aidFields.private_note);
    page.adoptLatest();
    await waitIdle(page);
    expect(page.record()?.aggregate.version).toBe(4);
    expect(page.pendingRef()).toBeNull();
    expect(page.aid().private_note).toBe('');
  });
  it.each([401, 403, 503])('withholds private fields/actions on denied or unavailable current read (%s)', async (status) => {
    const { page, api } = await setup();
    page.aid.set({ ...aidFields });
    page.completionSource.set('Previous private source');
    api.history.mockRejectedValue(new ApiError(status, 'UNAVAILABLE', 'withheld'));
    page.loadHistory();
    await waitIdle(page);
    expect(page.record()).toBeNull();
    expect(page.aid().private_note).toBe('');
    expect(page.completionSource()).toBe('');
    expect(page.history()).toEqual([]);
    expect(page.context()).toBeNull();
  });
  it('clears action input on route, actual actor, session identity and view-as boundaries', async () => {
    const { page, fixture, params, current, signedIn, viewingAs } = await setup();
    for (const change of [
      () => params.next(new Map([['id', 'registry-b']])),
      () => current.set(person('other')),
      () => signedIn.set(person('other')),
      () => viewingAs.set(true),
    ]) {
      page.aid.set({ ...aidFields });
      page.completionSource.set('Private completion');
      page.preparationFields.set({ ...page.preparationFields(), destination: 'Private prior destination' });
      change();
      fixture.detectChanges();
      await fixture.whenStable();
      await waitIdle(page);
      expect(page.aid().private_note).toBe('');
      expect(page.completionSource()).toBe('');
      expect(page.preparationFields().destination).toBe('');
    }
  });
  it('does not repopulate currentness from a late comparison response after offline', async () => {
    const { page, api } = await setup();
    let resolve!: (value: EvacBundle) => void;
    api.get.mockImplementationOnce(() => new Promise<EvacBundle>((r) => (resolve = r)));
    page.compare();
    window.dispatchEvent(new Event('offline'));
    resolve(family(5));
    await Promise.resolve();
    await Promise.resolve();
    expect(page.record()).toBeNull();
    expect(page.latest()).toBeNull();
    expect(page.context()).toBeNull();
    expect(page.canWrite('Record evacuee assistance')).toBe(false);
  });
  it('saves only null-placement arrival/departure preparation without a physical attestation field', async () => {
    const { page, api } = await setup('preparation');
    page.setPreparation('purpose', 'receipt');
    expect(page.preparationFields().purpose).toBe('arrival');
    page.setPreparation('purpose', 'departure');
    page.selectMember('member-a', true);
    page.setPreparation('destination', 'Preparation note');
    page.savePreparation();
    await waitIdle(page);
    const fields = api.createPreparation.mock.calls[0][1];
    expect(fields).toMatchObject({ purpose: 'departure', member_ids: ['member-a'], placement: null, transfer_id: null });
    expect(fields).not.toHaveProperty('physical_confirmed');
    expect(fields).not.toHaveProperty('centre_versions');
  });
  it('blocks further writes after confirmed receipt if current read fails, preserving original result distinction', async () => {
    const { page, api } = await setup();
    api.get.mockRejectedValue(new ApiError(0, 'NETWORK', 'current unavailable'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    expect(page.receipt()?.id).toBe('assistance-a');
    expect(page.readRequired()).toBe(true);
    page.saveAssistance();
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
    expect(page.pendingRef()).toBeNull();
  });
  it('does not turn physical legacy routes into local exercise success in API mode', async () => {
    const { page, api, fixture } = await setup('unavailable');
    expect(api.context).not.toHaveBeenCalled();
    expect(page.record()).toBeNull();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Arrival, transfer and checkout aren’t done on this page');
    expect(fixture.nativeElement.textContent).not.toContain('Confirm physical arrival');
  });
  it('test matrix D7.1: Save assistance with boxes empty turns them red, names them as the form does and sends nothing', async () => {
    const { page, api, fixture } = await setup();
    await until(
      () => !page.busy() && !!page.record(),
      () => fixture.detectChanges(),
    );
    page.setAid('kind', 'Food pack');
    page.setAid('occurred_at', '');
    page.saveAssistance();
    fixture.detectChanges();
    expect(api.recordAssistance).not.toHaveBeenCalled();
    expect(page.aidProblem()).toBe('Fill in the boxes in red: Given by, When, Follow-up needed. Nothing was saved.');
    const el = fixture.nativeElement as HTMLElement,
      bad = (name: string) => el.querySelector(`form [name="${name}"]`)!.getAttribute('aria-invalid');
    expect(bad('kind')).toBeNull();
    expect(bad('provider')).toBe('true');
    expect(bad('occurred')).toBe('true');
    expect(bad('follow-up')).toBe('true');
    expect(el.querySelector('form .note.bad')!.textContent).toContain('Fill in the boxes in red: Given by, When, Follow-up needed.');
    expect(page.pendingRef()).toBeNull();
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
  });
  it.each([
    [
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/fields/provider', message: 'Required' }]),
      'Some details need fixing. Given by: fill this in.',
    ],
    [new ApiError(409, 'EVAC_RULE_SAMPLE', 'This family is not at a center.'), 'This family is not at a center.'],
  ])('test matrix D7.1/D7.2: a refusal (%s) keeps the form open with what was typed, never as an unclear save', async (refusal, said) => {
    const { page, api, fixture } = await setup();
    api.recordAssistance.mockRejectedValueOnce(refusal);
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    fixture.detectChanges();
    expect(page.aidProblem()).toBe(said);
    expect(page.pendingRef()).toBeNull();
    expect(page.conflict()).toBe(false);
    expect(sessionStorage.getItem('milagros-s06-pending:actor:session-a')).toBeNull();
    expect(page.aid()).toEqual(aidFields);
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).not.toContain('didn’t finish clearly');
    expect(text).not.toContain('Check what was saved before saving again');
    expect((fixture.nativeElement as HTMLElement).querySelector('form fieldset')!.hasAttribute('disabled')).toBe(false);
    // Fixed and saved again: a new save, not a retry of the refused one.
    page.saveAssistance();
    await waitIdle(page);
    expect(api.recordAssistance).toHaveBeenCalledTimes(2);
    expect(api.recordAssistance.mock.calls[1][2].client_uuid).not.toBe(api.recordAssistance.mock.calls[0][2].client_uuid);
    expect(page.aidProblem()).toBe('');
  });
  it('test matrix D7.2: When is a date and time picker, sent with Manila’s +08:00 offset', async () => {
    const { page, api, fixture } = await setup();
    await until(
      () => !page.busy() && !!page.record(),
      () => fixture.detectChanges(),
    );
    const input = (fixture.nativeElement as HTMLElement).querySelector('form [name="occurred"]') as HTMLInputElement;
    expect(input.type).toBe('datetime-local');
    expect(input.placeholder).toBe('');
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    expect(api.recordAssistance.mock.calls[0][1].occurred_at).toBe('2026-10-15T08:00:00+08:00');
    expect(aidTime('2026-12-24T03:15')).toBe('2026-12-24T03:15:00+08:00');
    expect(aidTime('2026-12-24T03:15:30')).toBe('2026-12-24T03:15:30+08:00');
    expect(aidTime('24 Dec 2026 3:15 AM')).toBeNull();
    expect(aidTime('2026-02-30T10:00')).toBeNull();
    expect(aidTime('')).toBeNull();
  });
  it('test matrix D7.5: after a good save the family stays in view while it is read again, with no Saved panel', async () => {
    const { page, api, fixture } = await setup();
    await until(
      () => !page.busy() && !!page.record(),
      () => fixture.detectChanges(),
    );
    let release!: (v: EvacBundle) => void;
    api.get.mockImplementationOnce(() => new Promise<EvacBundle>((r) => (release = r)));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await until(() => typeof release === 'function');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.record()).not.toBeNull();
    expect(el.textContent).toContain('Synthetic canonical family');
    expect(el.textContent).not.toContain('Check what was saved before saving again');
    release(family(2));
    await waitIdle(page);
    fixture.detectChanges();
    expect(page.record()?.aggregate.version).toBe(2);
    expect(page.readRequired()).toBe(false);
    expect(page.notice()).toBe('');
    expect((el.querySelector('details.fold') as HTMLDetailsElement).open).toBe(false);
    expect(page.aid().kind).toBe('');
  });
  it('stops repeated private result pages without appending duplicate records', async () => {
    const { page, api } = await setup();
    page.assistance.set([assistance()]);
    page.assistanceNext.set('page-2');
    api.assistance.mockResolvedValue({ items: [assistance()], next_cursor: 'page-2' });
    page.loadAssistance();
    await waitIdle(page);
    expect(page.error()).toContain('cursor repeated');
    expect(page.assistance()).toHaveLength(1);
  });
});

describe('AC 1.3 office assignment hint on the family registry', () => {
  function mount(offices: number | null, extra: number | null, list: () => Promise<{ items: EvacBundle[]; next_cursor: string | null }>) {
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 'synthetic-unit-session', sessionId: 'session-a' }));
    const current = signal(person()),
      signedIn = signal<Person | null>(person()),
      viewingAs = signal(false),
      hint = officeHint({ offices, extra });
    const api = {
      context: vi.fn().mockResolvedValue({
        office_ids: [],
        receiving_centre_ids: [],
        admission: 'unavailable',
        relief: 'unavailable',
        server_time: 'now',
      }),
      list: vi.fn(list),
    };
    TestBed.configureTestingModule({
      imports: [LiveEvacuees],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: new BehaviorSubject(new Map()), snapshot: { data: { view: 'registry' }, paramMap: new Map() } },
        },
        {
          provide: AccessService,
          useValue: { current, signedIn, viewingAs, mode: 'api', scopeFilter: signal('ALL'), barangaysFor: () => null },
        },
        { provide: EvacuationApi, useValue: api },
        { provide: SakunaAnalyticsApi, useValue: { centres: vi.fn().mockReturnValue(new Promise(() => {})) } },
        hint.provider,
      ],
    });
    const fixture = TestBed.createComponent(LiveEvacuees);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    return { fixture, hint, api, text };
  }
  async function render(offices: number | null, extra: number | null, items: EvacBundle[] = []) {
    const { fixture, hint, api, text } = mount(offices, extra, async () => ({ items, next_cursor: null }));
    await until(
      () =>
        api.list.mock.calls.length > 0 &&
        !fixture.componentInstance.busy() &&
        text().includes(items.length ? 'Synthetic canonical family' : 'No families registered in your area yet'),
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
    sessionStorage.clear();
  });
  it('explains an empty registry to staff with Evacuee monitoring but no office', async () => {
    const { fixture, hint } = await render(0, null);
    expect(hint.asked).toEqual(['evacuation']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain(
      'evacuee registry and receiving inbox (Evacuees) shows only records from the offices assigned to you',
    );
  });
  it('stays hidden once an office and a receiving center are assigned', async () => {
    const { fixture } = await render(1, 1);
    expect(hintText(fixture)).toBe('');
  });
  it('is not on a registry that has families', async () => {
    const { fixture } = await render(0, null, [family()]);
    expect(hintText(fixture)).toBe('');
  });
  // E2E 11 Dec 2026: the list read "0 shown" and "No families registered in your area yet" before the families arrived.
  it('reads Loading families until the first page arrives, and says none only after it', async () => {
    let arrive!: (p: { items: EvacBundle[]; next_cursor: string | null }) => void;
    const { fixture, api, text, hint } = mount(1, 1, () => new Promise((r) => (arrive = r)));
    const list = () => (fixture.nativeElement as HTMLElement).querySelector('section[aria-labelledby="ev-h"]');
    await until(
      () => api.list.mock.calls.length > 0 && text().includes('Loading families…'),
      () => fixture.detectChanges(),
    );
    expect(list()!.getAttribute('aria-busy')).toBe('true');
    expect(text()).not.toContain('No families registered');
    expect(text()).not.toContain('0 shown');
    arrive({ items: [], next_cursor: null });
    await until(
      () => text().includes('No families registered in your area yet.'),
      () => fixture.detectChanges(),
    );
    expect(text()).not.toContain('Loading families…');
    expect(text()).toContain('0 shown');
    expect(list()!.getAttribute('aria-busy')).toBe('false');
    await settleHint(fixture, hint.asked);
  });
  // E2E round 9 (11 Dec 2026): while it loaded, the page mixed "Working…", "Loading…" in every figure and "Loading families…".
  it('E2E round 9 (11 Dec 2026): while the page loads, each area says it is loading once, with "…", and the page adds no Working', async () => {
    let arrive!: (p: { items: EvacBundle[]; next_cursor: string | null }) => void;
    const { fixture, api, text, hint } = mount(1, 1, () => new Promise((r) => (arrive = r)));
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => api.list.mock.calls.length > 0 && text().includes('Loading families…') && text().includes('Loading the families’ needs…'),
      () => fixture.detectChanges(),
    );
    expect(fixture.componentInstance.busy()).toBe(true);
    expect(text()).not.toContain('Working');
    expect(text()).not.toContain('...');
    expect(text().split('Loading families…')).toHaveLength(2);
    // The figures wait blank; the needs card under them says it once for that area.
    expect(el.querySelector('app-evacuee-needs .tiles4')!.textContent).not.toContain('Loading');
    expect(el.querySelector('app-evacuee-needs .tiles4')!.getAttribute('aria-busy')).toBe('true');
    expect(el.querySelector('app-evacuee-needs')!.textContent!.split('Loading')).toHaveLength(2);
    // Every loading line left on the page belongs to a different area, and each ends with the one "…" character.
    const lines = Array.from(el.querySelectorAll('[role="status"]'))
      .map((e) => (e.textContent ?? '').trim())
      .filter((t) => /Loading|Working/.test(t));
    expect(lines.length).toBeGreaterThan(1);
    expect(new Set(lines).size).toBe(lines.length);
    expect(lines.every((t) => t.endsWith('…'))).toBe(true);

    arrive({ items: [], next_cursor: null });
    await until(
      () => text().includes('No families registered in your area yet.'),
      () => fixture.detectChanges(),
    );
    expect(text()).not.toContain('Loading families…');
    await settleHint(fixture, hint.asked);
  });
});

/** Owner's pick (8 Dec 2026): Family registry A (two columns). */
describe('family registry: two columns, the three next steps on the left', () => {
  it('puts the family card with members and the next steps beside assistance, requests and history', async () => {
    const { fixture } = await setup('family');
    await until(
      () => !!fixture.nativeElement.querySelector('.fsplit aside.fam'),
      () => fixture.detectChanges(),
    );
    const el = fixture.nativeElement as HTMLElement,
      aside = el.querySelector('.fsplit > aside.fam') as HTMLElement,
      main = el.querySelector('.fsplit > .bmain') as HTMLElement;
    expect(aside.querySelector('h2')!.textContent).toBe('Synthetic canonical family');
    expect(Array.from(aside.querySelectorAll('.mlist .t')).map((t) => t.textContent)).toEqual(['Synthetic head']);
    const steps = Array.from(aside.querySelectorAll('.fsteps a')) as HTMLAnchorElement[];
    expect(steps.map((a) => a.textContent)).toEqual([
      'Check in',
      'Plan arrival or departure (nothing is recorded)',
      'Review family transfer',
    ]);
    expect(steps.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/evacuee-monitoring/registry-a/arrival',
      '/sakuna/evacuee-monitoring/preparation/registry-a',
      '/sakuna/evacuee-monitoring/transfer/registry-a',
    ]);
    const headings = Array.from(main.querySelectorAll('h2')).map((h) => h.textContent!.trim());
    expect(headings).toEqual(expect.arrayContaining(['Assistance given', 'Registry history']));
    expect(headings.some((h) => h.startsWith('Resident assistance requests'))).toBe(true);
    expect(main.querySelector('.fsteps')).toBeNull();
  });
  it('shows no next step to a person without Manage evacuation', async () => {
    const { fixture, current, signedIn } = await setup('family');
    const viewer = person('actor', ['View', 'Record evacuee assistance']);
    current.set(viewer);
    signedIn.set(viewer);
    await until(
      () => !!fixture.nativeElement.querySelector('.fsplit aside.fam'),
      () => fixture.detectChanges(),
    );
    expect(fixture.nativeElement.querySelector('.fsteps')).toBeNull();
  });
  // E2E 10 Dec 2026: staff found checkout only through Check arrival, and the card said "Physical state not shown here".
  const checkedIn = (): EvacBundle => {
    const f = family();
    f.aggregate.state = {
      stays: [{ member_id: 'member-a', family_id: 'family-a', placement: { centre_id: 'centre-a', room_id: 'room-a' }, state: 'present' }],
      transfers: [],
    };
    return f;
  };
  it('offers Check out first and says how many are checked in when members are present', async () => {
    const { page, fixture } = await setup('family');
    page.record.set(checkedIn());
    await until(
      () => !!fixture.nativeElement.querySelector('.fsplit aside.fam .fsteps'),
      () => fixture.detectChanges(),
    );
    const aside = fixture.nativeElement.querySelector('.fsplit > aside.fam') as HTMLElement;
    // 28 Dec 2026: the center and the room right there; it sent staff to Check out to read them.
    await until(
      () => aside.querySelector('.fstate')!.textContent === '1 member checked in · Sample hall, Main room',
      () => fixture.detectChanges(),
    );
    expect(aside.textContent).not.toContain('Physical state not shown here');
    const steps = Array.from(aside.querySelectorAll('.fsteps a')) as HTMLAnchorElement[];
    expect(steps[0].textContent).toBe('Check out');
    expect(steps[0].getAttribute('href')).toBe('/sakuna/evacuee-monitoring/checkout/registry-a');
    expect(steps[0].classList.contains('primary')).toBe(true);
    expect(steps.find((a) => a.textContent === 'Check in')!.classList.contains('primary')).toBe(false);
  });
  it('28 Dec 2026: names who is in which room when a family is in two, and only counts them when that can’t be read', async () => {
    const { page, fixture, checkout } = await setup('family');
    const two = checkedIn(),
      line = () => fixture.nativeElement.querySelector('.fstate')?.textContent ?? '';
    two.display = {
      ...two.display,
      members: [
        { member_id: 'member-a', name: 'Ana Sample', is_head: true },
        { member_id: 'member-b', name: 'Ben Sample', is_head: false },
      ],
    };
    two.aggregate.state.stays.push({
      member_id: 'member-b',
      family_id: 'family-a',
      placement: { centre_id: 'centre-a', room_id: 'room-b' },
      state: 'present',
    } as never);
    page.record.set(two);
    await until(
      () => /Ana.*: Sample hall, Main room; Ben.*: Sample hall, Room 2$/.test(line()),
      () => fixture.detectChanges(),
    );
    checkout.options.mockRejectedValue(new ApiError(409, 'EVAC_CENTRE_AUTHORITY_UNAVAILABLE', ''));
    page.record.set({ ...two, aggregate: { ...two.aggregate, version: two.aggregate.version + 1 } });
    fixture.detectChanges();
    await until(
      () => checkout.options.mock.calls.length >= 4,
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(line()).toContain('checked in');
    expect(line()).not.toContain('Sample hall');
  });
  it('shows no Check out while viewing as someone else, and none when no one is checked in', async () => {
    const { fixture, api, viewingAs } = await setup('family');
    const links = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.fsteps a') as NodeListOf<HTMLAnchorElement>).map((a) => a.textContent);
    await until(
      () => !!fixture.nativeElement.querySelector('.fsteps'),
      () => fixture.detectChanges(),
    );
    expect(links()).not.toContain('Check out');
    expect(fixture.nativeElement.querySelector('.fstate')!.textContent).toBe('Registered · not checked in');
    // Viewing as someone else reloads the family; Record physical departure refuses that, so no link leads there.
    api.get.mockResolvedValue(checkedIn());
    viewingAs.set(true);
    await until(
      () => fixture.nativeElement.querySelector('.fstate')?.textContent === '1 member checked in',
      () => fixture.detectChanges(),
    );
    expect(links()).toContain('Check in');
    expect(links()).not.toContain('Check out');
  });
  it('words the physical state by count', () => {
    const stay = (member_id: string, state: string) => ({ member_id, state });
    expect(physicalStateLine({ stays: [], transfers: [] })).toBe('Registered · not checked in');
    expect(physicalStateLine({ stays: [stay('a', 'present'), stay('b', 'present'), stay('c', 'departed')], transfers: [] })).toBe(
      '2 members checked in · 1 member checked out',
    );
    expect(physicalStateLine({ stays: [stay('a', 'in_transit')], transfers: [{}] })).toBe('1 member in transit');
    expect(physicalCounts({ stays: [stay('a', 'departed')], transfers: [] }).present).toBe(0);
  });
});

/** Kim, 16 Dec 2026: one main button that follows the family, and Open family; the rest is on the family's page. */
describe('family identity registry: the selected family’s next step', () => {
  const stay = (member_id: string, state = 'present') => ({ member_id, state });
  const four = (stays: object[], transfers: object[] = []): EvacBundle => {
    const f = family();
    f.display = {
      family_name: 'Sample',
      members: ['Juan', 'Ana', 'Liza', 'Teo'].map((n, i) => ({ member_id: n, name: n + ' Sample', is_head: !i })),
    };
    f.aggregate.state = { stays, transfers } as never;
    return f;
  };
  it.each([
    ['no one in', [], [], ['Check in', 'Open family']],
    ['everyone checked out', ['Juan', 'Ana', 'Liza', 'Teo'].map((m) => stay(m, 'departed')), [], ['Check in', 'Open family']],
    ['some in', [stay('Juan'), stay('Ana')], [], ['Check in the other 2', 'Check out', 'Open family']],
    ['one left', [stay('Juan'), stay('Ana'), stay('Liza')], [], ['Check in Teo', 'Check out', 'Open family']],
    ['everyone in', ['Juan', 'Ana', 'Liza', 'Teo'].map((m) => stay(m)), [], ['Check out', 'Open family']],
    // Someone on the way to another center can't be checked in here.
    ['the rest on the way', [stay('Juan'), stay('Ana'), stay('Liza'), stay('Teo', 'in_transit')], [], ['Check out', 'Open family']],
    ['all held for a transfer', [], [{ state: 'reserved', member_ids: ['Juan', 'Ana', 'Liza', 'Teo'] }], ['Open family']],
  ])('%s', async (_, stays, transfers, want) => {
    const { page } = await setup('family');
    expect(page.nextSteps(four(stays, transfers)).map((s) => s.text)).toEqual(want);
  });
  it('shows them on the card, the first one as the main button, and says how many are in', async () => {
    const { page, fixture, api, current } = await setup('registry');
    api.list.mockResolvedValue({ items: [four([stay('Juan'), stay('Ana')])], next_cursor: null });
    page.refreshRegistry();
    const links = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.bpanel .next a'));
    await until(
      () => links().length === 3,
      () => fixture.detectChanges(),
    );
    expect(links().map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/evacuee-monitoring/registry-a/arrival',
      '/sakuna/evacuee-monitoring/checkout/registry-a',
      '/sakuna/evacuee-monitoring/family/registry-a',
    ]);
    expect(links().map((a) => a.classList.contains('primary'))).toEqual([true, false, false]);
    expect(fixture.nativeElement.querySelector('.bpanel .loc')!.textContent).toBe('2 of 4 members checked in');
    // Live run H1.16: the panel names the family, and under a short list it takes the page's width.
    const named = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.bpanel .mlist li .t')).map((x) => x.textContent);
    expect(named).toEqual(['Juan Sample', 'Ana Sample', 'Liza Sample', 'Teo Sample']);
    expect(fixture.nativeElement.querySelector('.bsplit.few > .bpanel')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.bhead button')!.textContent).toBe('Refresh');
    // Without Manage evacuation only the family's page is offered.
    current.set(person('actor', ['View']));
    expect(page.nextSteps(four([])).map((s) => s.text)).toEqual(['Open family']);
  });
  it('D8 (25 Dec 2026): a family whose household record can’t be read says why, never “0 members”, and offers no page that is refused too', async () => {
    const { page, fixture, api } = await setup('registry');
    // The newer server lists it with no members and its own reason; an older one never sends family_check.
    const unread = (code: string): EvacBundle => ({
      ...four([stay('Juan')]),
      display: { family_name: 'Sample', members: [] },
      identity_current: false,
      family_check: { code, message: 'Current resident identity is unavailable' },
    });
    api.list.mockResolvedValue({ items: [unread('EVAC_IDENTITY_INCONSISTENT')], next_cursor: null });
    page.refreshRegistry();
    const panel = () => (fixture.nativeElement as HTMLElement).querySelector('.bpanel');
    await until(
      () => !!panel()?.querySelector('.note'),
      () => fixture.detectChanges(),
    );
    expect(panel()!.querySelector('.note')!.textContent).toContain('This household record needs correcting first');
    for (const wrong of ['Current members', 'Family head', 'Not recorded', 'Current resident identity is unavailable'])
      expect(panel()!.textContent).not.toContain(wrong);
    // Its own page reads the same household record, so the server refuses that one as well.
    expect(panel()!.querySelector('.next')).toBeNull();
    expect(fixture.nativeElement.querySelector('.blist tbody .tag')!.textContent).toBe('Family record needs fixing');
    // What is known of the family still shows: one of them is at a center.
    expect(panel()!.querySelector('.loc')!.textContent).toBe('1 member checked in');
    expect(familyCheckText(unread('EVAC_ACCOUNT_BLOCKED'))).toContain('turned off or missing, so its members can’t be shown');
    expect(familyCheckText(four([]))).toBe('');
  });
  it('test matrix D10.2: a name search finds families by family or member name among those loaded', async () => {
    const { page, fixture, api } = await setup('registry');
    const named = (id: string, family_name: string, members: string[]): EvacBundle => {
      const f = family();
      f.aggregate = { ...f.aggregate, id };
      f.display = { family_name, members: members.map((n, i) => ({ member_id: id + i, name: n, is_head: !i })) };
      return f;
    };
    api.list.mockResolvedValue({
      items: [named('f1', 'Dumalagan', ['Rogelio Dumalagan', 'Marites Dumalagan']), named('f2', 'Sample', ['Rosa Sample'])],
      next_cursor: 'page-2',
    });
    page.refreshRegistry();
    const el = fixture.nativeElement as HTMLElement,
      names = () => Array.from(el.querySelectorAll('.blist tbody .t')).map((t) => t.textContent);
    await until(
      () => names().length === 2,
      () => fixture.detectChanges(),
    );
    const box = el.querySelector<HTMLInputElement>('.evf input[type="search"]')!;
    box.value = 'marites';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(names()).toEqual(['Dumalagan']);
    expect(el.querySelector('#ev-h .bnote')!.textContent).toBe('1 of 2 shown');
    expect(el.querySelector('.bpanel h2')!.textContent).toBe('Dumalagan');
    box.value = 'nobody';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(names()).toEqual([]);
    expect(el.textContent).toContain('No family or member named “nobody” among the 2 loaded. Show more families to look further.');
    expect(el.textContent).not.toContain('No families registered in your area yet.');
    // Edge matrix K5 (24 Dec 2026): case, spaces and accents don't matter, as on Check in a family.
    for (const typed of ['DUMALAGAN ', 'rogélio']) {
      box.value = typed;
      box.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(names()).toEqual(['Dumalagan']);
    }
  });
});

describe('Edge matrix M5 (24 Dec 2026): the families list keeps to the person’s barangays', () => {
  it('lists only families of the barangays in scope, follows the header choice, and counts only those', async () => {
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 'synthetic-unit-session', sessionId: 'session-a' }));
    const current = signal(person()),
      signedIn = signal<Person | null>(person()),
      scope = signal<string[] | null>(['Tawad']);
    const of = (id: string, barangay_id: string, family_name: string): EvacBundle => {
      const f = family();
      f.aggregate = { ...f.aggregate, id, barangay_id };
      f.display = { family_name, members: [{ member_id: id + '-m', name: family_name + ' head', is_head: true }] };
      return f;
    };
    const api = {
      context: vi.fn().mockResolvedValue({
        office_ids: ['office-a'],
        receiving_centre_ids: [],
        admission: 'unavailable',
        relief: 'unavailable',
        server_time: 'now',
      }),
      list: vi.fn().mockResolvedValue({
        items: [of('f1', 'id-tawad', 'Sample Tawad family'), of('f2', 'id-matanglad', 'Sample Matanglad family')],
        next_cursor: null,
      }),
    };
    TestBed.configureTestingModule({
      imports: [LiveEvacuees],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: new BehaviorSubject(new Map()), snapshot: { data: { view: 'registry' }, paramMap: new Map() } },
        },
        {
          provide: AccessService,
          useValue: { current, signedIn, viewingAs: signal(false), mode: 'api', scopeFilter: signal('ALL'), barangaysFor: () => scope() },
        },
        { provide: EvacuationApi, useValue: api },
        { provide: SakunaAnalyticsApi, useValue: { centres: vi.fn().mockReturnValue(new Promise(() => {})) } },
        officeHint({ offices: 1, extra: null }).provider,
        {
          provide: BarangayIds,
          useValue: {
            byName: async () =>
              new Map([
                ['Tawad', 'id-tawad'],
                ['Matanglad', 'id-matanglad'],
              ]),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveEvacuees),
      page = fixture.componentInstance,
      text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () => page.listed() && !page.busy() && text().includes('Sample Tawad family'),
      () => fixture.detectChanges(),
    );
    expect(page.rows().map((r) => r.aggregate.id)).toEqual(['f1']);
    expect(text()).not.toContain('Sample Matanglad family');
    expect(page.figures().find((f) => f.label === 'Registered families')?.value).toBe('1');
    // Whole LGU: both.
    scope.set(null);
    await until(
      () => page.rows().length === 2,
      () => fixture.detectChanges(),
    );
    // A barangay with no family here: none, and the list says so.
    scope.set(['Bacolod']);
    await until(
      () => page.rows().length === 0 && text().includes('No families registered in your area yet.'),
      () => fixture.detectChanges(),
    );
  });
});

describe('FI-14 (24 Dec 2026): When starts at this minute', () => {
  it('is the Manila date and time to the minute, which the form sends with +08:00', () => {
    expect(aidNow(Date.UTC(2026, 11, 24, 3, 15, 42))).toBe('2026-12-24T11:15');
    expect(aidTime(aidNow(Date.UTC(2026, 11, 24, 3, 15, 42)))).toBe('2026-12-24T11:15:00+08:00');
  });
});

describe('FI-51 (24 Dec 2026): the families list narrows by center, barangay, group and status', () => {
  const at = (
    id: string,
    barangay_id: string,
    stays: { state: string; centre?: string }[],
    groups: string[] = [],
    current = true,
  ): EvacBundle => {
    const f = family();
    f.aggregate = {
      ...f.aggregate,
      id,
      barangay_id,
      state: {
        stays: stays.map((x, i) => ({
          member_id: id + '-m' + i,
          family_id: id,
          state: x.state,
          placement: x.centre ? { centre_id: x.centre, room_id: 'room-a' } : null,
        })),
        transfers: [],
      },
    };
    f.display = { family_name: 'Sample ' + id + ' family', members: [{ member_id: id + '-m0', name: 'Sample head', is_head: true }] };
    f.private_needs = { members: [Object.fromEntries([['individual_id', id + '-m0'], ...groups.map((g) => [g, 'yes'])])] };
    f.identity_current = current;
    return f;
  };
  const inside = at('f1', 'id-tawad', [{ state: 'present', centre: 'c1' }], ['senior']),
    left = at('f2', 'id-bara', [{ state: 'departed' }], ['infant']),
    never = at('f3', 'id-tawad', [], [], false),
    moving = at('f4', 'id-bara', [{ state: 'in_transit' }, { state: 'present', centre: 'c2' }], ['pwd']);

  it('reads each family’s status, groups and centers', () => {
    expect(
      ['inside', 'transit', 'left', 'none', 'changed'].map((s) =>
        [inside, left, never, moving].filter((f) => inStatus(f, s)).map((f) => f.aggregate.id),
      ),
    ).toEqual([['f1', 'f4'], ['f4'], ['f2'], ['f3'], ['f3']]);
    expect([...familyGroups(inside.private_needs)]).toEqual(['senior']);
    expect([...familyGroups(null)]).toEqual([]);
    expect(centresOf(moving)).toEqual(['c2']);
    expect(evacFilterOf(convertToParamMap({ status: 'inside', group: 'nope', center: 'c1' }))).toEqual({
      center: 'c1',
      barangay: '',
      group: '',
      status: 'inside',
    });
  });

  it('Edge matrix O10 (25 Dec 2026): an older link’s name search works once and leaves the address; what is typed never goes there', async () => {
    const go = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    const x = await mount({ q: 'f2' });
    expect(x.el.querySelector<HTMLInputElement>('.evf input[type="search"]')!.value).toBe('f2');
    expect(x.page.shownRows().map((r) => r.aggregate.id)).toEqual(['f2']);
    await until(
      () => go.mock.calls.length > 0,
      () => x.fixture.detectChanges(),
    );
    expect(go.mock.lastCall![1]).toMatchObject({ queryParams: { q: null }, queryParamsHandling: 'merge', replaceUrl: true });
    x.page.query.set('f4 ');
    await until(
      () => x.page.shownRows()[0]?.aggregate.id === 'f4',
      () => x.fixture.detectChanges(),
    );
    expect(go).toHaveBeenCalledOnce();
    // The page's own filter boxes change the address and leave the search; a link to the list clears it.
    const opening = (info?: string) =>
      Object.defineProperty(TestBed.inject(Router), 'currentNavigation', { configurable: true, value: () => ({ extras: { info } }) });
    opening('filter');
    x.qp.next(convertToParamMap({ status: 'inside' }));
    expect(x.page.query()).toBe('f4 ');
    opening();
    x.qp.next(convertToParamMap({}));
    expect(x.page.query()).toBe('');
    x.page.query.set('f4');
    x.fixture.detectChanges();
    // Another person's list starts with no search.
    const access = TestBed.inject(AccessService) as unknown as { current: WritableSignal<Person> };
    access.current.update((p) => ({ ...p, id: 'someone-else' }));
    await until(
      () => x.page.query() === '',
      () => x.fixture.detectChanges(),
    );
  });

  async function mount(query: Record<string, string>) {
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 'synthetic-unit-session', sessionId: 'session-a' }));
    const who: Person = {
      ...person(),
      tabs: { sakuna: { subs: ['evacuee-monitoring', 'centre-readiness'], items: { 'Evacuee monitoring': actions } } },
    };
    const qp = new BehaviorSubject(convertToParamMap(query));
    TestBed.configureTestingModule({
      imports: [LiveEvacuees],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(new Map()),
            queryParamMap: qp,
            snapshot: { data: { view: 'registry' }, paramMap: new Map(), queryParamMap: convertToParamMap(query) },
          },
        },
        {
          provide: AccessService,
          useValue: {
            current: signal(who),
            signedIn: signal(who),
            viewingAs: signal(false),
            mode: 'api',
            scopeFilter: signal('ALL'),
            barangaysFor: () => null,
          },
        },
        {
          provide: EvacuationApi,
          useValue: {
            context: vi.fn().mockResolvedValue({
              office_ids: ['office-a'],
              receiving_centre_ids: [],
              admission: 'unavailable',
              relief: 'unavailable',
              server_time: 'now',
            }),
            list: vi.fn().mockResolvedValue({ items: [inside, left, never, moving], next_cursor: null }),
          },
        },
        { provide: SakunaAnalyticsApi, useValue: { centres: vi.fn().mockReturnValue(new Promise(() => {})) } },
        officeHint({ offices: 1, extra: null }).provider,
        {
          provide: BarangayIds,
          useValue: {
            byName: async () =>
              new Map([
                ['Tawad', 'id-tawad'],
                ['Bara', 'id-bara'],
              ]),
          },
        },
        {
          provide: CentreReadinessApi,
          useValue: {
            centres: vi.fn().mockResolvedValue({
              items: [
                { id: 'c1', name: 'Sample Center: Tawad', barangay: 'Tawad', profile_revision: 1 },
                { id: 'c2', name: 'Sample Center: Bara', barangay: 'Bara', profile_revision: 1 },
              ],
              next_cursor: null,
            }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveEvacuees),
      page = fixture.componentInstance,
      el = fixture.nativeElement as HTMLElement;
    await until(
      () => page.listed() && !page.busy() && page.centreOptions()[0]?.name === 'Sample Center: Bara' && page.barangayOptions().length === 2,
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page, el, qp };
  }
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('opens on the filters in the address, offers only what the loaded families have, and keeps a change in the address', async () => {
    const { fixture, page, el, qp } = await mount({ status: 'inside' });
    const names = () => page.shownRows().map((c) => c.aggregate.id);
    expect(names()).toEqual(['f1', 'f4']);
    expect(el.querySelector('#ev-h .bnote')!.textContent).toContain('2 of 4 shown');
    const labels = Array.from(el.querySelectorAll('.evf label > span')).map((s) => s.textContent);
    expect(labels).toEqual(['Center', 'Barangay', 'Group', 'Status']);
    expect(page.centreOptions().map((o) => o.name)).toEqual(['Sample Center: Bara', 'Sample Center: Tawad']);
    // Pregnant is not on these family records, so it is not offered.
    expect(page.groupOptions().map((g) => g.key)).toEqual(['senior', 'pwd', 'infant']);
    // Each figure opens the list on the families it counts.
    const fig = (label: string) => page.figures().find((f) => f.label === label)!;
    expect([fig('Checked in now').value, fig('In transit').value, fig('Family details changed').value]).toEqual(['2', '1', '1']);
    expect(fig('Checked in now').query).toEqual({ status: 'inside' });
    // A choice is written to the address (replacing it), merged with the others.
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const centre = el.querySelector<HTMLSelectElement>('.evf label select')!;
    centre.value = 'c1';
    centre.dispatchEvent(new Event('change'));
    expect(nav).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { center: 'c1' }, queryParamsHandling: 'merge', replaceUrl: true }),
    );
    // The address is what the list follows.
    qp.next(convertToParamMap({ status: 'inside', center: 'c1' }));
    fixture.detectChanges();
    expect(names()).toEqual(['f1']);
    qp.next(convertToParamMap({ barangay: 'Bara', group: 'infant' }));
    fixture.detectChanges();
    expect(names()).toEqual(['f2']);
    qp.next(convertToParamMap({ status: 'none', group: 'senior' }));
    fixture.detectChanges();
    expect(names()).toEqual([]);
    expect(el.textContent).toContain('No family matches these filters among the 4 loaded.');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.bhead .evb button'))
      .find((b) => b.textContent!.includes('Clear filters'))!
      .click();
    expect(nav).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: { center: null, barangay: null, group: null, status: null } }),
    );
  });
});

/** Every request read "Requested" for good, whatever was done since, and nothing said what closes one. */
describe('C10 (25 Dec 2026): help the family asked for in the app', () => {
  beforeEach(() => sessionStorage.clear());
  const asked = (id: string, created_at: string): EvacRequest => ({
    id,
    version: 1,
    created_at,
    updated_at: created_at,
    aggregate_id: 'registry-a',
    owner_user_id: 'user-a',
    request: 'Sample request ' + id,
    state: 'requested',
  });
  const given = (id: string, created_at: string, occurred_at = created_at): EvacAssistance => ({
    ...assistance(),
    id,
    created_at,
    updated_at: created_at,
    occurred_at,
  });
  const morning = asked('r1', '2026-12-25T01:00:00.000Z'),
    noon = asked('r2', '2026-12-25T04:00:00.000Z');
  async function open(requests: EvacRequest[], records: EvacAssistance[], next: string | null = null) {
    const s = await setup();
    await until(
      () => !s.page.busy() && !!s.page.record(),
      () => s.fixture.detectChanges(),
    );
    s.api.requests.mockResolvedValue({ items: requests, next_cursor: null });
    s.api.assistance.mockResolvedValue({ items: records, next_cursor: next });
    s.page.refreshFamily();
    await waitIdle(s.page);
    s.fixture.detectChanges();
    const card = () => (s.fixture.nativeElement as HTMLElement).querySelector('section[aria-labelledby="req-h"]') as HTMLElement;
    const rows = () => Array.from(card().querySelectorAll('.arow')).map((x) => x.textContent!.replace(/\s+/g, ' ').trim());
    return { ...s, card, rows };
  }
  it('reads Answered, with the date, once assistance was recorded after it; the next record answers the newer one', async () => {
    const before = given('a1', '2026-12-24T09:00:00.000Z'),
      after = given('a2', '2026-12-25T02:41:00.000Z'),
      later = given('a3', '2026-12-25T03:00:00.000Z');
    const { page, api, fixture, card, rows } = await open([morning, noon], [before, after, later]);
    expect(rows()[0]).toContain('Answered');
    // The first one recorded after it, in Milagros time.
    expect(rows()[0]).toContain('answered ' + page.when(after.created_at));
    expect(rows()[0]).toContain('10:41 AM');
    expect(rows()[1]).toContain('Requested');
    expect(rows()[1]).not.toMatch(/answered/i);
    expect(card().textContent).toContain('Recording the assistance given closes a request');
    api.assistance.mockResolvedValue({ items: [before, after, later, given('a4', '2026-12-25T05:00:00.000Z')], next_cursor: null });
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    fixture.detectChanges();
    expect(rows()[1]).toContain('Answered');
    expect(card().textContent).not.toContain('Requested');
  });
  it('help given before the request and typed in after it is no answer; help in the same minute is', async () => {
    // Asked at 12:00 noon; blankets given at 11:30 AM were typed in at 12:10 PM.
    const early = given('a1', '2026-12-25T04:10:00.000Z', '2026-12-25T11:30:00+08:00'),
      asked = { ...noon, created_at: '2026-12-25T04:00:42.000Z' };
    const first = await open([asked], [early]);
    expect(first.rows()[0]).toContain('Requested');
    expect(first.rows()[0]).not.toMatch(/answered/i);
    TestBed.resetTestingModule();
    const second = await open([asked], [early, given('a2', '2026-12-25T04:20:00.000Z', '2026-12-25T12:00:00+08:00')]);
    expect(second.rows()[0]).toContain('Answered');
    expect(second.rows()[0]).toContain('12:00 PM');
  });
  it('help already on record when a request comes in is no answer to it, also within the same minute (26 Dec 2026)', async () => {
    // Blankets given at 12:00 noon were recorded at 12:00:20; at 12:00:42 the family asks for something else.
    const { rows } = await open(
      [{ ...noon, created_at: '2026-12-25T04:00:42.000Z' }],
      [given('a1', '2026-12-25T04:00:20.000Z', '2026-12-25T12:00:00+08:00')],
    );
    expect(rows()[0]).toContain('Requested');
    expect(rows()[0]).not.toMatch(/answered/i);
  });
  it('with more assistance records than the ones shown, an open request says where its answer may be', async () => {
    const { rows } = await open([noon], [given('a1', '2026-12-24T09:00:00.000Z')], 'page-2');
    expect(rows()[0]).toContain('Requested');
    expect(rows()[0]).toContain('press More assistance records to see whether it was answered');
  });
  it('without a request it says when one shows here and what closes it', async () => {
    const { card } = await open([], []);
    expect(card().textContent).toContain(
      'When the family asks for help in the app, it shows here. Recording the assistance given closes it.',
    );
  });
});

describe('Edge case N14 (25 Dec 2026): a link to a family that is not there', () => {
  beforeEach(() => sessionStorage.clear());
  it('says so in place of the page, with the way back to the families', async () => {
    const { page, fixture } = await setup(
      'family',
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid uuid' }]),
    );
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.missing()).toBe(true);
    expect(page.error()).toBe('');
    expect(el.querySelector('app-not-here')!.textContent).toContain('That family is not here');
    expect(el.querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring');
    expect(el.querySelector('app-page-frame')).toBeNull();
  });
});

describe('A4 (25 Dec 2026): a dropped line or a failed read never empties a family’s page', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());
  const network = () => new ApiError(0, 'NETWORK', 'server words');
  const CHANGED = 'This family’s record changed in the meantime. What you typed is kept on the newer version. Check it, then save it.';
  /** The family open on the page, with one follow-up still to be done. */
  async function open(read?: ApiError) {
    const s = await setup('family', read),
      el = s.fixture.nativeElement as HTMLElement;
    const settle = (ready: () => boolean) => until(ready, () => s.fixture.detectChanges());
    const button = (name: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === name);
    const box = (name: string) => el.querySelector<HTMLInputElement>(`form [name="${name}"]`)!;
    const type = (name: string, value: string) => {
      box(name).value = value;
      box(name).dispatchEvent(new Event('input', { bubbles: true }));
      s.fixture.detectChanges();
    };
    s.api.assistance.mockResolvedValue({ items: [assistance()], next_cursor: null });
    s.fixture.detectChanges();
    if (!read) {
      s.page.refreshFamily();
      await settle(() => !s.page.busy() && s.page.assistance().length === 1);
    }
    return { ...s, el, settle, button, box, type };
  }
  it('keeps the family and what was typed in view, saves nothing, and Try again reads it with the text still there', async () => {
    const { page, api, el, settle, button, box, type } = await open();
    type('kind', 'Food pack');
    window.dispatchEvent(new Event('offline'));
    await settle(() => !!button('Try again'));
    expect(el.textContent).toContain('You’re offline, so this family can’t be refreshed.');
    expect(el.querySelector('#fam-h')!.textContent).toBe('Synthetic canonical family');
    expect(el.textContent).toContain('Administrative support');
    expect(box('kind').value).toBe('Food pack');
    expect(el.querySelector('.aidform fieldset')!.hasAttribute('disabled')).toBe(true);
    page.saveAssistance();
    expect(api.recordAssistance).not.toHaveBeenCalled();
    api.get.mockResolvedValue(family(2));
    button('Try again')!.click();
    await settle(() => page.record()?.aggregate.version === 2 && !page.busy());
    expect(page.aid().kind).toBe('Food pack');
    expect(el.querySelector('.aidform fieldset')!.hasAttribute('disabled')).toBe(false);
    expect(el.textContent).not.toContain('You’re offline');
    expect(button('Try again')).toBeUndefined();
    // The family had changed since: what was typed would save on that newer version, so the page says so.
    expect(page.notice()).toBe(CHANGED);
    // It is still not saved, so leaving the family asks.
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.typed.leave()).toBe(false);
  });
  it('reads the family by itself when the line is back; a half-written follow-up stays open on its row as it is now', async () => {
    const { page, api, el, settle, button, box, type } = await open();
    button('Mark follow-up done')!.click();
    await settle(() => !!box('completion-source'));
    type('completion-source', 'Handed over at the hall');
    api.assistance.mockResolvedValue({ items: [{ ...assistance(), version: 5 }], next_cursor: null });
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    await settle(() => page.completing()?.version === 5 && !page.busy());
    expect(page.completionSource()).toBe('Handed over at the hall');
    expect(el.textContent).not.toContain('You’re offline');
    el.querySelector<HTMLButtonElement>('form.member button')!.click();
    await settle(() => api.completeAssistance.mock.calls.length === 1);
    expect(api.completeAssistance.mock.calls[0][1]).toBe('Handed over at the hall');
    expect(api.completeAssistance.mock.calls[0][2].expected_version).toBe(5);
  });
  it('says so when someone else marked that follow-up done in the meantime', async () => {
    const { page, api, settle, button, box, type } = await open();
    button('Mark follow-up done')!.click();
    await settle(() => !!box('completion-source'));
    type('completion-source', 'Handed over at the hall');
    api.assistance.mockResolvedValue({ items: [assistance(2)], next_cursor: null });
    button('Refresh')!.click();
    await settle(() => page.assistance()[0]?.version === 2 && !page.busy());
    expect(page.completing()).toBeNull();
    expect(page.notice()).toContain('Someone already marked that follow-up done');
  });
  it('Refresh keeps what was typed; when it fails, the family stays, says it is not refreshed and offers Try again', async () => {
    const { page, api, el, settle, button, type } = await open();
    type('kind', 'Food pack');
    api.get.mockResolvedValue(family(2));
    button('Refresh')!.click();
    await settle(() => page.record()?.aggregate.version === 2 && !page.busy());
    expect(page.aid().kind).toBe('Food pack');
    expect(button('Try again')).toBeUndefined();
    api.context.mockRejectedValueOnce(network());
    button('Refresh')!.click();
    await settle(() => !!page.error() && !page.busy());
    expect(el.querySelector('#fam-h')!.textContent).toBe('Synthetic canonical family');
    expect(el.textContent).toContain('This family couldn’t be refreshed. You see it as it was last read, and what you typed is kept.');
    expect(page.aid().kind).toBe('Food pack');
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
    button('Try again')!.click();
    await settle(() => !page.error() && !page.busy());
    expect(el.textContent).not.toContain('couldn’t be refreshed');
    expect(button('Try again')).toBeUndefined();
  });
  it('a first read that failed offers Try again, which opens the family', async () => {
    const { page, api, settle, button } = await open(network());
    expect(page.error()).not.toBe('');
    api.get.mockResolvedValue(family());
    button('Try again')!.click();
    await settle(() => !!page.record() && !page.busy());
    expect(page.error()).toBe('');
    expect(button('Try again')).toBeUndefined();
  });
  it('a server that is out hides the family as before; what was typed comes back with it', async () => {
    const { page, api, settle, button, type } = await open();
    type('kind', 'Food pack');
    api.context.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'withheld'));
    button('Refresh')!.click();
    await settle(() => !page.record() && !page.busy());
    expect(page.shown()).toBeNull();
    expect(page.aid().kind).toBe('');
    button('Try again')!.click();
    await settle(() => !!page.record() && !page.busy());
    expect(page.aid().kind).toBe('Food pack');
    expect(page.notice()).toBe('What you typed before is back. Check it, then save it.');
  });
  it('the families list comes back by itself when the line does', async () => {
    const { page, fixture, api } = await setup('registry'),
      settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
    await settle(() => page.listed() && !page.busy());
    window.dispatchEvent(new Event('offline'));
    fixture.detectChanges();
    // P3-7 (26 Dec 2026): on a weak signal the line drops often; the families stay, and the list says from when it is.
    expect(page.rows()).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('You’re offline. The list of families comes up to date by itself');
    expect(fixture.nativeElement.textContent).toMatch(/This list is from .+ [AP]M and may be out of date\./);
    window.dispatchEvent(new Event('online'));
    await settle(() => !page.stale() && !page.busy());
    expect(page.rows()).toHaveLength(1);
    expect(page.notice()).toBe('');
    expect(fixture.nativeElement.textContent).not.toContain('may be out of date');
    expect(api.list).toHaveBeenCalledTimes(2);
  });
  it('P3-7 (26 Dec 2026): Refresh keeps the families while it reads and when that fails, and says from when they are', async () => {
    const { page, fixture, api } = await setup('registry'),
      el = fixture.nativeElement as HTMLElement,
      settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges()),
      refresh = () => el.querySelector<HTMLButtonElement>('.bhead .evb button:last-child')!;
    await settle(() => page.listed() && !page.busy());
    const figures = page.figures();
    api.list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    refresh().click();
    fixture.detectChanges();
    expect(refresh().textContent).toBe('Reading…');
    expect(el.querySelectorAll('.blist tbody tr')).toHaveLength(1);
    await settle(() => !!page.error() && !page.busy());
    expect(el.querySelectorAll('.blist tbody tr')).toHaveLength(1);
    expect(page.figures()).toEqual(figures);
    expect(el.textContent).toMatch(/This list is from .+ [AP]M and may be out of date\./);
    refresh().click();
    await settle(() => !page.stale() && !page.busy());
    expect(page.error()).toBe('');
    expect(el.textContent).not.toContain('may be out of date');
  });
  it('a refused follow-up takes the reader to the reason above the family', async () => {
    const { page, api, el, settle, button, box, type } = await open();
    api.completeAssistance.mockRejectedValueOnce(new ApiError(409, 'EVAC_RULE_SAMPLE', 'This follow-up is closed.'));
    button('Mark follow-up done')!.click();
    await settle(() => !!box('completion-source'));
    type('completion-source', 'Handed over at the hall');
    el.querySelector<HTMLButtonElement>('form.member button')!.click();
    await settle(() => !!page.error() && !page.busy());
    expect(document.activeElement!.getAttribute('role')).toBe('alert');
    expect(document.activeElement!.textContent).toBe(page.error());
    expect(page.completionSource()).toBe('Handed over at the hall');
  });
  it('a newer version takes the reader to its card, leaves nothing locked, and Keep what I typed saves on that version', async () => {
    const { page, api, el, settle, button, type } = await open();
    type('kind', 'Food pack');
    type('provider', 'Barangay desk');
    type('follow-up', 'None');
    api.recordAssistance.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    button('Save assistance')!.click();
    await settle(() => page.conflict() && !page.busy());
    const card = document.activeElement!;
    expect(card.querySelector('h2')?.textContent).toBe('Someone saved a newer version of this family');
    expect(card.textContent).toContain('Nothing was saved.');
    expect(el.textContent).not.toContain('didn’t finish clearly');
    expect(sessionStorage.getItem('milagros-s06-pending:actor:session-a')).toBeNull();
    api.get.mockResolvedValue(family(4));
    button('Keep what I typed')!.click();
    await settle(() => page.record()?.aggregate.version === 4 && !page.busy());
    expect(page.conflict()).toBe(false);
    expect(page.aid()).toMatchObject({ kind: 'Food pack', provider: 'Barangay desk', follow_up: 'None' });
    expect(page.notice()).toBe('What you typed is kept on the newer version. Check it, then save it.');
    button('Save assistance')!.click();
    await settle(() => api.recordAssistance.mock.calls.length === 2);
    expect(api.recordAssistance.mock.calls[1][2].expected_version).toBe(4);
  });
  it('a plan keeps its typed boxes on the plan as saved now, without members who left the family', async () => {
    const two = (version: number): EvacBundle => ({
      ...family(version),
      display: { ...display, members: [...display.members, { member_id: 'member-b', name: 'Synthetic child', is_head: false }] },
    });
    const { page, api, fixture } = await setup('preparation'),
      el = fixture.nativeElement as HTMLElement,
      settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
    api.get.mockResolvedValue(two(2));
    page.refreshFamily();
    await settle(() => page.record()?.aggregate.version === 2 && !page.busy());
    asTyped(el, () => {
      page.selectMember('member-a', true);
      page.selectMember('member-b', true);
      page.setPreparation('destination', 'Covered court');
    });
    api.get.mockResolvedValue(family(3));
    page.refreshFamily();
    await settle(() => page.record()?.aggregate.version === 3 && !page.busy());
    expect(page.preparationFields()).toMatchObject({ member_ids: ['member-a'], destination: 'Covered court' });
    expect(page.typed.dirty()).toBe(true);
  });
  /** A saved plan open on the page, its destination typed over and not saved. */
  async function openPlan() {
    const s = await setup('preparation'),
      settle = (ready: () => boolean) => until(ready, () => s.fixture.detectChanges());
    s.params.next(
      new Map([
        ['id', 'registry-a'],
        ['draftId', 'draft-a'],
      ]),
    );
    await settle(() => !!s.page.preparation() && !s.page.busy());
    asTyped(s.fixture.nativeElement as HTMLElement, () => s.page.setPreparation('destination', 'Covered court'));
    return { ...s, settle };
  }
  it('a plan someone else saved while the line was down: the page says so, and their other boxes are kept', async () => {
    const { page, api, settle } = await openPlan();
    window.dispatchEvent(new Event('offline'));
    api.preparation.mockResolvedValue({ ...preparation(), version: 2, destination: 'School gym', follow_up: 'Bring water' });
    window.dispatchEvent(new Event('online'));
    await settle(() => page.preparation()?.version === 2 && !page.busy());
    expect(page.preparationFields()).toMatchObject({ member_ids: ['member-a'], destination: 'Covered court', follow_up: 'Bring water' });
    expect(page.notice()).toBe(CHANGED);
    page.savePreparation();
    await settle(() => api.editPreparation.mock.calls.length === 1 && !page.busy());
    expect(api.editPreparation.mock.calls[0][2].expected_version).toBe(2);
  });
  it('a plan that couldn’t be read again stays as it was with what was typed, never an empty form', async () => {
    const { page, api, settle } = await openPlan();
    api.get.mockResolvedValue(family(2));
    api.preparation.mockRejectedValueOnce(network());
    page.refreshFamily();
    await settle(() => !!page.error() && !page.busy());
    expect(page.record()?.aggregate.version).toBe(1);
    expect(page.preparationFields()).toMatchObject({
      member_ids: ['member-a'],
      destination: 'Covered court',
      follow_up: 'Draft follow-up',
    });
    expect(page.notice()).toBe('This family couldn’t be refreshed. You see it as it was last read, and what you typed is kept.');
    page.refreshFamily();
    await settle(() => !page.error() && !page.busy());
    expect(page.record()?.aggregate.version).toBe(2);
    expect(page.preparationFields().destination).toBe('Covered court');
  });

  const STILL_HERE =
    'What you typed is still here, but your last save may already be in. Press Try the same save again: it’s never recorded twice.';
  /** Assistance typed and saved, and the line broke before the answer: the server may have it. */
  async function saveUnanswered() {
    const s = await open();
    s.type('kind', 'Food pack');
    s.type('provider', 'Barangay desk');
    s.type('follow-up', 'None');
    s.api.recordAssistance.mockRejectedValueOnce(network());
    s.button('Save assistance')!.click();
    await s.settle(() => !!s.page.pendingRef() && !s.page.busy());
    return { ...s, sent: s.api.recordAssistance.mock.calls[0] };
  }
  it('a save without an answer comes back as that very save after signing in again, never as text to save as new', async () => {
    const { page, api, fixture, settle, button, sent } = await saveUnanswered();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.typed.leave()).toBe(false);
    expect(window.confirm).toHaveBeenCalledWith(
      'Your last save may already be in. Leave this page without checking it, and discard what you typed?',
    );
    // It is in: the family moved to its next version. Read again, the page still knows which save it waits for.
    api.get.mockResolvedValue(family(2));
    button('Refresh')!.click();
    await settle(() => page.record()?.aggregate.version === 2 && !page.busy());
    expect(page.aid().kind).toBe('Food pack');
    expect(page.notice()).toBe(STILL_HERE);
    // Then the session ends. The same person signs in again (another session) and opens the family.
    api.context.mockRejectedValueOnce(new ApiError(401, 'SESSION_REVOKED', 'ended'));
    button('Refresh')!.click();
    await settle(() => !page.shown() && !page.busy());
    fixture.destroy();
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 'synthetic-unit-session', sessionId: 'session-b' }));
    const again = TestBed.createComponent(LiveEvacuees),
      next = again.componentInstance,
      ready = (done: () => boolean) => until(done, () => again.detectChanges());
    await ready(() => next.aid().kind === 'Food pack' && !next.busy());
    expect(next.notice()).toBe(STILL_HERE);
    expect(next.canWrite('Record evacuee assistance')).toBe(false);
    const buttons = Array.from((again.nativeElement as HTMLElement).querySelectorAll('button'));
    buttons.find((b) => b.textContent!.trim() === 'Try the same save again')!.click();
    await ready(() => api.recordAssistance.mock.calls.length === 2 && !next.busy());
    // The same reference, version and details, which the server answers with what it recorded the first time.
    expect(api.recordAssistance.mock.calls[1]).toEqual(sent);
    expect(next.aid().kind).toBe('');
    expect(next.pendingRef()).toBeNull();
    expect(next.canWrite('Record evacuee assistance')).toBe(true);
  });
  it('a family that couldn’t be read again after a save says so, with one button, and nothing about changes to discard', async () => {
    const { page, api, el, settle, button, type } = await open();
    type('kind', 'Food pack');
    type('provider', 'Barangay desk');
    type('follow-up', 'None');
    api.get.mockRejectedValueOnce(network());
    button('Save assistance')!.click();
    await settle(() => page.readRequired() && !page.busy());
    const card = () => el.querySelector('section.note[data-reveal]');
    expect(card()!.querySelector('h2')!.textContent).toBe('Read the family again before you go on');
    expect(card()!.textContent).toContain('so this page may be out of date. What you typed stays.');
    for (const clash of ['Show the newer version', 'Keep what I typed', 'Try again']) expect(button(clash)).toBeUndefined();
    api.get.mockResolvedValue(family(2));
    button('Read the family again')!.click();
    await settle(() => page.record()?.aggregate.version === 2 && !page.busy());
    expect(card()).toBeNull();
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
  });
  it('an access refused when the same save is sent again says nothing about the first sending: it still waits to be checked', async () => {
    const { page, api, settle, button, sent } = await saveUnanswered();
    api.recordAssistance.mockRejectedValueOnce(new ApiError(403, 'SUB_FORBIDDEN', 'server words'));
    button('Try the same save again')!.click();
    await settle(() => !page.shown() && !page.busy());
    expect(page.pendingRef()?.uuid).toBe(sent[2].client_uuid);
    // The access is back. The first sending may be in, so the text is not offered as something new to save.
    button('Try again')!.click();
    await settle(() => !!page.shown() && !page.busy());
    expect(page.aid().kind).toBe('Food pack');
    expect(page.notice()).toBe(STILL_HERE);
    expect(page.canWrite('Record evacuee assistance')).toBe(false);
    button('Try the same save again')!.click();
    await settle(() => api.recordAssistance.mock.calls.length === 3 && !page.busy());
    expect(api.recordAssistance.mock.calls[2]).toEqual(sent);
    expect(page.pendingRef()).toBeNull();
  });
  it('once Check what was saved finds that save, what was typed for it never comes back as unsaved', async () => {
    const { page, api, el, settle, button, sent } = await saveUnanswered();
    api.context.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'withheld'));
    button('Refresh')!.click();
    await settle(() => !page.shown() && !page.busy());
    expect(button('Try the same save again')).toBeUndefined();
    api.command.mockResolvedValue({
      client_uuid: sent[2].client_uuid,
      kind: 'assistance',
      result_id: 'assistance-a',
      result_version: 1,
      aggregate_id: 'registry-a',
      server_time: 'later',
    });
    api.get.mockResolvedValue(family(2));
    button('Check what was saved')!.click();
    await settle(() => page.record()?.aggregate.version === 2 && !page.busy());
    expect(page.notice()).toBe('Found what was saved. Nothing was saved again.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('It was saved. Nothing was saved twice.');
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
    api.get.mockResolvedValue(family(3));
    button('Refresh')!.click();
    await settle(() => page.record()?.aggregate.version === 3 && !page.busy());
    expect(page.aid().kind).toBe('');
    expect(el.textContent).not.toContain('Try the same save again');
    expect(api.recordAssistance).toHaveBeenCalledTimes(1);
  });
  it('a follow-up without an answer reads as done when the family shows it done, with nothing left to check', async () => {
    const { page, api, el, settle, button, box, type } = await open();
    button('Mark follow-up done')!.click();
    await settle(() => !!box('completion-source'));
    type('completion-source', 'Handed over at the hall');
    api.completeAssistance.mockRejectedValueOnce(network());
    el.querySelector<HTMLButtonElement>('form.member button')!.click();
    await settle(() => !!page.pendingRef() && !page.busy());
    api.assistance.mockResolvedValue({ items: [{ ...assistance(2), completion_source: 'Handed over at the hall' }], next_cursor: null });
    button('Refresh')!.click();
    await settle(() => page.assistance()[0]?.version === 2 && !page.busy());
    expect(page.notice()).toBe('Your last save went through: that follow-up is marked done.');
    expect(page.pendingRef()).toBeNull();
    expect(page.canWrite('Record evacuee assistance')).toBe(true);
  });
  it('a refusal that comes after its page was left is told, and never locks the family opened since', async () => {
    const { page, api, fixture, settle } = await open();
    let no!: (e: unknown) => void;
    api.recordAssistance.mockReturnValueOnce(new Promise((_, reject) => (no = reject)));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await settle(() => !!page.pendingRef());
    fixture.destroy();
    const other = TestBed.createComponent(LiveEvacuees),
      next = other.componentInstance,
      ready = (done: () => boolean) => until(done, () => other.detectChanges());
    await ready(() => !!next.record() && !next.busy());
    expect(next.canWrite('Record evacuee assistance')).toBe(false);
    no(new ApiError(409, 'EVAC_MEMBER_IDENTITY_CHANGED', 'server words'));
    await ready(() => !next.pendingRef());
    expect(next.canWrite('Record evacuee assistance')).toBe(true);
    expect(sessionStorage.getItem('milagros-s06-pending:actor:session-a')).toBeNull();
    const said = TestBed.inject(Toasts)
      .list()
      .map((t) => t.text)
      .join(' ');
    expect(said).toContain('Nothing was saved for Synthetic canonical family: your last save was refused.');
  });
});

describe('A family’s plan (25 Dec 2026): a save with no clear answer can be checked after a reload', () => {
  beforeEach(() => sessionStorage.clear());
  const KEY = 'milagros-s06-pending:actor:session-a';
  const lost = () => new ApiError(0, 'NETWORK', 'lost');
  /** The line the family's history gets when a plan is made. */
  const made = (over: Partial<EvacHistory> = {}): EvacHistory => ({
    id: 'line-a',
    version: 1,
    created_at: '2026-10-16T00:05:00Z',
    updated_at: '2026-10-16T00:05:00Z',
    aggregate_id: 'registry-a',
    action: 'draft_create',
    actor_user_id: 'actor-user',
    acting_person_id: 'actor',
    snapshot: family().aggregate,
    detail: null,
    ...over,
  });
  /** A plan's page, with the saved plan `draft` open on it or a new one. */
  async function openPlan(draft?: string) {
    const s = await setup('preparation');
    if (draft) {
      s.params.next(
        new Map([
          ['id', 'registry-a'],
          ['draftId', draft],
        ]),
      );
      await until(
        () => !!s.page.preparation() && !s.page.busy(),
        () => s.fixture.detectChanges(),
      );
    }
    s.page.selectMember('member-a', true);
    s.page.setPreparation('destination', 'Covered court');
    return s;
  }
  /** Saved without an answer, then the page is opened again: what was typed is gone, the mark is not. */
  async function reload(draft?: string) {
    const s = await openPlan(draft);
    (draft ? s.api.editPreparation : s.api.createPreparation).mockRejectedValueOnce(lost());
    s.page.savePreparation();
    await waitIdle(s.page);
    s.fixture.destroy();
    const again = TestBed.createComponent(LiveEvacuees),
      next = again.componentInstance,
      settle = (ready: () => boolean) => until(ready, () => again.detectChanges()),
      control = (name: string) =>
        Array.from((again.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('section.note button, section.note a')).find(
          (b) => b.textContent!.trim() === name,
        );
    await settle(() => !!next.record() && !next.busy());
    expect(next.canWrite('Manage evacuation')).toBe(false);
    return { ...s, next, settle, control };
  }
  const NOT_SAVED = 'It was not saved. Enter it again, then save.';

  it('a new plan that never arrived: nothing of it is kept but where to look, and it can be entered again', async () => {
    const { next, api, settle, control } = await reload();
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toEqual({
      uuid: api.createPreparation.mock.calls[0][2].client_uuid,
      kind: 'preparation',
      plan: { family: 'registry-a', draft: null, version: 1, since: '2026-10-16T00:00:00Z' },
    });
    // An older plan of theirs and someone else's are not taken for it.
    const others = [made({ created_at: '2026-10-15T23:00:00Z' }), made({ acting_person_id: 'someone-else' })];
    api.history.mockResolvedValue({ items: others, next_cursor: null });
    control('Check what was saved')!.click();
    await settle(() => !next.pendingRef() && !next.busy());
    expect(next.notice()).toBe(NOT_SAVED);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(next.canWrite('Manage evacuation')).toBe(true);
    expect(api.createPreparation).toHaveBeenCalledTimes(1);
  });
  it('a new plan that is in is found in the family’s history, however long that is', async () => {
    const { next, api, settle, control } = await reload();
    api.history.mockImplementation(async (_id: string, cursor?: string) =>
      cursor ? { items: [made()], next_cursor: null } : { items: [made({ action: 'register_identity_only' })], next_cursor: 'page-2' },
    );
    control('Check what was saved')!.click();
    await settle(() => !next.pendingRef() && !next.busy());
    expect(next.notice()).toBe(
      `The plan was saved on ${next.when('2026-10-16T00:05:00Z')}, but it can’t be opened from here. If you still need it, enter it again and save.`,
    );
    expect(api.createPreparation).toHaveBeenCalledTimes(1);
  });
  it('a changed plan that is in is shown as it was saved', async () => {
    const { next, api, settle, control } = await reload('draft-a');
    api.preparation.mockResolvedValue({ ...preparation(), version: 2, destination: 'Covered court' });
    control('Check what was saved')!.click();
    await settle(() => !next.pendingRef() && !next.busy());
    expect(next.notice()).toBe('Found what was saved. Nothing was saved again.');
    expect(next.preparationFields().destination).toBe('Covered court');
    expect(api.editPreparation).toHaveBeenCalledTimes(1);
  });
  it('a changed plan that never arrived stays as it was and can be changed again', async () => {
    const { next, settle, control } = await reload('draft-a');
    control('Check what was saved')!.click();
    await settle(() => !next.pendingRef() && !next.busy());
    expect(next.notice()).toBe(NOT_SAVED);
    expect(next.preparationFields().destination).toBe('Draft destination');
    expect(next.canWrite('Manage evacuation')).toBe(true);
  });
  it('a check with no answer leaves it to be checked again', async () => {
    const { next, api, settle, control } = await reload();
    api.history.mockRejectedValueOnce(lost());
    control('Check what was saved')!.click();
    await settle(() => !!next.error() && !next.busy());
    expect(next.pendingRef()?.kind).toBe('preparation');
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    expect(control('Check what was saved')).toBeDefined();
  });
  it('another family’s page leads to the plan that waits', async () => {
    const { params, next, settle, control } = await reload();
    params.next(new Map([['id', 'registry-b']]));
    await settle(() => !!control('Open that plan to check it') && !next.busy());
    expect(control('Open that plan to check it')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/preparation/registry-a');
    expect(control('Check what was saved')).toBeUndefined();
  });
  it('a mark from an older page, which doesn’t say where to look, locks nothing', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ uuid: '11111111-1111-4111-8111-111111111111', kind: 'preparation' }));
    const { page } = await setup('preparation');
    expect(page.pendingRef()).toBeNull();
    expect(page.canWrite('Manage evacuation')).toBe(true);
  });
  it('a plan that was saved but can’t be read again is shown as saved, never as an empty form', async () => {
    const { page, api, fixture } = await openPlan('draft-a');
    api.editPreparation.mockResolvedValue({ ...preparation(), version: 2, destination: 'Covered court' });
    api.preparation.mockRejectedValueOnce(lost());
    page.savePreparation();
    await until(
      () => page.preparation()?.version === 2 && !page.busy(),
      () => fixture.detectChanges(),
    );
    expect(page.error()).toBe('');
    expect(page.preparationFields()).toMatchObject({ member_ids: ['member-a'], destination: 'Covered court' });
    expect(page.pendingRef()).toBeNull();
  });
});
