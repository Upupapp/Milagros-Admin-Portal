import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { API_CONFIG } from '../../core/api-config';
import { NormalCheckoutApi, NCContext, NCCurrent, NCOriginal, NCOutcome } from '../../core/normal-checkout-api';
import { NCPending, checkoutDeparture } from '../../core/normal-checkout-model';
import { NCOptions, NCDraft } from '../../core/normal-checkout-api';
import { Toasts } from '../../core/toast';
import { TypedKeep } from '../../core/typed-work';
import { NormalCheckoutPage } from './normal-checkout';
const actor = { user_id: '62000000-0000-4000-8000-000000000001', person_id: 'staff-person' };
const person = (manage = true, extraSubs: string[] = []): Person => ({
  id: actor.person_id,
  name: 'Generated staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['evacuee-monitoring', ...extraSubs],
      items: { 'Evacuee monitoring': manage ? ['View', 'Manage evacuation'] : ['View'] },
    },
  },
});
const context: NCContext = {
  contract: 'S06-CHECKOUT-1',
  actor,
  office_ids: [],
  operations: { draft: true, confirm: true, checkout: true, transfer: false },
  source_checked: false,
  own_read_contract: 'S06-OWN-STAY-2',
  server_time: '2026-10-18T00:00:00Z',
};
describe('normal checkout page deliberate staff boundaries', () => {
  let fixture: ComponentFixture<NormalCheckoutPage>, page: NormalCheckoutPage;
  /** Staff wrote this under Others. */
  const wrote = (text: string) => {
    page.ways.set(['Others']);
    page.wayText.set(text);
  };
  /** The center's readiness read, which names every room (test matrix D6.8). */
  let readiness: { get: ReturnType<typeof vi.fn> };
  let current: ReturnType<typeof signal<Person>>,
    signedIn: ReturnType<typeof signal<Person | null>>,
    viewingAs: ReturnType<typeof signal<string | null>>;
  async function setup(manage = true, renderEmptyStatus = false, realTemplate = false, extraSubs: string[] = []) {
    current = signal(person(manage, extraSubs));
    signedIn = signal<Person | null>(person(manage, extraSubs));
    viewingAs = signal<string | null>(null);
    const api = {
      context: vi.fn().mockResolvedValue(context),
      current: vi.fn().mockRejectedValue(Error('Proposed backend unavailable')),
      options: vi.fn(),
      save: vi.fn(),
      confirm: vi.fn(),
      checkout: vi.fn(),
      receipt: vi.fn(),
    };
    readiness = { get: vi.fn().mockRejectedValue(Error('unavailable')) };
    TestBed.configureTestingModule({
      imports: [NormalCheckoutPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter: signal('ALL') } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://generated.test/api/v1' } },
        { provide: NormalCheckoutApi, useValue: api },
        { provide: CentreReadinessApi, useValue: readiness },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: '62000000-0000-4000-8000-000000000010' })) },
        },
      ],
    });
    if (!realTemplate)
      TestBed.overrideComponent(NormalCheckoutPage, {
        set: {
          template: renderEmptyStatus
            ? '@if(knownEmptyPresentSet()){<p role="status">Empty</p>}@else{<p>Contact the authorized coordinator to reconcile the records.</p>}'
            : '',
          imports: [],
        },
      });
    fixture = TestBed.createComponent(NormalCheckoutPage);
    page = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.starting()).toBe(false));
    return api;
  }
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());
  function emptyCurrent(): NCCurrent {
    return {
      contract: 'S06-CHECKOUT-1',
      actor,
      aggregate: {
        id: 'aggregate',
        version: 4,
        created_at: 'now',
        updated_at: 'now',
        family_id: 'family',
        household_id: 'household',
        owner_account_id: 'account',
        owner_user_id: 'citizen',
        barangay_id: 'barangay',
        office_id: 'office',
        state: { stays: [{ member_id: 'member', family_id: 'family', state: 'departed', placement: null }], transfers: [] },
      },
      display: { family_name: 'Generated family', members: [{ member_id: 'member', name: 'Departed member', is_head: true }] },
      drafts: [],
      draft_conflicts: [],
      authority: {
        status: 'unavailable',
        reasons: [{ code: 'MEMBER_NOT_PRESENT', source: 'stay', detail: 'No members recorded present' }],
      },
      capabilities: { checkout: false, transfer: false },
      counters_complete: true,
      counter_reads: [],
      counters: [],
      server_time: 'now',
    };
  }
  it('when no one is inside, one card says who left and when, with nothing to choose (Kim, 17 Dec 2026)', async () => {
    await setup(true, false, true, ['centre-profiles']);
    const c = emptyCurrent();
    c.display.members.push({ member_id: 'other', name: 'Left by others', is_head: false });
    c.aggregate.state.stays.push({ member_id: 'other', family_id: 'family', state: 'departed', placement: null });
    const draft = (id: string, at: string, centre_id: string) =>
      ({ id, consumed_at: at, selection: { member_ids: ['member'], source: { centre_id } } }) as unknown as NCDraft;
    c.drafts = [draft('old', '2026-12-10T01:00:00.000Z', 'before'), draft('new', '2026-12-11T02:15:00.000Z', 'centre')];
    page.model.current.set(c);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.gone h2')!.textContent).toBe('Everyone in this family has left');
    expect(Array.from(el.querySelectorAll('.gone p')).map((x) => x.textContent)).toEqual([
      'Departed member · 11 Dec 2026, 10:15 AM',
      'Left by others',
    ]);
    expect(el.querySelector('.cgrid')).toBeNull();
    expect(el.querySelector('.gone a')!.textContent).toBe('Back to the center');
    expect(el.querySelector('.gone a')!.getAttribute('href')).toBe('/sakuna/centre-profiles/profile/centre');
    // Never checked in: nobody "left".
    c.aggregate.state.stays = [];
    page.model.current.set({ ...c, drafts: [] });
    fixture.detectChanges();
    expect(el.querySelector('.gone h2')!.textContent).toBe('No one in this family is checked in');
    expect(el.querySelector('.gone a')!.textContent).toBe('Back to centers');
  });
  it('the back link is always Centers, the center the family is in; Evacuees without access to centers (Kim, 17 Dec 2026)', async () => {
    await setup(true, false, true, ['centre-profiles']);
    const back = () => (fixture.nativeElement as HTMLElement).querySelector('a.back')!;
    expect([back().textContent, back().getAttribute('href')]).toEqual(['‹ Centers', '/sakuna/centre-profiles']);
    page.model.current.set(presentCurrent());
    fixture.detectChanges();
    expect([back().textContent, back().getAttribute('href')]).toEqual(['‹ Centers', '/sakuna/centre-profiles/profile/centre']);
    current.set(person(true));
    fixture.detectChanges();
    expect([back().textContent, back().getAttribute('href')]).toEqual(['‹ Evacuees', '/sakuna/evacuee-monitoring']);
  });
  it.each([
    'reconciliation',
    'mixed-reasons',
    'unknown-counters',
    'present-member',
    'active-transfer',
    'checkout-capability',
    'nonempty-counter-refs',
  ] as const)('does not hide real blockers behind the known-empty status: %s', async (mode) => {
    await setup(true, true);
    const c = emptyCurrent();
    if (mode === 'reconciliation') c.authority.status = 'needs_reconciliation';
    if (mode === 'mixed-reasons')
      c.authority.reasons.push({ code: 'POPULATION_RECONCILIATION_REQUIRED', source: 'population', detail: 'Records need reconciliation' });
    if (mode === 'unknown-counters') c.counters_complete = false;
    if (mode === 'present-member')
      c.aggregate.state.stays = [
        { member_id: 'member', family_id: 'family', state: 'present', placement: { centre_id: 'centre', room_id: 'room' } },
      ];
    if (mode === 'active-transfer')
      c.aggregate.state.transfers = [
        {
          id: 'transfer',
          family_id: 'family',
          member_ids: ['member'],
          source: { centre_id: 'centre', room_id: 'room' },
          destination: { centre_id: 'other', room_id: 'other-room' },
          state: 'in_transit',
          receiver_user_id: null,
        },
      ];
    if (mode === 'checkout-capability') c.capabilities.checkout = true;
    if (mode === 'nonempty-counter-refs')
      c.counter_reads = [
        {
          centre_id: 'centre',
          status: 'unavailable',
          binding: null,
          result: null,
          reasons: [{ code: 'COUNTER_CHANGED', source: 'counter', detail: 'Unknown counts' }],
          checked_at: 'now',
        },
      ];
    page.model.current.set(c);
    fixture.detectChanges();
    expect(page.knownEmptyPresentSet()).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('coordinator');
  });
  it('keeps unknown counts separate from zero and does not offer a source-room editor', async () => {
    await setup();
    expect(page.count(null)).toBe('Unknown');
    expect(page.count(undefined)).toBe('Unknown');
    expect(page.count(0)).toBe('0');
    expect(page.selectedSource()).toBeNull();
  });
  function remainingCurrent(): NCCurrent {
    const c = emptyCurrent(),
      id = (n: number) => `62000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      now = context.server_time;
    c.aggregate = {
      ...c.aggregate,
      id: id(10),
      created_at: now,
      updated_at: now,
      family_id: id(11),
      household_id: id(12),
      owner_account_id: id(13),
      owner_user_id: id(14),
      barangay_id: id(15),
      office_id: id(16),
      state: {
        stays: [{ member_id: id(17), family_id: id(11), state: 'present', placement: { centre_id: id(18), room_id: id(19) } }],
        transfers: [],
      },
    };
    c.display.members = [{ member_id: id(17), name: 'Generated remaining member', is_head: true }];
    c.authority = {
      status: 'unavailable',
      reasons: [{ code: 'DEPENDENCY_UNAVAILABLE', source: 'counter', detail: 'Refresh source counts before preparing a new draft' }],
    };
    c.counters_complete = false;
    c.counter_reads = [
      { centre_id: id(18), status: 'unavailable', binding: null, result: null, reasons: c.authority.reasons, checked_at: now },
    ];
    c.server_time = now;
    return c;
  }
  it('desk check L18 (25 Dec 2026): a place reserved elsewhere names the center and links the transfer', async () => {
    await setup(true, false, true);
    // Two people inside with checked counts; only the child has a place reserved at another center.
    const c = presentCurrent(),
      who = 'b';
    c.aggregate.state.transfers = [
      {
        id: 'transfer-1',
        family_id: c.aggregate.family_id,
        member_ids: [who],
        source: c.aggregate.state.stays[1].placement!,
        destination: { centre_id: 'centre-b', room_id: 'room-b' },
        state: 'reserved',
        receiver_user_id: null,
      },
    ];
    page.model.current.set(c);
    page.placeNames.set({ 'centre-b': 'Sample Center B' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      note = [...el.querySelectorAll('.warning')].find((p) => p.textContent!.includes('a place is reserved'))!;
    expect(note.textContent).toContain(
      'Sample child: a place is reserved for them at Sample Center B. Cancel that transfer first, or record it',
    );
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/transfer/' + c.aggregate.id);
    const line = (name: string) => [...el.querySelectorAll('.member')].find((m) => m.textContent!.includes(name))!.querySelector('.r')!;
    expect(line('Sample child').textContent).toContain('Recorded present · place reserved at Sample Center B');
    expect(line('Sample head').textContent).not.toContain('place reserved');
    c.aggregate.state.transfers[0].state = 'in_transit';
    page.model.current.set({ ...c });
    fixture.detectChanges();
    expect(page.reservedElsewhere()).toEqual([]);
    expect(page.heldNote(who)).toBe('on the way to Sample Center B');
  });
  it('offers only currently present unlocked people from the same selected recorded room', async () => {
    await setup();
    const raw = {
      aggregate: {
        state: {
          stays: [
            { member_id: 'one', state: 'present', placement: { centre_id: 'centre', room_id: 'room-a' } },
            { member_id: 'two', state: 'present', placement: { centre_id: 'centre', room_id: 'room-b' } },
            { member_id: 'locked', state: 'present', placement: { centre_id: 'centre', room_id: 'room-a' } },
            { member_id: 'departed', state: 'departed', placement: null },
          ],
          transfers: [{ state: 'reserved', member_ids: ['locked'] }],
        },
      },
    } as unknown as NCCurrent;
    vi.spyOn(page.model, 'current').mockReturnValue(raw);
    page.model.selected.set(['one']);
    expect(page.eligible('one')).toBe(true);
    expect(page.eligible('two')).toBe(false);
    expect(page.eligible('locked')).toBe(false);
    expect(page.eligible('departed')).toBe(false);
    expect(page.eligible('never-recorded')).toBe(false);
    page.model.selected.set([]);
    expect(page.eligible('two')).toBe(true);
  });
  it('leaves both note choices unset until deliberate selection and never converts unknown into recorded text', async () => {
    await setup();
    expect(page.model.departure().reported_destination.status).toBeNull();
    expect(page.model.departure().follow_up_note.status).toBeNull();
    const set = vi.spyOn(page.model, 'setNote');
    page.note('reported_destination', 'not_known_or_not_provided');
    expect(set).toHaveBeenLastCalledWith('reported_destination', 'not_known_or_not_provided', '');
    expect(page.model.departure().follow_up_note.status).toBeNull();
  });
  it('requires actual Manage evacuation for every page write even if model capability appears available', async () => {
    await setup(false);
    const save = vi.spyOn(page.model, 'save'),
      attest = vi.spyOn(page.model, 'attest'),
      checkout = vi.spyOn(page.model, 'checkout');
    wrote('Observed departure');
    page.physicalDeparture.set(true);
    page.finalReviewed.set(true);
    await page.save();
    await page.attest();
    await page.checkout();
    expect(page.canManage()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(attest).not.toHaveBeenCalled();
    expect(checkout).not.toHaveBeenCalled();
  });
  it('invalidates physical attestation and final review when members or note text change', async () => {
    await setup();
    const toggle = vi.spyOn(page.model, 'toggleMember');
    wrote('Observed');
    page.physicalDeparture.set(true);
    page.finalReviewed.set(true);
    page.chooseMember('selected-member', true);
    expect(toggle).toHaveBeenCalledWith('selected-member', true);
    expect(page.manualSource()).toBe('');
    expect(page.physicalDeparture()).toBe(false);
    expect(page.finalReviewed()).toBe(false);
    page.physicalDeparture.set(true);
    page.finalReviewed.set(true);
    page.noteDetail('follow_up_note', 'Recorded follow-up');
    expect(page.physicalDeparture()).toBe(false);
    expect(page.finalReviewed()).toBe(false);
  });
  it('will not attest without a deliberate physical checkbox and nonblank manual source', async () => {
    await setup();
    vi.spyOn(page.model, 'canAttest').mockReturnValue(true);
    const attest = vi.spyOn(page.model, 'attest').mockResolvedValue();
    wrote('  ');
    page.physicalDeparture.set(true);
    await page.attest();
    expect(attest).not.toHaveBeenCalled();
    wrote('Actual observation');
    page.physicalDeparture.set(false);
    await page.attest();
    expect(attest).not.toHaveBeenCalled();
    page.physicalDeparture.set(true);
    await page.attest();
    expect(attest).toHaveBeenCalledExactlyOnceWith('Actual observation');
  });
  it('rejects expired confirmation despite final review and model operation availability', async () => {
    await setup();
    vi.spyOn(page.model, 'canCheckout').mockReturnValue(true);
    vi.spyOn(page.model, 'confirmation').mockReturnValue({ token_id: 'token', expires_at: '2000-01-01T00:00:00Z' });
    const checkout = vi.spyOn(page.model, 'checkout');
    page.finalReviewed.set(true);
    await page.checkout();
    expect(page.confirmationLive()).toBe(false);
    expect(checkout).not.toHaveBeenCalled();
  });
  it('revoked or viewed-as identity clears page observation instead of reusing prior staff attestation', async () => {
    await setup();
    wrote('Previous actual staff observation');
    page.physicalDeparture.set(true);
    page.finalReviewed.set(true);
    viewingAs.set('other-person');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.actual()).toBe(false);
    expect(page.manualSource()).toBe('');
    expect(page.physicalDeparture()).toBe(false);
    expect(page.finalReviewed()).toBe(false);
  });
  it('CI-1 (25 Dec 2026): after signing in again, what was chosen comes back once the lost save was checked, not while all is locked', async () => {
    const api = await setup(),
      family = remainingCurrent().aggregate.id,
      who = remainingCurrent().display.members[0].member_id;
    api.current.mockImplementation(async () => remainingCurrent());
    api.options.mockRejectedValue(Error('unavailable'));
    const pending: NCPending = {
      namespace: 'S06-CHECKOUT-1',
      environment: 'https://generated.test/api/v1',
      actor,
      aggregate_id: family,
      kind: 'checkout',
      uuid: '62000000-0000-4000-8000-000000000020',
      attempt_id: '62000000-0000-4000-8000-000000000021',
    };
    sessionStorage.setItem(page.model['key'](), JSON.stringify(pending));
    TestBed.inject(TypedKeep).put(actor.person_id, 'checkout:' + family, [{ path: ['people'], value: [who] }]);
    signedIn.set(person());
    await until(
      () => !page.starting() && !!page.model.current(),
      () => fixture.detectChanges(),
    );
    expect(page.model.pending()).toEqual(pending);
    expect(page.changed()).toBeNull();
    api.receipt.mockRejectedValue(new ApiError(404, 'CHECKOUT_COMMAND_UNRESOLVED', 'none'));
    await page.recover();
    expect(page.model.pending()).toBeNull();
    expect(page.model.selected()).toEqual([who]);
    expect(page.changed()).toEqual({
      title: 'They are not checked out yet',
      text: 'It was not saved. Check who is leaving, then confirm again.',
      retry: false,
    });
  });
  it('Final-QA L-4: shows recorded center and room names, never their IDs, and falls back without an ID', async () => {
    const api = await setup();
    const c = remainingCurrent(),
      stay = c.aggregate.state.stays[0];
    const place = stay.placement!;
    api.options.mockResolvedValue({
      source: {
        centre_id: place.centre_id,
        room_id: place.room_id,
        centre_label: 'Sample center A (test only)',
        room_label: 'Sample room 1',
        label_source: 'recorded_snapshot',
        inventory_status: 'current',
        readonly: true,
      },
    });
    expect(page.placeLabel(place)).toBe('Recorded center and room');
    page.model.current.set(c);
    fixture.detectChanges();
    await vi.waitFor(() => expect(page.placeLabel(place)).toBe('Recorded in Sample center A (test only) / Sample room 1'));
    expect(api.options).toHaveBeenCalledWith(c.aggregate.id, [stay.member_id]);
    expect(page.centreName(place.centre_id)).toBe('Sample center A (test only)');
    expect(page.roomName(place.centre_id, place.room_id, 0)).toBe('Sample room 1');
    expect(page.roomName(place.centre_id, 'other-room', 1)).toBe('Room 2');
    // Without Center readiness the other rooms keep their place in the list.
    expect(readiness.get).not.toHaveBeenCalled();
    page.model.current.set(structuredClone(c));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(api.options).toHaveBeenCalledTimes(1);
  });
  it('test matrix D6.8: every room in the counts reads by its name, from the center’s readiness', async () => {
    const api = await setup(true, false, false, ['centre-readiness']);
    api.options.mockRejectedValue(Error('unavailable'));
    readiness.get.mockResolvedValue({
      centre: { id: 'centre', name: 'Sample center A (test only)' },
      basis: {
        rooms: [
          { room_id: 'room', zone_id: 'zone', name: 'Classroom A' },
          { room_id: 'room-b', zone_id: 'zone', name: 'Classroom B' },
        ],
      },
    });
    const c = presentCurrent();
    page.model.current.set(c);
    fixture.detectChanges();
    await until(() => page.roomName('centre', 'room-b', 1) === 'Classroom B');
    expect(readiness.get).toHaveBeenCalledWith('centre');
    expect(page.roomName('centre', 'room', 0)).toBe('Classroom A');
    expect(page.centreName('centre')).toBe('Sample center A (test only)');
    // Read once per center.
    page.model.current.set(structuredClone(c));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(readiness.get).toHaveBeenCalledTimes(1);
  });
  /** Owner's pick (Record selected departures B, 8 Dec 2026): sections on the left, a fixed checkout summary on the right. */
  function presentCurrent(): NCCurrent {
    const c = emptyCurrent(),
      place = { centre_id: 'centre', room_id: 'room' };
    c.aggregate.state.stays = [
      { member_id: 'a', family_id: 'family', state: 'present', placement: place },
      { member_id: 'b', family_id: 'family', state: 'present', placement: place },
      { member_id: 'c', family_id: 'family', state: 'departed', placement: null },
    ];
    c.display.members = [
      { member_id: 'a', name: 'Sample head', is_head: true },
      { member_id: 'b', name: 'Sample child', is_head: false },
      { member_id: 'c', name: 'Sample elder', is_head: false },
    ];
    c.authority = { status: 'available', reasons: [] };
    c.capabilities.checkout = true;
    const counts = { present: 2, present_families: 1, reserved: 0, reserved_families: 0 };
    c.counter_reads = [
      {
        centre_id: 'centre',
        status: 'current',
        binding: { centre_id: 'centre', counter_id: 'counter', opening_generation: 1, counter_version: 1, population_hash: 'p' },
        result: {
          centre_id: 'centre',
          opening_generation: 1,
          counter_version: 1,
          counts: { ...counts, rooms: [{ room_id: 'room', ...counts }] },
        },
        reasons: [],
        checked_at: 'now',
      },
    ];
    return c;
  }
  const source = {
    centre_id: 'centre',
    room_id: 'room',
    centre_label: 'Sample center A (test only)',
    room_label: 'Sample room 1',
    label_source: 'recorded_snapshot' as const,
    inventory_status: 'current' as const,
    readonly: true as const,
  };
  const row = (dt: string) => {
    const d = Array.from(fixture.nativeElement.querySelectorAll('aside.csum dl.kv > div') as NodeListOf<HTMLElement>).find(
      (x) => x.querySelector('dt')!.textContent === dt,
    );
    return d!.querySelector('dd')!.textContent!.replace(/\s+/g, ' ').trim();
  };
  const recordButton = () =>
    Array.from(
      fixture.nativeElement.querySelectorAll('section[aria-labelledby="nc-confirm"] button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent === 'Confirm and record departure')!;
  it('QA flow 06: a center without a checked count reads plainly and says what staff should do', async () => {
    const api = await setup(true, false, true);
    api.options.mockRejectedValue(Error('unavailable'));
    const c = presentCurrent();
    const detail =
      'This center has no opening count yet: no readiness with an opening count has been approved for it. Contact the coordinator.';
    c.authority = {
      status: 'needs_reconciliation',
      reasons: [{ code: 'POPULATION_RECONCILIATION_REQUIRED', source: 'population', detail }],
    };
    c.counters_complete = false;
    c.counters = [];
    c.counter_reads = [
      {
        centre_id: 'centre',
        status: 'unavailable',
        binding: null,
        result: null,
        reasons: [{ code: 'POPULATION_RECONCILIATION_REQUIRED', source: 'population', detail }],
        checked_at: 'now',
      },
    ];
    page.model.current.set(c);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    // Record departures B (owner, 10 Dec 2026): the reason comes first; "Review source and counts" opens the steps.
    expect(el.querySelector('#nc-blocked')!.textContent).toBe('Counts at this center aren’t checked');
    (Array.from(el.querySelectorAll('.blocked button')) as HTMLButtonElement[])
      .find((b) => b.textContent === 'Review source and counts')!
      .click();
    fixture.detectChanges();
    const warn = el.querySelector('#nc-people ~ .warning')!;
    expect(warn.querySelector('h3')!.textContent).toBe('A center count needs checking');
    expect(warn.querySelector('p')!.textContent).toBe(
      'A center this family is recorded in has no checked count that matches who is present, so departures can’t be recorded. The MDRRMO must approve a new, checked opening count in Center readiness, then reload this page; no one has to stay meanwhile.',
    );
    expect(warn.querySelector('li')!.textContent).toBe(detail);
    expect(el.querySelector('.counts p')!.textContent).toBe('Recorded center · Count not recorded yet.');
    expect(el.textContent).not.toContain('unavailable)');
    expect(el.textContent).not.toContain('counts unknown');
    expect(el.textContent).not.toContain('need reconciliation');
  });
  it('the checkout summary follows the selection: leaving, stays, source room, room now, draft and confirmation', async () => {
    await setup(true, false, true);
    const c = presentCurrent();
    page.model.current.set(c);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('.cmain > section h2')).map((h) => h.textContent!.replace(/^\d\s*/, ''))).toEqual([
      'People',
      'Notes optional',
      'Confirm',
    ]);
    expect(el.querySelector('.cgrid > aside.csum h2')!.textContent).toBe('Summary');
    expect(row('Leaving')).toBe('0 of 3');
    // Stays is only who is still inside; who already left has its own row (Kim, 17 Dec 2026).
    expect(row('Stays')).toBe('Sample head, Sample child');
    expect(row('Left earlier')).toBe('Sample elder');
    expect(Array.from(el.querySelectorAll('button')).map((b) => b.textContent)).not.toContain('Refresh');
    // Everyone present is in one room: the summary names it once and the rows don't repeat it.
    expect(row('Room')).toBe('Recorded center and room');
    expect(row('Room now')).toBe('2 present / 1 family');
    expect(el.querySelector('.plist .member .block')).toBeNull();
    const boxes = Array.from(el.querySelectorAll('.plist input[type="checkbox"]')) as HTMLInputElement[];
    expect(boxes.map((b) => b.disabled)).toEqual([false, false, true]);
    boxes[0].click();
    fixture.detectChanges();
    expect(page.model.selected()).toEqual(['a']);
    expect(row('Leaving')).toBe('1 of 3Sample head');
    expect(Array.from(el.querySelectorAll('aside.csum .lchip')).map((x) => x.textContent)).toEqual(['Sample head']);
    expect(row('Stays')).toBe('Sample child');
    boxes[1].click();
    fixture.detectChanges();
    expect(row('Leaving')).toBe('2 of 3Sample headSample child');
    expect(Array.from(el.querySelectorAll('aside.csum .lchip')).map((x) => x.textContent)).toEqual(['Sample head', 'Sample child']);
    expect(row('Stays')).toBe('None');
    expect(row('Left earlier')).toBe('Sample elder');
    page.model.options.set({ source, counter_reads: c.counter_reads, authority: c.authority } as unknown as NCOptions);
    fixture.detectChanges();
    // E2E 11 Dec 2026: "· read only" beside the room, though nothing in the summary can be changed.
    expect(row('Room')).toBe('Sample center A (test only) / Sample room 1');
    expect(row('Room now')).toBe('2 present / 1 family');
  });
  it('after departures are recorded, the summary agrees with the receipt and spent actions are gone (E2E 11 Dec 2026)', async () => {
    await setup(true, false, true);
    const before = presentCurrent(),
      after = presentCurrent(),
      selection = { member_ids: ['a', 'b'], source },
      departure = {
        reported_destination: { status: 'recorded' as const, detail: 'Sample relative’s house' },
        follow_up_note: { status: 'not_known_or_not_provided' as const, detail: '' },
      };
    after.aggregate.state.stays = after.aggregate.state.stays.map((s) => ({ ...s, state: 'departed' as const, placement: null }));
    after.counter_reads = [];
    const used = {
        id: 'draft',
        consumed_at: '2026-12-11T02:15:00.000Z',
        confirmation: { token_id: 'token', expires_at: '2026-12-11T02:16:00.000Z' },
        selection,
        departure,
      } as unknown as NCDraft,
      older = {
        ...used,
        id: 'older-draft',
        consumed_at: '2026-12-10T01:00:00.000Z',
        selection: { member_ids: ['c'], source },
      } as unknown as NCDraft;
    after.drafts = [used, older, used];
    page.model.current.set(after);
    page.model.selected.set(['a', 'b']);
    page.model.draft.set(used);
    const receipt = { draft_id: 'draft', confirmation_id: 'token', selection, departure, counter_results: [] };
    page.model.outcomes.set([
      { original: { ...receipt, kind: 'confirm', recorded_at: '2026-12-11T02:14:00.000Z' }, current: before },
      { original: { ...receipt, kind: 'checkout', recorded_at: '2026-12-11T02:15:00.000Z' }, current: after },
    ] as unknown as NCOutcome[]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.departed()).toBe(true);
    expect(row('Left')).toContain('2 of 3');
    expect(row('Room now')).toBe('Left the center · 11 Dec 2026, 10:15 AM');
    expect(row('In-person check')).toBe('Checked · 11 Dec 2026, 10:14 AM');
    expect(el.querySelector('aside.csum [role="status"]')!.textContent).toBe('Departures recorded 11 Dec 2026, 10:15 AM.');
    expect(recordButton()).toBeUndefined();
    expect(el.querySelector('.receipt')).toBeNull();
    expect(Array.from(el.querySelectorAll('button')).map((b) => b.textContent)).not.toContain('Check the room again');
    expect(el.querySelector('#nc-confirm ~ fieldset, section[aria-labelledby="nc-confirm"] fieldset')).toBeNull();
    // The draft the receipt shows is not listed again; the older one is listed once, dated, with nothing to press.
    const lines = Array.from(el.querySelectorAll('.drafts > *')).map((d) => d.textContent!.replace(/\s+/g, ' ').trim());
    expect(lines).toEqual(['Earlier departures', 'Sample elder · 10 Dec 2026, 9:00 AM']);
    expect(el.querySelector('.drafts button')).toBeNull();
    expect(el.textContent).not.toMatch(/consumed/i);
  });
  it('how they checked is a checklist: several answers are saved together, and Others needs its text (Kim, 17 Dec 2026)', async () => {
    await setup(true, false, true);
    const c = presentCurrent(),
      el = fixture.nativeElement as HTMLElement;
    page.model.current.set(c);
    page.model.selected.set(['a']);
    page.model.options.set({ source, counter_reads: c.counter_reads, authority: c.authority } as unknown as NCOptions);
    fixture.detectChanges();
    const box = (name: string) =>
        Array.from(el.querySelectorAll<HTMLLabelElement>('.ways label'))
          .find((l) => l.textContent!.replace('*', '').trim() === name)!
          .querySelector('input')!,
      typed = () => el.querySelector<HTMLInputElement>('[name="checked-how-other"]'),
      press = (name: string) => {
        box(name).click();
        fixture.detectChanges();
      };
    expect(Array.from(el.querySelectorAll('.ways label')).map((l) => l.textContent!.trim())).toEqual([
      'Saw them leave',
      'Checked their names on the list',
      'Saw who picked them up',
      'Checked that their space is empty',
      'Others',
    ]);
    expect(page.manualSource()).toBe('');
    expect(typed()).toBeNull();
    press('Checked their names on the list');
    press('Saw them leave');
    expect(page.manualSource()).toBe('Saw them leave; Checked their names on the list');
    // Test matrix D6.5: changing how they checked, or typing under Others, keeps the in-person tick.
    page.physicalDeparture.set(true);
    press('Others');
    expect(page.physicalDeparture()).toBe(true);
    expect(typed()).not.toBeNull();
    typed()!.value = 'The barangay tanod saw her leave';
    typed()!.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(page.wayText()).toBe('The barangay tanod saw her leave');
    expect(page.physicalDeparture()).toBe(true);
    page.wayText.set('');
    // Its text is required only while it is ticked, and the star says so.
    expect(box('Others').closest('label')!.textContent!.trim()).toBe('Others*');
    expect(page.manualSource()).toBe('');
    page.wayText.set('  Their uncle came  ');
    expect(page.manualSource()).toBe('Saw them leave; Checked their names on the list; Their uncle came');
    press('Others');
    expect(typed()).toBeNull();
    expect(page.wayText()).toBe('');
    press('Saw them leave');
    expect(page.manualSource()).toBe('Checked their names on the list');
  });
  it('Notes and Confirm show their fields from the start, greyed until someone is ticked (Kim, 16 Dec 2026)', async () => {
    await setup(true, false, true);
    const c = presentCurrent(),
      el = fixture.nativeElement as HTMLElement;
    page.model.current.set(c);
    fixture.detectChanges();
    const fields = () => Array.from(el.querySelectorAll<HTMLInputElement>('.ngrid input, [name="checked-how"], [name="checked-left"]')),
      off = () => fields().map((f) => f.matches(':disabled')),
      last = () => el.querySelector('.cmain > section:last-child')!.textContent!.replace(/\s+/g, ' ');
    expect(off()).toEqual(Array(8).fill(true));
    expect(last()).toContain('I checked in person that they have left.*');
    expect(el.querySelector('.plist legend')!.textContent).toContain('Choose the people who are leaving.*');
    expect(last()).toContain('Choose who is leaving first.');
    expect(recordButton().disabled).toBe(true);
    const before = fields();
    page.model.selected.set(['a']);
    page.model.options.set({ source, counter_reads: c.counter_reads, authority: c.authority } as unknown as NCOptions);
    fixture.detectChanges();
    expect(off()).toEqual(Array(8).fill(false));
    expect(fields()).toEqual(before);
    expect(last()).toContain('I checked in person that Sample head has left.*');
    // Test matrix D6.4: while Confirm is greyed, the line beside it says what is missing.
    expect(last()).toContain('Before you confirm: tick how you checked that they left, tick that you checked in person that they left.');
    expect(recordButton().getAttribute('aria-describedby')).toBe('nc-confirm-why');
    page.ways.set(['Others']);
    fixture.detectChanges();
    expect(last()).toContain('Before you confirm: write how you checked under Others, tick that you checked in person that they left.');
    page.wayText.set('Saw her leave');
    page.physicalDeparture.set(true);
    fixture.detectChanges();
    expect(recordButton().disabled).toBe(false);
    expect(last()).toContain('Only the selected people leave.');
  });
  describe('one tick and one button (owner, 16 Dec 2026)', () => {
    const selection = { member_ids: ['a', 'b'], source };
    /** The three server steps, each leaving the model as the real one does. */
    function steps(refuse?: 'save' | 'attest') {
      const sent: string[] = [],
        m = page.model;
      const draft = () => ({ id: 'draft', consumed_at: null, confirmation: null, selection, departure: checkoutDeparture(m.departure()) });
      vi.spyOn(m, 'save').mockImplementation(async () => {
        sent.push('save');
        if (refuse === 'save') return m.error.set('Refused');
        m.draft.set(draft() as unknown as NCDraft);
      });
      vi.spyOn(m, 'attest').mockImplementation(async (how) => {
        sent.push('attest:' + how);
        if (refuse === 'attest') return m.error.set('Refused');
        const confirmation = { token_id: 'token', expires_at: '2099-01-01T00:00:00Z' };
        m.draft.set({ ...draft(), confirmation } as unknown as NCDraft);
        m.confirmation.set(confirmation);
      });
      vi.spyOn(m, 'checkout').mockImplementation(async () => {
        sent.push('checkout');
      });
      return sent;
    }
    async function ready() {
      const api = await setup(true, false, true);
      const c = presentCurrent();
      page.model.error.set('');
      page.model.context.set(context);
      page.model.current.set(c);
      page.model.selected.set(['a', 'b']);
      page.model.options.set({
        aggregate_id: c.aggregate.id,
        aggregate_version: c.aggregate.version,
        member_ids: ['a', 'b'],
        source,
        authority: c.authority,
        selection,
        counters: [],
        counter_reads: c.counter_reads,
        counters_complete: true,
      } as unknown as NCOptions);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return api;
    }
    it('needs how it was checked and the tick, says how many left, then records all three steps in order', async () => {
      await ready();
      const el = fixture.nativeElement as HTMLElement,
        tick = el.querySelector('input[name="checked-left"]') as HTMLInputElement,
        sent = steps();
      expect(tick.closest('label')!.textContent).toContain('I checked in person that these 2 people have left.*');
      expect(tick.getAttribute('aria-required')).toBe('true');
      expect(recordButton().disabled).toBe(true);
      tick.click();
      fixture.detectChanges();
      expect(recordButton().disabled).toBe(true);
      wrote(' Saw them leave ');
      fixture.detectChanges();
      expect(recordButton().disabled).toBe(false);
      recordButton().click();
      await fixture.whenStable();
      expect(sent).toEqual(['save', 'attest:Saw them leave', 'checkout']);
      // Notes left blank are recorded as not known, never as text.
      expect(page.model.departure().reported_destination).toEqual({ status: 'not_known_or_not_provided', detail: '' });
    });
    it('N24, N25: leaving asks once someone ticked or typed here, never about what the page filled in', async () => {
      await ready();
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
        el = fixture.nativeElement as HTMLElement;
      expect(page.typed.leave()).toBe(true);
      expect(ask).not.toHaveBeenCalled();
      el.querySelector<HTMLInputElement>('input[name="checked-how"]')!.click();
      expect(page.ways()).toHaveLength(1);
      expect(page.typed.leave()).toBe(false);
      expect(ask).toHaveBeenCalledWith('This departure isn’t recorded yet. Leave this page and discard what you entered?');
      ask.mockRestore();
    });
    it.each(['save', 'attest'] as const)('stops when %s is refused, and sends nothing after it', async (refuse) => {
      await ready();
      const sent = steps(refuse);
      wrote('Saw them leave');
      page.physicalDeparture.set(true);
      await page.record();
      expect(sent.at(-1)).toMatch(new RegExp('^' + refuse));
      expect(sent).not.toContain('checkout');
      expect(page.recording()).toBe(false);
      // A new try needs a new tick; what was written stays.
      expect(page.physicalDeparture()).toBe(false);
      expect(page.manualSource()).toBe('Saw them leave');
    });
    /** C1 (25 Dec 2026): "Outcome unresolved; a missing or denied lookup doesn't prove it failed" told staff nothing. */
    const unsure = () => (fixture.nativeElement as HTMLElement).querySelector('#nc-unsure')?.closest('section') ?? null;
    const lost = (kind: NCPending['kind'], family = '62000000-0000-4000-8000-000000000010'): NCPending => ({
      namespace: 'S06-CHECKOUT-1',
      environment: 'https://generated.test/api/v1',
      actor,
      aggregate_id: family,
      kind,
      uuid: '62000000-0000-4000-8000-000000000020',
      attempt_id: '62000000-0000-4000-8000-000000000021',
    });
    it('C1: a save with no clear answer is one plain card, and a check that can’t tell yet says so', async () => {
      const api = await ready(),
        el = fixture.nativeElement as HTMLElement;
      api.receipt.mockRejectedValue(new ApiError(0, 'NETWORK', 'lookup offline'));
      // While the button is still running its steps there is nothing to check yet.
      page.recording.set(true);
      page.model.pending.set(lost('checkout'));
      fixture.detectChanges();
      expect(unsure()).toBeNull();
      page.recording.set(false);
      fixture.detectChanges();
      expect(unsure()!.textContent).toContain('We could not confirm your last save');
      expect(unsure()!.textContent).toContain('It may have been saved. Check before you record it again. Nothing is sent twice.');
      const check = unsure()!.querySelector('button')!;
      expect(check.textContent).toBe('Check if it was saved');
      check.click();
      await until(
        () => !!el.querySelector('.warning'),
        () => fixture.detectChanges(),
      );
      expect(el.querySelector('.warning')!.textContent).toBe(
        'We still can’t tell if it was saved. Check again in a moment, and don’t record it again.',
      );
      expect(page.model.pending()).not.toBeNull();
      expect(api.receipt).toHaveBeenCalledTimes(1);
      for (const word of ['command', 'unresolved', 'Outcome', 'lookup']) expect(el.textContent).not.toContain(word);
      // Another family's: that one is opened first.
      page.model.pending.set(lost('checkout', '62000000-0000-4000-8000-000000000099'));
      fixture.detectChanges();
      expect(unsure()!.textContent).toContain('It was for another family. Check that one first.');
      expect(unsure()!.querySelector('button')).toBeNull();
      expect(unsure()!.querySelector('a')!.getAttribute('href')).toBe(
        '/sakuna/evacuee-monitoring/checkout/62000000-0000-4000-8000-000000000099',
      );
    });
    it('C1: a check that finds only the notes says they are not checked out yet, and what to do', async () => {
      await ready();
      page.model.pending.set(lost('draft'));
      vi.spyOn(page.model, 'recover').mockImplementation(async () => {
        page.model.pending.set(null);
        page.model.outcomes.set([{ original: { kind: 'draft', draft_id: 'draft', selection } }] as unknown as NCOutcome[]);
      });
      await page.recover();
      fixture.detectChanges();
      expect(unsure()).toBeNull();
      expect(note()!.textContent).toBe(
        'They are not checked out yetThe last step didn’t finish. Check who is leaving, then confirm again.',
      );
    });
    it('CI-1 (25 Dec 2026): a departure the server never got says so, and names who left meanwhile', async () => {
      await ready();
      const check = async (now = presentCurrent(), chosen = ['a', 'b']) => {
        page.model.pending.set(lost('checkout'));
        vi.spyOn(page.model, 'recover').mockImplementation(async () => {
          page.model.current.set(now);
          page.model.selected.set(chosen);
          page.model.pending.set(null);
        });
        await page.recover();
        fixture.detectChanges();
      };
      await check();
      expect(unsure()).toBeNull();
      expect(note()!.textContent).toBe('They are not checked out yetIt was not saved. Check who is leaving, then confirm again.');
      const c = presentCurrent();
      childLeft(c);
      await check(c, ['a']);
      expect(note()!.textContent).toBe(
        'Someone else just updated this familySample child already left. Check who is leaving, then confirm again.',
      );
    });
    it('a note from before never stands in front of what the check says', async () => {
      const api = await ready();
      api.receipt.mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
      page.changed.set({ title: 'What you chose before is back', text: 'Then confirm again.', retry: false });
      page.model.pending.set(lost('checkout'));
      await page.recover();
      fixture.detectChanges();
      expect(note()).toBeNull();
      expect((fixture.nativeElement as HTMLElement).querySelector('.warning')!.textContent).toContain(
        'We still can’t tell if it was saved.',
      );
    });
    it.each([
      ['the whole family', ['a', 'b'], '2 people from the Generated family checked out.'],
      ['part of it', ['a'], '1 person from the Generated family checked out. Sample child is still here.'],
    ] as const)('after recording %s, goes back to the center with a message (Kim, 17 Dec 2026)', async (_what, left, message) => {
      await ready();
      current.set(person(true, ['centre-profiles']));
      signedIn.set(person(true, ['centre-profiles']));
      await fixture.whenStable();
      steps();
      const said = vi.spyOn(TestBed.inject(Toasts), 'success'),
        go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      const c = presentCurrent();
      page.model.error.set('');
      page.model.context.set(context);
      page.model.current.set(c);
      page.model.selected.set(['a', 'b']);
      page.model.options.set({
        aggregate_version: c.aggregate.version,
        member_ids: ['a', 'b'],
        source,
        authority: c.authority,
        selection,
        counter_reads: c.counter_reads,
        counters_complete: true,
      } as unknown as NCOptions);
      vi.spyOn(page.model, 'checkout').mockImplementation(async () => {
        const after = presentCurrent(),
          used = { id: 'draft', consumed_at: '2026-12-11T02:15:00.000Z', confirmation: null, selection } as unknown as NCDraft;
        after.aggregate.state.stays = after.aggregate.state.stays.map((s) =>
          (left as readonly string[]).includes(s.member_id) ? { ...s, state: 'departed' as const, placement: null } : s,
        );
        after.drafts = [used];
        page.model.current.set(after);
        page.model.draft.set(used);
        page.model.outcomes.set([
          { original: { kind: 'checkout', draft_id: 'draft', selection: { ...selection, member_ids: left } }, current: after },
        ] as unknown as NCOutcome[]);
      });
      wrote('Saw them leave');
      page.physicalDeparture.set(true);
      await page.record();
      expect(said).toHaveBeenCalledExactlyOnceWith(message);
      expect(go).toHaveBeenCalledExactlyOnceWith('/sakuna/centre-profiles/profile/centre', { replaceUrl: true });
    });
    it('test matrix D6.7: goes back to the center they left, and counts only who is still there', async () => {
      await ready();
      current.set(person(true, ['centre-profiles']));
      signedIn.set(person(true, ['centre-profiles']));
      await fixture.whenStable();
      steps();
      const said = vi.spyOn(TestBed.inject(Toasts), 'success'),
        go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      /** A cousin of the family is at another center, and comes first in the family's records. */
      const withCousin = () => {
        const c = presentCurrent();
        c.display.members.push({ member_id: 'd', name: 'Sample cousin', is_head: false });
        c.aggregate.state.stays.unshift({
          member_id: 'd',
          family_id: 'family',
          state: 'present',
          placement: { centre_id: 'elsewhere', room_id: 'hall' },
        });
        return c;
      };
      const c = withCousin();
      page.model.error.set('');
      page.model.context.set(context);
      page.model.current.set(c);
      page.model.selected.set(['a', 'b']);
      page.model.options.set({
        aggregate_version: c.aggregate.version,
        member_ids: ['a', 'b'],
        source,
        authority: c.authority,
        selection,
        counter_reads: c.counter_reads,
        counters_complete: true,
      } as unknown as NCOptions);
      vi.spyOn(page.model, 'checkout').mockImplementation(async () => {
        const after = withCousin(),
          used = { id: 'draft', consumed_at: '2026-12-11T02:15:00.000Z', confirmation: null, selection } as unknown as NCDraft;
        after.aggregate.state.stays = after.aggregate.state.stays.map((s) =>
          s.member_id === 'a' || s.member_id === 'b' ? { ...s, state: 'departed' as const, placement: null } : s,
        );
        after.drafts = [used];
        page.model.current.set(after);
        page.model.draft.set(used);
        page.model.outcomes.set([
          { original: { kind: 'checkout', draft_id: 'draft', selection }, current: after },
        ] as unknown as NCOutcome[]);
      });
      wrote('Saw them leave');
      page.physicalDeparture.set(true);
      await page.record();
      // Not "Sample cousin is still here", and not the cousin's center.
      expect(said).toHaveBeenCalledExactlyOnceWith('2 people from the Generated family checked out.');
      expect(go).toHaveBeenCalledExactlyOnceWith('/sakuna/centre-profiles/profile/centre', { replaceUrl: true });
    });
    const note = () => (fixture.nativeElement as HTMLElement).querySelector('#nc-changed');
    /** The server refuses the first step; what is read next is what another staff member left. */
    async function refused(after: (c: NCCurrent) => void, fail = false) {
      await ready();
      vi.spyOn(page.model, 'save').mockImplementation(async () => {
        page.model.error.set('Refused');
        page.model.conflict.set(true);
      });
      const renew = vi.spyOn(page.model, 'renew').mockImplementation(async () => {
        if (fail) return;
        const c = presentCurrent();
        after(c);
        page.model.current.set(c);
        page.model.selected.set(page.model.selected().filter((id) => page.stay(id)?.state === 'present'));
        page.model.error.set('');
        page.model.conflict.set(false);
      });
      wrote('Saw them leave');
      page.physicalDeparture.set(true);
      await page.record();
      fixture.detectChanges();
      return renew;
    }
    const childLeft = (c: NCCurrent) => {
      c.aggregate.version++;
      c.aggregate.state.stays[1] = { ...c.aggregate.state.stays[1], state: 'departed', placement: null };
    };
    it('someone else changed the family first: says who left, keeps the others ticked and asks again (Kim, 17 Dec 2026)', async () => {
      await refused(childLeft);
      expect(note()!.textContent).toBe(
        'Someone else just updated this familyThe departure was not recorded. Sample child already left. Check who is leaving, then confirm again.',
      );
      expect(note()!.querySelector('button')).toBeNull();
      expect((fixture.nativeElement as HTMLElement).querySelector('.warning')).toBeNull();
      expect(page.model.selected()).toEqual(['a']);
      expect(page.manualSource()).toBe('');
      expect(page.physicalDeparture()).toBe(false);
      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Latest records');
      page.chooseMember('a', false);
      fixture.detectChanges();
      expect(note()).toBeNull();
    });
    it('does not blame someone else when the family did not change', async () => {
      await refused(() => undefined);
      expect(note()!.textContent).toBe(
        'The departure was not recordedThe newest records are loaded. Check who is leaving, then confirm again.',
      );
    });
    it('offers Try again only when the newest records could not be loaded', async () => {
      const renew = await refused(childLeft, true);
      expect(note()!.textContent).toContain('The newest records could not be loaded.');
      const again = note()!.querySelector('button')!;
      expect(again.textContent).toBe('Try again');
      again.click();
      await fixture.whenStable();
      expect(renew).toHaveBeenCalledTimes(2);
    });
    it('says so when someone ticked had already left before anything was sent', async () => {
      await ready();
      vi.spyOn(page.model, 'reviewOptions').mockImplementation(async () => {
        const c = presentCurrent();
        childLeft(c);
        page.model.current.set(c);
        page.model.selected.set(['a']);
      });
      await page.readRoom();
      fixture.detectChanges();
      expect(note()!.textContent).toBe(
        'Someone else just updated this familySample child already left. Check who is leaving, then confirm again.',
      );
    });
    it('lists a draft not used yet under Saved drafts, apart from earlier departures', async () => {
      await ready();
      const c = presentCurrent(),
        d = { consumed_at: null, selection, departure: {}, confirmation: null };
      c.drafts = [
        { ...d, id: 'unused' },
        { ...d, id: 'done', consumed_at: '2026-12-10T01:00:00.000Z' },
      ] as unknown as NCDraft[];
      page.model.current.set(c);
      fixture.detectChanges();
      const blocks = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.drafts')).map((b) =>
        Array.from(b.children).map((x) => x.textContent!.replace(/\s+/g, ' ').trim()),
      );
      expect(blocks).toEqual([
        ['Earlier departures', 'Sample head, Sample child · 10 Dec 2026, 9:00 AM'],
        ['Saved drafts', '2 people · not used yetReview draft'],
      ]);
    });
    it('changing a note keeps the tick (test matrix D6.5)', async () => {
      await ready();
      page.physicalDeparture.set(true);
      page.noteText('reported_destination', 'Sample relative’s house');
      expect(page.physicalDeparture()).toBe(true);
      expect(page.model.departure().reported_destination).toEqual({ status: 'recorded', detail: 'Sample relative’s house' });
      page.noteText('reported_destination', '  ');
      expect(page.model.departure().reported_destination.status).toBeNull();
    });
  });
  /** Flow 06 final run (11 Dec 2026): POPULATION_RECONCILIATION_REQUIRED says what to do and links to Center readiness. */
  it('links a count that needs checking to Center readiness for someone who may open it', async () => {
    await setup(true, false, true, ['centre-readiness']);
    const c = presentCurrent();
    c.authority = {
      status: 'needs_reconciliation',
      reasons: [{ code: 'POPULATION_RECONCILIATION_REQUIRED', source: 'population', detail: 'x' }],
    };
    page.model.current.set(c);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#nc-blocked')!.textContent).toBe('Counts at this center aren’t checked');
    expect(el.querySelector('.blocked p')!.textContent).toContain(
      'The MDRRMO must approve a new, checked opening count in Center readiness',
    );
    const link = Array.from(el.querySelectorAll('.blocked a')).find((a) => a.textContent === 'Open Center readiness');
    const centre = c.aggregate.state.stays.find((s) => s.state === 'present')!.placement!.centre_id;
    expect(link?.getAttribute('href')).toBe('/sakuna/centre-readiness/' + centre);
  });
  /** Owner's pick (Record departures B, 10 Dec 2026): a blocked family shows the reason first and the steps greyed. */
  it('shows why departures cannot be recorded first, greys the steps, and opens them on Review source and counts', async () => {
    await setup(false, false, true);
    const c = presentCurrent();
    c.display.members = c.display.members.slice(0, 1);
    c.aggregate.state.stays = c.aggregate.state.stays.slice(0, 1);
    c.authority = {
      status: 'needs_reconciliation',
      reasons: [{ code: 'POPULATION_RECONCILIATION_REQUIRED', source: 'population', detail: 'x' }],
    };
    page.model.current.set(c);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      text = (q: string) => el.querySelector(q)!.textContent!.replace(/\s+/g, ' ').trim();
    expect(text('h1')).toBe('Record departures · Generated family');
    expect(text('.trow .pill')).toBe('View only');
    expect(text('#nc-blocked')).toBe('Counts at this center aren’t checked');
    // Flow 06 final run (11 Dec 2026): say what to do, and who does it.
    expect(text('.blocked p')).toBe(
      'The center’s approved count no longer matches who is present. The MDRRMO must approve a new, checked opening count in Center readiness; departures can be recorded after that. No one has to stay.',
    );
    // This person cannot open Center readiness: no link to it.
    expect(Array.from(el.querySelectorAll('.blocked a')).some((a) => a.textContent === 'Open Center readiness')).toBe(false);
    expect(text('.blocked small')).toBe('Recording needs your own account with Manage evacuation.');
    expect(Array.from(el.querySelectorAll('.gstep')).map((s) => s.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      '1Who is leaving0 of 1 · Sample head, present',
      '2NotesAfter people are chosen',
      '3ConfirmCheck in person, then record',
    ]);
    expect(el.querySelector('.cgrid')).toBeNull();
    expect(el.querySelector('.notice')).toBeNull();
    (Array.from(el.querySelectorAll('.blocked button')) as HTMLButtonElement[])
      .find((b) => b.textContent === 'Review source and counts')!
      .click();
    fixture.detectChanges();
    expect(el.querySelector('.blocked')).toBeNull();
    expect(el.querySelector('.cgrid #nc-people')).not.toBeNull();
  });
});
