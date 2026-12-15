import { SakunaAnalyticsApi } from '../../core/sakuna-analytics-api';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_SESSION_KEY } from '../../core/session';
import { EvacuationApi, EvacBundle, EvacAssistance, EvacPreparation } from '../../core/evacuation-api';
import { LiveEvacuees, physicalCounts, physicalStateLine } from './evacuees';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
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
  occurred_at: '2026-10-15T00:00:00Z',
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
async function setup(view = 'family') {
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
    get: vi.fn().mockResolvedValue(family()),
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
  TestBed.configureTestingModule({
    imports: [LiveEvacuees],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { data: { view }, paramMap: new Map([['id', 'registry-a']]) } } },
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: EvacuationApi, useValue: api },
    ],
  });
  const router = TestBed.inject(Router),
    navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(LiveEvacuees);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  return { page: fixture.componentInstance, fixture, api, params, current, signedIn, viewingAs, navigate };
}
const waitIdle = async (page: LiveEvacuees) => vi.waitFor(() => expect(page.busy()).toBe(false));
const locatorFamily = '00000000-0000-4000-8000-000000000001',
  locatorHousehold = '00000000-0000-4000-8000-000000000002',
  locatorMember = '00000000-0000-4000-8000-000000000003';
const locatorIdentity = () => ({
  family_id: locatorFamily,
  household_id: locatorHousehold,
  member_ids: [locatorMember],
  display: {
    family_name: 'Synthetic reference family',
    members: [{ member_id: locatorMember, name: 'Synthetic present-person review', is_head: true }],
  },
  fingerprint: 'current-canonical-fingerprint',
  identity: 'verified_account' as const,
  arrival_confirmed: false as const,
  admission_authorized: false as const,
});
async function locatorSetup() {
  const s = await setup('identity');
  s.page.chooseOffice('office-a');
  await waitIdle(s.page);
  s.api.identity.mockResolvedValue(locatorIdentity());
  return s;
}
describe('S06 family record assistance, not automatic arrival', () => {
  it('reads a purpose reference locally and only looks up after deliberate action', async () => {
    const { page, api } = await locatorSetup();
    page.scannedLocator('MLG-EVAC-FAMILY1:' + locatorFamily);
    expect(page.locator()).toBe('MLG-EVAC-FAMILY1:' + locatorFamily);
    expect(api.identity).not.toHaveBeenCalled();
    expect(api.register).not.toHaveBeenCalled();
    page.lookupLocator();
    await waitIdle(page);
    expect(api.identity).toHaveBeenCalledWith(locatorFamily, 'office-a', expect.any(AbortSignal));
    expect(page.identity()?.arrival_confirmed).toBe(false);
    expect(page.reviewed()).toBe(false);
    expect(api.register).not.toHaveBeenCalled();
  });
  it.each([locatorFamily, 'MLG-RD1.' + locatorFamily, 'https://example.test/' + locatorFamily, 'header.payload.signature'])(
    'does not accept another QR purpose or silently extract a family (%s)',
    async (value) => {
      const { page, api } = await locatorSetup();
      page.scannedLocator(value);
      expect(page.locator()).toBe('');
      expect(page.identity()).toBeNull();
      expect(page.locatorNotice()).not.toBe('');
      expect(api.identity).not.toHaveBeenCalled();
    },
  );
  it('accepts explicit bare manual UUID and keeps manual linkage distinct from verified', async () => {
    const { page, api, fixture } = await locatorSetup();
    api.identity.mockResolvedValue({ ...locatorIdentity(), identity: 'manual_confirmation_required' });
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    fixture.detectChanges();
    expect(page.identity()?.identity).toBe('manual_confirmation_required');
    expect(fixture.nativeElement.textContent).toContain('Confirm who they are in person');
    expect(api.register).not.toHaveBeenCalled();
  });
  it('contains a malformed/mismatched response instead of showing private identity', async () => {
    const { page, api } = await locatorSetup();
    api.identity.mockResolvedValue({ ...locatorIdentity(), member_ids: [] });
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    expect(page.identity()).toBeNull();
    expect(page.error()).toMatch(/couldn’t be checked/);
  });
  it('does not echo private server messages from failed record lookup', async () => {
    const { page, api } = await locatorSetup();
    api.identity.mockRejectedValue(new ApiError(404, 'UNKNOWN_LOOKUP_ERROR', 'PRIVATE_SERVER_SENTINEL'));
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    expect(page.identity()).toBeNull();
    expect(page.error()).not.toContain('PRIVATE_SERVER_SENTINEL');
    expect(page.error()).toContain('couldn’t be loaded');
  });
  it('clears reference/identity on access denial and ignores late results after actor change', async () => {
    const { page, api, fixture, current } = await locatorSetup();
    api.identity.mockRejectedValueOnce(new ApiError(403, 'OUT_OF_SCOPE', 'denied'));
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    expect(page.identity()).toBeNull();
    expect(page.locator()).toBe('');
    page.refreshIdentityAccess();
    await waitIdle(page);
    page.chooseOffice('office-a');
    await waitIdle(page);
    let resolve!: (value: unknown) => void;
    api.identity.mockReturnValue(new Promise((r) => (resolve = r)));
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    current.set(person('other'));
    fixture.detectChanges();
    resolve(locatorIdentity());
    await fixture.whenStable();
    await waitIdle(page);
    expect(page.identity()).toBeNull();
    expect(page.locator()).toBe('');
  });
  it('finds an existing scoped registry without creating a duplicate and requires review before opening', async () => {
    const { page, api, navigate } = await locatorSetup();
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    const existing = family();
    existing.aggregate = {
      ...existing.aggregate,
      id: '00000000-0000-4000-8000-000000000004',
      family_id: locatorFamily,
      household_id: locatorHousehold,
    };
    api.list.mockResolvedValue({ items: [existing], next_cursor: null });
    page.findRegistry();
    await waitIdle(page);
    expect(page.registryMatch()?.aggregate.id).toBe(existing.aggregate.id);
    page.openReviewedRegistry();
    expect(navigate).not.toHaveBeenCalled();
    page.reviewed.set(true);
    page.openReviewedRegistry();
    expect(navigate).toHaveBeenCalledWith(['/sakuna/evacuee-monitoring/family', existing.aggregate.id]);
    expect(api.register).not.toHaveBeenCalled();
  });
  it('a registration refused as already registered links to that registration (E2E 11 Dec 2026)', async () => {
    const { page, api, fixture } = await setup('identity');
    page.chooseOffice('office-a');
    await waitIdle(page);
    api.identity.mockResolvedValue(locatorIdentity());
    page.chooseFamily(locatorFamily);
    await waitIdle(page);
    const existing = family();
    existing.aggregate = {
      ...existing.aggregate,
      id: '00000000-0000-4000-8000-000000000004',
      family_id: locatorFamily,
      household_id: locatorHousehold,
    };
    api.list.mockResolvedValue({ items: [existing], next_cursor: null });
    api.register.mockRejectedValueOnce(new ApiError(409, 'EVAC_FAMILY_EXISTS', 'Family already has an evacuation registry record'));
    page.reviewed.set(true);
    page.register();
    await until(
      () => !page.busy() && !!page.registryMatch(),
      () => fixture.detectChanges(),
    );
    const el = fixture.nativeElement as HTMLElement;
    const link = Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.trim() === 'Open its registration');
    expect(link?.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/family/' + existing.aggregate.id);
    expect(el.textContent).toContain(
      'This family is already registered, so nothing new was recorded. Its registration is at Canonical assigned office.',
    );
    expect(el.textContent).not.toContain('Family already has an evacuation registry record');
    expect(Array.from(el.querySelectorAll('button')).map((b) => b.textContent?.trim())).not.toContain(
      'Register identity · no physical check-in',
    );
    expect(page.error()).toBe('');
    expect(page.pendingRef()).toBeNull();
  });
  it('contains malformed registry pages and never mistakes them for no existing record', async () => {
    const { page, api } = await locatorSetup();
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    for (const items of [null, [null]]) {
      api.list.mockResolvedValue({ items, next_cursor: null });
      page.findRegistry();
      await waitIdle(page);
      expect(page.registryMatch()).toBeNull();
      expect(page.registryChecked()).toBe(false);
      expect(page.error()).toMatch(/couldn’t be checked/);
      expect(api.register).not.toHaveBeenCalled();
    }
  });
  it('clears private lookup and camera context when hidden, without persisting reference data', async () => {
    const { page } = await locatorSetup();
    page.updateLocator(locatorFamily);
    page.lookupLocator();
    await waitIdle(page);
    const epoch = page.locatorEpoch();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(page.identity()).toBeNull();
    expect(page.locator()).toBe('');
    expect(page.locatorEpoch()).toBeGreaterThan(epoch);
    expect(Object.values(sessionStorage).join('')).not.toContain(locatorFamily);
    vi.restoreAllMocks();
  });
});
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
  it('says how many families the picker left out, and that the list failed instead of "no families" (QA, 10 Dec 2026)', async () => {
    const { page, fixture, api } = await setup('identity');
    api.identities.mockResolvedValueOnce({ items: [{ family_id: 'family-a', display }], next_cursor: null, unavailable: 1 });
    page.chooseOffice('office-a');
    await waitIdle(page);
    fixture.detectChanges();
    const text = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect(page.identitiesUnavailable()).toBe(1);
    expect(text()).toContain('1 family is not listed because it can’t be registered as it stands');
    api.identities.mockRejectedValueOnce(new ApiError(403, 'EVAC_ACCOUNT_BLOCKED', 'Current resident identity is unavailable'));
    page.loadIdentities();
    await waitIdle(page);
    fixture.detectChanges();
    expect(page.identitiesFailed()).toBe(true);
    expect(text()).toContain('The family list didn’t load');
    expect(text()).not.toContain('No families for this office');
  });
  it('lists a family with no app account and says so; one member reads "1 current member" (owner decision, 10 Dec 2026)', async () => {
    const { page, fixture, api } = await setup('identity');
    api.identities.mockResolvedValueOnce({
      items: [
        { family_id: 'family-a', display, app_sign_in: false },
        { family_id: 'family-b', display, app_sign_in: true },
      ],
      next_cursor: null,
      unavailable: 0,
    });
    page.chooseOffice('office-a');
    await waitIdle(page);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Head: Synthetic head · 1 current member · No app account');
    expect(text).not.toContain('1 current members');
    expect(text.match(/No app account/g)).toHaveLength(1);
  });
  it('looks up canonical identity and requires explicit review before identity-only registration', async () => {
    const { page, api, navigate } = await setup('identity');
    page.chooseOffice('office-a');
    await waitIdle(page);
    page.chooseFamily('family-a');
    await waitIdle(page);
    page.register();
    expect(api.register).not.toHaveBeenCalled();
    page.reviewed.set(true);
    page.register();
    await waitIdle(page);
    expect(api.register.mock.calls[0].slice(0, 2)).toEqual(['family-a', 'office-a']);
    expect(navigate).toHaveBeenCalledWith(['/sakuna/evacuee-monitoring/family', 'registry-a']);
    expect(page.pendingRef()).toBeNull();
    expect(page.identity()?.arrival_confirmed).toBe(false);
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
  it('keeps a missing receipt unresolved with no automatic retry, new UUID or empty successful result', async () => {
    const { page, api } = await setup();
    api.recordAssistance.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    page.aid.set({ ...aidFields });
    page.saveAssistance();
    await waitIdle(page);
    const ref = page.pendingRef();
    api.command.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unknown'));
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
  it('invalidates a selected/reviewed identity when refreshing canonical choices', async () => {
    const { page } = await setup('identity');
    page.chooseOffice('office-a');
    await waitIdle(page);
    page.chooseFamily('family-a');
    await waitIdle(page);
    page.reviewed.set(true);
    page.loadIdentities();
    await waitIdle(page);
    expect(page.identity()).toBeNull();
    expect(page.reviewed()).toBe(false);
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
        { provide: AccessService, useValue: { current, signedIn, viewingAs, mode: 'api', scopeFilter: signal('ALL') } },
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
      'Evacuee monitoring evacuee registry and receiving inbox shows only records from the offices assigned to you',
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

/** Owner's picks (8 Dec 2026): Family lookup B (one search box) and Family registry A (two columns). */
describe('family lookup: one search box, matches on the left, identity review on the right', () => {
  const second = {
    family_id: 'family-b',
    display: { family_name: 'Sample second household', members: [{ member_id: 'member-b', name: 'Sample head', is_head: true }] },
  };
  async function lookup() {
    const s = await setup('identity');
    s.api.identities.mockResolvedValue({ items: [{ family_id: 'family-a', display }, second], next_cursor: null });
    // The person's only office is chosen by itself (owner, 16 Dec 2026); these tests count reads from here.
    s.api.identities.mockClear();
    s.page.chooseOffice('office-a');
    await waitIdle(s.page);
    s.fixture.detectChanges();
    return { ...s, el: s.fixture.nativeElement as HTMLElement };
  }
  const listed = (el: HTMLElement) => Array.from(el.querySelectorAll('.lsplit ul.flist button.fpick .t')).map((t) => t.textContent);
  const checkButton = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.sbox > button')).find((b) => b.textContent === 'Check') as HTMLButtonElement;
  it('starts with the person’s own office, looks up the registration by itself, and offers one button (owner, 16 Dec 2026)', async () => {
    const s = await setup('identity');
    await waitIdle(s.page);
    expect(s.page.office()).toBe('office-a');
    s.api.list.mockResolvedValue({ items: [], next_cursor: null });
    s.page.chooseFamily('family-a');
    await until(
      () => !s.page.busy() && s.page.registryChecked(),
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    const el = s.fixture.nativeElement as HTMLElement;
    const buttons = () => Array.from(el.querySelectorAll('.lact .btn')).map((b) => b.textContent!.trim());
    expect(buttons()).toEqual(['Register only', 'Register and check in']);
    expect(el.querySelector('.lact input[type="checkbox"]')).toBeNull();
    expect(s.api.register).not.toHaveBeenCalled();
    (Array.from(el.querySelectorAll('.lact .btn')).at(-1) as HTMLButtonElement).click();
    await waitIdle(s.page);
    expect(s.api.register).toHaveBeenCalledTimes(1);
    expect(s.navigate).toHaveBeenCalledWith(['/sakuna/evacuee-monitoring', 'registry-a', 'arrival']);
  });
  it('has one box with Scan QR, QR image and Check beside it', async () => {
    const { el } = await lookup();
    const box = el.querySelector('.sbox')!;
    expect(box.querySelector('input[name="family-record"]')!.getAttribute('placeholder')).toBe('Reference, family ID or family name');
    expect(Array.from(box.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Scan QR', 'QR image', 'Check']);
    expect(box.querySelector('app-family-record-capture input[type="file"]')).not.toBeNull();
    expect(checkButton(el).disabled).toBe(true);
    expect(listed(el)).toEqual(['Synthetic canonical family', 'Sample second household']);
    expect(el.querySelector('.lsplit .bempty')!.textContent).toBe('Choose a family on the left, or check a reference.');
  });
  it('a name filters the families already loaded, and Check opens the one match for review', async () => {
    const { page, api, fixture, el } = await lookup();
    api.identity.mockResolvedValue({ ...locatorIdentity(), family_id: 'family-b', member_ids: ['member-b'], display: second.display });
    page.updateLocator('second');
    fixture.detectChanges();
    expect(listed(el)).toEqual(['Sample second household']);
    expect(el.textContent).toContain('matching “second”');
    expect(api.identities).toHaveBeenCalledTimes(1);
    checkButton(el).click();
    await waitIdle(page);
    fixture.detectChanges();
    expect(api.identity).toHaveBeenCalledWith('family-b', 'office-a', expect.any(AbortSignal));
    expect(el.querySelector('.lsplit h3.fname')!.textContent).toContain('Sample second household');
    expect(page.locator()).toBe('second');
    expect(listed(el)).toEqual(['Sample second household']);
    expect(api.register).not.toHaveBeenCalled();
  });
  it('a name with several matches asks for a pick and reads nothing; no match says so', async () => {
    const { page, api, fixture, el } = await lookup();
    page.updateLocator('s');
    fixture.detectChanges();
    checkButton(el).click();
    fixture.detectChanges();
    expect(api.identity).not.toHaveBeenCalled();
    expect(page.locatorNotice()).toBe('2 families match. Choose one in the list.');
    page.updateLocator('nobody here');
    fixture.detectChanges();
    expect(listed(el)).toEqual([]);
    expect(el.textContent).toContain('No family in this office matches that name (searched all 2 families).');
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent === 'Search all families')).toBe(false);
  });
  /** E2E 11 Dec 2026: "E2E Sample Resident" was "not here" until More families was pressed; the server's list has no name search. */
  const later = {
    family_id: 'family-z',
    display: { family_name: 'Sample later household', members: [{ member_id: 'member-z', name: 'Sample later head', is_head: true }] },
  };
  it('a name reads the families not loaded yet until the list ends, and says how far it read', async () => {
    const s = await setup('identity');
    s.api.identities.mockClear();
    s.api.identities
      .mockResolvedValueOnce({ items: [{ family_id: 'family-a', display }], next_cursor: 'page-2' })
      .mockResolvedValueOnce({ items: [second], next_cursor: 'page-3' })
      .mockResolvedValueOnce({ items: [later], next_cursor: null });
    s.page.chooseOffice('office-a');
    await waitIdle(s.page);
    const el = s.fixture.nativeElement as HTMLElement;
    s.page.updateLocator('later');
    s.fixture.detectChanges();
    expect(listed(el)).toEqual([]);
    expect(el.textContent).toContain('No match in the 1 family read so far.');
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Search all families') as HTMLButtonElement).click();
    await waitIdle(s.page);
    s.fixture.detectChanges();
    // Round 9: the name goes too, as q; this server ignores it and sends every family, which are matched here.
    expect(s.api.identities).toHaveBeenNthCalledWith(2, 'office-a', 'page-2', expect.any(AbortSignal), 50, 'later');
    expect(s.api.identities).toHaveBeenNthCalledWith(3, 'office-a', 'page-3', expect.any(AbortSignal), 50, 'later');
    expect(listed(el)).toEqual(['Sample later household']);
    expect(el.textContent).toContain('Searched every family for this office.');
    expect(s.api.identity).not.toHaveBeenCalled();
  });
  it('Check on a name not loaded yet reads on until a family matches, opens its review and moves to it', async () => {
    const s = await setup('identity');
    s.api.identities.mockClear();
    s.api.identities
      .mockResolvedValueOnce({ items: [{ family_id: 'family-a', display }], next_cursor: 'page-2' })
      .mockResolvedValueOnce({ items: [second], next_cursor: 'page-3' });
    s.api.identity.mockResolvedValue({ ...locatorIdentity(), family_id: 'family-b', member_ids: ['member-b'], display: second.display });
    s.page.chooseOffice('office-a');
    await waitIdle(s.page);
    const el = s.fixture.nativeElement as HTMLElement;
    s.page.updateLocator('second');
    s.fixture.detectChanges();
    checkButton(el).click();
    await until(
      () => !s.page.busy() && !!s.page.identity(),
      () => s.fixture.detectChanges(),
    );
    expect(s.api.identities).toHaveBeenCalledTimes(2);
    expect(s.api.identity).toHaveBeenCalledWith('family-b', 'office-a', expect.any(AbortSignal));
    expect(listed(el)).toEqual(['Sample second household']);
    expect(el.textContent).toContain('Searched part of the list so far; more may match further on.');
    await until(
      () => document.activeElement?.id === 'li-h',
      () => s.fixture.detectChanges(),
    );
  });
  it('round 9 (11 Dec 2026): a name search sends q, reads on past an empty page, and still matches here what any server sends', async () => {
    const s = await setup('identity');
    s.api.identities.mockClear();
    s.api.identities
      // The list's first page, read without a name.
      .mockResolvedValueOnce({ items: [{ family_id: 'family-a', display }], next_cursor: 'page-2' })
      // A server that filters by q read its 200 families and found none there: an empty page, the list goes on.
      .mockResolvedValueOnce({ items: [], next_cursor: 'page-3' })
      // A server that ignores q sends every family: only the one whose name matches is shown.
      .mockResolvedValueOnce({ items: [second, later], next_cursor: null });
    s.page.chooseOffice('office-a');
    await waitIdle(s.page);
    const el = s.fixture.nativeElement as HTMLElement;
    s.page.updateLocator('  later ');
    s.fixture.detectChanges();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Search all families') as HTMLButtonElement).click();
    await until(
      () => !s.page.busy() && s.api.identities.mock.calls.length === 3,
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    expect(s.api.identities).toHaveBeenNthCalledWith(1, 'office-a', undefined, expect.any(AbortSignal));
    expect(s.api.identities).toHaveBeenNthCalledWith(2, 'office-a', 'page-2', expect.any(AbortSignal), 50, 'later');
    expect(s.api.identities).toHaveBeenNthCalledWith(3, 'office-a', 'page-3', expect.any(AbortSignal), 50, 'later');
    expect(listed(el)).toEqual(['Sample later household']);
    expect(el.textContent).toContain('Searched every family for this office.');
    // The name cleared, the list read under it would skip the families between its pages: More families starts again.
    s.api.identities.mockResolvedValueOnce({ items: [{ family_id: 'family-a', display }, second, later], next_cursor: null });
    s.page.updateLocator('');
    s.fixture.detectChanges();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'More families') as HTMLButtonElement).click();
    await until(
      () => !s.page.busy() && s.api.identities.mock.calls.length === 4,
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    expect(s.api.identities).toHaveBeenLastCalledWith('office-a', undefined, expect.any(AbortSignal));
    expect(listed(el)).toEqual(['Synthetic canonical family', 'Sample second household', 'Sample later household']);
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent === 'More families')).toBe(false);
  });
  it('round 9 (11 Dec 2026): a one-letter name is matched here only; no q is sent for it', async () => {
    const s = await setup('identity');
    s.api.identities.mockClear();
    s.api.identities
      .mockResolvedValueOnce({ items: [{ family_id: 'family-a', display }], next_cursor: 'page-2' })
      .mockResolvedValueOnce({ items: [second], next_cursor: null });
    s.page.chooseOffice('office-a');
    await waitIdle(s.page);
    s.page.updateLocator('z');
    s.fixture.detectChanges();
    await s.page.searchFamilies();
    expect(s.api.identities).toHaveBeenNthCalledWith(2, 'office-a', 'page-2', expect.any(AbortSignal), 50, '');
    expect(s.page.listQuery()).toBe('');
  });
  it('a reference or family ID checks that one record, as before', async () => {
    const { page, api, fixture, el } = await lookup();
    api.identity.mockResolvedValue(locatorIdentity());
    page.updateLocator('MLG-EVAC-FAMILY1:' + locatorFamily);
    fixture.detectChanges();
    expect(page.nameQuery()).toBe('');
    expect(listed(el)).toHaveLength(2);
    checkButton(el).click();
    await waitIdle(page);
    fixture.detectChanges();
    expect(api.identity).toHaveBeenCalledWith(locatorFamily, 'office-a', expect.any(AbortSignal));
    expect(el.querySelector('.lsplit h3.fname')!.textContent).toContain('Synthetic reference family');
    page.updateLocator('not-a-reference:123');
    fixture.detectChanges();
    expect(page.nameQuery()).toBe('not-a-reference:123');
  });
  it('says why the lookup is locked without Register evacuees, and the locked box looks locked', async () => {
    const { page, fixture, el, current, signedIn } = await lookup();
    expect(el.querySelector('.lfind .notice')).toBeNull();
    expect(el.querySelector('.sbox')!.classList).not.toContain('off');
    const viewer = person('actor', ['View']);
    current.set(viewer);
    signedIn.set(viewer);
    await until(
      () => !!page.context() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.chooseOffice('office-a');
    await waitIdle(page);
    fixture.detectChanges();
    expect(el.querySelector('.lfind .notice')!.textContent).toBe(
      "Your account can't register evacuees. Ask an administrator for the Register evacuees permission.",
    );
    const box = el.querySelector('.sbox')!;
    expect(box.classList).toContain('off');
    // ngModel applies [disabled] a tick later.
    await until(
      () => (box.querySelector('input[name="family-record"]') as HTMLInputElement).disabled,
      () => fixture.detectChanges(),
    );
    expect(Array.from(box.querySelectorAll('button')).every((b) => b.disabled)).toBe(true);
  });
  it('says to return to your own account while viewing as someone else', async () => {
    const { page, fixture, el, viewingAs } = await lookup();
    viewingAs.set(true);
    await until(
      () => !!page.context() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(el.querySelector('.lfind .notice')!.textContent).toBe(
      'You are viewing as another person. Return to your own account to register evacuees.',
    );
  });
});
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
      'Check arrival',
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
    expect(aside.querySelector('.fstate')!.textContent).toBe('1 member checked in · center and room in Check out');
    expect(aside.textContent).not.toContain('Physical state not shown here');
    const steps = Array.from(aside.querySelectorAll('.fsteps a')) as HTMLAnchorElement[];
    expect(steps[0].textContent).toBe('Check out');
    expect(steps[0].getAttribute('href')).toBe('/sakuna/evacuee-monitoring/checkout/registry-a');
    expect(steps[0].classList.contains('primary')).toBe(true);
    expect(steps.find((a) => a.textContent === 'Check arrival')!.classList.contains('primary')).toBe(false);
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
    expect(links()).toContain('Check arrival');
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
