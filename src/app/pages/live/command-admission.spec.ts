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
  CommandAdmissionApi,
  RecentAdmission,
  admissionReference,
  rememberAdmission,
} from '../../core/command-admission-api';
import { CommandAdmissionPanel } from './command-admission';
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
async function setup({ own = false, rendered = false, person = actor() } = {}) {
  const current = signal(person),
    api = { get: vi.fn().mockResolvedValue(context()), confirm: vi.fn().mockResolvedValue({ incident: { id: 'case', version: 6 } }) };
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
  it('clears source preview and reports current denial without a local success path', async () => {
    const { p, api } = await setup();
    await inspect(p, api);
    let denied: unknown;
    p.denied.subscribe((e) => (denied = e));
    api.get.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'revoked'));
    await p.load(true);
    expect(p.context()).toBeNull();
    expect(p.reference()).toBe('');
    expect(denied).toBeInstanceOf(ApiError);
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
    expect(p.statusLabel()).toContain('review recorded');
    p.context.set({ ...c, state: 'review_needed' });
    expect(p.reviewRecorded()).toBe(false);
    expect(p.statusLabel()).toContain('reconfirmation');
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
  it('says where the reference is, links there for evacuee staff, and lists the choices', async () => {
    const person = actor();
    person.tabs = {
      sakuna: {
        subs: ['command-and-response', 'evacuee-monitoring'],
        items: { 'Command & response': ['View', 'Respond'], 'Evacuee monitoring': ['View'] },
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
    expect(links).toContainEqual(['Check in a family', '/sakuna/evacuee-monitoring/checkin']);
    expect(links).toContainEqual(['Receiving inbox', '/sakuna/evacuee-monitoring/receiving']);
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
