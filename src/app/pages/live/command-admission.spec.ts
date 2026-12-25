import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CommandBundle } from '../../core/command-api';
import {
  AdmissionCommand,
  AdmissionContext,
  AdmissionPreview,
  AdmissionReviewState,
  AdmissionSourceItem,
  AdmissionSources,
  CommandAdmissionApi,
  RecentAdmission,
  admissionReference,
  rememberAdmission,
} from '../../core/command-admission-api';
import { CommandAdmissionPanel, emptyAdmissionDraft } from './command-admission';
const uuid = '11111111-1111-4111-8111-111111111111';
const actor = (actions = ['View', 'Respond']): Person => ({
  id: 'recorder',
  name: 'Synthetic recorder',
  role: 'Synthetic',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': actions } } },
});
const preview = (): AdmissionPreview => ({
  source: {
    contract: 'S06-ARRIVAL-1',
    kind: 'arrive',
    original_command_uuid: uuid,
    recorded_at: '2026-10-22T08:05:00Z',
    centre_label: 'Synthetic center',
    room_label: 'Synthetic room',
    recorder_label: 'Synthetic recorder',
  },
  family_id: 'family',
  aggregate_id: 'aggregate',
  family_reference: 'Synthetic family',
  members: [
    { member_id: 'one', display_name: 'Selected person' },
    { member_id: 'two', display_name: 'Other admitted person' },
  ],
  current: { availability: 'unavailable', as_of: null, members: [] },
});
const context = (): AdmissionContext => ({
  contract: 'S03-TRANSPORT-ADMISSION-1',
  mode: 'current_link',
  case_version: 5,
  checked_at: '2026-10-22T08:10:00Z',
  state: 'pending',
  reason: null,
  anchors: [
    {
      history_id: 'transport-history',
      response_revision: 2,
      people: 1,
      occurred_at: '2026-10-22T08:00:00Z',
      recorded_at: '2026-10-22T08:06:00Z',
      event: null,
    },
  ],
  link_revision: 0,
  incident_event: null,
  link: null,
  preview: null,
  authority: { can_confirm: true, confirm_reason: null, can_mdrrmo_review: false, review_reason: 'Explicit assignment required' },
  canonical_trip: null,
});
/** `own`: the signed-in person, not viewing as anyone. `rendered`: with the real template. */
async function setup({ own = false, rendered = false, person = actor(), extra = {} as object } = {}) {
  const current = signal(person),
    api = {
      get: vi.fn().mockResolvedValue(context()),
      confirm: vi.fn().mockResolvedValue({ incident: { id: 'case', version: 6 } }),
      ...extra,
    };
  TestBed.configureTestingModule({
    imports: [CommandAdmissionPanel],
    providers: [
      provideRouter([]),
      {
        provide: AccessService,
        useValue: own ? { current, signedIn: signal(person), viewingAs: signal<string | null>(null) } : { current },
      },
      { provide: CommandAdmissionApi, useValue: api },
    ],
  });
  if (!rendered) TestBed.overrideComponent(CommandAdmissionPanel, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(CommandAdmissionPanel);
  fixture.componentRef.setInput('bundle', { incident: { id: 'case', version: 5, evacuees_transported: true } } as CommandBundle);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, p: fixture.componentInstance, current, api };
}
async function inspect(p: CommandAdmissionPanel, api: { get: ReturnType<typeof vi.fn> }) {
  api.get.mockResolvedValue({ ...context(), mode: 'source_preview', preview: preview() });
  p.setReference('S06-ARRIVAL-1:' + uuid);
  await p.load(true);
}
describe('transport admission coded adapter boundary', () => {
  it('reads the ARRIVAL:/TRANSFER: references staff now see, and the older coded ones', async () => {
    const { p } = await setup();
    const parse = () => (p as unknown as { parseReference(): unknown }).parseReference();
    p.setReference('ARRIVAL:' + uuid);
    expect(parse()).toEqual({ source_contract: 'S06-ARRIVAL-1', original_command_uuid: uuid });
    p.setReference(' transfer:' + uuid.toUpperCase() + ' ');
    expect(parse()).toEqual({ source_contract: 'S06-TRANSFER-1', original_command_uuid: uuid });
    p.setReference('S06-ARRIVAL-1:' + uuid);
    expect(parse()).toEqual({ source_contract: 'S06-ARRIVAL-1', original_command_uuid: uuid });
    p.setReference('OTHER:' + uuid);
    expect(parse()).toBeNull();
  });
  it('requires an explicit source preview, exact subset count and association before emitting a frozen command', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    p.chooseMember('one', true);
    p.setAssociation('Synthetic explicit eventless incident association');
    p.attested.set(true);
    let sent: AdmissionCommand | undefined;
    p.command.subscribe((value) => (sent = value));
    p.confirm();
    expect(sent).toBeDefined();
    p.chooseMember('two', true);
    p.setAssociation('Changed later input');
    await sent!.submit({ client_uuid: 'new-logical-command', expected_version: 5 });
    expect(api.confirm).toHaveBeenCalledWith(
      'case',
      expect.objectContaining({
        member_ids: ['one'],
        family_id: 'family',
        aggregate_id: 'aggregate',
        transport_history_id: 'transport-history',
        original_command_uuid: uuid,
        event_association_source: 'Synthetic explicit eventless incident association',
        expected_version: 5,
        expected_link_revision: 0,
      }),
    );
    expect(api.confirm.mock.calls[0][1]).not.toHaveProperty('actor_user_id');
  });
  it('does not enlarge a manifest to all admitted family members or retain attestation after edits', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    p.chooseMember('one', true);
    p.chooseMember('two', true);
    p.setAssociation('Synthetic source');
    p.attested.set(true);
    expect(p.countMatches()).toBe(false);
    expect(p.canConfirm()).toBe(false);
    p.chooseMember('two', false);
    expect(p.attested()).toBe(false);
    p.attested.set(true);
    p.setReference('S06-TRANSFER-1:' + uuid);
    expect(p.preview()).toBeNull();
    expect(p.selected()).toEqual([]);
    expect(p.attested()).toBe(false);
  });
  it('blocks an older original rather than backdating either source timestamp', async () => {
    const { p, api } = await setup();
    const old = preview();
    old.source.recorded_at = '2026-10-22T07:59:00Z';
    api.get.mockResolvedValue({ ...context(), mode: 'source_preview', preview: old });
    p.setReference('S06-ARRIVAL-1:' + uuid);
    await p.load(true);
    p.chooseMember('one', true);
    p.setAssociation('Synthetic association');
    p.attested.set(true);
    expect(p.timeMatches()).toBe(false);
    expect(p.canConfirm()).toBe(false);
    expect(p.preview()!.source.recorded_at).toBe('2026-10-22T07:59:00Z');
  });
  it('rejects guessed incomplete references without invoking a source lookup', async () => {
    const { p, api } = await setup();
    api.get.mockClear();
    p.setReference(uuid);
    await p.load(true);
    expect(api.get).not.toHaveBeenCalled();
    expect(p.error()).toContain('complete admission reference');
  });
  it('ignores late private reads after authority changes', async () => {
    const { p, api, current, fixture } = await setup();
    let resolve!: (c: AdmissionContext) => void;
    api.get.mockReturnValue(new Promise<AdmissionContext>((r) => (resolve = r)));
    p.setReference('S06-ARRIVAL-1:' + uuid);
    const request = p.load(true);
    current.set(actor([]));
    fixture.detectChanges();
    resolve({ ...context(), preview: preview() });
    await request;
    expect(p.context()).toBeNull();
    expect(p.reference()).toBe('');
    expect(p.selected()).toEqual([]);
  });
  it('25 Dec 2026: a check-in the server refuses leaves the form as it was, with nothing to confirm, and tells the page', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    p.setAssociation('Synthetic trip sheet');
    const denied = vi.fn();
    p.denied.subscribe(denied);
    api.get.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'x'));
    await p.load(true);
    expect(p.preview()).toBeNull();
    expect(p.canConfirm()).toBe(false);
    expect(p.formOpen()).toBe(true);
    expect(p.association()).toBe('Synthetic trip sheet');
    expect(p.error()).not.toBe('');
    expect(denied).toHaveBeenCalledTimes(1);
    // A session that ended shows nothing more here; the page empties the form.
    api.get.mockRejectedValue(new ApiError(401, 'SESSION_REVOKED', 'x'));
    await p.load(true);
    expect(p.context()).toBeNull();
    expect(denied).toHaveBeenCalledTimes(2);
  });
  it('requires a reason and a new attestation for append-only correction', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    p.context.update((c) => ({ ...c!, link_revision: 2 }));
    p.chooseMember('one', true);
    p.setAssociation('Corrected incident association');
    p.attested.set(true);
    expect(p.canConfirm()).toBe(false);
    p.setCorrection('Synthetic correction reason');
    expect(p.attested()).toBe(false);
    p.attested.set(true);
    expect(p.canConfirm()).toBe(true);
  });
  it('26 Dec 2026: the grey button says what it still waits for, also when a change took the tick away', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    // The number ticked has its own line, so nothing more is asked yet.
    expect(p.countMatches()).toBe(false);
    expect(p.missing()).toEqual([]);
    p.chooseMember('one', true);
    expect(p.missing()).toEqual(['how you know they belong to this incident', 'the tick above (a change to the form takes it away)']);
    p.attested.set(true);
    p.setAssociation('Synthetic trip sheet');
    expect(p.canConfirm()).toBe(false);
    expect(p.missing()).toEqual(['the tick above (a change to the form takes it away)']);
    p.attested.set(true);
    expect(p.canConfirm()).toBe(true);
    expect(p.missing()).toEqual([]);
    p.context.update((c) => ({ ...c!, link_revision: 2 }));
    expect(p.missing()).toEqual(['the reason for correcting the previous confirmation']);
  });
  it('does not mark a confirmed historical link ready when its explicit event association changed', async () => {
    const { p, api } = await setup();
    const c = context(),
      source = preview();
    c.state = 'confirmed';
    c.link_revision = 1;
    c.incident_event = { id: 'event', version: 2, label: 'Current event' };
    c.link = {
      id: 'link',
      revision: 1,
      transport_history_id: 'transport-history',
      selected_count: 1,
      family_reference: 'Family',
      members: source.members.slice(0, 1),
      source: source.source,
      event: { id: 'event', version: 1, label: 'Prior event' },
      event_association_source: 'Explicit source',
      confirmed_by_label: 'Recorder',
      confirmed_at: '2026-10-22T08:10:00Z',
      supersedes_revision: null,
      correction_reason: null,
      current: source.current,
      mdrrmo_review: null,
    };
    const states: unknown[] = [];
    p.reviewState.subscribe((value) => states.push(value));
    api.get.mockResolvedValue(c);
    await p.load();
    expect(states.at(-1)).toMatchObject({ ready: false });
    c.link.event = { ...c.incident_event };
    await p.load();
    expect(states.at(-1)).toMatchObject({ ready: true });
    c.mode = 'source_preview';
    await p.load();
    expect(states.at(-1)).toMatchObject({ ready: false });
    c.mode = 'current_link';
    c.anchors.push({ ...c.anchors[0], history_id: 'second-trip' });
    await p.load();
    expect(states.at(-1)).toMatchObject({ ready: false });
    c.anchors.pop();
    c.link_revision = 0;
    await p.load();
    expect(states.at(-1)).toMatchObject({ ready: false });
  });

  it('distinguishes current matching closed review from retained historical or stale approval', async () => {
    const { p, api, fixture } = await setup();
    const c = context(),
      v = preview();
    c.state = 'confirmed';
    c.link_revision = 2;
    c.link = {
      id: 'link',
      revision: 2,
      transport_history_id: 'transport-history',
      selected_count: 1,
      family_reference: 'Family',
      members: v.members.slice(0, 1),
      source: v.source,
      event: null,
      event_association_source: 'Explicit eventless source',
      confirmed_by_label: 'Recorder',
      confirmed_at: c.checked_at,
      supersedes_revision: 1,
      correction_reason: 'Clarified source',
      current: v.current,
      mdrrmo_review: { by_label: 'Independent reviewer', recorded_at: c.checked_at, link_revision: 2 },
    };
    fixture.componentRef.setInput('bundle', {
      incident: { id: 'case', version: 5, phase: 'closed', evacuees_transported: true },
    } as CommandBundle);
    fixture.detectChanges();
    await fixture.whenStable();
    api.get.mockResolvedValue(c);
    await p.load();
    expect(p.reviewRecorded()).toBe(true);
    expect(p.statusLabel()).toBe('Admission confirmed · closure review done');
    p.context.set({ ...c, state: 'review_needed' });
    expect(p.reviewRecorded()).toBe(false);
    expect(p.statusLabel()).toContain('confirm it again');
    p.context.set({ ...c, case_version: 6 });
    expect(p.reviewRecorded()).toBe(false);
    p.context.set({ ...c, link: { ...c.link, mdrrmo_review: { ...c.link.mdrrmo_review!, link_revision: 1 } } });
    expect(p.reviewRecorded()).toBe(false);
    p.context.set(c);
    fixture.componentRef.setInput('bundle', {
      incident: { id: 'case', version: 5, phase: 'responding', evacuees_transported: true },
    } as CommandBundle);
    expect(p.reviewRecorded()).toBe(false);
  });
});

// Live test E2.26 (24 Dec 2026): the box asked staff to paste a reference an arrival never showed. The server has no list of
// a person's own arrivals yet, so the step offers those this person recorded on this computer.
describe('transport admission: choosing what you recorded', () => {
  const later = '22222222-2222-4222-8222-222222222222',
    other = '33333333-3333-4333-8333-333333333333';
  const kept = (reference: string, recorded_at: string, over: Partial<RecentAdmission> = {}): RecentAdmission => ({
    reference,
    kind: reference.startsWith('ARRIVAL') ? 'arrival' : 'transfer',
    recorded_at,
    centre_label: 'Synthetic center',
    room_label: 'Synthetic room',
    people: 1,
    ...over,
  });
  beforeEach(() => {
    localStorage.clear();
    rememberAdmission('recorder', kept(admissionReference('transfer', other), '2026-10-22T07:00:00Z'));
    rememberAdmission('recorder', kept(admissionReference('arrival', uuid), '2026-10-22T08:05:00Z'));
    rememberAdmission('someone-else', kept(admissionReference('arrival', later), '2026-10-22T08:30:00Z'));
  });
  afterEach(() => localStorage.clear());
  it('offers only your own, recorded after the trip, and one click previews it', async () => {
    const { p, api } = await setup({ own: true });
    await until(() => !!p.anchor());
    expect(p.choices().map((r) => r.reference)).toEqual(['ARRIVAL:' + uuid]);
    api.get.mockResolvedValue({ ...context(), mode: 'source_preview', preview: preview() });
    p.pick('ARRIVAL:' + uuid);
    await until(() => !!p.preview());
    expect(p.reference()).toBe('ARRIVAL:' + uuid);
    expect(api.get).toHaveBeenLastCalledWith('case', { source_contract: 'S06-ARRIVAL-1', original_command_uuid: uuid }, expect.anything());
  });
  it('offers none while the page shows someone else’s access', async () => {
    const { p, current, fixture } = await setup({ own: true });
    await until(() => !!p.anchor());
    expect(p.recent().length).toBe(2);
    current.set({ ...actor(), id: 'someone-else' });
    fixture.detectChanges();
    await until(() => !p.recent().length);
    expect(p.choices()).toEqual([]);
  });
  it.each([
    ['who can use them', ['View', 'View evacuee needs', 'Register evacuees', 'Manage evacuation', 'Receive evacuation'], 2],
    // 26 Dec 2026: both were shown to anyone who can open Evacuees, and each led to a page that said no.
    ['but not for who can only look', ['View'], 0],
  ])('says where the reference is, lists the choices, and links to check-in and the inbox for staff %s', async (_, evacuees, offered) => {
    const person = actor();
    person.tabs = {
      sakuna: {
        subs: ['command-and-response', 'evacuee-monitoring'],
        items: { 'Command & response': ['View', 'Respond'], 'Evacuee monitoring': evacuees },
      },
    };
    const { fixture } = await setup({ own: true, rendered: true, person });
    const el = fixture.nativeElement as HTMLElement,
      text = () => el.textContent!.replace(/\s+/g, ' ');
    await until(
      () => text().includes('Recorded by you on this computer'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelectorAll('input[name=admission-recent]').length).toBe(1);
    expect(text()).toContain('Check-in · Synthetic center / Synthetic room · 1 person');
    expect(text()).toContain('starts with ARRIVAL: or TRANSFER:');
    expect(text()).toContain('on the “checked in” card right after Check-in');
    const links = [...el.querySelectorAll('a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    const ways = [
      ['Check in a family', '/sakuna/evacuee-monitoring/checkin'],
      ['Receiving inbox', '/sakuna/evacuee-monitoring/receiving'],
    ];
    expect(links.filter(([, to]) => to?.startsWith('/sakuna/evacuee-monitoring'))).toEqual(ways.slice(0, offered));
  });
  // Sakuna live test S3.18 (25 Dec 2026): the reference was kept only in the browser that did the check-in.
  const listed = (over: Partial<AdmissionSourceItem> = {}): AdmissionSourceItem => ({
    contract: 'S06-ARRIVAL-1',
    kind: 'arrive',
    original_command_uuid: uuid,
    reference: 'ARRIVAL:' + uuid,
    recorded_at: '2026-10-22T08:05:00Z',
    centre_label: 'Synthetic center',
    room_label: 'Synthetic room',
    family_reference: 'Synthetic family',
    selected_count: 1,
    usable: true,
    reason: null,
    linked_here: false,
    ...over,
  });
  const sourcesOf = (items: AdmissionSourceItem[]): AdmissionSources => ({
    contract: 'S03-TRANSPORT-ADMISSION-1',
    checked_at: '2026-10-22T08:10:00Z',
    transport: { history_id: 'transport-history', people: 1, occurred_at: '2026-10-22T08:00:00Z' },
    items,
    complete: true,
  });
  it('S3.18: lists your admissions from the server, on any computer, with why one can’t be used', async () => {
    const sources = vi.fn().mockResolvedValue(
      sourcesOf([
        listed(),
        listed({
          kind: 'receive',
          contract: 'S06-TRANSFER-1',
          original_command_uuid: later,
          reference: 'TRANSFER:' + later,
          family_reference: 'Other synthetic family',
          selected_count: 2,
          usable: false,
          reason: 'LINKED_TO_ANOTHER_TRIP',
        }),
      ]),
    );
    const { fixture, p, api } = await setup({ own: true, rendered: true, extra: { sources } });
    const el = fixture.nativeElement as HTMLElement,
      text = () => el.textContent!.replace(/\s+/g, ' ');
    await until(
      () => text().includes('Check-ins and transfer arrivals you recorded since the trip'),
      () => fixture.detectChanges(),
    );
    expect(sources).toHaveBeenCalledWith('case', expect.anything());
    // The server's list wins over this browser's copy.
    expect(text()).not.toContain('Recorded by you on this computer');
    const radios = [...el.querySelectorAll<HTMLInputElement>('input[name=admission-recent]')];
    expect(radios.map((r) => r.disabled)).toEqual([false, true]);
    expect(text()).toContain('Check-in · Synthetic family · Synthetic center / Synthetic room · 1 person');
    expect(text()).toContain('Arrival from a transfer · Other synthetic family');
    expect(text()).toContain('linked to another trip');
    // The reference box is still there, folded.
    expect(el.querySelector('details.pasteref summary')!.textContent).toBe('Paste a reference instead');
    // Picking it previews it; a family of exactly as many people as were transported is ticked already.
    api.get.mockResolvedValue({ ...context(), mode: 'source_preview', preview: { ...preview(), members: [preview().members[0]] } });
    radios[0].click();
    await until(
      () => !!p.preview(),
      () => fixture.detectChanges(),
    );
    expect(p.selected()).toEqual(['one']);
    expect(p.countMatches()).toBe(true);
    expect(p.attested()).toBe(false);
  });
  it('S3.18: says why an admission covers too few people', async () => {
    const { p } = await setup({
      own: true,
      extra: {
        sources: vi.fn().mockResolvedValue({
          ...sourcesOf([]),
          transport: { history_id: 'transport-history', people: 3, occurred_at: '2026-10-22T08:00:00Z' },
        }),
      },
    });
    await until(() => !!p.sources());
    expect(p.sourceWhy(listed({ usable: false, reason: 'FEWER_THAN_TRANSPORTED', selected_count: 2 }))).toBe(
      'has 2 people; 3 people were transported',
    );
  });
  it('S3.18: an older server without the list leaves this computer’s copy and the reference box', async () => {
    const sources = vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    const { p } = await setup({ own: true, extra: { sources } });
    await until(() => sources.mock.calls.length > 0 && !p.sourcesLoading());
    expect(p.sources()).toBeNull();
    expect(p.choices().map((r) => r.reference)).toEqual(['ARRIVAL:' + uuid]);
    expect(p.error()).toBe('');
  });
  it('S3.18: nobody else’s list is asked for while viewing as someone', async () => {
    const sources = vi.fn().mockResolvedValue(sourcesOf([listed()]));
    const { p } = await setup({ extra: { sources } });
    await until(() => !!p.anchor());
    expect(sources).not.toHaveBeenCalled();
  });
  it('shows no evacuee links to someone who can’t open Evacuee monitoring', async () => {
    const { fixture } = await setup({ own: true, rendered: true });
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => el.textContent!.includes('Admission reference'),
      () => fixture.detectChanges(),
    );
    expect([...el.querySelectorAll('a')].map((a) => a.getAttribute('href'))).not.toContain('/sakuna/evacuee-monitoring/checkin');
  });
});

// Sakuna live test S3.19 (25 Dec 2026): who may approve the closure, known before anything is filled in.
describe('transport admission: who may approve the closure', () => {
  it('says why in everyday words and hands the server’s reasons to the review', async () => {
    const review = {
      allowed: false,
      reasons: ['MDRRMO_ASSIGNMENT_SUPER_ADMIN' as const],
      mdrrmo_assignment: { held: false, office_id: 'mdrrmo', can_assign: true },
    };
    const states: (AdmissionReviewState | null)[] = [];
    const get = vi.fn().mockResolvedValue({ ...context(), authority: { ...context().authority, review } });
    const { p } = await setup({ extra: { get } });
    p.reviewState.subscribe((s) => states.push(s));
    await p.load();
    expect(p.reviewWhy()).toBe('A Super Admin can’t hold the MDRRMO assignment, so an MDRRMO officer approves it.');
    expect(states.at(-1)).toMatchObject({ can_review: false, review });
  });
  it('on an older server says it in words, not the server’s own sentence', async () => {
    const { p } = await setup();
    await until(() => !!p.context());
    expect(p.reviewWhy()).toBe('You don’t have a current MDRRMO review assignment for this incident.');
  });
  it('25 Dec 2026: says each reason once, and leaves out what is about the closure and not the person', async () => {
    const { p } = await setup();
    await until(() => !!p.context());
    const say = (...reasons: string[]) => {
      const review = { allowed: false, reasons: reasons as never, mdrrmo_assignment: { held: false, office_id: null, can_assign: false } };
      p.context.set({ ...context(), authority: { ...context().authority, review } });
      return p.reviewWhy();
    };
    const stage = ['CLOSURE_PROPOSAL_REQUIRED', 'CENTRE_ADMISSION_DEPENDENCY_UNAVAILABLE', 'ADMISSION_REVIEW_REQUIRED'];
    expect(say('MISSING_ACTION', ...stage, 'MDRRMO_ASSIGNMENT_REQUIRED')).toBe(
      'Your role can’t close incidents on Command & response. The MDRRMO office isn’t in your Command & response office assignment.',
    );
    // Before the closure is sent, an officer who can approve it reads nothing about it.
    expect(say(...stage)).toBe('');
    expect(say('NEW_CODE', 'OTHER_NEW_CODE')).toBe('You can’t approve this closure.');
  });
});

// 25 Dec 2026: the card printed the server's own sentences, for example "Current source, identity or authority requires…".
describe('transport admission: what stops it, in plain words', () => {
  const technical = 'Actual Command Respond required; source confirmation separately checks S06 authority';
  async function card() {
    const { fixture, p } = await setup({ rendered: true });
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => !!p.context() && !p.busy(),
      () => fixture.detectChanges(),
    );
    /** The yellow notes on the card once this is what the server says. */
    const warned = (c: Partial<AdmissionContext>) => {
      p.context.set({ ...context(), state: 'review_needed', reason: technical, ...c });
      fixture.detectChanges();
      expect(el.textContent).not.toContain('S06');
      return Array.from(el.querySelectorAll('.note.warn')).map((n) => n.textContent!.trim());
    };
    return { fixture, p, el, warned };
  }
  it('says what is wrong from what the card holds', async () => {
    const { warned } = await card();
    const [trip] = context().anchors;
    expect(warned({ anchors: [trip, { ...trip, history_id: 'second-trip' }] })[0]).toBe(
      'The team posted more than one trip to a center on this report. Only one trip can be matched with a check-in, so the closure can’t be sent for now. Tell the MDRRMO officer who approves closures.',
    );
    expect(warned({ mode: 'source_preview', state: 'partial', preview: preview() })[0]).toBe(
      'The check-in you chose has fewer people than the team took. Choose one that lists everyone on the trip.',
    );
    expect(warned({ mode: 'source_preview', preview: preview() })[0]).toBe(
      'The people on the check-in you chose are already counted on another report’s trip, so they can’t be confirmed here too.',
    );
    // A saved confirmation that no longer matches says so once, in its own box.
    const link = {
      id: 'link',
      revision: 1,
      transport_history_id: 'transport-history',
      selected_count: 1,
      family_reference: 'Synthetic family',
      members: preview().members.slice(0, 1),
      source: preview().source,
      event: null,
      event_association_source: 'Synthetic source',
      confirmed_by_label: 'Recorder',
      confirmed_at: context().checked_at,
      supersedes_revision: null,
      correction_reason: null,
      current: preview().current,
      mdrrmo_review: null,
    };
    expect(warned({ link, link_revision: 1 })).toEqual([
      'This saved confirmation no longer matches, so it can’t be used to close the incident. Correct the people or the incident link and confirm again.',
    ]);
  });
  it('says who can confirm it to someone whose role can’t, and nothing once it is confirmed', async () => {
    const { fixture, p, el } = await card();
    const authority = { ...context().authority, can_confirm: false, confirm_reason: technical };
    p.context.set({ ...context(), authority });
    fixture.detectChanges();
    const words = 'Your role can’t confirm this. It takes someone who responds to incidents and checked these people in at the center.';
    expect(el.textContent).toContain(words);
    expect(el.textContent).not.toContain('S06');
    p.context.set({ ...context(), state: 'confirmed', authority });
    fixture.detectChanges();
    expect(el.textContent).not.toContain(words);
  });
});

// 25 Dec 2026: someone else's change makes the page read the incident again; what is on this form stays, like the page's own.
describe('transport admission: someone else’s change never costs the typing', () => {
  const next = { incident: { id: 'case', version: 6, evacuees_transported: true } } as CommandBundle;
  /** The server on the newer incident: the admission as it is, or the one chosen on the form. */
  const serve = (api: { get: ReturnType<typeof vi.fn> }, now: AdmissionContext) => {
    api.get.mockClear();
    api.get.mockImplementation(async (_id: string, ref?: object) =>
      ref ? { ...now, mode: 'source_preview', preview: preview() } : { ...now, preview: null },
    );
  };
  const confirmed = (): AdmissionContext => ({
    ...context(),
    case_version: 6,
    state: 'confirmed',
    link_revision: 1,
    link: {
      id: 'link',
      revision: 1,
      transport_history_id: 'transport-history',
      selected_count: 1,
      family_reference: 'Other synthetic family',
      members: preview().members.slice(1),
      source: preview().source,
      event: null,
      event_association_source: 'Synthetic source',
      confirmed_by_label: 'Other recorder',
      confirmed_at: '2026-10-22T08:10:00Z',
      supersedes_revision: null,
      correction_reason: null,
      current: preview().current,
      mdrrmo_review: null,
    },
  });
  it('the same incident read again shows the chosen admission again, with what was typed, and asks for the check again', async () => {
    const { p, api, fixture } = await setup();
    await inspect(p, api);
    p.chooseMember('one', true);
    p.setAssociation('Synthetic trip sheet');
    p.attested.set(true);
    serve(api, { ...context(), case_version: 6 });
    fixture.componentRef.setInput('bundle', next);
    fixture.detectChanges();
    await until(() => !!p.preview() && !p.busy());
    expect(api.get.mock.calls.map((c) => c[1])).toEqual([undefined, { source_contract: 'S06-ARRIVAL-1', original_command_uuid: uuid }]);
    expect(p.draft()).toMatchObject({
      reference: 'S06-ARRIVAL-1:' + uuid,
      transport: 'transport-history',
      members: ['one'],
      association: 'Synthetic trip sheet',
    });
    expect(p.attested()).toBe(false);
    p.attested.set(true);
    expect(p.canConfirm()).toBe(true);
  });
  it('“Check admission” brings it back the same way', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    p.setAssociation('Synthetic trip sheet');
    serve(api, context());
    await p.check();
    expect(p.preview()).not.toBeNull();
    expect(p.association()).toBe('Synthetic trip sheet');
  });
  it('confirmed by someone else meanwhile: says so, and the correction opens with what was typed', async () => {
    const { p, api, fixture } = await setup({ rendered: true });
    const el = fixture.nativeElement as HTMLElement,
      see = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
    await inspect(p, api);
    p.chooseMember('one', true);
    p.setAssociation('Synthetic trip sheet');
    serve(api, confirmed());
    fixture.componentRef.setInput('bundle', next);
    await see(() => el.textContent!.includes('confirmed while you were still filling in the form'));
    expect(p.formOpen()).toBe(false);
    expect(el.querySelector<HTMLDetailsElement>('details.adone')!.open).toBe(true);
    const correct = () => [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('Correct it and confirm again'));
    await see(() => !!correct() && !correct()!.disabled);
    correct()!.click();
    const source = () =>
      [...el.querySelectorAll('label')]
        .find((l) => l.textContent!.includes('How you know they belong to this incident'))
        ?.querySelector('textarea');
    await see(() => source()?.value === 'Synthetic trip sheet');
    expect(p.selected()).toEqual(['one']);
    // The button gave way to the line that says where the form is; it has the focus and stays in view.
    expect(correct()).toBeUndefined();
    expect(document.activeElement?.textContent).toBe('The form for the correction is open below.');
    expect(el.querySelector<HTMLDetailsElement>('details.adone')!.open).toBe(true);
  });
  it('someone else’s access starts with an empty form', async () => {
    const { p, api, current, fixture } = await setup();
    await inspect(p, api);
    p.chooseMember('one', true);
    p.setAssociation('Synthetic trip sheet');
    serve(api, context());
    current.set({ ...actor(), id: 'someone-else' });
    fixture.detectChanges();
    await until(() => !!p.anchor() && !p.busy());
    expect(p.draft()).toEqual({ ...emptyAdmissionDraft(), transport: 'transport-history' });
    expect(p.preview()).toBeNull();
  });
  it('an admission that can’t be read leaves the form open with what was typed, so another can be chosen', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    p.setAssociation('Synthetic trip sheet');
    const denied = vi.fn();
    p.denied.subscribe(denied);
    for (const e of [
      new ApiError(404, 'ADMISSION_SOURCE_UNAVAILABLE', 'x'),
      new ApiError(403, 'ADMISSION_ACTUAL_RECORDER_REQUIRED', 'x'),
    ]) {
      api.get.mockRejectedValue(e);
      await p.load(true);
      expect(p.error()).not.toBe('');
      expect(p.error()).not.toContain('can’t be linked yet');
      expect(p.formOpen()).toBe(true);
      expect(p.preview()).toBeNull();
      expect(p.association()).toBe('Synthetic trip sheet');
    }
    expect(denied).not.toHaveBeenCalled();
  });
});

describe('transport admission: the saved confirmation (live run H1.6, 25 Dec 2026)', () => {
  it('folds to one line once confirmed, and is open for the reviewer or when it no longer matches', async () => {
    const c = context(),
      v = preview();
    const link = {
      id: 'link',
      revision: 1,
      transport_history_id: 'transport-history',
      selected_count: 2,
      family_reference: 'Synthetic family',
      members: v.members,
      source: v.source,
      event: null,
      event_association_source: 'Synthetic source',
      confirmed_by_label: 'Recorder',
      confirmed_at: c.checked_at,
      supersedes_revision: null,
      correction_reason: null,
      current: {
        availability: 'available' as const,
        as_of: c.checked_at,
        members: [{ member_id: 'one', state: 'departed' as const, centre_label: null, room_label: null }],
      },
      mdrrmo_review: null,
    };
    const confirmed: AdmissionContext = { ...c, state: 'confirmed', link_revision: 1, link };
    const { fixture, p } = await setup({ rendered: true, extra: { get: vi.fn().mockResolvedValue(confirmed) } });
    const el = fixture.nativeElement as HTMLElement,
      saved = () => el.querySelector<HTMLDetailsElement>('details.adone')!;
    await until(
      () => !!saved(),
      () => fixture.detectChanges(),
    );
    expect(saved().open).toBe(false);
    expect(saved().querySelector('summary')!.textContent).toContain('Synthetic family · 2 people · Synthetic center / Synthetic room');
    // Each person once, with where they are now beside the name.
    expect(Array.from(saved().querySelectorAll('.apeople li b')).map((x) => x.textContent)).toEqual([
      'Selected person',
      'Other admitted person',
    ]);
    expect(saved().querySelector('.apeople li span')!.textContent).toBe('Recorded departed');
    expect(el.textContent).toContain('The closure is approved by a different person');
    fixture.componentRef.setInput('reviewing', true);
    fixture.detectChanges();
    expect(saved().open).toBe(true);
    // The review panel beside it says who approves, so it is not said twice.
    expect(el.textContent).not.toContain('The closure is approved by a different person');
    fixture.componentRef.setInput('reviewing', false);
    p.context.set({ ...confirmed, state: 'review_needed' });
    fixture.detectChanges();
    expect(saved().open).toBe(true);
    expect(saved().textContent).toContain('no longer matches');
  });
});
