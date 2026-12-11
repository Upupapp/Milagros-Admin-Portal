import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NormalCheckoutApi, NCContext, NCCurrent, NCOriginal, NCOutcome } from '../../core/normal-checkout-api';
import { NCPending, checkoutDeparture } from '../../core/normal-checkout-model';
import { NCOptions, NCDraft } from '../../core/normal-checkout-api';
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
    TestBed.configureTestingModule({
      imports: [NormalCheckoutPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter: signal('ALL') } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://generated.test/api/v1' } },
        { provide: NormalCheckoutApi, useValue: api },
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
            ? '@if(knownEmptyPresentSet()){<p role="status">{{knownEmptyStatus()}}</p>}@else{<p>Contact the authorized coordinator to reconcile the records.</p>}'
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
  it('announces a completed last recorded departure as normal status without coordinator guidance', async () => {
    await setup(true, true);
    page.model.current.set(emptyCurrent());
    vi.spyOn(page.model, 'receipt').mockReturnValue({ kind: 'checkout' } as NCOriginal);
    fixture.detectChanges();
    const status = fixture.nativeElement.querySelector('[role="status"]') as HTMLElement;
    expect(page.knownEmptyPresentSet()).toBe(true);
    expect(status.textContent).toBe(
      'Selected departures recorded. No members are currently recorded present. Original receipt and history remain available.',
    );
    expect(fixture.nativeElement.textContent).not.toContain('coordinator');
  });
  it('uses neutral no-present read status without implying a checkout was recorded', async () => {
    await setup(true, true);
    page.model.current.set(emptyCurrent());
    fixture.detectChanges();
    expect(page.knownEmptyPresentSet()).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent).toBe(
      'No members are currently recorded present. Recorded stays and history remain available.',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Selected departures recorded');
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
  function recordedPartial() {
    page.model.current.set(remainingCurrent());
    page.model.outcomes.set([
      { original: { kind: 'checkout', client_uuid: 'preserved-original' }, current: remainingCurrent() } as NCOutcome,
    ]);
  }
  it('deliberately refreshes only GETs for another selection, resets choices and retains the original receipt across repeated preparation', async () => {
    const api = await setup();
    recordedPartial();
    const original = page.model.receipt();
    api.current.mockResolvedValue(remainingCurrent());
    api.context.mockClear();
    api.current.mockClear();
    for (let i = 0; i < 2; i++) {
      page.model.selected.set(['previously-departed-member']);
      page.model.departure.set({
        reported_destination: { status: 'recorded', detail: 'Previous destination' },
        follow_up_note: { status: 'not_known_or_not_provided', detail: '' },
      });
      page.model.confirmation.set({ token_id: 'previous-token', expires_at: '2099-01-01T00:00:00Z' });
      page.manualSource.set('Previous observation');
      page.physicalDeparture.set(true);
      page.finalReviewed.set(true);
      expect(page.canPrepareAnother()).toBe(true);
      await page.prepareAnother();
      expect(page.model.selected()).toEqual([]);
      expect(page.model.departure().reported_destination.status).toBeNull();
      expect(page.model.departure().follow_up_note.status).toBeNull();
      expect(page.model.confirmation()).toBeNull();
      expect(page.model.draft()).toBeNull();
      expect(page.model.options()).toBeNull();
      expect(page.manualSource()).toBe('');
      expect(page.physicalDeparture()).toBe(false);
      expect(page.finalReviewed()).toBe(false);
      expect(page.model.receipt()).toBe(original);
      expect(page.model.outcomes()).toHaveLength(1);
    }
    expect(api.context).toHaveBeenCalledTimes(2);
    expect(api.current).toHaveBeenCalledTimes(2);
    for (const method of ['save', 'confirm', 'checkout', 'options', 'receipt'] as const) expect(api[method]).not.toHaveBeenCalled();
  });
  it.each(['pending', 'storage', 'busy', 'view-as', 'non-manage', 'last-empty', 'transfer', 'no-recorded-checkout'] as const)(
    'does not refresh or write when another preparation is blocked: %s',
    async (mode) => {
      const api = await setup(mode !== 'non-manage');
      recordedPartial();
      if (mode === 'pending') page.model.pending.set({ aggregate_id: page.aggregateId() } as NCPending);
      if (mode === 'storage') page.model.storageError.set(true);
      if (mode === 'busy') page.model.busy.set(true);
      if (mode === 'view-as') viewingAs.set('other-person');
      if (mode === 'last-empty') page.model.current.set(emptyCurrent());
      if (mode === 'transfer') {
        const c = remainingCurrent();
        c.aggregate.state.transfers = [
          {
            id: 'transfer',
            family_id: c.aggregate.family_id,
            member_ids: [c.display.members[0].member_id],
            source: { centre_id: 'source', room_id: 'source-room' },
            destination: { centre_id: 'destination', room_id: 'destination-room' },
            state: 'reserved',
            receiver_user_id: null,
          },
        ];
        page.model.current.set(c);
      }
      if (mode === 'no-recorded-checkout') page.model.outcomes.set([]);
      const refresh = vi.spyOn(page.model, 'refresh');
      api.context.mockClear();
      api.current.mockClear();
      expect(page.canPrepareAnother()).toBe(false);
      await page.prepareAnother();
      expect(refresh).not.toHaveBeenCalled();
      expect(api.context).not.toHaveBeenCalled();
      expect(api.current).not.toHaveBeenCalled();
      for (const method of ['save', 'confirm', 'checkout'] as const) expect(api[method]).not.toHaveBeenCalled();
    },
  );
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
    page.manualSource.set('Observed departure');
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
    page.manualSource.set('Observed');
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
    page.manualSource.set('  ');
    page.physicalDeparture.set(true);
    await page.attest();
    expect(attest).not.toHaveBeenCalled();
    page.manualSource.set('Actual observation');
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
    page.manualSource.set('Previous actual staff observation');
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
    page.model.current.set(structuredClone(c));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(api.options).toHaveBeenCalledTimes(1);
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
    Array.from(fixture.nativeElement.querySelectorAll('aside.csum button') as NodeListOf<HTMLButtonElement>).find(
      (b) => b.textContent === 'Record departures',
    )!;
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
      'Departure notes',
      'Confirm',
    ]);
    expect(el.querySelector('.cgrid > aside.csum h2')!.textContent).toBe('Checkout summary');
    expect(row('Leaving')).toBe('0 of 3');
    expect(row('Stays')).toBe('Sample head, Sample child, Sample elder');
    // Everyone present is in one room: the summary names it once and the rows don't repeat it.
    expect(row('Source room')).toBe('Recorded center and room');
    expect(row('Room now')).toBe('2 present / 1 family');
    expect(el.querySelector('.plist .member .block')).toBeNull();
    expect(row('Draft')).toBe('Not saved');
    expect(row('Physical confirmation')).toBe('Not attested');
    const boxes = Array.from(el.querySelectorAll('.plist input[type="checkbox"]')) as HTMLInputElement[];
    expect(boxes.map((b) => b.disabled)).toEqual([false, false, true]);
    boxes[0].click();
    fixture.detectChanges();
    expect(page.model.selected()).toEqual(['a']);
    expect(row('Leaving')).toBe('1 of 3Sample head');
    expect(Array.from(el.querySelectorAll('aside.csum .lchip')).map((x) => x.textContent)).toEqual(['Sample head']);
    expect(row('Stays')).toBe('Sample child, Sample elder');
    boxes[1].click();
    fixture.detectChanges();
    expect(row('Leaving')).toBe('2 of 3Sample headSample child');
    expect(Array.from(el.querySelectorAll('aside.csum .lchip')).map((x) => x.textContent)).toEqual(['Sample head', 'Sample child']);
    expect(row('Stays')).toBe('Sample elder');
    page.model.options.set({ source, counter_reads: c.counter_reads, authority: c.authority } as unknown as NCOptions);
    fixture.detectChanges();
    // E2E 11 Dec 2026: "· read only" beside the room, though nothing in the summary can be changed.
    expect(row('Source room')).toBe('Sample center A (test only) / Sample room 1');
    expect(row('Room now')).toBe('2 present / 1 family');
    page.model.draft.set({
      id: 'draft',
      consumed_at: null,
      confirmation: null,
      selection: { member_ids: ['a', 'b'], source },
      departure: {
        reported_destination: { status: 'recorded', detail: 'Sample relative’s house' },
        follow_up_note: { status: 'not_known_or_not_provided', detail: '' },
      },
    } as unknown as NCDraft);
    fixture.detectChanges();
    expect(row('Draft')).toBe('Saved · not used yet');
    expect(row('Notes')).toBe('Destination: Sample relative’s houseFollow-up: Not known or not provided');
    page.model.confirmation.set({ token_id: 'token', expires_at: '2099-01-01T00:00:00Z' });
    fixture.detectChanges();
    expect(row('Physical confirmation')).toContain('Expires');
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
    expect(row('Physical confirmation')).toBe('Attested · 11 Dec 2026, 10:14 AM');
    expect(row('Draft')).toBe('Used for the recorded departures');
    expect(el.querySelector('aside.csum [role="status"]')!.textContent).toBe(
      'Departures recorded 11 Dec 2026, 10:15 AM. The receipt is below.',
    );
    expect(recordButton()).toBeUndefined();
    expect(el.querySelector('aside.csum input[name="final-reviewed"]')).toBeNull();
    expect(Array.from(el.querySelectorAll('button')).map((b) => b.textContent)).not.toContain('Review source and counts');
    expect(el.querySelector('#nc-confirm ~ fieldset, section[aria-labelledby="nc-confirm"] fieldset')).toBeNull();
    // The draft the receipt shows is not listed again; the older one is listed once, dated, with nothing to press.
    const lines = Array.from(el.querySelectorAll('.drafts .dline')).map((d) => d.textContent!.replace(/\s+/g, ' ').trim());
    expect(lines).toEqual(['1 person · departure recorded 10 Dec 2026, 9:00 AM']);
    expect(el.querySelector('.drafts button')).toBeNull();
    expect(el.textContent).not.toMatch(/consumed/i);
  });
  it('shows how long the physical confirmation has left, and what to do once it has expired (E2E 11 Dec 2026)', async () => {
    await setup(true, false, true);
    page.model.current.set(presentCurrent());
    const expires_at = '2026-12-11T02:16:00.000Z';
    page.model.confirmation.set({ token_id: 'token', expires_at });
    // Set and read in one turn, so the page's one-second clock cannot move in between.
    page.now.set(Date.parse(expires_at) - 100_000);
    fixture.detectChanges();
    expect(row('Physical confirmation')).toBe('Expires 10:16 AM · 1 min 40 s left');
    page.now.set(Date.parse(expires_at) + 1000);
    fixture.detectChanges();
    expect(row('Physical confirmation')).toBe('Expired at 10:16 AM');
    expect((fixture.nativeElement as HTMLElement).querySelector('aside.csum [role="alert"]')!.textContent).toBe(
      'The physical confirmation expired at 10:16 AM. It lasts 2 minutes: attest again in 3 Confirm, then record the departures straight away.',
    );
  });
  it('Record departures stays disabled until the final checkbox is ticked, and records only then', async () => {
    await setup(true, false, true);
    const c = presentCurrent(),
      selection = { member_ids: ['a', 'b'], source },
      departure = {
        reported_destination: { status: 'recorded' as const, detail: 'Sample relative’s house' },
        follow_up_note: { status: 'not_known_or_not_provided' as const, detail: '' },
      };
    page.model.context.set(context);
    page.model.current.set(c);
    page.model.selected.set(['a', 'b']);
    page.model.departure.set(departure);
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
    const el = fixture.nativeElement as HTMLElement,
      final = el.querySelector('aside.csum input[name="final-reviewed"]') as HTMLInputElement;
    expect(recordButton().disabled).toBe(true);
    expect(final.disabled).toBe(true);
    const expires_at = '2099-01-01T00:00:00Z';
    page.model.draft.set({
      id: 'draft',
      consumed_at: null,
      confirmation: { token_id: 'token', expires_at },
      selection,
      departure: checkoutDeparture(departure),
    } as unknown as NCDraft);
    page.model.confirmation.set({ token_id: 'token', expires_at });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.model.canCheckout()).toBe(true);
    expect(final.disabled).toBe(false);
    expect(recordButton().disabled).toBe(true);
    const checkout = vi.spyOn(page.model, 'checkout').mockResolvedValue();
    recordButton().click();
    expect(checkout).not.toHaveBeenCalled();
    final.click();
    fixture.detectChanges();
    expect(page.finalReviewed()).toBe(true);
    expect(recordButton().disabled).toBe(false);
    recordButton().click();
    await fixture.whenStable();
    expect(checkout).toHaveBeenCalledOnce();
    final.click();
    fixture.detectChanges();
    expect(recordButton().disabled).toBe(true);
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
      '3ConfirmPhysical check, then record',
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
