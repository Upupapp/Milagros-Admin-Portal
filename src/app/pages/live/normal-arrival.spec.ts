import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import {
  NormalArrivalApi,
  NAGlobalContext,
  NACurrent,
  NAOptions,
  NASelection,
  NADraft,
  NADraftBody,
  NAArriveBody,
  NAOutcome,
} from '../../core/normal-arrival-api';
import { NormalArrivalPage } from './normal-arrival';
import { VulnerabilityApi } from '../../core/vulnerability-api';
import { roomSupportText } from '../../core/normal-arrival-model';
import { dateTime, timeOfDay } from '../../core/dates';
const actor = { user_id: 'actual-auth-user', person_id: 'staff-person' },
  stamp = '2026-10-18T00:00:00Z';
function person(): Person {
  return {
    id: 'staff-person',
    name: 'Generated staff',
    role: 'Evacuation staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: {
      sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View', 'View evacuee needs', 'Manage evacuation'] } },
    },
  };
}
function globalContext(): NAGlobalContext {
  return {
    contract: 'S06-ARRIVAL-1',
    actor,
    office_ids: ['office'],
    operations: { registry: false, draft: true, confirm: true, arrive: true, transfer: false, checkout: false },
    own_read_contract: 'S06-OWN-ARRIVAL-1',
    legacy_operational_family: 'update_required',
    source_checked: false,
    server_time: stamp,
  };
}
function selection(ids = ['member']): NASelection {
  return {
    aggregate_id: 'aggregate',
    aggregate_version: 1,
    family_id: 'family',
    family_barangay_id: 'barangay',
    identity_fingerprint: 'a'.repeat(64),
    needs_revision: 1,
    member_ids: ids,
    members: ids.map((member_id) => ({ member_id, label: 'Original selected person' })),
    placement: { centre_id: 'centre', room_id: 'room' },
    centre_label: 'Original center',
    room_label: 'Original room',
    sources: [
      {
        centre_id: 'centre',
        configuration_id: 'configuration',
        profile_revision: 1,
        configuration_version: 1,
        inventory_revision: 1,
        dependency_revision: 1,
        policy_revision: 1,
        declaration_id: 'declaration',
        declaration_version: 2,
        material_version: 1,
        decision_id: 'decision',
        source_hash: 'b'.repeat(64),
        opening_generation: 1,
        counter_id: 'counter',
        counter_version: 1,
        population_hash: 'c'.repeat(64),
      },
    ],
  };
}
function currentRecord(id = 'aggregate'): NACurrent {
  return {
    contract: 'S06-ARRIVAL-1',
    actor,
    aggregate: {
      id,
      version: 1,
      created_at: stamp,
      updated_at: stamp,
      family_id: 'family',
      household_id: 'household',
      owner_account_id: 'account',
      owner_user_id: 'citizen',
      barangay_id: 'barangay',
      office_id: 'office',
      state: { stays: [], transfers: [] },
    },
    display: { family_name: 'Generated family', members: [{ member_id: 'member', name: 'Current person', is_head: true }] },
    drafts: [],
    draft_conflicts: [],
    counters: [],
    authority: { available: false, reasons: ['ARRIVAL_OPTIONS_REQUIRED'] },
    capabilities: { arrival: true, transfer: false, checkout: false },
    server_time: stamp,
  };
}
function options(ids = ['member']): NAOptions {
  return {
    contract: 'S06-ARRIVAL-1',
    aggregate_id: 'aggregate',
    aggregate_version: 1,
    identity_fingerprint: 'a'.repeat(64),
    needs_revision: 1,
    selected_needs: ids.map((member_id) => ({ member_id, mobility: 'none', medical: 'none', assisted: 'none' })),
    members: currentRecord().display.members,
    items: [
      {
        centre_id: 'centre',
        label: 'Current center',
        available: true,
        reasons: [],
        person_limit: 10,
        counts: { present: 0, present_families: 0, reserved: 0, reserved_families: 0, rooms: [] },
        rooms: [
          {
            room_id: 'room',
            label: 'Current room',
            ready: 'yes',
            accessible: 'yes',
            medical: 'yes',
            assisted: 'yes',
            available: true,
            reasons: [],
            person_limit: 10,
            present: 0,
            reserved: 0,
            present_families: 0,
            reserved_families: 0,
            selection: selection(ids),
            selection_hash: 'd'.repeat(64),
          },
        ],
      },
    ],
    next_cursor: null,
    complete_page: true,
    server_time: stamp,
  };
}
function draft(s = selection()): NADraft {
  return {
    id: 'draft',
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    aggregate_id: 'aggregate',
    actor_user_id: actor.user_id,
    purpose: 'arrival',
    member_ids: s.member_ids,
    placement: s.placement,
    aggregate_version: 1,
    selection_revision: 1,
    confirmation: null,
    consumed_at: null,
    selection: s,
    selection_hash: 'd'.repeat(64),
  };
}
function outcome(body: NADraftBody): NAOutcome {
  const raw = currentRecord();
  raw.drafts = [draft(body.selection)];
  return {
    original: {
      namespace: 'S06-ARRIVAL-1',
      client_uuid: body.client_uuid,
      attempt_id: body.attempt_id,
      kind: 'draft',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      aggregate_id: 'aggregate',
      aggregate_version: 1,
      family_id: 'family',
      office_id: 'office',
      draft_id: 'draft',
      draft_version: 1,
      confirmation_id: null,
      selection: body.selection,
      selection_hash: 'd'.repeat(64),
      counter_results: [],
      recorded_at: stamp,
    },
    current: raw,
  };
}
/** The arrival recorded: the draft used up, the person present, the counts after (E2E 11 Dec 2026). */
function arrived(body: NAArriveBody): NAOutcome {
  const raw = currentRecord(),
    used = { ...draft(), version: 2, consumed_at: stamp, confirmation: { token_id: body.confirmation_id, expires_at: stamp } };
  raw.aggregate = {
    ...raw.aggregate,
    version: 2,
    state: {
      stays: [{ member_id: 'member', family_id: 'family', state: 'present', placement: { centre_id: 'centre', room_id: 'room' } }],
      transfers: [],
    },
  };
  raw.display = { ...raw.display, members: [...raw.display.members, { member_id: 'member-2', name: 'Second person', is_head: false }] };
  raw.drafts = [used];
  const counts = { present: 1, present_families: 1, reserved: 0, reserved_families: 0 };
  return {
    original: {
      namespace: 'S06-ARRIVAL-1',
      client_uuid: body.client_uuid,
      attempt_id: body.attempt_id,
      kind: 'arrive',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      aggregate_id: 'aggregate',
      aggregate_version: 2,
      family_id: 'family',
      office_id: 'office',
      draft_id: 'draft',
      draft_version: body.expected_draft_version + 1,
      confirmation_id: body.confirmation_id,
      selection: selection(),
      selection_hash: body.selection_hash,
      counter_results: [{ centre_id: 'centre', opening_generation: 3, counter_version: 2, counts: { ...counts, rooms: [] } }],
      recorded_at: stamp,
    },
    current: raw,
  };
}
describe('normal arrival integrated page boundaries', () => {
  let fixture: ComponentFixture<NormalArrivalPage>,
    page: NormalArrivalPage,
    routeParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  const current = signal(person()),
    signedIn = signal<Person | null>(person()),
    viewingAs = signal<string | null>(null),
    scopeFilter = signal('ALL');
  let api: {
    context: ReturnType<typeof vi.fn>;
    current: ReturnType<typeof vi.fn>;
    options: ReturnType<typeof vi.fn>;
    draft: ReturnType<typeof vi.fn>;
    confirm: ReturnType<typeof vi.fn>;
    arrive: ReturnType<typeof vi.fn>;
    receipt: ReturnType<typeof vi.fn>;
  };
  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.starting()).toBe(false));
    fixture.detectChanges();
  }
  async function mount() {
    fixture = TestBed.createComponent(NormalArrivalPage);
    page = fixture.componentInstance;
    await settle();
  }
  async function select() {
    page.chooseMember('member', true);
    await page.model.options();
    page.chooseRoom('centre', 'room');
  }
  function setConfirmation(consumed = false) {
    const d = page.model.draft()!,
      expires_at = new Date(Date.now() + 120000).toISOString(),
      token = 'confirmation';
    page.model.draft.set({ ...d, confirmation: { token_id: token, expires_at }, consumed_at: consumed ? stamp : null });
    page.model.confirmation.set({
      id: token,
      draft_id: d.id,
      draft_version: d.version,
      selection_revision: d.selection_revision,
      actor,
      binding: d.selection,
      expires_at,
    });
  }
  beforeEach(() => {
    sessionStorage.clear();
    routeParams = new BehaviorSubject(convertToParamMap({ id: 'aggregate' }));
    current.set(person());
    signedIn.set(person());
    viewingAs.set(null);
    scopeFilter.set('ALL');
    api = {
      context: vi.fn().mockResolvedValue(globalContext()),
      current: vi.fn().mockImplementation(async (id: string) => currentRecord(id)),
      options: vi.fn().mockImplementation(async (_id: string, ids: string[]) => options(ids)),
      draft: vi.fn().mockImplementation(async (_id: string, body: NADraftBody) => outcome(body)),
      confirm: vi.fn(),
      arrive: vi.fn(),
      receipt: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [NormalArrivalPage],
      providers: [
        { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalArrivalApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: routeParams.asObservable() } },
      ],
    });
    TestBed.overrideComponent(NormalArrivalPage, { set: { template: '' } });
  });
  afterEach(() => {
    fixture?.destroy();
    sessionStorage.clear();
  });
  it('uses global server actor then scoped aggregate, preserving exact server selection in the original', async () => {
    await mount();
    expect(page.model.error()).toBe('');
    expect(page.startError()).toBe('');
    await select();
    await page.save();
    expect(api.current).toHaveBeenCalledWith('aggregate', expect.any(AbortSignal));
    expect(api.draft).toHaveBeenCalledTimes(1);
    expect(api.draft.mock.calls[0][1].selection).toEqual(selection());
    expect(page.model.receipt()?.actor_user_id).toBe(actor.user_id);
    expect(page.model.receipt()?.selection?.members[0].label).toBe('Original selected person');
    expect(page.memberName('member')).toBe('Current person');
    expect(page.count(null)).toBe('Unknown');
    expect(page.count(0)).toBe('0');
  });
  it('labels missing stay as no recorded stay without claiming physical absence', async () => {
    await mount();
    expect(page.recordedState('member')).toBe('No recorded stay');
    page.model.current.update((r) => ({
      ...r!,
      aggregate: {
        ...r!.aggregate,
        state: {
          stays: [{ member_id: 'member', family_id: 'family', state: 'present', placement: { centre_id: 'centre', room_id: 'room' } }],
          transfers: [],
        },
      },
    }));
    expect(page.recordedState('member')).toBe('Recorded present');
  });
  it('requires a separate manual physical-presence affirmation after saving', async () => {
    await mount();
    await select();
    await page.save();
    await settle();
    page.manualSource.set('Generated source');
    expect(page.canAttest()).toBe(false);
    await page.attest();
    expect(api.confirm).not.toHaveBeenCalled();
    page.physicallyPresent.set(true);
    expect(page.canAttest()).toBe(true);
    page.chooseMember('member', false);
    page.manualSource.set('Generated new source');
    page.physicallyPresent.set(true);
    expect(page.draftSelectionCurrent()).toBe(false);
    expect(page.canAttest()).toBe(false);
  });
  it('requires the exact token, an unexpired confirmation and deliberate final review', async () => {
    await mount();
    await select();
    await page.save();
    setConfirmation();
    await settle();
    expect(page.canArrive()).toBe(false);
    page.arrivalReviewed.set(true);
    expect(page.canArrive()).toBe(true);
    page.model.confirmation.update((f) => ({ ...f!, id: 'other-token' }));
    expect(page.canArrive()).toBe(false);
    setConfirmation();
    page.now.set(Date.now() + 121000);
    expect(page.canArrive()).toBe(false);
    await page.arrive();
    expect(api.arrive).not.toHaveBeenCalled();
  });
  it('does not enable consumed draft controls or discard its immutable receipt', async () => {
    await mount();
    await select();
    await page.save();
    setConfirmation(true);
    await settle();
    page.manualSource.set('Generated source');
    page.physicallyPresent.set(true);
    page.arrivalReviewed.set(true);
    const receipt = page.model.receipt();
    expect(page.canAttest()).toBe(false);
    expect(page.confirmed()).toBe(false);
    expect(page.canArrive()).toBe(false);
    await page.attest();
    await page.arrive();
    expect(api.confirm).not.toHaveBeenCalled();
    expect(api.arrive).not.toHaveBeenCalled();
    expect(page.model.receipt()).toBe(receipt);
  });
  it('requires private-needs view and actual own-person access before any private fetch', async () => {
    current.set({
      ...person(),
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View', 'Manage evacuation'] } } },
    });
    await mount();
    expect(page.canView()).toBe(false);
    expect(api.context).not.toHaveBeenCalled();
    fixture.destroy();
    current.set(person());
    viewingAs.set('other-person');
    await mount();
    expect(api.context).not.toHaveBeenCalled();
    expect(page.actual()).toBe(false);
  });
  it('blocks local or current server denied actions and clears protected details after view-as', async () => {
    await mount();
    await select();
    page.model.context.update((c) => ({ ...c!, capabilities: { prepare: false, attest: false, arrive: false } }));
    await page.save();
    expect(api.draft).not.toHaveBeenCalled();
    page.manualSource.set('Private generated source');
    viewingAs.set('other-person');
    await settle();
    expect(page.model.context()).toBeNull();
    expect(page.model.current()).toBeNull();
    expect(page.manualSource()).toBe('');
  });
  it('rejects a global server actor for another person before scoped family fetch', async () => {
    api.context.mockResolvedValue({ ...globalContext(), actor: { ...actor, person_id: 'other' } });
    await mount();
    expect(page.model.context()).toBeNull();
    expect(api.current).not.toHaveBeenCalled();
  });
  it('retains uncertain status across reload and missing or denied GET recovery without another write', async () => {
    await mount();
    await select();
    api.draft.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost'));
    await page.save();
    const marker = page.model.pending();
    expect(marker).not.toBeNull();
    fixture.destroy();
    await mount();
    expect(page.model.pending()).toEqual(marker);
    for (const e of [new ApiError(404, 'ARRIVAL_COMMAND_UNRESOLVED', 'Unknown'), new ApiError(403, 'MISSING_ACTION', 'Denied')]) {
      api.receipt.mockRejectedValue(e);
      await page.recover();
      expect(page.model.pending()).toEqual(marker);
      await page.save();
    }
    expect(api.draft).toHaveBeenCalledTimes(1);
    expect(page.model.context()).toBeNull();
  });
  it('opens the pending original family before explicit GET recovery', async () => {
    await mount();
    await select();
    api.draft.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost'));
    await page.save();
    const marker = page.model.pending(),
      body = api.draft.mock.calls[0][1] as NADraftBody;
    routeParams.next(convertToParamMap({ id: 'other-aggregate' }));
    await settle();
    expect(page.pendingElsewhere()).toBe(true);
    expect(page.pendingFamilyRoute()).toEqual(['/sakuna/evacuee-monitoring', 'aggregate', 'arrival']);
    await page.recover();
    expect(api.receipt).not.toHaveBeenCalled();
    routeParams.next(convertToParamMap({ id: 'aggregate' }));
    await settle();
    api.receipt.mockResolvedValue(outcome(body));
    await page.recover();
    expect(page.model.pending()).toBeNull();
    expect(api.draft).toHaveBeenCalledTimes(1);
  });
  it('allows a valid page-one room while more destination pages exist', async () => {
    await mount();
    api.options.mockResolvedValue({ ...options(), next_cursor: 'next-page' });
    await select();
    expect(page.model.context()?.next_cursor).toBe('next-page');
    expect(page.model.canSave()).toBe(true);
    api.options.mockResolvedValue({ ...options(), items: [], next_cursor: null });
    await page.model.loadMoreOptions();
    expect(api.options.mock.calls.at(-1)?.[2]).toBe('next-page');
    expect(page.model.context()?.centres).toHaveLength(1);
  });
  it('resumes exact durable drafts and exposes external changes without inventing a confirmation', async () => {
    const raw = currentRecord();
    raw.drafts = [draft()];
    raw.draft_conflicts = [{ draft_id: 'external', draft_version: 3, reason: 'EXTERNAL_CHANGE' }];
    api.current.mockResolvedValue(raw);
    await mount();
    expect(page.model.draft()).toBeNull();
    page.model.resumeDraft('draft');
    expect(page.model.draft()?.selection).toEqual(selection());
    expect(page.model.confirmation()).toBeNull();
    expect(page.model.current()?.draft_conflicts[0].draft_version).toBe(3);
    expect(api.draft).not.toHaveBeenCalled();
  });
});

/** Owner's pick (Record physical arrival A, 8 Dec 2026): People → Room → Confirm → Record, one step at a time. */
describe('normal arrival stepper', () => {
  let fixture: ComponentFixture<NormalArrivalPage>, page: NormalArrivalPage;
  let api: Record<string, ReturnType<typeof vi.fn>>;
  beforeEach(() => {
    sessionStorage.clear();
    api = {
      context: vi.fn().mockResolvedValue(globalContext()),
      current: vi.fn().mockImplementation(async (id: string) => currentRecord(id)),
      options: vi.fn().mockImplementation(async (_id: string, ids: string[]) => options(ids)),
      draft: vi.fn().mockImplementation(async (_id: string, body: NADraftBody) => outcome(body)),
      confirm: vi.fn(),
      arrive: vi.fn(),
      receipt: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [NormalArrivalPage],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: {
            current: signal(person()),
            signedIn: signal<Person | null>(person()),
            viewingAs: signal(null),
            scopeFilter: signal('ALL'),
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalArrivalApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: 'aggregate' })).asObservable() } },
      ],
    });
  });
  afterEach(() => {
    fixture?.destroy();
    sessionStorage.clear();
  });
  async function mount() {
    fixture = TestBed.createComponent(NormalArrivalPage);
    page = fixture.componentInstance;
    await until(
      () => !page.starting() && !!page.model.current(),
      () => fixture.detectChanges(),
    );
    await render();
  }
  async function render() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const el = () => fixture.nativeElement as HTMLElement;
  const button = (text: string) =>
    Array.from(el().querySelectorAll('.panel button')).find((b) => b.textContent!.trim() === text) as HTMLButtonElement | undefined;
  const heading = () => el().querySelector('.panel h2')!.textContent;
  const stepButtons = () => Array.from(el().querySelectorAll('ol.steps button')) as HTMLButtonElement[];
  /** The Current availability card's text, or null when it is not shown. */
  const availability = () => {
    const h = Array.from(el().querySelectorAll('section.card h2')).find((x) => x.textContent === 'Current availability');
    return h ? h.closest('section')!.textContent : null;
  };
  async function click(text: string) {
    const b = button(text);
    expect(b, text).toBeDefined();
    b!.click();
    await render();
  }
  function confirm() {
    const d = page.model.draft()!,
      expires_at = new Date(Date.now() + 120000).toISOString();
    page.model.draft.set({ ...d, confirmation: { token_id: 'confirmation', expires_at } });
    page.model.confirmation.set({
      id: 'confirmation',
      draft_id: d.id,
      draft_version: d.version,
      selection_revision: d.selection_revision,
      actor,
      binding: d.selection,
      expires_at,
    });
  }
  /** Flow 06 final run (11 Dec 2026): "Support needs … unknown" (ARRIVAL_NEEDS_UNKNOWN) said neither who nor how to fix it. */
  async function checkUnknownNeeds() {
    api['options'].mockImplementation(async (_id: string, ids: string[]) => ({
      ...options(ids),
      selected_needs: ids.map((member_id) => ({ member_id, mobility: 'none', medical: 'unknown', assisted: 'unknown' })),
    }));
    await mount();
    (el().querySelector('.panel input[type="checkbox"]') as HTMLInputElement).click();
    await render();
    await click('Next: Room');
    await click('Check rooms');
    await until(
      () => !page.model.busy() && !!page.model.context()?.options_complete,
      () => fixture.detectChanges(),
    );
    await render();
    return el().querySelector('#na-needs')?.closest('section') ?? null;
  }
  it('names whose support needs are not recorded, and who can record them when this person cannot', async () => {
    const notice = await checkUnknownNeeds();
    expect(notice).not.toBeNull();
    const text = notice!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Current person: medical, assisted');
    expect(text).not.toContain('mobility,');
    expect(notice!.querySelector('a')).toBeNull();
    expect(text).toContain('Ask the Super Admin, or staff with Household vulnerability access, to record them');
  });
  it('says why each other center cannot take these people, once per center, with what to do (E2E 11 Dec 2026)', async () => {
    api['options'].mockImplementation(async (_id: string, ids: string[]) => {
      const o = options(ids),
        open = o.items[0],
        closed = { ...open.rooms[0], room_id: 'room-2', label: 'Other room', available: false, selection: null, selection_hash: null };
      return {
        ...o,
        items: [
          open,
          {
            ...open,
            centre_id: 'centre-2',
            label: 'Other center',
            available: false,
            reasons: ['READINESS_CONFIGURATION_REQUIRED'],
            counts: null,
            rooms: [{ ...closed, reasons: ['READINESS_CONFIGURATION_REQUIRED'] }],
          },
          {
            ...open,
            centre_id: 'centre-3',
            label: 'Third center',
            available: false,
            reasons: ['ARRIVAL_SOURCE_CHANGED'],
            counts: null,
            rooms: [],
          },
          {
            ...open,
            centre_id: 'centre-4',
            label: 'Fourth center',
            available: false,
            reasons: ['A_NEW_SERVER_REASON'],
            counts: null,
            rooms: [],
          },
        ],
      };
    });
    await mount();
    (el().querySelector('.panel input[type="checkbox"]') as HTMLInputElement).click();
    await render();
    await click('Next: Room');
    await click('Check rooms');
    await until(
      () => !page.model.busy() && !!page.model.context()?.options_complete,
      () => fixture.detectChanges(),
    );
    await render();
    const text = el().querySelector('.panel')!.textContent!;
    expect(text.split('Not set up for arrivals: the center has no rooms set up yet. Choose another center.')).toHaveLength(2);
    expect(text).toContain('Its readiness approval has lapsed');
    expect(text).toContain(
      "This center can't take these people right now. Choose another center, or ask the MDRRMO to check its readiness.",
    );
    expect(text).not.toContain('Arrival could not be confirmed');
  });
  it('names the room checked without its opening number (E2E 11 Dec 2026)', async () => {
    await mount();
    page.chooseMember('member', true);
    await page.model.options();
    page.chooseRoom('centre', 'room');
    page.goStep(2);
    await render();
    const notice = Array.from(el().querySelectorAll('.panel .notice'))
      .map((n) => n.textContent!.replace(/\s+/g, ' '))
      .join(' ');
    expect(notice).toContain('Room checked for 1 person: Current center / Current room.');
    expect(el().textContent).not.toMatch(/opening/i);
    // E2E 11 Dec 2026: the room's facts read "Ready yes; accessible yes; medical yes; assisted yes".
    expect(el().querySelector('.panel .room .fine')!.textContent).toBe(
      'Ready for use · Accessible · Medical support · Assisted-evacuation support',
    );
  });
  it('after the arrival is recorded, stays on the result with every step done, and offers Record another arrival (E2E 11 Dec 2026)', async () => {
    api['arrive'].mockImplementation(async (_id: string, body: NAArriveBody) => arrived(body));
    await mount();
    page.chooseMember('member', true);
    await page.model.options();
    page.chooseRoom('centre', 'room');
    await page.save();
    confirm();
    page.goStep(4);
    await render();
    page.arrivalReviewed.set(true);
    await render();
    await click('Record arrival');
    await until(
      () => !page.model.busy() && page.arrived(),
      () => fixture.detectChanges(),
    );
    await render();
    expect(heading()).toBe('Arrival recorded');
    expect(stepButtons().every((b) => b.disabled)).toBe(true);
    expect(stepButtons().map((b) => b.textContent!.charAt(0))).toEqual(['✓', '✓', '✓', '✓']);
    const panel = el().querySelector('.panel')!;
    expect(panel.textContent).toContain('1 person at Original center / Original room');
    expect(panel.textContent).toContain('Counts after, Original center: 1 person / 1 family present');
    expect(panel.textContent).not.toContain('Attest draft');
    expect(el().textContent).not.toMatch(/opening|consumed/i);
    // E2E 11 Dec 2026: "Choose the arriving people, then check rooms." stayed above the result.
    expect(availability()).toBeNull();
    // The admission reference is kept for the incident's transport section, under technical details.
    const details = panel.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Technical details: admission reference');
    expect((details.querySelector('input') as HTMLInputElement).value).toBe('ARRIVAL:' + api['arrive'].mock.calls[0][1].client_uuid);
    expect(el().textContent).not.toContain('Original command receipt');
    await until(
      () => document.activeElement?.id === 'step-done',
      () => fixture.detectChanges(),
    );
    await click('Record another arrival');
    await until(
      () => !page.model.busy() && !page.arrived(),
      () => fixture.detectChanges(),
    );
    await render();
    expect(heading()).toBe('1. People arriving');
  });
  it('shows how long the physical confirmation has left, and what to do once it has expired (E2E 11 Dec 2026)', async () => {
    await mount();
    page.chooseMember('member', true);
    await page.model.options();
    page.chooseRoom('centre', 'room');
    await page.save();
    confirm();
    page.goStep(4);
    await render();
    const expires = page.model.confirmation()!.expires_at;
    // Set and read in one turn, so the page's one-second clock cannot move in between.
    page.now.set(Date.parse(expires) - 100_000);
    fixture.detectChanges();
    expect(el().querySelector('.panel dl')!.textContent).toContain('Expires ' + timeOfDay(expires) + ' · 1 min 40 s left');
    page.now.set(Date.parse(expires) + 1000);
    fixture.detectChanges();
    const alert = el().querySelector('.panel [role="alert"]')!;
    expect(alert.textContent).toContain('The in-person check expired at ' + timeOfDay(expires) + '. It lasts 2 minutes: check again');
    expect(button('Record arrival')!.disabled).toBe(true);
    await click('Check again');
    expect(heading()).toBe('3. Confirm they’re here');
  });
  /** Flow 06 final run (11 Dec 2026): the receipt read "Recorded center (current label unavailable)". */
  it('names the receipt’s center from the selection sent when the current options no longer list it', async () => {
    await mount();
    expect(page.model.context()?.centres.some((c) => c.id === 'centre')).toBe(false);
    expect(page.currentCentreName('centre')).toBe('Recorded center (current label unavailable)');
    page.model.receipt.set({ selection: selection() } as unknown as NonNullable<ReturnType<typeof page.model.receipt>>);
    expect(page.currentCentreName('centre')).toBe('Original center');
    expect(page.currentCentreName('another-centre')).toBe('Recorded center (current label unavailable)');
  });
  it("links to the family's needs record for someone who may record needs there", async () => {
    const access = TestBed.inject(AccessService) as unknown as { current: { set(p: Person): void } };
    const p = person();
    access.current.set({
      ...p,
      tabs: {
        ...p.tabs,
        residents: { subs: ['household-vulnerability'], items: { 'Household vulnerability': ['View', 'Edit'] } },
      },
    });
    const notice = await checkUnknownNeeds();
    const link = notice!.querySelector('a') as HTMLAnchorElement;
    expect(link.textContent!.trim()).toBe('Record their needs');
    expect(link.getAttribute('href')).toBe('/residents/household-vulnerability/edit/family');
  });
  describe('support needs on step 1 (owner, 16 Dec 2026)', () => {
    const support = (status: 'unknown' | 'none') => ({ status, help: '' });
    const record = (status: 'unknown' | 'none', version = 4) => ({
      state: {
        family_id: 'family',
        version,
        members: [
          {
            individual_id: 'member',
            medical: support(status),
            mobility: support('none'),
            assisted: support(status),
            senior: 'yes',
            pwd: 'unknown',
            infant: 'no',
          },
        ],
      },
    });
    let needs: { family: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
    beforeEach(() => {
      needs = { family: vi.fn().mockResolvedValue(record('unknown')), save: vi.fn().mockResolvedValue(record('none', 5)) };
      const p = person();
      p.tabs['residents'] = { subs: ['household-vulnerability'], items: { 'Household vulnerability': ['View', 'Edit'] } };
      TestBed.overrideProvider(AccessService, {
        useValue: { current: signal(p), signedIn: signal<Person | null>(p), viewingAs: signal(null), scopeFilter: signal('ALL') },
      });
      TestBed.overrideProvider(VulnerabilityApi, { useValue: needs });
    });
    async function chooseOne() {
      await mount();
      await until(
        () => !!page.needsRecord(),
        () => fixture.detectChanges(),
      );
      (el().querySelector('.panel input[type="checkbox"]') as HTMLInputElement).click();
      await render();
    }
    it('asks only what is not known, and holds the next step until it is answered', async () => {
      await chooseOne();
      expect(page.needsToAsk().map((m) => m.kinds)).toEqual([['medical', 'assisted']]);
      expect(el().querySelectorAll('.needs select')).toHaveLength(2);
      expect(button('Save and choose a room')!.disabled).toBe(true);
      expect(stepButtons()[1].disabled).toBe(true);
      page.setAnswer('member', 'medical', { status: 'none' });
      page.setAnswer('member', 'assisted', { status: 'required' });
      await render();
      expect(button('Save and choose a room')!.disabled).toBe(true);
      page.setAnswer('member', 'assisted', { help: ' wheelchair ' });
      await render();
      expect(button('Save and choose a room')!.disabled).toBe(false);
    });
    it('saves the answers to the family record, keeps the rest, then reads the rooms', async () => {
      await chooseOne();
      page.setAnswer('member', 'medical', { status: 'none' });
      page.setAnswer('member', 'assisted', { status: 'required', help: ' wheelchair ' });
      await page.toRoom();
      await render();
      expect(needs.save).toHaveBeenCalledWith('family', {
        expected_version: 4,
        members: [
          {
            individual_id: 'member',
            medical: { status: 'none', help: '' },
            mobility: { status: 'none', help: '' },
            assisted: { status: 'required', help: 'wheelchair' },
            senior: 'yes',
            pwd: 'unknown',
            infant: 'no',
          },
        ],
      });
      expect(heading()).toBe('2. Center and room');
      expect(api['options']).toHaveBeenCalledTimes(1);
    });
    it('keeps the answers and stays on step 1 when the save is refused', async () => {
      needs.save.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', ''));
      await chooseOne();
      page.setAnswer('member', 'medical', { status: 'none' });
      page.setAnswer('member', 'assisted', { status: 'none' });
      await page.toRoom();
      await render();
      expect(heading()).toBe('1. People arriving');
      expect(page.answer('member', 'medical').status).toBe('none');
      expect(needs.family).toHaveBeenCalledTimes(2);
      expect(page.needsError()).toContain('Someone else changed this family');
    });
  });
  it('cannot advance without people, then without a room and a saved draft', async () => {
    await mount();
    expect(heading()).toBe('1. People arriving');
    expect(stepButtons().map((b) => b.textContent!.replace(/^\d/, ''))).toEqual(['People', 'Room', 'Confirm', 'Record']);
    expect(stepButtons().map((b) => b.disabled)).toEqual([false, true, true, true]);
    expect(button('Next: Room')!.disabled).toBe(true);
    page.goStep(4);
    await render();
    expect(heading()).toBe('1. People arriving');
    (el().querySelector('.panel input[type="checkbox"]') as HTMLInputElement).click();
    await render();
    expect(page.model.selected()).toEqual(['member']);
    await click('Next: Room');
    expect(heading()).toBe('2. Center and room');
    expect(el().querySelector('.arriving')!.textContent).toContain('✓ Current person');
    expect(button('Next: Confirm')!.disabled).toBe(true);
    await click('Check rooms');
    await until(
      () => !page.model.busy() && !!page.model.context()?.options_complete,
      () => fixture.detectChanges(),
    );
    page.chooseRoom('centre', 'room');
    await render();
    expect(button('Next: Confirm')!.disabled).toBe(true);
    await click('Save draft');
    await until(
      () => !!page.model.draft() && !page.model.busy(),
      () => fixture.detectChanges(),
    );
    await render();
    expect(button('Next: Confirm')!.disabled).toBe(false);
    expect(stepButtons().map((b) => b.disabled)).toEqual([false, false, false, true]);
  });
  it('Back keeps the people and the room chosen', async () => {
    await mount();
    page.chooseMember('member', true);
    await page.model.options();
    page.chooseRoom('centre', 'room');
    page.goStep(2);
    await render();
    const radio = () => el().querySelector('.panel input[type="radio"]') as HTMLInputElement;
    expect(heading()).toBe('2. Center and room');
    expect(radio().checked).toBe(true);
    await click('‹ Back');
    expect(heading()).toBe('1. People arriving');
    expect((el().querySelector('.panel input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    await click('Next: Room');
    expect(radio().checked).toBe(true);
    await page.save();
    page.goStep(3);
    await render();
    expect(heading()).toBe('3. Confirm they’re here');
    await click('‹ Back');
    expect(heading()).toBe('2. Center and room');
    expect(page.model.placement()).toEqual({ centre_id: 'centre', room_id: 'room' });
    expect(el().querySelector('.panel .notice')!.textContent).toContain('Saved draft room: Original center / Original room.');
    expect(button('Next: Confirm')!.disabled).toBe(false);
    expect(page.model.selected()).toEqual(['member']);
  });
  it('shows Record arrival only at step 4, after attestation, and enables it only after the final review', async () => {
    await mount();
    page.chooseMember('member', true);
    await page.model.options();
    page.chooseRoom('centre', 'room');
    await page.save();
    for (const n of [1, 2, 3]) {
      page.goStep(n);
      await render();
      expect(button('Record arrival')).toBeUndefined();
    }
    expect(button('Next: Record')!.disabled).toBe(true);
    page.goStep(4);
    await render();
    expect(heading()).toBe('3. Confirm they’re here');
    confirm();
    await render();
    await click('Next: Record');
    expect(heading()).toBe('4. Record arrival');
    // E2E 11 Dec 2026: the reminder to choose people and check rooms is gone on Record; it is back on the earlier steps.
    expect(availability()).toBeNull();
    expect(button('Record arrival')!.disabled).toBe(true);
    const review = el().querySelector('.panel label.check input[type="checkbox"]') as HTMLInputElement;
    review.click();
    await render();
    expect(page.arrivalReviewed()).toBe(true);
    expect(button('Record arrival')!.disabled).toBe(false);
    await click('‹ Back');
    expect(heading()).toBe('3. Confirm they’re here');
    expect(button('Record arrival')).toBeUndefined();
    expect(availability()).toContain('Choose the arriving people, then check rooms.');
  });
  it('lists each saved draft once with its date, newest first, and offers Review only on one not used yet (E2E 11 Dec 2026)', async () => {
    const used = { ...draft(), id: 'used', version: 2, consumed_at: '2026-12-11T02:20:00Z', updated_at: '2026-12-11T02:20:00Z' },
      older = { ...used, id: 'older', consumed_at: '2026-12-10T01:00:00Z', updated_at: '2026-12-10T01:00:00Z' },
      open = { ...draft(), id: 'open', updated_at: '2026-12-11T03:00:00Z' };
    api['current'].mockImplementation(async (id: string) => ({ ...currentRecord(id), drafts: [older, used, open, used] }));
    await mount();
    expect(availability()).toContain('Choose the arriving people, then check rooms.');
    const lines = Array.from(el().querySelectorAll('.drafts .dline'));
    expect(lines.map((l) => l.querySelector('span')!.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Original center / Original room · 1 person · saved ' + dateTime(open.updated_at) + ' · not used yet',
      'Original center / Original room · 1 person · arrival recorded ' + dateTime(used.consumed_at),
      'Original center / Original room · 1 person · arrival recorded ' + dateTime(older.consumed_at),
    ]);
    expect(lines.map((l) => l.querySelector('button')?.textContent ?? null)).toEqual(['Review this saved draft', null, null]);
    expect(el().textContent).not.toMatch(/consumed/i);
  });
  it('E2E round 9 (11 Dec 2026): names the drafts "Earlier arrival drafts" once every one has been used', async () => {
    const used = { ...draft(), id: 'used', version: 2, consumed_at: '2026-12-11T02:20:00Z', updated_at: '2026-12-11T02:20:00Z' };
    api['current'].mockImplementation(async (id: string) => ({ ...currentRecord(id), drafts: [used] }));
    await mount();
    const title = () => el().querySelector('.drafts h3')?.textContent?.trim();
    expect(title()).toBe('Earlier arrival drafts');
    page.model.current.set({ ...page.model.current()!, drafts: [used, { ...draft(), id: 'open', updated_at: '2026-12-11T03:00:00Z' }] });
    await until(
      () => title() === 'Saved arrival drafts',
      () => fixture.detectChanges(),
    );
  });
  /** People chosen and rooms checked, as a person reviews them before comparing. */
  async function checkRooms() {
    (el().querySelector('.panel input[type="checkbox"]') as HTMLInputElement).click();
    await render();
    await click('Next: Room');
    await click('Check rooms');
    await until(
      () => !page.model.busy() && !!page.model.context()?.options_complete,
      () => fixture.detectChanges(),
    );
    await render();
  }
  it('E2E round 9 (11 Dec 2026): a center with no rooms reads one line, with no Unknown figures', async () => {
    api['options'].mockImplementation(async (_id: string, ids: string[]) => {
      const o = options(ids);
      return {
        ...o,
        items: [
          o.items[0],
          {
            ...o.items[0],
            centre_id: 'centre-2',
            label: 'Sample center without rooms',
            available: false,
            reasons: ['READINESS_CONFIGURATION_REQUIRED'],
            person_limit: null,
            counts: null,
            rooms: [],
          },
        ],
      };
    });
    await mount();
    await checkRooms();
    const centres = Array.from(el().querySelectorAll('section.destination'));
    const empty = centres.find((s) => s.querySelector('h3')?.textContent === 'Sample center without rooms')!;
    const text = empty.textContent!.replace(/\s+/g, ' ');
    expect(text.split('Not set up for arrivals: no rooms yet.')).toHaveLength(2);
    expect(text).not.toContain('Unknown');
    expect(text).not.toContain('No current active rooms are available.');
    expect(text).not.toContain('has no rooms set up yet');
    expect(empty.querySelector('dl.counts')).toBeNull();
    // A center with rooms keeps its figures.
    expect(centres.find((s) => s.querySelector('h3')?.textContent === 'Current center')!.querySelector('dl.counts')).not.toBeNull();
  });
  it('E2E round 9 (11 Dec 2026): Compare latest arrival records says nothing changed when the records read the same', async () => {
    await mount();
    await checkRooms();
    // The same records read again: a later read time, the keys in another order.
    const later = '2026-12-11T03:00:00.000Z',
      reorder = <T extends object>(v: T): T => Object.fromEntries(Object.entries(v).reverse()) as T;
    api['current'].mockImplementation(async (id: string) => reorder({ ...currentRecord(id), server_time: later }));
    api['options'].mockImplementation(async (_id: string, ids: string[]) => reorder({ ...options(ids), server_time: later }));
    const compare = () =>
      Array.from(el().querySelectorAll('button')).find(
        (b) => b.textContent!.trim() === 'Compare latest arrival records',
      ) as HTMLButtonElement;
    compare().click();
    await until(
      () => !page.model.busy() && (el().textContent ?? '').includes('Nothing changed since you reviewed.'),
      () => fixture.detectChanges(),
    );
    expect(el().textContent).not.toContain('The reviewed records changed');
    expect(page.model.locked()).toBe(false);

    // A room's figures changed since: it says so, and offers the latest records.
    api['options'].mockImplementation(async (_id: string, ids: string[]) => {
      const o = options(ids);
      o.items[0].rooms[0].present = 1;
      return o;
    });
    compare().click();
    await until(
      () => !page.model.busy() && (el().textContent ?? '').includes('The reviewed records changed'),
      () => fixture.detectChanges(),
    );
    expect(el().textContent).not.toContain('Nothing changed since you reviewed');
    expect(el().textContent).toContain('Latest records');
  });
});

// E2E 11 Dec 2026: a room's facts read "Ready yes; accessible no; medical no; assisted no".
describe('normal arrival room facts', () => {
  it('names each fact in plain words, and an unrecorded one as not recorded', () => {
    expect(roomSupportText({ ready: 'yes', accessible: 'no', medical: 'no', assisted: 'no' })).toBe(
      'Ready for use · Not accessible · No medical support · No assisted-evacuation support',
    );
    expect(roomSupportText({ ready: 'no', accessible: 'unknown', medical: null, assisted: 'yes' })).toBe(
      'Not ready · Access not recorded · Medical support not recorded · Assisted-evacuation support',
    );
  });
});

// E2E 10 Dec 2026: counts read "1 families"; they follow core/overview.ts plural().
describe('normal arrival counts', () => {
  it('says 1 person and 1 family, and Unknown when a count is withheld', () => {
    const counted = NormalArrivalPage.prototype.counted;
    expect(counted(1, 'family', 'families')).toBe('1 family');
    expect(counted(1, 'person', 'people')).toBe('1 person');
    expect(counted(3, 'family', 'families')).toBe('3 families');
    expect(counted(null, 'family', 'families')).toBe('Unknown families');
  });
});
