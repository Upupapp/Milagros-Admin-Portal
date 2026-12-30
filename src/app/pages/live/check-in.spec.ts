import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi, RView } from '../../core/centre-readiness-api';
import { recentAdmissions } from '../../core/command-admission-api';
import { EvacIdentity, EvacuationApi } from '../../core/evacuation-api';
import { NAArriveBody, NADraft, NADraftBody, NAKey, NASelection, NormalArrivalApi } from '../../core/normal-arrival-api';
import { arrivalRequestHash } from '../../core/normal-arrival-model';
import { load } from '../../core/persist';
import { Toasts } from '../../core/toast';
import { VulnerabilityApi } from '../../core/vulnerability-api';
import { CheckInPage } from './check-in';
import {
  blockingReasons,
  checkInReason,
  deskOf,
  heldElsewhereText,
  matchParts,
  roomLacks,
  roomUnrecorded,
  supportGap,
} from './check-in-copy';

const actor = { user_id: 'staff-user', person_id: 'staff-person' },
  stamp = '2026-12-16T02:00:00.000Z',
  people = [
    { member_id: 'juan', name: 'Juan Sample', is_head: true },
    { member_id: 'ana', name: 'Ana Sample', is_head: false },
  ];
const EVAC = ['View', 'View evacuee needs', 'Register evacuees', 'Manage evacuation'];
function person(evac = EVAC, needs = true): Person {
  return {
    id: 'staff-person',
    name: 'Sample staff',
    role: 'Evacuation staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: {
      sakuna: {
        subs: ['evacuee-monitoring', 'centre-profiles', 'centre-readiness'],
        items: { 'Evacuee monitoring': evac, 'Centre profiles': ['View'], 'Centre readiness': ['View'] },
      },
      residents: {
        subs: ['household-vulnerability', 'resident-registry'],
        items: needs ? { 'Household vulnerability': ['View', 'Edit'] } : { 'Household vulnerability': ['View'] },
      },
    },
  } as Person;
}
const none = { status: 'none', help: '' },
  unknown = { status: 'unknown', help: '' };

/** The server as the page meets it: one family of two, one center with one room, and what each step changes. */
function server() {
  const s = {
    version: 1,
    inside: [] as string[],
    /** The center where the people inside are. */
    place: 'centre-1',
    needs: new Map<string, Record<string, { status: string; help: string }>>(
      people.map((p) => [p.member_id, { medical: unknown, mobility: none, assisted: none }]),
    ),
    draft: null as NADraft | null,
    roomReasons: [] as string[],
    receipts: new Map<string, unknown>(),
  };
  const counts = () => ({ present: s.inside.length, present_families: s.inside.length ? 1 : 0, reserved: 0, reserved_families: 0 });
  const needsOf = (id: string) => {
    const n = s.needs.get(id)!;
    return { member_id: id, mobility: n['mobility'].status, medical: n['medical'].status, assisted: n['assisted'].status };
  };
  const selection = (ids: string[]): NASelection => ({
    aggregate_id: 'reg-1',
    aggregate_version: s.version,
    family_id: 'family-1',
    family_barangay_id: 'barangay',
    identity_fingerprint: 'a'.repeat(64),
    needs_revision: 1,
    member_ids: ids,
    members: ids.map((member_id) => ({ member_id, label: people.find((p) => p.member_id === member_id)!.name })),
    placement: { centre_id: 'centre-1', room_id: 'room-1' },
    centre_label: 'Sample hall',
    room_label: 'Main room',
    sources: [
      {
        centre_id: 'centre-1',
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
  });
  const current = () => ({
    contract: 'S06-ARRIVAL-1',
    actor,
    aggregate: {
      id: 'reg-1',
      version: s.version,
      created_at: stamp,
      updated_at: stamp,
      family_id: 'family-1',
      household_id: 'household',
      owner_account_id: 'account',
      owner_user_id: 'citizen',
      barangay_id: 'barangay',
      office_id: 'office',
      state: {
        stays: s.inside.map((member_id) => ({
          member_id,
          family_id: 'family-1',
          state: 'present',
          placement: { centre_id: s.place, room_id: 'room-1' },
        })),
        transfers: [],
      },
    },
    display: { family_name: 'Sample', members: people },
    drafts: s.draft ? [s.draft] : [],
    draft_conflicts: [],
    counters: [],
    authority: { available: false, reasons: ['ARRIVAL_OPTIONS_REQUIRED'] },
    capabilities: { arrival: true, transfer: false, checkout: false },
    server_time: stamp,
  });
  const outcome = (kind: string, body: NAKey, d: NADraft, confirmation_id: string | null) => ({
    original: {
      namespace: 'S06-ARRIVAL-1',
      client_uuid: body.client_uuid,
      attempt_id: body.attempt_id,
      kind,
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      aggregate_id: 'reg-1',
      aggregate_version: s.version,
      family_id: 'family-1',
      office_id: 'office',
      draft_id: d.id,
      draft_version: d.version,
      confirmation_id,
      selection: d.selection,
      selection_hash: d.selection_hash,
      counter_results:
        kind === 'arrive' ? [{ centre_id: 'centre-1', opening_generation: 1, counter_version: 2, counts: { ...counts(), rooms: [] } }] : [],
      recorded_at: stamp,
    },
    current: current(),
  });
  const arrivals = {
    context: vi.fn(async () => ({
      contract: 'S06-ARRIVAL-1',
      actor,
      office_ids: ['office'],
      operations: { registry: true, draft: true, confirm: true, arrive: true, transfer: false, checkout: false },
      own_read_contract: 'S06-OWN-ARRIVAL-1',
      legacy_operational_family: 'update_required',
      source_checked: false,
      server_time: stamp,
    })),
    current: vi.fn(async () => current()),
    options: vi.fn(async (_id: string, ids: string[]) => {
      const reasons = [
        ...s.roomReasons,
        ...(ids.some((id) => Object.values(s.needs.get(id)!).some((n) => n.status === 'unknown')) ? ['ARRIVAL_NEEDS_UNKNOWN'] : []),
      ];
      return {
        contract: 'S06-ARRIVAL-1',
        aggregate_id: 'reg-1',
        aggregate_version: s.version,
        identity_fingerprint: 'a'.repeat(64),
        needs_revision: 1,
        selected_needs: ids.map(needsOf),
        members: people,
        items: [
          {
            centre_id: 'centre-1',
            label: 'Sample hall',
            available: !reasons.length,
            reasons: [],
            person_limit: 10,
            counts: { ...counts(), rooms: [] },
            rooms: [
              {
                room_id: 'room-1',
                label: 'Main room',
                ready: 'yes',
                accessible: 'yes',
                medical: 'yes',
                assisted: 'yes',
                available: !reasons.length,
                reasons,
                person_limit: 10,
                ...counts(),
                selection: reasons.length ? null : selection(ids),
                selection_hash: reasons.length ? null : 'd'.repeat(64),
              },
            ],
          },
        ],
        next_cursor: null,
        complete_page: true,
        server_time: stamp,
      };
    }),
    draft: vi.fn(async (_id: string, body: NADraftBody) => {
      s.draft = {
        id: 'draft-' + s.version,
        version: 1,
        created_at: stamp,
        updated_at: stamp,
        aggregate_id: 'reg-1',
        actor_user_id: actor.user_id,
        purpose: 'arrival',
        member_ids: body.selection.member_ids,
        placement: body.selection.placement,
        aggregate_version: s.version,
        selection_revision: 1,
        confirmation: null,
        consumed_at: null,
        selection: body.selection,
        selection_hash: 'd'.repeat(64),
      } as NADraft;
      return outcome('draft', body, s.draft, null);
    }),
    confirm: vi.fn(async (_id: string, body: NAKey) => {
      s.draft = {
        ...s.draft!,
        version: 2,
        confirmation: { token_id: 'token', expires_at: new Date(Date.now() + 120_000).toISOString() },
      };
      return outcome('confirm', body, s.draft, 'token');
    }),
    arrive: vi.fn(async (_id: string, body: NAArriveBody) => {
      s.draft = { ...s.draft!, version: 3, consumed_at: stamp };
      s.inside.push(...s.draft.member_ids);
      s.version++;
      const o = outcome('arrive', body, s.draft, body.confirmation_id);
      s.receipts.set(body.client_uuid, o);
      return o;
    }),
    receipt: vi.fn(async (uuid: string) => {
      const o = s.receipts.get(uuid);
      if (!o) throw new ApiError(404, 'ARRIVAL_COMMAND_UNRESOLVED', 'none');
      return o;
    }),
  };
  const bundle = () => ({
    state: {
      family_id: 'family-1',
      version: 1,
      members: people.map((p) => ({ individual_id: p.member_id, ...s.needs.get(p.member_id)! })),
    },
  });
  const needs = {
    family: vi.fn(async () => bundle()),
    save: vi.fn(async (_id: string, body: { members: { individual_id: string }[] }) => {
      for (const { individual_id, ...n } of body.members) s.needs.set(individual_id, n as never);
      return bundle();
    }),
  };
  return { s, arrivals, needs };
}
const identity = (over: Partial<EvacIdentity> = {}): EvacIdentity => ({
  family_id: 'family-1',
  household_id: 'household',
  member_ids: people.map((p) => p.member_id),
  fingerprint: 'a',
  display: { family_name: 'Sample', members: people },
  identity: 'manual_confirmation_required',
  registration: null,
  arrival_confirmed: false,
  admission_authorized: false,
  ...over,
});

describe('check-in page (Kim, 16 Dec 2026)', () => {
  let f: ComponentFixture<CheckInPage>, page: CheckInPage, api: ReturnType<typeof server>;
  const current = signal(person()),
    signedIn = signal<Person | null>(person()),
    viewingAs = signal<string | null>(null);
  let evacuation: Record<'offices' | 'identities' | 'identity' | 'register', ReturnType<typeof vi.fn>>;
  /** The status in the list of centers, and what differs in a center's readiness. */
  let listed: Record<string, string>, over: Record<string, object>;
  /** More open centers in the list, and those whose readiness can't be read. */
  let more: number, unread: string[];
  /** The list of centers can't be read: all of it, or only its second page. */
  let centresDown: '' | 'all' | 'rest';
  let status: string, approved: boolean, lapsed: string[], inside: Pick<RView, 'basis' | 'families_inside'>;
  const el = () => f.nativeElement as HTMLElement;
  const text = () => el().textContent!.replace(/\s+/g, ' ');
  const tick = () => f.detectChanges();
  const button = (label: string | RegExp) =>
    Array.from(el().querySelectorAll('button')).find((b) =>
      typeof label === 'string' ? b.textContent!.trim() === label : label.test(b.textContent!.trim()),
    ) as HTMLButtonElement | undefined;
  const shows = (what: string | RegExp) => until(() => (typeof what === 'string' ? text().includes(what) : what.test(text())), tick);

  async function open(url: { id?: string; center?: string } = { center: 'centre-1' }) {
    TestBed.configureTestingModule({
      imports: [CheckInPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter: signal('ALL'), mode: 'api' } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalArrivalApi, useValue: api.arrivals },
        { provide: VulnerabilityApi, useValue: api.needs },
        { provide: EvacuationApi, useValue: evacuation },
        {
          provide: CentreProfilesApi,
          useValue: {
            list: async (cursor?: string) => {
              if (centresDown === 'all' || cursor) throw new ApiError(503, 'UNAVAILABLE', 'x');
              return {
                items: [
                  {
                    id: 'centre-1',
                    state: { profile: { name: 'Sample hall', barangay_id: 'b-tawad', reported_status: listed['centre-1'] } },
                  },
                  {
                    id: 'centre-2',
                    state: { profile: { name: 'Sample gym', barangay_id: 'b-bara', reported_status: listed['centre-2'] } },
                  },
                  ...Array.from({ length: more }, (_, i) => ({
                    id: 'more-' + i,
                    state: { profile: { name: 'Sample center ' + i, barangay_id: 'b-bara', reported_status: 'Open' } },
                  })),
                ],
                next_cursor: centresDown === 'rest' ? 'p2' : null,
              };
            },
            barangays: async () => ({
              items: [
                { id: 'b-tawad', name: 'Tawad' },
                { id: 'b-bara', name: 'Bara' },
              ],
            }),
            get: async (id: string) => ({
              id,
              state: { profile: { name: id === 'centre-1' ? 'Sample hall' : 'Sample gym', reported_status: status } },
            }),
          },
        },
        {
          provide: CentreReadinessApi,
          useValue: {
            get: async (id: string) => {
              if (unread.includes(id)) throw new ApiError(503, 'UNAVAILABLE', 'x');
              return {
                centre: { id, name: 'Sample hall' },
                ...inside,
                counter: { counts: { present: 0, reserved: 0 } },
                declaration: approved ? { state: 'approved', material: { centre_limit: 10 } } : null,
                applicability: { available: approved && !lapsed.length, reasons: lapsed },
                ...over[id],
              };
            },
            team: async () => ({ approvers: [{ person_id: 'p2', name: 'MDRRMO Staff 2' }] }),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(convertToParamMap(url.id ? { id: url.id } : {})),
            queryParamMap: new BehaviorSubject(convertToParamMap(url.center ? { center: url.center } : {})),
          },
        },
      ],
    });
    f = TestBed.createComponent(CheckInPage);
    page = f.componentInstance;
    tick();
  }
  async function openFamily() {
    await open({ id: 'reg-1', center: 'centre-1' });
    await shows('Tick who is here');
  }
  const ready = () => until(() => !page.reading() && !!page.room(), tick);

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    current.set(person());
    signedIn.set(current());
    viewingAs.set(null);
    status = 'Open';
    listed = {};
    over = {};
    more = 0;
    unread = [];
    centresDown = '';
    approved = true;
    lapsed = [];
    inside = { basis: null };
    api = server();
    evacuation = {
      offices: vi.fn(async () => ({ items: [{ id: 'office', name: 'Sample office' }], next_cursor: null })),
      identities: vi.fn(async () => ({ items: [identity()], next_cursor: null, unavailable: 0 })),
      identity: vi.fn(async () => identity({ registration: { id: 'reg-1', present_member_ids: [] } })),
      register: vi.fn(async () => ({ snapshot: { id: 'reg-1' } })),
    };
  });

  it('asks which center once, then remembers it on this computer for this person', async () => {
    await open({});
    await shows('Which center are you at?');
    page.chooseCentre('centre-1');
    await shows('Find the family');
    await shows('Sample hall · 10 places free');
    f.destroy();
    TestBed.resetTestingModule();
    await open({});
    await shows('Sample hall');
    expect(page.centreId()).toBe('centre-1');
  });

  it('28 Dec 2026: before a center is chosen, each open one says its free places or that check-in isn’t open there', async () => {
    listed = { 'centre-1': 'Open', 'centre-2': 'Open' };
    over = {
      'centre-1': { counter: { counts: { present: 3, reserved: 1 } } },
      // Sent again: with today's server its approval ended, and the limit that was sent is no free place.
      'centre-2': {
        declaration: { state: 'submitted', material: { centre_limit: 60 } },
        applicability: { available: false, reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
      },
    };
    await open({});
    await shows('6places free');
    await shows('Check-in opens once its readiness is approved.');
    const card = (name: string) => Array.from(el().querySelectorAll('.desk')).find((d) => d.textContent!.includes(name))!;
    const said = (name: string) => card(name).textContent!.replace(/\s+/g, ' ');
    expect(said('Sample hall')).toContain('Brgy. Tawad');
    expect(said('Sample hall')).toContain('6places free');
    expect(said('Sample gym')).not.toContain('places free');
    // Its page says so too, before the search and without free places, with the way to another center.
    (card('Sample gym') as HTMLButtonElement).click();
    await shows('Its approver is MDRRMO Staff 2.');
    expect(text()).toContain('Check-in opens once its readiness is approved.');
    expect(text()).not.toContain('places free');
    button('Choose another center')!.click();
    await shows('Which center are you at?');
    expect(card('Sample gym').getAttribute('aria-current')).toBe('true');
  });
  it('28 Dec 2026: a newer server goes on with the last approval, so the card and the page keep the approved places', async () => {
    listed = { 'centre-1': 'Open', 'centre-2': 'Standby' };
    const waiting = {
      counter: { counts: { present: 5, reserved: 0 } },
      declaration: { state: 'submitted', material: { centre_limit: 60 } },
      in_force: { approved_at: stamp, expires: null, centre_limit: 40, rooms: [] },
      applicability: { available: true, reasons: [] },
    };
    over = { 'centre-1': waiting };
    await open({});
    await shows('35places free');
    // The one on standby stands apart, and can be pressed too.
    expect(el().querySelector('[aria-labelledby="ci-rest"]')!.textContent).toContain('Sample gym');
    (el().querySelector('.desk') as HTMLButtonElement).click();
    await shows('Sample hall · 35 places free');
    expect(text()).not.toContain('Check-in opens once');
  });
  it('28 Dec 2026: with more than 40 centers the cards that aren’t read say how to see their places, not that a read failed', async () => {
    more = 43;
    unread = ['more-1'];
    await open({});
    const saying = (what: string) => Array.from(el().querySelectorAll('.desk')).filter((d) => d.textContent!.includes(what)).length;
    await until(
      () => saying('places free') === 39 && !saying('Reading its places'),
      () => f.detectChanges(),
    );
    expect(saying('Its places couldn’t be read.')).toBe(1);
    expect(saying('Open it to see its places.')).toBe(5);
  });
  it('28 Dec 2026: the card never says “open” of a center whose approval has ended to someone who isn’t shown its private details', () => {
    const seen = (reasons: string[], server: object = {}) =>
      deskOf({
        declaration: { state: 'approved', material: null },
        basis: null,
        counter: null,
        applicability: { available: false, reasons: ['READINESS_PRIVATE_REQUIRED', ...reasons] },
        ...server,
      } as unknown as RView);
    // A newer server says whether the approval holds; an older one can't, so the card promises nothing.
    expect(seen([], { in_force: null })).toEqual({ open: true, free: null, text: 'Check-in is open.' });
    expect(seen(['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'], { in_force: null })).toEqual({
      open: false,
      free: null,
      text: 'Check-in opens once its readiness is approved.',
    });
    expect(seen([])).toEqual({ open: true, free: null, text: 'Open it to see its places.' });
  });
  it('N16: a link to a center that is not theirs says so and does not replace the one they last used', async () => {
    await open();
    await until(
      () => page.centresRead() && page.centreId() === 'centre-1',
      () => f.detectChanges(),
    );
    const key = 'checkin-center.' + current().id;
    expect(load(key, '')).toBe('centre-1');
    f.destroy();
    TestBed.resetTestingModule();
    await open({ center: 'bogus' });
    await until(
      () => page.centresRead() && page.stage() === 'center',
      () => f.detectChanges(),
    );
    f.detectChanges();
    expect(el().textContent).toContain('The center in that link isn’t one of yours. Choose where you are.');
    expect(load(key, '')).toBe('centre-1');
    page.chooseCentre('centre-2');
    expect(page.linkNote()).toBe('');
    expect(load(key, '')).toBe('centre-2');
  });
  it('28 Dec 2026: "All are here" ticks everyone who can still come in, and one more press takes it back', async () => {
    await openFamily();
    button('All are here')!.click();
    tick();
    expect(page.picked()).toEqual(['juan', 'ana']);
    expect(button('✓ All are here')!.getAttribute('aria-pressed')).toBe('true');
    // Single ticks stay.
    page.tick('ana', false);
    tick();
    expect(page.picked()).toEqual(['juan']);
    button('All are here')!.click();
    tick();
    button('✓ All are here')!.click();
    tick();
    expect(page.picked()).toEqual([]);
    // Someone inside already is never ticked again, and one person alone needs no such button.
    f.destroy();
    TestBed.resetTestingModule();
    api.s.inside.push('ana');
    await openFamily();
    expect(button('All are here')).toBeUndefined();
  });
  it('finds a family by any member, marks the match, registers it and opens it in one click', async () => {
    await open();
    await until(() => page.officesRead(), tick);
    page.type('ana');
    await shows('Juan (head), Ana · not checked in');
    expect(evacuation['identities'].mock.calls[0].slice(0, 2)).toEqual(['office', undefined]);
    expect(evacuation['identities'].mock.calls[0][4]).toBe('ana');
    expect(el().querySelector('.mk')!.textContent).toBe('Ana');
    button('Check in')!.click();
    await shows('Tick who is here');
    expect(evacuation['register']).toHaveBeenCalledTimes(1);
    expect(evacuation['register'].mock.calls[0].slice(0, 2)).toEqual(['family-1', 'office']);
    expect(text()).toContain('Sample family');
  });

  it('S2.22: Add family closes, says the family is saved, and opens it with everyone ticked', async () => {
    await open();
    await until(() => page.officesRead(), tick);
    page.adding.set(true);
    void page.added({ family: 'family-1', head: 'Juan Sample', last: 'Sample', people: 2, residentNo: 'MM-RES-2026-0031' });
    expect(page.adding()).toBe(false);
    await shows('The Sample family is saved, 2 people (MM-RES-2026-0031). Check them in below.');
    await shows('Tick who is here');
    expect(evacuation['identity'].mock.calls[0].slice(0, 2)).toEqual(['family-1', 'office']);
    expect(page.picked()).toEqual(['juan', 'ana']);
    expect(text()).toContain('The Sample family is saved');
  });

  it('S2.22: a new family whose record could not be read is looked up by the head’s name', async () => {
    await open();
    await until(() => page.officesRead(), tick);
    void page.added({ family: '', head: 'Juan Sample', last: 'Sample', people: 1, residentNo: '' });
    await shows('Juan Sample is saved. Find them below to check them in.');
    await shows('Juan (head), Ana · not checked in');
    expect(page.text()).toBe('Juan Sample');
    expect(evacuation['identity']).not.toHaveBeenCalled();
  });

  it('says who is already inside, and offers no check-in when everyone is or another office registered them', async () => {
    const part = identity({ registration: { id: 'reg-1', present_member_ids: ['juan'] } });
    evacuation['identities'].mockResolvedValue({ items: [part], next_cursor: null });
    await open();
    await until(() => page.officesRead(), tick);
    page.type('sample');
    await shows('1 of 2 checked in');
    expect(page.canOpen(part)).toBe(true);
    const all = identity({ registration: { id: 'reg-1', present_member_ids: ['juan', 'ana'] } }),
      other = identity({ registration: { id: null, present_member_ids: [] } });
    expect([page.stateOf(all), page.canOpen(all)]).toEqual(['checked in', false]);
    expect(page.stateOf(other)).toBe('registered by another office, so only that office can check them in');
    expect(page.canOpen(other)).toBe(false);
  });

  it('a name nobody has says so; Add family needs the access that records arrivals', async () => {
    current.set(person(EVAC.filter((a) => a !== 'Manage evacuation')));
    signedIn.set(current());
    evacuation['identities'].mockResolvedValue({ items: [], next_cursor: null });
    await open();
    await until(() => page.officesRead(), tick);
    page.type('Nobody');
    await shows('No family found for “Nobody”');
    expect(button('Add family')).toBeUndefined();
    // Whom to ask, and what to do meanwhile.
    expect(text()).toContain('ask someone who may record arrivals to add them. Until then, write their names on paper.');
  });

  it('a scanned QR that is another of the family’s QRs is named (25 Dec 2026)', async () => {
    await open();
    page.scanned('MLG-RD1.0a1b2c3d-0000-4000-8000-000000000001');
    expect(page.searchError()).toBe('This is the family’s relief QR, not their QR for check-in. Type a name instead.');
    page.scanned('eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJzYW1wbGUifQ.c2FtcGxl');
    expect(page.searchError()).toBe('This is a Resident ID, not the family’s QR for check-in. Type a name instead.');
    page.scanned('Sample poster');
    expect(page.searchError()).toBe('This QR code isn’t a family’s code. Type a name instead.');
  });

  it('CI-7 (25 Dec 2026): offices that couldn’t be read are read again by a search or Try again, and the reason stays', async () => {
    const real = evacuation['offices'].getMockImplementation()!;
    evacuation['offices'].mockRejectedValue(new ApiError(0, 'NETWORK', 'Network error'));
    await open();
    await until(() => !!button('Try again') && !page.officesBusy(), tick);
    // Not the answer "no office is assigned to you", which nobody read.
    expect(el().querySelector('app-office-assignment-hint')).toBeNull();
    page.type('sample');
    await until(() => evacuation['offices'].mock.calls.length === 2 && !page.officesBusy(), tick);
    expect(text()).toContain("The server can't be reached.");
    expect(evacuation['identities']).not.toHaveBeenCalled();
    // The signal is back: one more try, and what was typed is searched.
    evacuation['offices'].mockImplementation(real);
    button('Try again')!.click();
    await shows('Juan (head), Ana · not checked in');
    expect(evacuation['offices']).toHaveBeenCalledTimes(3);
    expect(button('Try again')).toBeUndefined();
  });

  it('CI-3 (25 Dec 2026): first and last name find someone with a middle name, in one person’s name only', async () => {
    current.set(person(EVAC.filter((a) => a !== 'Manage evacuation')));
    signedIn.set(current());
    const family = (id: string, family_name: string, ...names: string[]) =>
      identity({
        family_id: id,
        member_ids: names,
        display: { family_name, members: names.map((name, i) => ({ member_id: name, name, is_head: i === 0 })) },
      });
    // As the server searches: the text as one piece of a name.
    const has = (f: EvacIdentity, q: string) =>
      [f.display.family_name, ...f.display.members.map((m) => m.name)].some((n) => n.toLowerCase().includes(q.toLowerCase()));
    evacuation['identities'].mockImplementation(async (_office: string, _cursor: unknown, _signal: unknown, _n: number, q: string) => ({
      items: [
        family('f-rosa', 'Sample', 'Rosa Santos Sample', 'Leo Sample'),
        family('f-two', 'Sample', 'Rosa Abad', 'Mia Sample'),
        family('f-other', 'Sample', 'Tina Sample'),
      ].filter((f) => has(f, q)),
      next_cursor: null,
      unavailable: 2,
    }));
    await open();
    await until(() => page.officesRead(), tick);
    page.type('Rosa sample');
    await shows('Rosa Santos (head), Leo');
    expect(page.results().map((f) => f.family_id)).toEqual(['f-rosa']);
    expect(evacuation['identities']).toHaveBeenCalledOnce();
    expect([...el().querySelectorAll('.found .mk')].map((m) => m.textContent)).toEqual(['Sample', 'Rosa']);
    expect(text()).toContain('2 families with part of this name can’t be checked in');
    page.type('Tina');
    await shows('2 families with this name can’t be checked in: the household record needs correcting first.');
    expect(evacuation['identities'].mock.calls[1][4]).toBe('Tina');
    // Whoever can’t add a family is told whom to ask, so the line below doesn’t tell them to add one.
    page.type('Bumalik');
    await shows('No family found for “Bumalik”');
    expect(text()).toContain('the household record needs correcting first.');
    expect(text()).not.toContain('Add them as a new family');
  });

  it('a closed account is all the search left out (26 Dec 2026): whoever can add a family is told to add them again', async () => {
    const p = person();
    p.tabs['residents']!.items['Resident registry'] = ['View', 'Edit'];
    current.set(p);
    signedIn.set(p);
    evacuation['identities'].mockResolvedValue({ items: [], next_cursor: null, unavailable: 1 });
    await open();
    await until(() => page.officesRead(), tick);
    page.type('Bumalik');
    await shows('No family found for “Bumalik”');
    expect(text()).toContain(
      '1 family with this name can’t be checked in: their account was closed, or the household record needs correcting.',
    );
    expect(text()).toContain('Add them as a new family, so that nobody waits at the door.');
    expect(button('Add family')).toBeDefined();
    // The next name is being looked up: what was said about the last one goes, as its rows do.
    let answer!: (v: object) => void;
    evacuation['identities'].mockReturnValueOnce(new Promise((r) => (answer = r)));
    page.type('Rosa');
    await shows('Searching…');
    expect(text()).not.toContain('can’t be checked in');
    answer({ items: [], next_cursor: null, unavailable: 0 });
    await shows('No family found for “Rosa”');
    expect(text()).not.toContain('can’t be checked in');
  });

  it('only a part of a long list was looked at (26 Dec 2026): nobody is told to add a family that may stand further on', async () => {
    const p = person();
    p.tabs['residents']!.items['Resident registry'] = ['View', 'Edit'];
    current.set(p);
    signedIn.set(p);
    let n = 0;
    evacuation['identities'].mockImplementation(async () => ({ items: [], next_cursor: 'page-' + ++n, unavailable: n === 1 ? 1 : 0 }));
    await open();
    await until(() => page.officesRead(), tick);
    page.type('Sam');
    await shows('Looked at part of the list. Type more of the name.');
    expect(text()).toContain('1 family with this name can’t be checked in: the household record needs correcting first.');
    expect(text()).not.toContain('Add them as a new family');
  });

  it('edge check J13 (25 Dec 2026): a name too long for the server is said to be too long, never "No family found"', async () => {
    await open();
    await until(() => page.officesRead(), tick);
    page.type('Sample '.repeat(20));
    await shows('That is too long to search. Type a name of up to 100 characters.');
    expect(evacuation['identities']).not.toHaveBeenCalled();
    expect(text()).not.toContain('No family found');
  });

  it('edge check R13 (25 Dec 2026): an approval that ran out says so; one that changed says that', async () => {
    lapsed = ['SOURCE_ENDED'];
    await open();
    await shows('Its readiness approval has ended: the date it applied until has passed.');
    expect(text()).not.toContain('changed after it was approved');
    f.destroy();
    TestBed.resetTestingModule();
    lapsed = ['APPROVED_MATERIAL_CHANGED'];
    await open();
    await shows('changed after it was approved');
  });

  it('EC-4 (25 Dec 2026): a need of someone inside stops check-in for now, and leads to who is inside, not to a new approval', async () => {
    lapsed = ['PERSON_SUPPORT_UNAVAILABLE'];
    await open();
    await shows('Check-in is stopped for now: someone inside needs help their room can’t give.');
    await until(() => page.approvers().length > 0, tick);
    expect(text()).toContain('Check-in then opens by itself.');
    for (const wrong of ['lapsed', 'approve it again', 'Its approver is', 'Open its readiness']) expect(text()).not.toContain(wrong);
    const who = Array.from(el().querySelectorAll('a')).find((a) => a.textContent === 'See who is inside')!;
    expect(who.getAttribute('href')).toBe('/sakuna/evacuee-monitoring?center=centre-1&status=inside');
    f.destroy();
    TestBed.resetTestingModule();
    // Its setup changed as well: that does need a new approval.
    lapsed = ['PERSON_SUPPORT_UNAVAILABLE', 'APPROVED_MATERIAL_CHANGED'];
    await open();
    await shows('changed after it was approved');
    expect(text()).not.toContain('See who is inside');
    f.destroy();
    TestBed.resetTestingModule();
    // Someone who isn't shown the center's private details was told that its approval had lapsed.
    lapsed = ['READINESS_PRIVATE_REQUIRED'];
    await open();
    await shows('Sample hall · 10 places free');
    expect(page.notReady()).toBe('');
  });

  it('records an arrival on one page: needs, the in-person confirmation and how it was checked are all still sent', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    tick();
    button(/^Record arrival/)!.click();
    await shows('Before you record: say if anyone needs help, choose how you checked who they are, tick that they are here in person.');
    expect(api.arrivals.draft).not.toHaveBeenCalled();
    page.openNeeds('juan');
    page.setNeed('medical', { status: 'required' });
    tick();
    // Bug seen in passing (24 Dec 2026): the help text takes what the server takes (1,000 characters).
    // Its name is bound to ngModel, not written on the element, so the one help box open is found by its required mark.
    expect(el().querySelector('form[aria-labelledby="ci-need"] input[aria-required="true"]')!.getAttribute('maxlength')).toBe('1000');
    page.saveNeeds();
    expect(page.needsProblem()).toBe('Medical support: say what help is needed.');
    // Beside the box it is about, and gone once something is typed there.
    f.detectChanges();
    expect(el().querySelector('.dlg .note.bad')!.previousElementSibling!.querySelector('input[aria-required="true"]')).not.toBeNull();
    page.setNeed('medical', { help: 'S' });
    f.detectChanges();
    expect(el().querySelector('.dlg .note.bad')).toBeNull();
    page.setNeed('medical', { help: 'Daily medicine' });
    page.saveNeeds();
    await shows('Medical support: Daily medicine');
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    tick();
    expect(button(/^Record arrival/)!.textContent!.trim()).toBe('Record arrival · 1 person');
    button(/^Record arrival/)!.click();
    await shows('Sample checked in');
    // Only the person ticked is written, with what was typed.
    expect(api.needs.save.mock.calls[0][1].members).toEqual([
      { individual_id: 'juan', medical: { status: 'required', help: 'Daily medicine' }, mobility: none, assisted: none },
    ]);
    expect(api.arrivals.confirm.mock.calls[0][1]).toMatchObject({ physical_confirmed: true, manual_source: 'Barangay ID shown' });
    expect(api.arrivals.arrive).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Juan · Main room');
    expect(text()).toContain('Now inside: 1 person, 1 family · 9 places free');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContainEqual(expect.stringContaining('1 person checked in, Main room.'));
    // The rest of the family is one click away, already ticked.
    button('Check in Ana')!.click();
    await shows('Checked in at Sample hall');
    expect(page.picked()).toEqual(['ana']);
  });

  it('every item an arrival needs has its red star (Kim, 17 Dec 2026)', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    tick();
    const form = el().querySelector('form[aria-labelledby="ci-family"]')!,
      starred = [...form.querySelectorAll('.req-mark')].map((m) => m.parentElement!.textContent!.replace(/\s+/g, ' ').trim());
    expect(starred).toEqual([
      expect.stringContaining('Tick who is here.*'),
      'Does anyone need help?* (required)',
      expect.stringMatching(/^(Room|Center)\*/),
      expect.stringMatching(/^How you checked who they are\*/),
      'They are here in person, in this room.*',
    ]);
    expect(form.querySelector('[name=ci-here]')!.getAttribute('aria-required')).toBe('true');
  });

  it('how they were checked is a choice; Others opens a text field, and what is typed there is what is saved', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.noneNeeds.set(true);
    page.inPerson.set(true);
    tick();
    const list = el().querySelector<HTMLSelectElement>('select[name=ci-source]')!;
    expect([...list.options].map((o) => o.text)).toEqual([
      'Choose one',
      'Barangay ID shown',
      'National ID shown',
      'Other government ID shown',
      'Resident ID shown in the app',
      'A barangay official knows them',
      'Others',
    ]);
    const typed = () => el().querySelector<HTMLInputElement>('input[name=ci-source-other]');
    expect(typed()).toBeNull();
    page.chooseCheck('Others');
    tick();
    expect(typed()).not.toBeNull();
    await page.record();
    expect(page.problem()).toBe('Before you record: write how you checked who they are.');
    expect(api.arrivals.draft).not.toHaveBeenCalled();
    // Another choice closes the field and drops what was typed.
    page.checkText.set('School ID');
    page.chooseCheck('National ID shown');
    tick();
    expect(typed()).toBeNull();
    expect(page.source()).toBe('National ID shown');
    page.chooseCheck('Others');
    expect(page.source()).toBe('');
    page.checkText.set('  School ID  ');
    await page.record();
    await shows('Sample checked in');
    expect(api.arrivals.confirm.mock.calls[0][1]).toMatchObject({ manual_source: 'School ID' });
  });

  it('"No one needs help" is said about the people ticked then: ticking another asks again', async () => {
    await openFamily();
    page.tick('juan', true);
    page.noneNeeds.set(true);
    page.tick('ana', true);
    expect(page.noneNeeds()).toBe(false);
    page.inPerson.set(true);
    page.tick('ana', false);
    expect(page.inPerson()).toBe(false);
  });

  it('pressed before the rooms are read: says so, sends nothing, and the message goes once they are', async () => {
    await openFamily();
    page.tick('juan', true);
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    void page.record();
    expect(page.problem()).toContain('The rooms are still being read');
    expect(api.arrivals.draft).not.toHaveBeenCalled();
    await ready();
    expect(page.problem()).toBe('');
    void page.record();
    await shows('Sample checked in');
    expect(api.arrivals.arrive).toHaveBeenCalledTimes(1);
  });

  it('test matrix B3.3: while the arrival is on its way, it reads Recording…, not "didn’t finish clearly"', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    const real = api.arrivals.arrive.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    api.arrivals.arrive.mockImplementationOnce(async (id, body) => {
      await gate;
      return real(id, body);
    });
    const done = page.record();
    await vi.waitFor(() => expect(api.arrivals.arrive).toHaveBeenCalledTimes(1));
    expect(page.pending()).not.toBeNull();
    expect(page.stuck()).toBeNull();
    release();
    await done;
    await shows('Sample checked in');
    expect(page.stuck()).toBeNull();
  });
  // Live test E2.26 (24 Dec 2026): an arrival never showed the reference the incident's admission step asks for.
  it('the checked-in card shows the arrival’s admission reference with Copy, and keeps it for the admission step', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    await shows('Sample checked in');
    const uuid = api.arrivals.arrive.mock.calls[0][1].client_uuid;
    expect(el().querySelector('app-admission-reference .value')!.textContent).toBe('ARRIVAL:' + uuid);
    expect(button('Copy')).toBeDefined();
    expect(recentAdmissions('staff-person')).toEqual([
      {
        reference: 'ARRIVAL:' + uuid,
        kind: 'arrival',
        recorded_at: stamp,
        centre_label: 'Sample hall',
        room_label: 'Main room',
        people: 1,
      },
    ]);
  });
  it('a reply that never came is checked, not sent again', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    const real = api.arrivals.arrive.getMockImplementation()!;
    api.arrivals.arrive.mockImplementationOnce(async (id, body) => {
      await real(id, body);
      throw new ApiError(0, 'NETWORK', 'lost');
    });
    await page.record();
    await shows('An earlier check-in didn’t finish clearly');
    // One thing to press: no room is read before it is known what was saved, so there is no second Check again.
    expect(el().querySelector<HTMLOptionElement>('select[name=ci-room] option')!.text).toBe('Check what was saved first');
    expect(button('Check again')).toBeUndefined();
    await page.record();
    expect(api.arrivals.arrive).toHaveBeenCalledTimes(1);
    button('Check what was saved')!.click();
    await shows('Sample checked in');
    expect(api.arrivals.arrive).toHaveBeenCalledTimes(1);
  });

  describe('CI-1 (25 Dec 2026): a press that never reached the server', () => {
    async function lost() {
      await openFamily();
      page.tick('juan', true);
      await ready();
      page.noneNeeds.set(true);
      page.chooseCheck('Barangay ID shown');
      page.inPerson.set(true);
      api.arrivals.arrive.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
      await page.record();
      await shows('An earlier check-in didn’t finish clearly');
    }
    it('frees the desk once it is checked: the same people stay ticked, and it can be done again', async () => {
      await lost();
      // Still no signal: nothing is known yet, and nothing is sent again.
      api.arrivals.receipt.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
      button('Check what was saved')!.click();
      await shows('We still can’t tell what was saved. Check again in a moment. Nothing is sent twice.');
      button('Check what was saved')!.click();
      await shows('It was not saved. They are not checked in yet. Fill in the rest, then press Record arrival again.');
      expect(text()).not.toContain('didn’t finish clearly');
      expect(page.picked()).toEqual(['juan']);
      expect(page.source()).toBe('Barangay ID shown');
      expect(api.arrivals.arrive).toHaveBeenCalledTimes(1);
      await ready();
      page.inPerson.set(true);
      await page.record();
      await shows('Sample checked in');
      expect(api.s.inside).toEqual(['juan']);
    });
    it('also after the page was opened again, with nobody ticked', async () => {
      await lost();
      f.destroy();
      TestBed.resetTestingModule();
      await openFamily();
      await shows('An earlier check-in didn’t finish clearly');
      button('Check what was saved')!.click();
      await shows('It was not saved. They are not checked in yet. Tick who is here, then press Record arrival again.');
      expect(page.pending()).toBeNull();
      page.tick('ana', true);
      expect(page.picked()).toEqual(['ana']);
    });
    it('says they are in already when another desk checked them in meanwhile', async () => {
      await lost();
      api.s.inside.push('juan', 'ana');
      api.s.version++;
      button('Check what was saved')!.click();
      await shows('They are checked in already, so nothing was recorded twice.');
      expect(text()).not.toContain('It was not saved');
    });
  });

  it('says why no room can take them, and keeps what was typed after a refusal', async () => {
    api.s.roomReasons = ['ARRIVAL_CAPACITY'];
    await openFamily();
    page.tick('juan', true);
    await shows('Full: these people would pass the person limit.');
    // EC-6 (25 Dec 2026): the room has 10 places free, so the center's own limit stops them; only a room without places is full.
    expect(page.roomLabel(page.rooms()[0])).toBe('Main room · not enough places left in the center');
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    expect(page.problem()).toBe('Full: these people would pass the person limit.');
    expect(page.source()).toBe('Barangay ID shown');
    expect(api.arrivals.draft).not.toHaveBeenCalled();
    const read = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id, ids) => {
      const o = await read(id, ids);
      o.items[0].rooms[0].person_limit = 0;
      return o;
    });
    page.tick('juan', false);
    page.tick('juan', true);
    await until(() => page.roomLabel(page.rooms()[0]) === 'Main room · full', tick);
  });

  it('another desk checked in the whole family first: the page says so, and nothing is recorded twice (25 Dec 2026)', async () => {
    await openFamily();
    page.tick('juan', true);
    page.tick('ana', true);
    await ready();
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    api.s.inside.push('juan', 'ana');
    api.s.version++;
    api.s.roomReasons = ['EVAC_ALREADY_ACTIVE'];
    await page.record();
    await shows('Everyone in this family is checked in already.');
    expect(el().querySelector('.note.bad')!.textContent).toBe(
      'They are checked in already, so nothing was recorded twice. You can go on with the next family.',
    );
    expect(button(/^Record arrival/)).toBeUndefined();
    expect(api.arrivals.draft).not.toHaveBeenCalled();
    expect(api.arrivals.arrive).not.toHaveBeenCalled();
  });

  it('a desk at another center was first (26 Dec 2026): it is named, with the way to record the move if they are here', async () => {
    await openFamily();
    page.tick('juan', true);
    page.tick('ana', true);
    await ready();
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    const open = () => Array.from(el().querySelectorAll('a')).find((a) => a.textContent === 'Open family');
    expect(open()).toBeUndefined();
    page.centres.set([{ id: 'centre-2', name: 'Sample gym' }]);
    api.s.place = 'centre-2';
    api.s.inside.push('juan', 'ana');
    api.s.version++;
    api.s.roomReasons = ['EVAC_ALREADY_ACTIVE'];
    await page.record();
    await shows('Everyone in this family is checked in already.');
    expect(el().querySelector('.note.bad')!.textContent).toBe(
      'They are checked in already, at Sample gym, so nothing was recorded twice. If they are here now, press Open family, then Review family transfer.',
    );
    expect(open()!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/family/reg-1');
    // A center this person's lists don't name.
    page.centres.set([]);
    expect((page as unknown as { allInWords(): string }).allInWords()).toContain('checked in already, at another center, so');
  });

  it('live run L2.18 (25 Dec 2026): what was ticked and chosen for a family is asked about before it is lost', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openFamily();
    await until(() => !page.reading() && page.members().length > 0, tick);
    expect(page.typed.leave()).toBe(true);
    // Opened and closed with nothing changed: the needs box asks nothing.
    page.openNeeds('juan');
    tick();
    page.dismissNeeds();
    expect(page.needsFor()).toBe('');
    expect(ask).not.toHaveBeenCalled();
    // The box opens filled in with what is known: only a change in it is the person's.
    asTyped(el(), () => page.openNeeds('juan'));
    expect(page.typed.leave()).toBe(true);
    asTyped(el(), () => page.setNeed('medical', { status: 'required', help: 'Daily medicine' }));
    expect(page.typed.leave()).toBe(false);
    page.dismissNeeds();
    expect(ask).toHaveBeenLastCalledWith('Close and discard what you entered about their needs?');
    expect(page.needsFor()).toBe('juan');
    ask.mockReturnValue(true);
    page.dismissNeeds();
    expect(page.needsFor()).toBe('');
    ask.mockReturnValue(false);
    const box = el().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.click();
    tick();
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith('This check-in isn’t recorded yet. Leave this family and discard what you entered?');
    // Search again leaves the family too.
    const went = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await page.searchAgain();
    expect(went).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    await page.searchAgain();
    expect(went).toHaveBeenCalledOnce();
    ask.mockRestore();
  });

  it('item 8 (25 Dec 2026): a member added with no date of birth is said to be still to complete', async () => {
    await open();
    await until(() => page.officesRead(), tick);
    page.adding.set(true);
    void page.added({
      family: 'family-1',
      head: 'Juan Sample',
      last: 'Sample',
      people: 2,
      residentNo: 'MM-RES-2026-0031',
      noBirthDate: ['Ana Sample'],
    });
    await shows('Still to add later, in Residents: the date of birth of Ana Sample.');
  });

  it('test matrix D3.8: a need taken back in the dialog is saved at once, and the rooms follow it', async () => {
    api.s.needs.set('juan', { medical: { status: 'required', help: 'Daily medicine' }, mobility: none, assisted: none });
    // The room can't give medical help: the server reads the needs on record.
    const real = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
      api.s.roomReasons = ids.some((i) => api.s.needs.get(i)!['medical'].status === 'required') ? ['ARRIVAL_SUPPORT'] : [];
      return real(id, ids);
    });
    await openFamily();
    page.tick('juan', true);
    // FI-6: the room's facts here don't say what it lacks, so it says so in general.
    await shows('No room here can take them: can’t give the help they need.');
    expect(text()).toContain('No room can take them');
    page.openNeeds('juan');
    page.setNeed('medical', { status: 'none' });
    page.saveNeeds();
    await ready();
    expect(api.needs.save.mock.calls[0][1].members).toEqual([{ individual_id: 'juan', medical: none, mobility: none, assisted: none }]);
    expect(text()).not.toContain('No room here can take them');
    expect(text()).not.toContain('No room can take them');
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    await shows('Sample checked in');
    // Nothing more to write at Record arrival: the need was saved from the dialog.
    expect(api.needs.save).toHaveBeenCalledTimes(1);
  });

  it('a need someone else saved meanwhile is never put back; the same need changed by both is shown before anything goes over it (25 Dec 2026)', async () => {
    const carried = { status: 'required', help: 'Carry down the stairs' },
      changed = () => api.needs.save.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    await openFamily();
    page.tick('juan', true);
    await until(() => !!page.needsRecord() && !page.reading(), tick);
    // Another office saved that Juan has to be carried, after this desk read his needs. Here only his medicine is added.
    api.s.needs.set('juan', { medical: unknown, mobility: none, assisted: carried });
    changed();
    page.openNeeds('juan');
    page.setNeed('medical', { status: 'required', help: 'Daily medicine' });
    page.saveNeeds();
    await until(() => api.needs.save.mock.calls.length === 2 && !page.reading(), tick);
    const daily = { status: 'required', help: 'Daily medicine' };
    expect(api.needs.save.mock.calls[1][1].members).toEqual([{ individual_id: 'juan', medical: daily, mobility: none, assisted: carried }]);
    // Both changed his medicine: theirs is shown, and this desk's isn't sent over it.
    api.s.needs.set('juan', { medical: { status: 'required', help: 'Insulin' }, mobility: none, assisted: carried });
    changed();
    page.openNeeds('juan');
    page.setNeed('medical', { help: 'Inhaler' });
    page.saveNeeds();
    await shows('Someone else just changed what help Juan needs: Medical support: Insulin; Help to evacuate: Carry down the stairs.');
    expect(text()).toContain('Yours wasn’t saved.');
    expect(api.needs.save).toHaveBeenCalledTimes(3);
    expect(api.s.needs.get('juan')!['medical'].help).toBe('Insulin');
  });

  it('a need saved here is not put back over a later correction, and everyone someone else changed is named (25 Dec 2026)', async () => {
    const needs = (help: string) => ({ medical: { status: 'required', help }, mobility: none, assisted: none }),
      refuse = (status: number, code: string) => api.needs.save.mockRejectedValueOnce(new ApiError(status, code, 'x')),
      say = async (id: string, help: string) => {
        page.openNeeds(id);
        page.setNeed('medical', { status: 'required', help });
        page.saveNeeds();
        await until(() => !page.reading() && !page.needsFor(), tick);
      };
    await openFamily();
    page.tick('juan', true);
    page.tick('ana', true);
    await until(() => !!page.needsRecord() && !page.reading(), tick);
    await say('juan', 'Daily medicine');
    // A nurse corrects Juan's needs after this desk saved them. Ana's are said here next.
    api.s.needs.set('juan', needs('Insulin'));
    refuse(409, 'VERSION_CONFLICT');
    await say('ana', 'Oxygen');
    expect(api.needs.save.mock.calls.at(-1)![1].members).toEqual([{ individual_id: 'ana', ...needs('Oxygen') }]);
    expect(api.s.needs.get('juan')!['medical'].help).toBe('Insulin');
    expect(page.problem()).toBe('');
    // Two that never arrived, on a weak signal; meanwhile the nurse saved both.
    refuse(0, 'NETWORK');
    await say('juan', 'Inhaler');
    refuse(0, 'NETWORK');
    await say('ana', 'Nebulizer');
    api.s.needs.set('juan', needs('Insulin twice a day'));
    api.s.needs.set('ana', needs('Oxygen tank'));
    refuse(409, 'VERSION_CONFLICT');
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    await shows(
      'Someone else just changed what help Juan and Ana need. Juan: Medical support: Insulin twice a day. Ana: Medical support: Oxygen tank. Yours weren’t saved.',
    );
    expect(api.s.needs.get('ana')!['medical'].help).toBe('Oxygen tank');
    expect(api.arrivals.arrive).not.toHaveBeenCalled();
  });

  it('FI-6: a room that lacks a need names who and what, and other centers that can take them are one click away', async () => {
    api.s.needs.set('juan', { medical: { status: 'required', help: 'Daily medicine' }, mobility: none, assisted: none });
    const real = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id: string, ids: string[], cursor?: string) => {
      const o = await real(id, ids),
        [hall] = o.items,
        [room] = hall.rooms;
      // Centers come a page at a time: the hall, whose only room has no medical support, then the gym.
      if (!cursor)
        return {
          ...o,
          next_cursor: 'page-2',
          items: [
            {
              ...hall,
              available: false,
              rooms: [{ ...room, medical: 'no', available: false, reasons: ['ARRIVAL_SUPPORT'], selection: null, selection_hash: null }],
            },
          ],
        } as never;
      return {
        ...o,
        items: [
          {
            ...hall,
            centre_id: 'centre-2',
            label: 'Sample gym',
            person_limit: 20,
            counts: { ...hall.counts, present: 2 },
            rooms: [{ ...room, room_id: 'room-2', label: 'Gym floor', person_limit: 20 }],
          },
        ],
      } as never;
    });
    await openFamily();
    page.tick('juan', true);
    await shows('No room here can take them: no medical support for Juan.');
    const options = () => [...el().querySelectorAll<HTMLOptionElement>('select[name=ci-room] option')].map((o) => o.text);
    expect(options()).toContain('Main room · no medical support for Juan');
    // The other centers were read on to find one with room.
    await shows('Other centers that can take them');
    expect(text()).toContain('Sample gym');
    expect(text()).toContain('18 places free');
    expect(el().querySelector('a[href="/sakuna/evacuation-centres/profile/centre-2"]')).not.toBeNull();
    button('Check in there')!.click();
    await until(() => page.room()?.id === 'room-2', tick);
    tick();
    expect(page.centreId()).toBe('centre-2');
    expect(page.picked()).toEqual(['juan']);
    // S6.10: the room gives what Juan needs, and says so.
    expect(options()).toContain('Gym floor · 18 free · medical support');
    expect(text()).not.toContain('Other centers that can take them');
  });

  it('S6.10: someone who needs help moving gets the accessible room; one whose access is not recorded can’t be picked, and says so', async () => {
    api.s.needs.set('juan', { medical: none, mobility: { status: 'required', help: 'Walks with a cane' }, assisted: none });
    const real = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
      const o = await real(id, ids),
        [hall] = o.items,
        [room] = hall.rooms;
      // Only the classroom is recorded as accessible; the floor has more space, but its access is not recorded, which the
      // server counts as not accessible (it refuses Juan there).
      return {
        ...o,
        items: [
          {
            ...hall,
            rooms: [
              { ...room, label: 'Court floor', accessible: 'unknown', person_limit: 30 },
              { ...room, room_id: 'room-2', label: 'Classroom A', person_limit: 9 },
            ],
          },
        ],
      };
    });
    await openFamily();
    page.tick('juan', true);
    await until(() => !page.reading() && page.room()?.id === 'room-2', tick);
    tick();
    const options = () => [...el().querySelectorAll<HTMLOptionElement>('select[name=ci-room] option')].map((o) => [o.text, o.disabled]);
    expect(options()).toEqual([
      ['Classroom A · 9 free · accessible', false],
      ['Court floor · access not recorded (Juan needs it)', true],
    ]);
    expect(page.roomWarning()).toBe('');
    expect(text()).not.toContain('not accessible');
    // Chosen before Juan was ticked: the classroom is used, and the desk is told why.
    page.chooseRoom('room-1');
    tick();
    expect(page.room()?.id).toBe('room-2');
    expect(page.roomWarning()).toBe(
      'Court floor can’t take them: access not recorded (Juan needs it). Classroom A is used instead (accessible).',
    );
    expect(text()).toContain('Classroom A is used instead');
  });
  it('review (25 Dec 2026): a room whose access is not recorded is never used for someone who needs help moving; Record arrival says why', async () => {
    api.s.needs.set('juan', { medical: none, mobility: { status: 'required', help: 'Walks with a cane' }, assisted: none });
    const real = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
      const o = await real(id, ids),
        [hall] = o.items,
        [room] = hall.rooms;
      return { ...o, items: [{ ...hall, rooms: [{ ...room, label: 'Court floor', accessible: 'unknown', person_limit: 30 }] }] };
    });
    await openFamily();
    page.tick('juan', true);
    const why =
      'No room here can take them: access not recorded (Juan needs it). If a room does give that help, it has to be recorded in the center’s readiness and approved by the MDRRMO.';
    await shows(why);
    expect(page.room()).toBeNull();
    expect(text()).toContain('No room can take them');
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    expect(page.problem()).toBe(why);
    expect(api.arrivals.draft).not.toHaveBeenCalled();
    expect(api.arrivals.arrive).not.toHaveBeenCalled();
  });
  it('S6.10: when no room here is accessible, the centers with an accessible room are one click away', async () => {
    api.s.needs.set('juan', { medical: none, mobility: { status: 'required', help: 'Walks with a cane' }, assisted: none });
    const real = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
      const o = await real(id, ids),
        [hall] = o.items,
        [room] = hall.rooms;
      return {
        ...o,
        items: [
          { ...hall, rooms: [{ ...room, label: 'Court floor', accessible: 'no', person_limit: 30 }] },
          {
            ...hall,
            centre_id: 'centre-2',
            label: 'Sample day care',
            rooms: [{ ...room, room_id: 'room-2', label: 'Classroom A', person_limit: 9 }],
          },
          // It has more room, but none of it accessible: not offered.
          {
            ...hall,
            centre_id: 'centre-3',
            label: 'Sample chapel',
            person_limit: 40,
            rooms: [{ ...room, room_id: 'room-3', label: 'Nave', accessible: 'no', person_limit: 40 }],
          },
        ],
      };
    });
    await openFamily();
    page.tick('juan', true);
    // Review (25 Dec 2026): the server refuses Juan there, so the floor can't be picked.
    await shows('No room here can take them: not accessible for Juan.');
    expect(page.room()).toBeNull();
    await shows('Other centers that can take them');
    expect(page.otherCentres().map((c) => [c.name, c.suits])).toEqual([['Sample day care', 'Classroom A']]);
    const others = el().querySelector('[aria-labelledby="ci-others"]')!.textContent!;
    expect(others).toContain('Classroom A · 10 places free');
    expect(others).not.toContain('Sample chapel');
    button('Check in there')!.click();
    await until(() => page.room()?.id === 'room-2', tick);
    expect(page.centreId()).toBe('centre-2');
    expect(page.roomWarning()).toBe('');
  });
  it('FI-6: the room with the most free places is picked, and named so; another can still be chosen', async () => {
    const real = api.arrivals.options.getMockImplementation()!;
    api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
      const o = await real(id, ids),
        [hall] = o.items,
        [room] = hall.rooms;
      return {
        ...o,
        items: [
          {
            ...hall,
            rooms: [
              { ...room, person_limit: 4 },
              { ...room, room_id: 'room-2', label: 'Side room', person_limit: 9 },
            ],
          },
        ],
      };
    });
    await openFamily();
    page.tick('juan', true);
    await until(() => !page.reading() && page.room()?.id === 'room-2', tick);
    tick();
    const options = [...el().querySelectorAll<HTMLOptionElement>('select[name=ci-room] option')].map((o) => o.text);
    expect(options).toEqual(['Side room · 9 free · most space', 'Main room · 4 free']);
    page.chooseRoom('room-1');
    expect(page.room()?.id).toBe('room-1');
  });

  describe('FA-2 (25 Dec 2026): a relative is at another center that is not in order', () => {
    const lapsedWords =
        'Its readiness approval has lapsed: the center or its head count changed after it was approved. The MDRRMO has to approve it again.',
      gym =
        'The rest of this family can’t be checked in at any center yet. Juan is recorded at Sample gym, and that center has to be put right first. ';
    const link = (href: string) => el().querySelector('a[href="' + href + '"]');
    /**
     * Juan is at the gym. The server checks every center where a relative is, so it refuses Ana at the hall for the gym's
     * reason (normal-arrival/authority.ts); while her needs are unknown it says only that.
     */
    function juanAtTheGym(code = 'ARRIVAL_SOURCE_CHANGED', hall: string[] = []) {
      const read = api.arrivals.current.getMockImplementation()!,
        real = api.arrivals.options.getMockImplementation()!;
      api.arrivals.current.mockImplementation(async () => {
        const c = await read();
        c.aggregate.state.stays = [
          { member_id: 'juan', family_id: 'family-1', state: 'present', placement: { centre_id: 'centre-2', room_id: 'room-2' } },
        ];
        return c;
      });
      api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
        const o = await real(id, ids),
          [here] = o.items,
          [room] = here.rooms,
          refused = {
            ...room,
            available: false,
            reasons: room.reasons.length ? room.reasons : [hall[0] ?? code],
            selection: null,
            selection_hash: null,
          },
          unread = { ready: null, accessible: null, medical: null, assisted: null, person_limit: null, present: null, reserved: null };
        return {
          ...o,
          items: [
            { ...here, available: false, reasons: hall, rooms: [hall.length ? { ...refused, ...unread } : refused] },
            {
              ...here,
              centre_id: 'centre-2',
              label: 'Sample gym',
              available: false,
              reasons: [code],
              person_limit: null,
              counts: null,
              rooms: [{ ...refused, ...unread, room_id: 'room-2', label: 'Gym floor' }],
            },
          ],
        } as never;
      });
    }
    const needsKnown = () => api.s.needs.set('ana', { medical: none, mobility: none, assisted: none });

    it('names him and his center, and offers the ways out in place of other centers', async () => {
      needsKnown();
      juanAtTheGym();
      await openFamily();
      await shows(gym + lapsedWords);
      expect(text()).toContain('If Juan is no longer there, check Juan out there first, then check the others in here.');
      // No other center can take her either, and approving this one again would change nothing.
      expect(text()).not.toContain('Other centers that can take them');
      expect(text()).not.toContain('No other center you check families in at');
      expect(link('/sakuna/evacuee-monitoring/checkout/reg-1')!.textContent!.trim()).toBe('Check out Juan');
      expect(link('/sakuna/centre-readiness/centre-2')!.textContent!.trim()).toBe('Open its readiness');
    });
    it('shows no link to Center readiness to someone who may not open it', async () => {
      const p = person();
      p.tabs['sakuna']!.subs = ['evacuee-monitoring', 'centre-profiles'];
      current.set(p);
      signedIn.set(p);
      needsKnown();
      juanAtTheGym();
      await openFamily();
      await shows(gym);
      expect(link('/sakuna/evacuee-monitoring/checkout/reg-1')).not.toBeNull();
      expect(link('/sakuna/centre-readiness/centre-2')).toBeNull();
    });
    it('says it after Record arrival too, when her needs were asked only then', async () => {
      juanAtTheGym();
      await openFamily();
      await ready();
      page.noneNeeds.set(true);
      page.chooseCheck('Barangay ID shown');
      page.inPerson.set(true);
      await page.record();
      expect(page.problem()).toContain(gym + lapsedWords);
      expect(api.arrivals.draft).not.toHaveBeenCalled();
      expect(page.source()).toBe('Barangay ID shown');
    });
    it('leaves out the check-out when the counts there do not match, as it would be refused too', async () => {
      needsKnown();
      juanAtTheGym('ARRIVAL_COUNTER_RECONCILIATION');
      await openFamily();
      await shows(gym + "Its head count doesn't match the people recorded there.");
      expect(text()).not.toContain('no longer there');
      expect(link('/sakuna/evacuee-monitoring/checkout/reg-1')).toBeNull();
    });
    it('keeps this center’s own reason when this center is the one that is not in order', async () => {
      needsKnown();
      juanAtTheGym('ARRIVAL_SOURCE_CHANGED', ['ARRIVAL_SOURCE_CHANGED']);
      await openFamily();
      await shows(lapsedWords);
      expect(page.noRoom()).toBe(lapsedWords);
      expect(page.heldElsewhere()).toBeNull();
    });
    it('Check again reads the rooms once more, so the desk can go on after a call to the MDRRMO', async () => {
      needsKnown();
      const ok = api.arrivals.options.getMockImplementation()!;
      juanAtTheGym();
      await openFamily();
      await shows(gym);
      api.arrivals.options.mockImplementation(ok);
      button('Check again')!.click();
      await ready();
      expect(page.room()?.name).toBe('Main room');
      expect(text()).not.toContain('can’t be checked in at any center');
    });
  });

  describe('the rooms can’t be read (25 Dec 2026)', () => {
    let fault: ApiError | null;
    beforeEach(() => {
      const real = api.arrivals.options.getMockImplementation()!;
      api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
        if (fault) throw fault;
        return real(id, ids);
      });
    });
    const choice = () => el().querySelector<HTMLOptionElement>('select[name=ci-room] option')!.text;

    it('FA-3: someone else’s turned-off account at a center keeps this family on screen, and says whose it is', async () => {
      fault = new ApiError(403, 'EVAC_ACCOUNT_BLOCKED', 'Current account is blocked');
      await openFamily();
      page.tick('juan', true);
      await shows('someone at one of the centers has a resident account that was turned off');
      expect(el().querySelector('#ci-family')!.textContent).toBe('Sample family');
      expect(page.picked()).toEqual(['juan']);
      expect(choice()).toBe('The rooms couldn’t be read');
      expect(text()).not.toContain('No room can take them');
      fault = null;
      button('Check again')!.click();
      await ready();
      expect(page.picked()).toEqual(['juan']);
      expect(text()).not.toContain('turned off');
      expect(button('Check again')).toBeUndefined();
    });
    it('the center changed and the family can’t be read again: Check again reads the family first, then the rooms', async () => {
      fault = null;
      await openFamily();
      page.tick('juan', true);
      await ready();
      page.noneNeeds.set(true);
      page.chooseCheck('Barangay ID shown');
      page.inPerson.set(true);
      // Another desk checks someone in at this center in the same moment, and the line drops right after.
      api.arrivals.arrive.mockImplementationOnce(async (_id, body) => {
        api.arrivals.current.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
        // As the server says it: refused, and nothing was saved under this number.
        const rejection = {
          namespace: body.contract,
          client_uuid: body.client_uuid,
          attempt_id: body.attempt_id,
          kind: 'arrive',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          request_hash: await arrivalRequestHash(body),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        };
        throw new ApiError(409, 'ARRIVAL_SELECTION_CHANGED', 'x', { rejection });
      });
      await page.record();
      await until(() => page.roomsUnread() && !!button('Check again'), tick);
      button('Check again')!.click();
      await ready();
      expect(page.picked()).toEqual(['juan']);
      expect(page.room()?.name).toBe('Main room');
      page.inPerson.set(true);
      await page.record();
      await shows('Sample checked in');
    });
    it('a weak signal: Record arrival reads them again, instead of saying for good that they are being read', async () => {
      fault = new ApiError(0, 'NETWORK', 'Network error');
      await openFamily();
      page.tick('juan', true);
      await until(() => page.roomsUnread() && choice() === 'The rooms couldn’t be read', tick);
      page.noneNeeds.set(true);
      page.chooseCheck('Barangay ID shown');
      page.inPerson.set(true);
      fault = null;
      await page.record();
      expect(page.problem()).toBe('The rooms are still being read. Try again in a moment.');
      await ready();
      expect(page.problem()).toBe('');
      expect(api.arrivals.draft).not.toHaveBeenCalled();
      // "In this room" was ticked while no room showed: it is asked again.
      expect(page.inPerson()).toBe(false);
      page.inPerson.set(true);
      await page.record();
      await shows('Sample checked in');
      expect(api.arrivals.arrive).toHaveBeenCalledOnce();
    });
  });

  describe('FA-4 (25 Dec 2026): what stops a new family is said before Record arrival, not after it', () => {
    /** The hall as the server has it while needs are unknown: only that reason, with the limits and counts beside it. */
    function hallWith(change: object, room: object = {}, gym?: object) {
      const real = api.arrivals.options.getMockImplementation()!;
      api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
        const o = await real(id, ids),
          [hall] = o.items,
          [main] = hall.rooms;
        return {
          ...o,
          items: [
            { ...hall, ...change, rooms: [{ ...main, ...room }] },
            ...(gym ? [{ ...hall, centre_id: 'centre-2', label: 'Sample gym', rooms: [{ ...main, room_id: 'room-2', ...gym }] }] : []),
          ],
        } as never;
      });
    }
    it('too few places: how many are left, and the centers that do have room', async () => {
      hallWith({ person_limit: 1 }, { person_limit: 1 }, { label: 'Gym floor' });
      await openFamily();
      page.tick('juan', true);
      await ready();
      page.tick('ana', true);
      await shows('No room here can take them: 1 place left, 2 needed.');
      expect(page.unknownPeople()).toEqual(['juan', 'ana']);
      expect(page.room()).toBeNull();
      const options = [...el().querySelectorAll<HTMLOptionElement>('select[name=ci-room] option')].map((o) => o.text);
      expect(options).toContain('Main room · 1 place left, 2 needed');
      expect(page.otherCentres().map((c) => c.name)).toEqual(['Sample gym']);
      expect(api.arrivals.draft).not.toHaveBeenCalled();
      // Nobody ticked: there is no one to turn away.
      page.tick('juan', false);
      page.tick('ana', false);
      tick();
      expect(page.noRoom()).toBe('');
    });
    it('no place at all still reads Full', async () => {
      hallWith({}, { person_limit: 0 });
      await openFamily();
      page.tick('juan', true);
      await shows('Full: these people would pass the person limit.');
      expect(text()).toContain('Main room · full');
    });
    it('a lapsed approval, or a room that is not ready', async () => {
      hallWith({ reasons: ['ARRIVAL_SOURCE_CHANGED'], person_limit: null, counts: null }, { ready: null, person_limit: null });
      await openFamily();
      page.tick('juan', true);
      await shows('Its readiness approval has lapsed: the center or its head count changed after it was approved.');
      expect(text()).not.toContain('the center has no rooms yet');
      f.destroy();
      TestBed.resetTestingModule();
      api = server();
      hallWith({}, { ready: 'no' });
      await openFamily();
      page.tick('juan', true);
      await shows('Not open: it is not marked ready or has no person limit.');
    });
    it('a room chosen for one person that is too small for two says which room is used instead', async () => {
      const real = api.arrivals.options.getMockImplementation()!;
      api.arrivals.options.mockImplementation(async (id: string, ids: string[]) => {
        const o = await real(id, ids),
          [hall] = o.items,
          [room] = hall.rooms;
        return {
          ...o,
          items: [
            {
              ...hall,
              rooms: [
                { ...room, person_limit: 1 },
                { ...room, room_id: 'room-2', label: 'Side room', person_limit: 9 },
              ],
            },
          ],
        };
      });
      await openFamily();
      page.tick('juan', true);
      await ready();
      page.chooseRoom('room-1');
      expect(page.room()?.id).toBe('room-1');
      page.tick('ana', true);
      await until(() => !page.reading() && page.room()?.id === 'room-2', tick);
      expect(page.roomWarning()).toBe('Main room can’t take them: 1 place left, 2 needed. Side room is used instead.');
    });
  });

  it('FI-24: the checked-in card opens the family and its needs record, each only for someone who may', async () => {
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    await shows('Sample checked in');
    const family = el().querySelector('a[href="/sakuna/evacuee-monitoring/family/reg-1"]')!,
      needs = el().querySelector('a[href="/residents/household-vulnerability/edit/family-1"]')!;
    expect(family.textContent!.trim()).toBe('Open family');
    expect(needs.textContent!.trim()).toBe('Update needs');
  });

  it('FI-24: without Edit on Household vulnerability, the card has no Update needs', async () => {
    current.set(person(EVAC, false));
    signedIn.set(current());
    for (const p of people) api.s.needs.set(p.member_id, { medical: none, mobility: none, assisted: none });
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    await shows('Sample checked in');
    expect(el().querySelector('a[href="/sakuna/evacuee-monitoring/family/reg-1"]')).not.toBeNull();
    expect(el().querySelector('a[href^="/residents/household-vulnerability"]')).toBeNull();
  });

  it('FI-25: Add family is given the center’s barangay by name', async () => {
    const p = person();
    p.tabs['residents']!.items['Resident registry'] = ['View', 'Edit'];
    current.set(p);
    signedIn.set(p);
    await open();
    await until(() => page.centreBarangay() === 'Tawad', tick);
    expect(page.canAddFamily()).toBe(true);
    page.chooseCentre('centre-2');
    await until(() => page.centreBarangay() === 'Bara', tick);
  });

  it('S2: the desk adds a family and records its needs without any right on Residents (26 Dec 2026)', async () => {
    current.set(person(EVAC, false));
    signedIn.set(current());
    await openFamily();
    expect(page.canAddFamily()).toBe(true);
    page.tick('juan', true);
    await ready();
    expect(text()).toContain('Does anyone need help?');
    expect(text()).not.toContain('Ask the Super Admin');
    page.noneNeeds.set(true);
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    await shows('Sample checked in');
    expect(api.needs.save).toHaveBeenCalled();
  });

  it('needs nobody here may record stop the arrival, with who can do it', async () => {
    // Someone who may record an arrival, and neither registers families nor edits their needs.
    current.set(
      person(
        EVAC.filter((a) => a !== 'Register evacuees'),
        false,
      ),
    );
    signedIn.set(current());
    await openFamily();
    page.tick('juan', true);
    await ready();
    page.chooseCheck('Barangay ID shown');
    page.inPerson.set(true);
    await page.record();
    expect(page.problem()).toContain('Their needs have to be recorded first. Ask someone who may register evacuees');
    expect(api.needs.save).not.toHaveBeenCalled();
    // Practice run RG14 (26 Dec 2026): a colleague records them, and the page reads it: nobody has to open the family again.
    await ready();
    expect(text()).toContain('Not recorded yet for 1 person.');
    expect(page.problem()).toContain('Their needs have to be recorded first.');
    api.s.needs.set('juan', { medical: none, mobility: none, assisted: none });
    button('Check again')!.click();
    await until(() => !page.unknownPeople().length && !page.reading(), tick);
    expect(page.problem()).toBe('');
    expect(text()).not.toContain('Not recorded yet for');
    expect(page.picked()).toEqual(['juan']);
    page.inPerson.set(true);
    await page.record();
    await shows('Sample checked in');
  });

  it.each(['Full', 'Closed'])('a center marked %s warns first, and staff may go on', async (marked) => {
    status = marked;
    await open();
    await shows('Sample hall is marked ' + marked);
    expect(el().querySelector('#ci-find')).toBeNull();
    button('Continue')!.click();
    await shows('Find the family');
  });

  /** Two families: everyone of Abad is here, and Ana of Sample is not. */
  const twoInside = () =>
    ({
      basis: {
        counts: { present: 3, reserved: 0 },
        rooms: [{ room_id: 'room-1', name: 'Main room' }],
        present: [
          { aggregate_id: 'reg-0', member_id: 'x', room_id: 'room-1', label: 'Liza Abad' },
          { aggregate_id: 'reg-0', member_id: 'y', room_id: 'room-1', label: 'Teo Abad' },
          { aggregate_id: 'reg-1', member_id: 'juan', room_id: 'room-1', label: 'Juan Sample' },
        ],
      },
      families_inside: [
        { aggregate_id: 'reg-0', family_id: 'f0', family_name: 'Abad', members: 2, not_checked_in: [] },
        { aggregate_id: 'reg-1', family_id: 'family-1', family_name: 'Sample', members: 2, not_checked_in: ['Ana Sample'] },
      ],
    }) as unknown as typeof inside;
  const hereRows = () =>
    Array.from(el().querySelectorAll('[aria-labelledby="ci-now"] li')).map((li) => li.textContent!.replace(/\s+/g, ' ').trim());

  it('lists the families already here under the search, whoever has someone missing first (Kim, 16 Dec 2026)', async () => {
    inside = twoInside();
    await open();
    await shows('Here now 2 families, 3 people');
    expect(hereRows()).toEqual(['SSampleJuan · Main room1 of 2 hereCheck in Ana', 'AAbadLiza, Teo · Main roomAll hereCheck out']);
    expect(el().querySelector('[aria-labelledby="ci-now"] a')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/checkout/reg-0');
    // Search results take its place, and it comes back when the search is cleared.
    page.type('ana');
    tick();
    expect(hereRows()).toEqual([]);
    page.type('');
    tick();
    expect(hereRows()).toHaveLength(2);
    button('Check in Ana')!.click();
    await shows('Tick who is here');
  });

  it('says when no one is here yet, and shows no list to someone who may not see the people inside', async () => {
    inside = { basis: { counts: { present: 0, reserved: 0 }, rooms: [], present: [] } as never, families_inside: [] };
    await open();
    await shows('No one is here yet.');
    f.destroy();
    TestBed.resetTestingModule();
    inside = { basis: null };
    await open();
    await shows('Sample hall · 10 places free');
    expect(text()).not.toContain('Here now');
  });

  it('reads the list again for the next family', async () => {
    inside = { basis: { counts: { present: 0, reserved: 0 }, rooms: [], present: [] } as never, families_inside: [] };
    await open();
    await shows('No one is here yet.');
    inside = twoInside();
    await page.searchAgain();
    await shows('Here now 2 families, 3 people');
  });

  it('says before any search that the center has no approval', async () => {
    approved = false;
    await open();
    await shows('Check-in opens once its readiness is approved.');
    // FI-1 (24 Dec 2026): who approves it, by name, and its readiness page, where it is sent for approval.
    await shows('Its approver is MDRRMO Staff 2.');
    const link = el().querySelector('p.note.warn a')!;
    expect(link.textContent!.trim()).toBe('Open its readiness');
    expect(link.getAttribute('href')).toBe('/sakuna/centre-readiness/centre-1');
  });

  it('30 Dec 2026: says when it couldn’t read whether the center can take people, and reads it again on a press', async () => {
    unread = ['centre-1'];
    await open();
    await shows('Whether this center can take people, and who is inside, couldn’t be read just now.');
    unread = [];
    button('Try again')!.click();
    tick();
    expect(text()).toContain('Reading again whether this center can take people…');
    await until(() => !page.readinessLost(), tick);
    expect(text()).not.toContain('couldn’t be read just now');
    expect(button('Try again')).toBeUndefined();
  });
  it('30 Dec 2026: Change center stays when the list of centers couldn’t be read, and reads it again on a press', async () => {
    centresDown = 'all';
    await open();
    await shows('Sample hall');
    await until(() => page.centresRead(), tick);
    expect(button('Change center')).toBeDefined();
    button('Change center')!.click();
    await shows('The list of centers couldn’t be read just now. Press Change center again in a moment.');
    expect(page.stage()).toBe('search');
    centresDown = '';
    button('Change center')!.click();
    await shows('Which center are you at?');
    expect(text()).not.toContain('couldn’t be read just now');
    expect(text()).toContain('Sample gym');
  });
  it('30 Dec 2026: a late list of centers never pulls the person off the family they went on with', async () => {
    centresDown = 'all';
    await open();
    await shows('Sample hall');
    await until(() => page.centresRead(), tick);
    centresDown = '';
    const changing = page.changeCentre();
    page.aggregateId.set('reg-1');
    await changing;
    expect(page.choosing()).toBe(false);
    expect(page.centresLost()).toBe(false);
    page.aggregateId.set('');
    await page.changeCentre();
    expect(page.choosing()).toBe(true);
  });
  it('30 Dec 2026: a failed read never takes away the centers already listed, and the list says it isn’t whole', async () => {
    centresDown = 'rest';
    await open({});
    await shows('Not every center could be read just now, so yours may be missing here.');
    expect(text()).toContain('Sample gym');
    centresDown = 'all';
    button('Read the list again')!.click();
    await until(() => !page.centresReading(), tick);
    expect(page.centres().map((c) => c.name)).toEqual(['Sample gym', 'Sample hall']);
    centresDown = '';
    button('Read the list again')!.click();
    await until(() => !page.centresLost(), tick);
    expect(text()).not.toContain('Not every center could be read');
    expect(page.centres().length).toBe(2);
  });
  it('30 Dec 2026: a list of centers read only in part never says that a center isn’t yours', async () => {
    centresDown = 'rest';
    await open({ center: 'far-away' });
    await until(() => page.centresRead(), tick);
    expect(page.centresLost()).toBe(true);
    expect(page.linkNote()).toBe('');
    expect(page.centreId()).toBe('far-away');
  });
  it('opens only for the person’s own account with both views; viewing as someone else reads nothing', async () => {
    viewingAs.set('other');
    await open();
    tick();
    expect(text()).toContain('You can’t check in families');
    expect(evacuation['offices']).not.toHaveBeenCalled();
  });
});

describe('check-in wording', () => {
  it('marks the typed letters whatever the case or accents', () => {
    expect(matchParts('Peña', 'pen')).toEqual([
      { text: 'Peñ', hit: true },
      { text: 'a', hit: false },
    ]);
    expect(matchParts('Ana', 'x')).toEqual([{ text: 'Ana', hit: false }]);
  });
  it('never shows a server code, and leaves out what the page asks itself', () => {
    expect(checkInReason('SOME_NEW_CODE')).toContain('Choose another center');
    expect(checkInReason('Plain words')).toBe('Plain words');
    expect(blockingReasons(['ARRIVAL_NEEDS_UNKNOWN', 'ARRIVAL_SUPPORT'])).toEqual(['ARRIVAL_SUPPORT']);
  });
  it('FA-2: names who is at the center that is not in order, or says so in general when that is not known', () => {
    const start = 'The rest of this family can’t be checked in at any center yet. ',
      why = checkInReason('ARRIVAL_APPROVAL_REQUIRED');
    expect(heldElsewhereText(['Juan', 'Ana'], 'Sample gym', 'ARRIVAL_APPROVAL_REQUIRED')).toBe(
      start +
        'Juan and Ana are recorded at Sample gym, and that center has to be put right first. ' +
        why +
        ' If they are no longer there, check them out there first, then check the others in here.',
    );
    // Someone on the way: a check-out can't be offered.
    expect(heldElsewhereText([], 'Sample gym', 'ARRIVAL_APPROVAL_REQUIRED')).toBe(
      start + 'Others of this family are at, or on the way to, another center, and Sample gym has to be put right first. ' + why,
    );
    expect(heldElsewhereText([], '', 'ARRIVAL_APPROVAL_REQUIRED')).toBe(
      start + 'Others of this family are at, or on the way to, another center, and that center has to be put right first. ' + why,
    );
  });
  it('FI-6: says what a room lacks for whom, from its approved facts; a fact not recorded counts as missing', () => {
    expect(roomLacks('Ready for use · Accessible · No medical support · Assisted-evacuation support not recorded')).toEqual([
      'medical',
      'assisted',
    ]);
    const people = [
      { name: 'Juan', needs: ['medical' as const] },
      { name: 'Ana', needs: ['medical' as const, 'mobility' as const] },
    ];
    expect(supportGap(['medical', 'mobility'], people)).toBe('no medical support for Juan and Ana, not accessible for Ana');
    expect(supportGap(['assisted'], people)).toBe('');
    // Review (25 Dec 2026): a fact not recorded is said so, never as refused.
    const summary = 'Ready for use · Access not recorded · No medical support · Assisted-evacuation support not recorded';
    expect(roomUnrecorded(summary)).toEqual(['mobility', 'assisted']);
    expect(supportGap(roomLacks(summary), people, roomUnrecorded(summary))).toBe(
      'no medical support for Juan and Ana, access not recorded (Ana needs it)',
    );
    expect(supportGap(['medical'], people, ['medical'])).toBe('medical support not recorded (Juan and Ana need it)');
  });
});
