import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CommandApi, CommandBundle, CommandCase, CommandOverview, CommandResourceBundle, emptyCommandFields } from '../../core/command-api';
import { DisastersApi } from '../../core/disasters-api';
import { OfficeAccessApi } from '../../core/office-access-api';
import { CommandSavedNotes } from '../../core/command-saved-note';
import { DispatchDrafts } from '../../core/dispatch-draft';
import { until } from '../../../testing/until';
import { LiveCommandPage } from './command-live';
import { emptyAdmissionDraft } from './command-admission';
import { leaveCommandResource } from './command-leave';
import { TypedKeep, leaveTyped } from '../../core/typed-work';
import { routes } from '../../app.routes';
import { apiMode } from '../../core/guards';

/**
 * Test matrix E (24 Dec 2026) and the flow improvements FI-4, FI-5, FI-7, FI-16 and FI-17 on Command & response. Logic
 * only (no template); every wait is for a condition (src/testing/until.ts).
 */
const ALL = ['View', 'Edit', 'Verify', 'Dispatch', 'Respond', 'Close'];
const person = (actions: string[] = ALL, over: Partial<Person> = {}): Person => ({
  id: 'staff',
  name: 'MDRRMO Staff 2',
  role: 'test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': actions } } },
  ...over,
});
const OFFICES = [
  { id: 'o1', name: 'Municipal Disaster Risk Reduction and Management Office' },
  { id: 'o2', name: 'Municipal Social Welfare and Development Office' },
];
const BARANGAYS = [
  { id: 'b1', name: 'Bacolod' },
  { id: 'b2', name: 'Tawad' },
];
function setup(view: string, actions: string[] = ALL, ctx: object = {}, template = '') {
  const current = signal(person(actions));
  const api = {
    context: vi.fn().mockResolvedValue({ offices: OFFICES, barangays: BARANGAYS, person_id: 'me', ...ctx }),
    events: vi.fn().mockResolvedValue({ items: [{ id: 'ev1', name: 'Typhoon Sample' }], next_cursor: null }),
    overview: vi.fn(),
    list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    get: vi.fn(),
    create: vi.fn(),
    verify: vi.fn(),
    readiness: vi.fn(),
    resources: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    responders: vi.fn().mockResolvedValue({ items: [] }),
    person: vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x')),
    createResource: vi.fn(),
    acknowledge: vi.fn(),
    lookup: vi.fn().mockResolvedValue({ found: false }),
  };
  const officeAccess = { holdings: vi.fn() };
  TestBed.configureTestingModule({
    imports: [LiveCommandPage],
    providers: [
      { provide: AccessService, useValue: { current, viewingAs: () => null } },
      { provide: CommandApi, useValue: api },
      { provide: OfficeAccessApi, useValue: officeAccess },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { data: { view }, queryParamMap: convertToParamMap({}) }, paramMap: of(convertToParamMap({})) },
      },
    ],
  }).overrideComponent(LiveCommandPage, { set: { template, imports: [] } });
  const fixture = TestBed.createComponent(LiveCommandPage);
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  fixture.detectChanges();
  return { page: fixture.componentInstance, fixture, current, api, officeAccess, navigate };
}
const loaded = async (s: ReturnType<typeof setup>) => {
  await until(
    () => !!s.page.context() && !s.page.busy(),
    () => s.fixture.detectChanges(),
  );
  return s;
};
type Setup = ReturnType<typeof setup>;
/** Someone types in the page (its template is left out here): the change is made by a key press inside it. */
const typing = (s: Setup, change: () => void, how: 'input' | 'click' = 'input') => {
  const box = document.createElement('input');
  (s.fixture.nativeElement as HTMLElement).append(box);
  box.addEventListener(how, change);
  box.dispatchEvent(new Event(how, { bubbles: true }));
  box.remove();
};
/** An incident with what applyCase reads. */
const bundle = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  ({
    incident: {
      id: 'case-1',
      ref: 'IR-2026-0101',
      version: 1,
      phase: 'received',
      office_id: 'o1',
      barangay_id: 'b2',
      event_id: null,
      assessment: { ...emptyCommandFields(), type: 'flood', people: 3 },
      intake: emptyCommandFields(),
      triage: null,
      closure: null,
      receiving_status: 'not_requested',
      current_handoff_id: null,
      active_assignment_id: null,
      response_revision: 0,
      evacuees_transported: false,
      response_evidence_ids: [],
      created_at: '2026-12-24T01:00:00Z',
      updated_at: '2026-12-24T01:00:00Z',
      ...over,
    },
    evidence: [],
    ...extra,
  }) as unknown as CommandBundle;
const team = (id: string, over: Record<string, unknown> = {}, status: Record<string, unknown> = {}) =>
  ({
    resource: {
      id,
      version: 4,
      name: 'Sample Team ' + id.toUpperCase(),
      kind: 'team',
      office_id: 'o1',
      barangay_ids: ['b2'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      capabilities: [{ capability: 'rescue', quantity: 2, unit: 'persons' }],
      notes: 'Sample team.',
      reserved_quantity: 0,
      readiness: null,
      updated_at: '2026-12-24T00:00:00Z',
      ...over,
    },
    readiness_current: false,
    available_quantity: 1,
    reason: null,
    ...status,
  }) as unknown as CommandResourceBundle;

describe('Test matrix E and flow improvements on Command & response', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('FI-5: the queue is heard, and urgent reports come first', () => {
    const c = (id: string, over: Record<string, unknown> = {}) =>
      ({
        id,
        ref: 'IR-2026-' + id,
        phase: 'received',
        barangay: 'Tawad',
        triage: null,
        version: 1,
        created_at: '2026-12-24T0' + id.length + ':00:00Z',
        assessment: { title: 'Sample ' + id, type: 'flood', reported_urgency: 'moderate' },
        ...over,
      }) as unknown as CommandCase;
    it('K2: the queue’s search finds Niño and Peñaranda without the ñ, and a space after the word hides nothing', async () => {
      const s = await loaded(setup('queue', ['View']));
      s.api.list.mockResolvedValueOnce({
        items: [
          c('a', { assessment: { title: 'Flood at Peñaranda St.', type: 'flood', reported_urgency: 'moderate' } }),
          c('bb', { barangay: 'Sto. Niño' }),
          c('ccc'),
        ],
        next_cursor: null,
      });
      await s.page.loadCases();
      const found = (q: string) => {
        s.page.search.set(q);
        return s.page.filteredCases().map((x) => x.id);
      };
      expect(found('penaranda')).toEqual(['a']);
      expect(found('nino ')).toEqual(['bb']);
      expect(found('ir-2026-ccc')).toEqual(['ccc']);
      expect(found('')).toHaveLength(3);
    });
    it('sorts a caller’s Critical first, plays the sound, counts new ones in the tab title and keeps the switch', async () => {
      const s = await loaded(setup('queue', ['View']));
      s.api.list.mockResolvedValueOnce({ items: [c('a'), c('bb')], next_cursor: null });
      await s.page.loadCases();
      s.fixture.detectChanges();
      const chime = vi.fn();
      s.page.chime = chime;
      const title = TestBed.inject(Title);
      title.setTitle('Command queue');
      // A caller says Critical: it arrives last but goes first, before anyone rates it.
      s.api.list.mockResolvedValueOnce({
        items: [c('a'), c('bb'), c('ccc', { assessment: { title: 'Sample ccc', type: 'flood', reported_urgency: 'critical' } })],
        next_cursor: null,
      });
      s.page.liveCheckedAt.set('2000-01-01T00:00:00Z');
      await s.page.poll();
      await until(
        () => chime.mock.calls.length === 1,
        () => s.fixture.detectChanges(),
      );
      expect(s.page.filteredCases().map((x) => x.id)).toEqual(['ccc', 'a', 'bb']);
      expect(title.getTitle()).toBe('(1) Command queue');
      // Turned off: the next arrival is counted but not heard; the choice is kept for the next visit.
      s.page.setSound(false);
      expect(localStorage.getItem('milagros-admin.command-arrival-sound')).toBe('false');
      s.api.list.mockResolvedValueOnce({ items: [c('a'), c('bb'), c('ccc'), c('dddd')], next_cursor: null });
      s.page.liveCheckedAt.set('2000-01-01T00:00:00Z');
      await s.page.poll();
      await until(
        () => title.getTitle() === '(2) Command queue',
        () => s.fixture.detectChanges(),
      );
      expect(chime).toHaveBeenCalledTimes(1);
      s.page.markSeen();
      await until(
        () => title.getTitle() === 'Command queue',
        () => s.fixture.detectChanges(),
      );
    });
    it('CMD-4 (25 Dec 2026): a team’s call for more help rings once, goes on top and is no new incident', async () => {
      const team = (hour: number, action = 'escalation') => {
        const at = `2026-12-24T0${hour}:00:00Z`;
        return c('bb', {
          phase: 'responding',
          last_response: { action, people: null, notes: 'Sample: 2 more boats', occurred_at: at },
          public_updates: [{ phase: 'responding', kind: action, message: 'Sample', occurred_at: at, recorded_at: at }],
        });
      };
      const s = await loaded(setup('queue', ['View']));
      const chime = vi.fn(),
        title = TestBed.inject(Title),
        ids = () => s.page.filteredCases().map((x) => x.id);
      s.page.chime = chime;
      title.setTitle('Command queue');
      // Asked before the page was opened: on top, and not heard.
      s.api.list.mockResolvedValueOnce({ items: [c('a'), team(3)], next_cursor: null });
      await s.page.loadCases();
      const refresh = async (...items: CommandCase[]) => {
        s.api.list.mockResolvedValueOnce({ items, next_cursor: null });
        s.page.liveCheckedAt.set('2000-01-01T00:00:00Z');
        await s.page.poll();
        s.fixture.detectChanges();
      };
      await refresh(c('a'), team(3));
      expect(ids()).toEqual(['bb', 'a']);
      expect(chime).not.toHaveBeenCalled();
      // It posts an update, then asks again while the queue is open: heard once, however often the list is read.
      await refresh(c('a'), team(4, 'update'));
      expect(ids()).toEqual(['a', 'bb']);
      expect(chime).not.toHaveBeenCalled();
      await refresh(c('a'), team(5));
      expect(chime).toHaveBeenCalledTimes(1);
      await refresh(c('a'), team(5));
      expect(chime).toHaveBeenCalledTimes(1);
      expect(ids()).toEqual(['bb', 'a']);
      expect(s.page.freshText()).toBe('');
      expect(title.getTitle()).toBe('Command queue');
      // The switch beside the list turns this off too.
      s.page.setSound(false);
      await refresh(c('a'), team(6));
      expect(chime).toHaveBeenCalledTimes(1);
    });
    it('CMD-4: a report that comes in with its team already asking for help rings once, as a new incident', async () => {
      const asking = c('bb', {
        phase: 'responding',
        last_response: { action: 'escalation', people: null, notes: '', occurred_at: '2026-12-24T03:00:00Z' },
        public_updates: [],
      });
      const s = await loaded(setup('queue', ['View']));
      s.api.list.mockResolvedValueOnce({ items: [c('a')], next_cursor: null });
      await s.page.loadCases();
      const chime = vi.fn();
      s.page.chime = chime;
      s.api.list.mockResolvedValue({ items: [c('a'), asking], next_cursor: null });
      for (let n = 0; n < 2; n++) {
        s.page.liveCheckedAt.set('2000-01-01T00:00:00Z');
        await s.page.poll();
        await until(
          () => s.page.freshCount() === 1 && chime.mock.calls.length > 0,
          () => s.fixture.detectChanges(),
        );
      }
      expect(chime).toHaveBeenCalledTimes(1);
    });
  });

  describe('FI-7: the incident and the overview refresh by themselves', () => {
    it('shows a change made elsewhere, but never over what is typed here', async () => {
      const s = await loaded(setup('incident'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page['applyCase'](bundle());
      const tick = () => {
        s.page.liveCheckedAt.set('2000-01-01T00:00:00Z');
        return s.page.poll();
      };
      // Unchanged: nothing is replaced.
      s.api.get.mockResolvedValueOnce(bundle());
      const before = s.page.bundle();
      await tick();
      expect(s.api.get).toHaveBeenCalledWith('case-1', expect.anything());
      expect(s.page.bundle()).toBe(before);
      // Changed, nothing typed: the page shows it, with a note.
      s.api.get.mockResolvedValueOnce(bundle({ version: 2, phase: 'validated', updated_at: '2026-12-24T02:10:00Z' }));
      await tick();
      expect(s.page.bundle()!.incident.phase).toBe('validated');
      expect(s.page.notice()).toContain('someone changed this incident');
      // Changed while something is typed: the typing stays, and the two can be compared.
      s.page.touchedForm();
      s.api.get.mockResolvedValueOnce(bundle({ version: 3, phase: 'dispatched', updated_at: '2026-12-24T02:20:00Z' }));
      await tick();
      expect(s.page.bundle()!.incident.version).toBe(2);
      expect(s.page.caseMoved()).toContain('What you typed is kept');
      s.api.get.mockResolvedValueOnce(bundle({ version: 3, phase: 'dispatched', updated_at: '2026-12-24T02:20:00Z' }));
      await s.page.compare();
      expect(s.page.latest()!.incident.version).toBe(3);
      expect(s.page.bundle()!.incident.version).toBe(2);
    });
    it('keeps the overview’s last totals while it reloads', async () => {
      const totals = { phases: { received: 4 } } as unknown as CommandOverview;
      const s = setup('command', ['View']);
      s.api.overview.mockResolvedValue(totals);
      await loaded(s);
      expect(s.page.overview()).toEqual(totals);
      let finish!: (o: CommandOverview) => void;
      s.api.overview.mockReturnValueOnce(new Promise<CommandOverview>((r) => (finish = r)));
      const again = s.page.load();
      expect(s.page.busy()).toBe(true);
      expect(s.page.overview()).toEqual(totals);
      finish({ phases: { received: 5 } } as unknown as CommandOverview);
      await again;
      expect(s.page.overview()!.phases['received']).toBe(5);
    });
  });

  describe('Desk check (25 Dec 2026): someone else’s change never costs the typing', () => {
    const stale = () => new ApiError(409, 'VERSION_CONFLICT', 'x', { expected: 1, actual: 2 });
    it('I2: a closure being written is kept on the newer incident, and the message is said once', async () => {
      const s = await loaded(setup('closure'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page['applyCase'](bundle({ phase: 'responding' }));
      s.page.closure.update((c) => ({ ...c, summary: 'Sample: two families brought to the school.', people: 9 }));
      s.page.publicMessage.set('Sample: the road is open.');
      s.page.touchedForm();
      s.page.typed.touch();
      s.page.error.set('x');
      s.page['clash']('closure', s.page.bundle()!, stale());
      expect(s.page.conflict()).toBe(true);
      expect(s.page.error()).toBe('');
      const now = bundle({ phase: 'responding', version: 2, event_id: 'ev1' });
      s.api.get.mockResolvedValueOnce(now);
      await s.page.compare();
      expect(s.page.keepable(now)).toBe(true);
      await s.page.keepMine();
      expect(s.page.bundle()!.incident.version).toBe(2);
      expect(s.page.closure()).toMatchObject({ summary: 'Sample: two families brought to the school.', people: 9 });
      expect(s.page.publicMessage()).toBe('Sample: the road is open.');
      expect(s.page.conflict()).toBe(false);
      expect(s.page.latest()).toBeNull();
      expect(s.page.notice()).toContain('What you typed is kept');
      // Still not saved, so leaving the page still asks.
      expect(s.page.typed.dirty()).toBe(true);
    });
    it('I2: the checks are asked again when the report itself changed; a step someone finished can’t be kept', async () => {
      const s = await loaded(setup('validate'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page['applyCase'](bundle({ content_revision: 1 }));
      s.page.triage.update((t) => ({ ...t, notes: 'Sample: checked by radio.', source_checked: true, duplicates_checked: true }));
      s.page.touchedForm();
      s.page.latest.set(bundle({ version: 2, content_revision: 2 }));
      await s.page.keepMine();
      expect(s.page.triage()).toMatchObject({ notes: 'Sample: checked by radio.', source_checked: false, duplicates_checked: false });
      expect(s.page.notice()).toContain('tick the checks again');
      const done = bundle({ version: 3, content_revision: 2, phase: 'validated' });
      s.page.latest.set(done);
      expect(s.page.keepable(done)).toBe(false);
      await s.page.keepMine();
      expect(s.page.bundle()!.incident.version).toBe(2);
    });
    const ready = (id: string, over: Record<string, unknown> = {}, status: Record<string, unknown> = {}) =>
      team(id, over, { readiness_current: true, ...status });
    const dispatching = async (getResource: (id: string) => Promise<CommandResourceBundle>) => {
      const s = await loaded(setup('dispatch'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      Object.assign(s.api, { getResource: vi.fn(getResource) });
      s.page['applyCase'](bundle({ phase: 'validated' }));
      s.page.resources.set([ready('a'), ready('b')]);
      s.page.selectedResources.set([
        { resource_id: 'a', expected_version: 4, quantity: 1 },
        { resource_id: 'b', expected_version: 4, quantity: 1 },
      ]);
      s.page.dispatchInstructions.set('Sample: bring the rubber boat.');
      s.page.suitability.set(true);
      return s;
    };
    it('S-18: the instructions start from the report, also when somebody else checked it; what was typed stays', async () => {
      const s = await loaded(setup('dispatch'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page.dispatchInstructions.set('');
      s.page['applyCase'](bundle({ phase: 'validated' }));
      expect(s.page.dispatchInstructions()).toBe('People: 3.');
      expect(s.page.typed.dirty()).toBe(false);
      s.page.dispatchInstructions.set('Sample: bring the rubber boat.');
      s.page['applyCase'](bundle({ phase: 'validated', version: 2 }));
      expect(s.page.dispatchInstructions()).toBe('Sample: bring the rubber boat.');
    });
    it('a colleague corrects the place: “Going to” and the instructions follow the report; what somebody wrote stays (29 Dec 2026)', async () => {
      const s = await loaded(setup('dispatch'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      const at = (description: string, version: number) => {
        const b = bundle({ phase: 'validated', version });
        b.incident.assessment = { ...b.incident.assessment, location: { ...b.incident.assessment.location!, description } };
        return b;
      };
      s.page.dispatchInstructions.set('');
      s.page.destination.set('');
      s.page['applyCase'](at('Sample: Purok 2', 1));
      expect(s.page.destination()).toBe('Sample: Purok 2');
      expect(s.page.dispatchInstructions()).toContain('Place: Sample: Purok 2.');
      s.page['applyCase'](at('Sample: Purok 5, beside the chapel', 2));
      expect(s.page.destination()).toBe('Sample: Purok 5, beside the chapel');
      expect(s.page.dispatchInstructions()).toContain('Place: Sample: Purok 5, beside the chapel.');
      expect(s.page.dispatchInstructions()).not.toContain('Purok 2');
      s.page.destination.set('Sample: the school gate');
      s.page.dispatchInstructions.set('Sample: bring the rubber boat.');
      s.page['applyCase'](at('Sample: Purok 7', 3));
      expect(s.page.destination()).toBe('Sample: the school gate');
      expect(s.page.dispatchInstructions()).toBe('Sample: bring the rubber boat.');
    });
    it('I3: a team changed by another desk is named; the free ones stay ticked and the instructions stay', async () => {
      const s = await dispatching(async (id) =>
        id === 'a' ? ready('a', { version: 5 }) : ready('b', { version: 6, reserved_quantity: 1 }, { available_quantity: 0 }),
      );
      s.api.get.mockResolvedValueOnce(bundle({ phase: 'validated' }));
      await s.page['teamClash']('dispatch', s.page.bundle()!);
      expect(s.page.conflict()).toBe(false);
      expect(s.page.latest()).toBeNull();
      expect(s.page.error()).toContain('Sample Team A changed since you picked it.');
      expect(s.page.error()).toContain('Sample Team B can’t be sent now');
      expect(s.page.selectedResources()).toEqual([{ resource_id: 'a', expected_version: 5, quantity: 1 }]);
      expect(s.page.dispatchInstructions()).toBe('Sample: bring the rubber boat.');
      expect(s.page.suitability()).toBe(false);
      expect(s.page.busy()).toBe(false);
    });
    it('I3: when the incident is what changed, both versions are offered', async () => {
      const s = await dispatching(async (id) => ready(id));
      s.api.get.mockResolvedValueOnce(bundle({ phase: 'validated', version: 2 }));
      await s.page['teamClash']('dispatch', s.page.bundle()!);
      expect(s.page.conflict()).toBe(true);
      expect(s.page.latest()!.incident.version).toBe(2);
      expect(s.page.selectedResources()).toHaveLength(2);
    });
    it('I2: instructions typed for a dispatch still count as unsaved on the newer incident', async () => {
      const s = await dispatching(async (id) => ready(id));
      s.page.typed.touch();
      s.page.latest.set(bundle({ phase: 'validated', version: 2 }));
      await s.page.keepMine();
      expect(s.page.bundle()!.incident.version).toBe(2);
      expect(s.page.dispatchInstructions()).toBe('Sample: bring the rubber boat.');
      expect(s.page.typed.dirty()).toBe(true);
    });
    it('I14: a blank “Why not” is named before anything is sent', async () => {
      const s = await loaded(setup('closure'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page['applyCase'](bundle({ phase: 'responding' }));
      const closure = vi.fn();
      Object.assign(s.api, { closure });
      s.page.closure.update((c) => ({ ...c, summary: 'Sample: done.', people: 0, handoff_required: false, no_handoff_reason: ' ' }));
      s.page.proposeClosure();
      expect(s.page.error()).toContain('Why not: say why no other office took in people.');
      expect(s.page.whyNotMissing()).toBe(true);
      expect(closure).not.toHaveBeenCalled();
    });
    it('a closure refused on the page brings its reason into view, above the form or not (25 Dec 2026)', async () => {
      const s = await loaded(
        setup(
          'closure',
          ALL,
          {},
          '@if (error()) {<p data-reveal>{{ error() }}</p>}<button type="button" (click)="proposeClosure()">Send for approval</button>',
        ),
      );
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page['applyCase'](bundle({ phase: 'responding', evacuees_transported: true }));
      s.page.closure.update((c) => ({ ...c, summary: 'Sample: done.', people: 3, handoff_required: false, no_handoff_reason: 'Sample.' }));
      vi.spyOn(s.page, 'exceptionMissing').mockReturnValue(false);
      const el = s.fixture.nativeElement as HTMLElement,
        send = el.querySelector('button')!;
      document.body.append(el);
      send.focus();
      send.click();
      await until(
        () => document.activeElement === el.querySelector('[data-reveal]'),
        () => s.fixture.detectChanges(),
      );
      expect(document.activeElement!.textContent).toContain('Confirm their check-in under this form first');
    });
    it('the team page shows what differs and keeps what was typed on the newer team', async () => {
      const s = await loaded(setup('resource-edit'));
      Object.assign(s.api, { resourceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) });
      s.page.people.set({ 'o1|p1': 'MDRRMO Staff 3' });
      const was = team('a');
      s.page['applyResource'](was.resource, was);
      s.page.setResource('name', 'Sample Team Alpha');
      s.page.resourceConflict.set(true);
      s.page.latestResource.set(team('a', { version: 5, notes: 'Sample: now has two boats.' }));
      expect(s.page.resourceCompare()).toEqual([
        { label: 'Name', mine: 'Sample Team Alpha', theirs: 'Sample Team A' },
        { label: 'About it', mine: 'Sample team.', theirs: 'Sample: now has two boats.' },
      ]);
      await s.page.keepResource();
      expect(s.page.resource()!.version).toBe(5);
      expect(s.page.resourceFields()).toMatchObject({ name: 'Sample Team Alpha', notes: 'Sample: now has two boats.' });
      expect(s.page.resourceConflict()).toBe(false);
      expect(s.page.resourceDirty()).toBe(true);
    });
  });

  describe('FI-4: a phoned-in SOS goes from the call to Dispatch in one path', () => {
    const fill = (page: LiveCommandPage) => {
      page.officeId.set('o1');
      page.barangayId.set('b2');
      page.reporter.set('Sample caller, 0917 000 0000');
      page.fields.update((f) => ({
        ...f,
        title: 'Sample: family on a roof',
        description: 'Sample: water rising.',
        people: 3,
        location: { ...f.location, description: 'Sample: Purok 2' },
      }));
    };
    it('one press sets SOS and Critical', async () => {
      const s = await loaded(setup('intake'));
      s.page.markSos();
      expect(s.page.fields()).toMatchObject({ type: 'sos', reported_urgency: 'critical' });
    });
    it('without the tick, the saved report opens on Validate for someone who can validate', async () => {
      const s = await loaded(setup('intake'));
      vi.spyOn(s.page as unknown as { applyCase: (b: CommandBundle) => void }, 'applyCase').mockImplementation((b) => s.page.bundle.set(b));
      s.api.create.mockResolvedValue(bundle());
      fill(s.page);
      await s.page.create();
      expect(s.api.verify).not.toHaveBeenCalled();
      expect(s.navigate).toHaveBeenLastCalledWith(['/sakuna/command-and-response', 'validate', 'case-1']);
    });
    it('“I confirmed it on the call” validates it as it is saved, then opens Dispatch', async () => {
      const s = await loaded(setup('intake'));
      vi.spyOn(s.page as unknown as { applyCase: (b: CommandBundle) => void }, 'applyCase').mockImplementation((b) => s.page.bundle.set(b));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      fill(s.page);
      s.page.markSos();
      s.page.callConfirmed.set(true);
      s.api.create.mockResolvedValue(bundle({ assessment: { ...s.page.fields() } }));
      s.api.verify.mockResolvedValue(bundle({ version: 2, phase: 'validated', triage: { decision: 'validate' } }));
      await s.page.create();
      await until(() => s.api.verify.mock.calls.length === 1);
      const sent = s.api.verify.mock.calls[0][1].triage;
      expect(sent).toMatchObject({
        decision: 'validate',
        severity: 'critical',
        source: 'Hotline call, confirmed by MDRRMO Staff 2',
        location_reviewed: true,
        source_checked: true,
        needs_reviewed: true,
        duplicates_checked: true,
        requirements: [{ capability: 'rescue', quantity: 3, unit: 'persons' }],
      });
      await until(() => s.navigate.mock.calls.some((c) => (c[0] as string[]).includes('dispatch')));
    });
    it('S2.39: a road accident with an injured driver goes out with medical help and transport, as the officer ticked them', async () => {
      const s = await loaded(setup('intake'));
      vi.spyOn(s.page as unknown as { applyCase: (b: CommandBundle) => void }, 'applyCase').mockImplementation((b) => s.page.bundle.set(b));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      fill(s.page);
      s.page.fields.update((f) => ({
        ...f,
        type: 'road',
        title: 'Sample: motorcycle crash',
        description: 'Sample: the driver and his passenger are injured.',
        people: 2,
      }));
      s.page.callConfirmed.set(true);
      expect(s.page.callNeeds()).toEqual(['medical', 'transport']);
      // The caller said he is pinned under the motorcycle: the officer adds rescue.
      s.page.toggleCallNeed('rescue', true);
      expect(s.page.callNeeds()).toEqual(['rescue', 'medical', 'transport']);
      s.api.create.mockResolvedValue(bundle({ assessment: { ...s.page.fields() } }));
      s.api.verify.mockResolvedValue(bundle({ version: 2, phase: 'validated', triage: { decision: 'validate' } }));
      await s.page.create();
      await until(() => s.api.verify.mock.calls.length === 1);
      // Review (25 Dec 2026): one person per person involved; transport is one vehicle, as teams record it.
      expect(s.api.verify.mock.calls[0][1].triage.requirements).toEqual([
        { capability: 'rescue', quantity: 2, unit: 'persons' },
        { capability: 'medical', quantity: 2, unit: 'persons' },
        { capability: 'transport', quantity: 1, unit: 'units' },
      ]);
    });
    it('review (25 Dec 2026): transport and fire start in units, so a team’s vehicle meets them and nothing is looked for elsewhere', async () => {
      const s = await loaded(setup('validate'));
      const crash = bundle({
        assessment: {
          ...emptyCommandFields(),
          type: 'road',
          title: 'Sample: car crash',
          description: 'Sample: two hurt, the car is on fire.',
          people: 2,
        },
      });
      expect(s.page.callTriage(crash.incident, ['medical', 'transport', 'fire']).requirements).toEqual([
        { capability: 'medical', quantity: 2, unit: 'persons' },
        { capability: 'transport', quantity: 1, unit: 'units' },
        { capability: 'fire', quantity: 1, unit: 'units' },
      ]);
      // Validate starts with the same needs.
      s.page.bundle.set(crash);
      s.page.setTriage('decision', 'validate');
      expect(s.page.triage().requirements).toEqual([
        { capability: 'medical', quantity: 2, unit: 'persons' },
        { capability: 'transport', quantity: 1, unit: 'units' },
        { capability: 'fire', quantity: 1, unit: 'units' },
      ]);
      // A line added starts on the next need not listed: rescue in persons, then transport in units.
      s.page.removeNeed('triage', 2);
      s.page.removeNeed('triage', 1);
      s.page.addNeed('triage');
      s.page.addNeed('triage');
      expect(s.page.triage().requirements.slice(1)).toEqual([
        { capability: 'rescue', quantity: 1, unit: 'persons' },
        { capability: 'transport', quantity: 1, unit: 'units' },
      ]);
      // On Dispatch, the barangay's ambulance team (medics and one vehicle) covers medical and transport.
      const needs = [
        { capability: 'medical', quantity: 2, unit: 'persons' },
        { capability: 'transport', quantity: 1, unit: 'units' },
      ];
      s.page.bundle.set(bundle({ phase: 'validated', triage: { decision: 'validate', requirements: needs } }));
      const ambulance = team(
        'amb',
        {
          capabilities: [
            { capability: 'medical', quantity: 2, unit: 'persons' },
            { capability: 'transport', quantity: 1, unit: 'units' },
          ],
        },
        { readiness_current: true },
      );
      s.page.resources.set([ambulance]);
      expect(s.page.uncoveredNeeds()).toEqual([]);
      s.page.selectedResources.set([{ resource_id: 'amb', expected_version: 4, quantity: 1 }]);
      expect(s.page.coverageShortfalls()).toEqual([]);
    });
    it('S2.39: with every need unticked, nothing is saved and the box is named', async () => {
      const s = await loaded(setup('intake'));
      fill(s.page);
      s.page.callConfirmed.set(true);
      for (const c of s.page.callNeeds()) s.page.toggleCallNeed(c, false);
      await s.page.create();
      expect(s.api.create).not.toHaveBeenCalled();
      expect(s.page.error()).toBe('Fill in the boxes in red: What they need.');
      expect(s.page.intakeBad().has('call-needs')).toBe(true);
    });
    it('when validating right after fails, the report is kept and Validate is one press away', async () => {
      const s = await loaded(setup('intake'));
      vi.spyOn(s.page as unknown as { applyCase: (b: CommandBundle) => void }, 'applyCase').mockImplementation((b) => s.page.bundle.set(b));
      fill(s.page);
      s.page.callConfirmed.set(true);
      s.api.create.mockResolvedValue(bundle());
      s.api.verify.mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'x'));
      await s.page.create();
      await until(() => !!s.page.callFollowUp());
      expect(s.page.callFollowUp()).toEqual({ id: 'case-1', ref: 'IR-2026-0101' });
      expect(s.page.error()).toContain('Report IR-2026-0101 was saved, but it was not validated');
    });
    it('26 Dec 2026: with no answer to the validation, “Add another report” still starts the next caller’s report', async () => {
      const s = await loaded(setup('intake'));
      vi.spyOn(s.page as unknown as { applyCase: (b: CommandBundle) => void }, 'applyCase').mockImplementation((b) => s.page.bundle.set(b));
      fill(s.page);
      s.page.callConfirmed.set(true);
      s.api.create.mockResolvedValue(bundle());
      s.api.verify.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
      await s.page.create();
      await until(() => !!s.page.callFollowUp() && !s.page.busy() && !s.page.writing());
      expect(s.page.pendingHere()).not.toBeNull();
      s.page.newIntake();
      expect(s.page.bundle()).toBeNull();
      expect(s.page.fields().title).toBe('');
      expect(s.page.pendingHere()).toBeNull();
      // The first report waits on its card, where it is checked. It isn't sent again from here, over the new one.
      const waiting = s.page.pending()!;
      expect(waiting).not.toBeNull();
      expect(s.page.canRetry(waiting)).toBe(false);
    });
  });

  describe('FI-17: teams checked for the shift in one go', () => {
    it('starts with nothing ticked, names what is missing, then saves each check', async () => {
      const s = await loaded(setup('resources'));
      const reload = vi.spyOn(s.page, 'loadResources').mockResolvedValue();
      s.page.resources.set([
        team('a'),
        team('b', {}, { readiness_current: true }),
        team('c', { reserved_quantity: 1 }, { available_quantity: 0 }),
      ]);
      s.page.openShift();
      // Nobody has to untick the teams they didn't check: with every barangay's teams listed that can be a dozen.
      expect(s.page.shiftChosen()).toEqual([]);
      expect(s.page.shiftMissing()).toEqual(['Tick at least one team', 'Who confirmed it']);
      expect(s.page.shiftOutNames()).toBe('Sample Team C');
      s.page.setShift('a', 'on', true);
      await s.page.saveShift();
      expect(s.api.readiness).not.toHaveBeenCalled();
      expect(s.page.error()).toContain('Who confirmed it');
      expect(s.page.error()).toContain('Sample Team A: Roster, Equipment and Communications');
      expect(s.page.shiftBad('a')).toBe(true);
      // A tick in a team's row ticks the team too.
      s.page.setShift('b', 'roster_checked', true);
      expect(s.page.shiftTick('b').on).toBe(true);
      for (const id of ['a', 'b'])
        for (const k of ['roster_checked', 'equipment_checked', 'comms_checked'] as const) s.page.setShift(id, k, true);
      s.page.shiftSource.set('Team leads, at the roll call');
      s.api.readiness.mockResolvedValueOnce({ id: 'a', version: 5 }).mockRejectedValueOnce(new ApiError(409, 'STALE_WRITE', 'x'));
      await s.page.saveShift();
      expect(s.api.readiness).toHaveBeenCalledTimes(2);
      expect(s.api.readiness.mock.calls[0][0]).toBe('a');
      expect(s.api.readiness.mock.calls[0][1]).toMatchObject({
        expected_version: 4,
        readiness: { state: 'available', source: 'Team leads, at the roll call', roster_checked: true, comms_checked: true },
      });
      expect(s.page.shiftResult()!.saved).toEqual(['Sample Team A']);
      expect(s.page.shiftResult()!.failed[0]).toMatch(/^Sample Team B: /);
      expect(s.page.shiftOpen()).toBe(true);
      expect(reload).toHaveBeenCalled();
    });
  });

  describe('Dispatch (E2.5, E2.6, E2.12, E2.17)', () => {
    const out = bundle(
      {
        phase: 'dispatched',
        event_id: 'ev1',
        active_assignment_id: 'as1',
        triage: { decision: 'validate', requirements: [{ capability: 'rescue', quantity: 2, unit: 'persons' }] },
      },
      {},
    );
    it('a second team: says the server takes one dispatch at a time, and counts the team already out', async () => {
      const s = await loaded(setup('dispatch'));
      s.page.bundle.set(out);
      s.page.assignments.set([
        {
          id: 'as1',
          state: 'active',
          created_at: '2026-12-24T02:00:00Z',
          resources: [
            {
              resource_id: 'a',
              quantity: 1,
              snapshot: { name: 'Sample Team A', capabilities: [{ capability: 'rescue', quantity: 2, unit: 'persons' }] },
            },
          ],
        },
      ] as never);
      expect(s.page.coverageShortfalls()).toEqual([]);
      expect(s.page.secondTeamBlock()).toBe('');
      s.page.moreTeams.set(true);
      expect(s.page.secondTeamBlock()).toBe('cancel');
      s.page.bundle.set(bundle({ ...out.incident, phase: 'responding', response_revision: 1 }));
      expect(s.page.secondTeamBlock()).toBe('started');
    });
    it('N1 (25 Dec 2026): the timeline says why a team was sent outside its usual barangays', async () => {
      const s = await loaded(setup('response'));
      s.page.bundle.set(out);
      s.page.assignments.set([
        {
          id: 'as1',
          state: 'active',
          created_at: '2026-12-24T02:00:00Z',
          resources: [{ resource_id: 'a', snapshot: { name: 'Sample Team A' } }],
        },
      ] as never);
      const sent = (source: string) => {
        s.page.history.set([
          { id: 'h1', action: 'dispatch', occurred_at: '2026-12-24T02:00:00Z', source, snapshot: out.incident },
        ] as never);
        return s.page.timelineEvents().find((e) => e.title === 'Team sent')?.detail;
      };
      expect(sent('Sent outside its usual barangays: Sample: nearest boat')).toBe(
        'Sample Team A · Sent outside its usual barangays: Sample: nearest boat',
      );
      expect(sent('dispatch')).toBe('Sample Team A');
    });
    it('Cancel with no reason names its box; nothing is sent', async () => {
      const s = await loaded(setup('dispatch'));
      s.page.bundle.set(out);
      const execute = vi.spyOn(s.page, 'executeCase').mockResolvedValue();
      s.page.cancel();
      expect(execute).not.toHaveBeenCalled();
      expect(s.page.cancelTried()).toBe(true);
      expect(s.page.error()).toBe('Fill in the box in red: Why cancel it. Nothing was sent.');
    });
    it('review (25 Dec 2026): on an older server, a team out that no longer serves the barangay is read for the cancel only; sending it again asks no reason and sends none', async () => {
      const s = await loaded(setup('dispatch'));
      // Sample Team X went out from Tawad and serves only Bacolod now; it isn't on Tawad's list.
      const x = team('x', { barangay_ids: ['b1'] }, { readiness_current: true });
      Object.assign(s.api, { getResource: vi.fn().mockResolvedValue(x) });
      s.api.resources.mockResolvedValue({ items: [team('a')], next_cursor: null });
      s.page.barangayId.set('b2');
      s.page.bundle.set(out);
      s.page.assignments.set([
        {
          id: 'as1',
          state: 'active',
          created_at: '2026-12-24T02:00:00Z',
          resources: [{ resource_id: 'x', quantity: 1, snapshot: { name: 'Sample Team X', capabilities: x.resource.capabilities } }],
        },
      ] as never);
      s.page.resources.set([team('a')]);
      s.page.cancelReason.set('Sample: sent to the wrong purok.');
      const execute = vi.spyOn(s.page, 'executeCase').mockResolvedValue();
      await s.page.cancel();
      expect(execute.mock.calls[0][2]).toEqual({ reason: 'Sample: sent to the wrong purok.', resource_versions: { x: 4 } });
      // The cancel went through: the report is validated again, and the team out is ticked to go back.
      s.page.bundle.set(bundle({ phase: 'validated', triage: out.incident.triage }));
      s.page.selectedResources.set([{ resource_id: 'x', expected_version: 4, quantity: 1 }]);
      s.page.setDispatch('instructions', 'Sample: go back to Purok 2.');
      s.page.suitability.set(true);
      expect(s.page.outsideDispatch()).toBe(false);
      expect(s.page.outsideTicked()).toEqual([]);
      expect(s.page.dispatchProblems()).toEqual([]);
      execute.mockClear();
      s.page.dispatch();
      expect(execute.mock.calls[0][2]).toMatchObject({ resources: [{ resource_id: 'x', expected_version: 4, quantity: 1 }] });
      expect((execute.mock.calls[0][2] as { resources: object[] }).resources[0]).not.toHaveProperty('outside_area_reason');
      // It was read for the cancel only: a reload of Tawad's list doesn't keep it.
      await s.page.loadResources();
      expect(s.page.resources().map((r) => r.resource.id)).toEqual(['a']);
    });
    it('review (25 Dec 2026): on a newer server, a team it recorded as sent outside its barangays stays on the list after the cancel, and its reason is asked again', async () => {
      const s = await loaded(setup('dispatch'));
      const x = team('x', { barangay_ids: ['b1'] }, { readiness_current: true });
      Object.assign(s.api, { getResource: vi.fn().mockResolvedValue(x) });
      s.api.resources.mockResolvedValue({ items: [team('a')], next_cursor: null });
      s.page.barangayId.set('b2');
      s.page.bundle.set(out);
      s.page.assignments.set([
        {
          id: 'as1',
          state: 'active',
          created_at: '2026-12-24T02:00:00Z',
          resources: [{ resource_id: 'x', quantity: 1, snapshot: { name: 'Sample Team X', capabilities: x.resource.capabilities } }],
          outside_area: [{ resource_id: 'x', reason: 'Sample: nearest team.' }],
        },
      ] as never);
      s.page.resources.set([team('a')]);
      s.page.cancelReason.set('Sample: sent to the wrong purok.');
      const execute = vi.spyOn(s.page, 'executeCase').mockResolvedValue();
      await s.page.cancel();
      expect(execute.mock.calls[0][2]).toEqual({ reason: 'Sample: sent to the wrong purok.', resource_versions: { x: 4 } });
      expect(s.page.outsideDispatch()).toBe(true);
      await s.page.loadResources();
      expect(s.page.resources().map((r) => r.resource.id)).toEqual(['a', 'x']);
      s.page.bundle.set(bundle({ phase: 'validated', triage: out.incident.triage }));
      s.page.selectedResources.set([{ resource_id: 'x', expected_version: 4, quantity: 1 }]);
      s.page.setDispatch('instructions', 'Sample: go back to Purok 2.');
      s.page.suitability.set(true);
      expect(s.page.dispatchProblems()).toEqual(['Why send Sample Team X outside its barangays: fill this in.']);
      s.page.outsideReason.set('Sample: still the nearest team.');
      execute.mockClear();
      s.page.dispatch();
      expect(execute.mock.calls[0][2]).toMatchObject({
        resources: [{ resource_id: 'x', expected_version: 4, quantity: 1, outside_area_reason: 'Sample: still the nearest team.' }],
      });
    });
    it('a refusal for the disaster names who isn’t assigned to it', async () => {
      const s = setup('dispatch', ALL);
      s.current.set(person(ALL, { superAdmin: true }));
      await loaded(s);
      s.page.bundle.set(out);
      s.page.resources.set([team('a', { member_person_ids: ['p1', 'p2'] })]);
      s.page.selectedResources.set([{ resource_id: 'a', expected_version: 4, quantity: 1 }]);
      s.page.people.set({ 'o1|p2': 'Sample Responder' });
      s.officeAccess.holdings.mockResolvedValue({
        holdings: new Map([
          ['p1', { extra: ['ev1'] }],
          ['p2', { extra: ['other'] }],
        ]),
      });
      await s.page.explainEventScope();
      expect(s.page.error()).toContain('Someone on Sample Team A isn’t assigned to Typhoon Sample');
      expect(s.page.eventScope()!.people).toEqual(['Sample Responder (Sample Team A)']);
    });
  });

  describe('Live test F4.1, FI-39 (24 Dec 2026): disasters still going on come first, and intake starts on the only one', () => {
    const ben = { id: 'ben', version: 1, name: 'Sample Typhoon Ben', started_on: '2026-12-18' },
      flood = { id: 'flood', version: 1, name: 'Sample flooding', started_on: '2026-12-20' };
    it('a new report starts linked to the only open disaster; the ended one is marked and listed last', async () => {
      const s = await loaded(setup('intake'));
      expect(s.page.eventId()).toBeNull();
      s.api.events.mockResolvedValue({
        items: [
          { ...flood, state: 'completed', open: false, ended_on: '2026-12-22' },
          { ...ben, state: 'active', open: true, ended_on: null },
        ],
        next_cursor: null,
      });
      await s.page.load();
      expect(s.page.eventId()).toBe('ben');
      expect(s.page.eventOptions().map((e) => e.label)).toEqual(['Sample Typhoon Ben', 'Sample flooding (ended)']);
    });
    it('with two open, or an older server that doesn’t say, it starts Not linked, in the order sent', async () => {
      const s = await loaded(setup('intake'));
      s.api.events.mockResolvedValue({
        items: [
          { ...flood, open: true },
          { ...ben, open: true },
        ],
        next_cursor: null,
      });
      await s.page.load();
      expect(s.page.eventId()).toBeNull();
      s.api.events.mockResolvedValue({ items: [flood, ben], next_cursor: null });
      await s.page.load();
      expect(s.page.eventId()).toBeNull();
      expect(s.page.eventOptions().map((e) => e.label)).toEqual(['Sample flooding', 'Sample Typhoon Ben']);
    });
    it('live run L1.2: an older server’s list is marked from the disaster register: current first, newest first, ended last', async () => {
      const s = setup('intake');
      const items = [
        { disaster: { id: 'flood', state: 'completed' } },
        { disaster: { id: 'ben', state: 'active' } },
        { disaster: { id: 'ada', state: 'monitoring' } },
      ];
      vi.spyOn(TestBed.inject(DisastersApi), 'list').mockResolvedValue({ items } as never);
      await loaded(s);
      const ada = { id: 'ada', version: 1, name: 'Sample Typhoon Ada', started_on: '2026-12-16' };
      s.api.events.mockResolvedValue({ items: [ada, flood, ben], next_cursor: null });
      await s.page.load();
      await until(
        () => s.page.eventOptions().some((e) => e.label.endsWith('(ended)')),
        () => s.fixture.detectChanges(),
      );
      expect(s.page.eventOptions().map((e) => e.label)).toEqual(['Sample Typhoon Ben', 'Sample Typhoon Ada', 'Sample flooding (ended)']);
    });
  });

  describe('Response, hand over and the Receiving inbox (E2.20-E2.37)', () => {
    it('an update names every empty box and sends nothing', async () => {
      const s = await loaded(setup('response'));
      s.page.bundle.set(bundle({ phase: 'dispatched' }));
      const execute = vi.spyOn(s.page, 'executeCase').mockResolvedValue();
      s.page.setResponse('action', 'evacuees_transported' as never);
      s.page.setResponse('people', 0 as never);
      s.page.recordResponse();
      expect(execute).not.toHaveBeenCalled();
      expect(s.page.responseMissing().map((m) => m.key)).toEqual(expect.arrayContaining(['people', 'notes']));
      expect(s.page.responseBad('notes')).toBe(true);
    });
    it('CMD-1: a report holds one “Evacuees transported” update; the next trip is an Update, also one typed before', async () => {
      const s = await loaded(setup('response'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      const offered = () => s.page.responseChoices().map((a) => a[0] as string),
        words = 'Sample: the second boat, three families.',
        trip = () =>
          typing(s, () => {
            s.page.setResponse('action', 'evacuees_transported');
            s.page.setResponse('people', 12);
            s.page.setResponse('notes', words);
          });
      s.page['applyCase'](bundle({ phase: 'responding' }));
      expect(offered()).toContain('evacuees_transported');
      trip();
      expect(s.page.response().action).toBe('evacuees_transported');
      // Another desk posted the one trip meanwhile: "Keep what I typed" keeps the words, as an Update.
      const theirs = (version: number) => bundle({ phase: 'responding', evacuees_transported: true, version });
      s.page.latest.set(theirs(2));
      await s.page.keepMine();
      expect(offered()).toEqual(['update', 'en_route', 'arrived', 'assistance_started', 'escalation']);
      expect(s.page.response()).toMatchObject({ action: 'update', people: 12, notes: words });
      expect(s.page.historyWord('response:evacuees_transported')).toBe('Evacuees transported');
      // The same for what was held while the page had to clear itself.
      s.page['applyCase'](bundle({ phase: 'responding', version: 3 }));
      trip();
      s.page['handle'](new ApiError(403, 'NO_ACCESS', 'x'));
      s.page.bundle.set(theirs(4));
      expect(s.page.typed.bringBack()).toBe(true);
      expect(s.page.response()).toMatchObject({ action: 'update', people: 12, notes: words });
      // And it is never sent a second time.
      const execute = vi.spyOn(s.page, 'executeCase').mockResolvedValue();
      s.page.setResponse('action', 'evacuees_transported');
      s.page.recordResponse();
      expect(execute).not.toHaveBeenCalled();
      expect(s.page.error()).toContain('Choose Update instead. Nothing was sent.');
    });
    it('the receiver is picked from the receiving office’s staff, and every empty box is named', async () => {
      const s = await loaded(setup('response'));
      s.page.bundle.set(bundle({ phase: 'responding' }));
      s.api.responders.mockResolvedValue({ items: [{ person_id: 'p9', name: 'MSWDO Staff 1', role: 'Social worker' }] });
      expect(s.page.handoffMissing().map((m) => m.label)).toEqual([
        'Receiving office',
        'Who receives it',
        'What they need to know',
        'Coordination reference',
      ]);
      s.page.setHandoff('receiver_person_id', 'someone');
      s.page.setHandoff('destination_office_id', 'o2');
      expect(s.page.handoffDraft().receiver_person_id).toBe('');
      await until(() => s.page.receiverChoices().length === 1);
      expect(s.api.responders).toHaveBeenCalledWith('o2', expect.anything());
      expect(s.page.receiverChoices()[0]).toMatchObject({ id: 'p9', name: 'MSWDO Staff 1' });
      expect(s.page.receiverName('p9')).toBe('MSWDO Staff 1');
    });
    it('Confirm turns the row to Confirmed in place, in plain words', async () => {
      const s = await loaded(setup('response'));
      const row = {
        id: 'h1',
        version: 1,
        incident_id: 'case-9',
        incident_ref: 'IR-2026-0109',
        incident_version: 4,
        state: 'pending',
        current: true,
        acknowledged_at: null,
      };
      s.page.receiving.set([row] as never);
      expect(s.page.receivingState(row as never)).toMatchObject({ word: 'Waiting for you', canConfirm: true });
      s.api.acknowledge.mockResolvedValue({
        handoff: { ...row, version: 2, state: 'acknowledged', acknowledged_at: '2026-12-24T03:00:00Z' },
        incident_version: 5,
      });
      await s.page.acknowledge(row as never);
      const now = s.page.receiving()[0];
      expect(now).toMatchObject({ state: 'acknowledged', incident_version: 5 });
      expect(s.page.receivingState(now).word).toBe('Confirmed');
      expect(s.page.notice()).toContain('You confirmed the handover of IR-2026-0109');
      expect(s.page.notice()).not.toMatch(/\bv\d+|Reload inbox/);
    });
    it('live test E2.38 (24 Dec 2026): a handover names who sent it, from which office, and for which office', async () => {
      const s = await loaded(setup('response'));
      const sent = {
        destination_office_id: 'o9',
        destination_office_name: 'Municipal Social Welfare and Development Office',
        sender_name: 'MDRRMO Staff 2',
        sender_office_name: 'Municipal Disaster Risk Reduction and Management Office',
      };
      expect(s.page.handoffSender(sent)).toBe('MDRRMO Staff 2 · Municipal Disaster Risk Reduction and Management Office');
      expect(s.page.handoffOffice(sent)).toBe('Municipal Social Welfare and Development Office');
      expect(
        s.page.handoffSender({ sender_name: null, sender_office_name: 'Municipal Disaster Risk Reduction and Management Office' }),
      ).toBe('Municipal Disaster Risk Reduction and Management Office');
      // An older server (or handoff) names neither: no sender line, and the office from the offices this person works with.
      expect(s.page.handoffSender({})).toBe('');
      expect(s.page.handoffOffice({ destination_office_id: 'o2' })).toBe('Municipal Social Welfare and Development Office');
      expect(s.page.handoffOffice({ destination_office_id: 'o9', destination_office_name: null })).toBe('the receiving office');
    });
  });

  describe('Closure (E2.40-E2.46, E3.1, FI-16)', () => {
    it('a report handed over starts on Yes, and closure waits until they confirm', async () => {
      const s = await loaded(setup('closure'));
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      s.page['applyCase'](bundle({ phase: 'responding', receiving_status: 'acknowledged' }));
      expect(s.page.closure().handoff_required).toBe(true);
      expect(s.page.handoverBlocks()).toBe(false);
      s.page['applyCase'](bundle({ phase: 'responding', receiving_status: 'pending' }));
      expect(s.page.handoverBlocks()).toBe(true);
      expect(s.page.handoverLine()).toBe(
        'Handed over to the receiving office. Closure can be proposed once they confirm it in their Receiving inbox.',
      );
      // R6 (25 Dec 2026): once the handover is read, the wait names the one person who can confirm it, and since when.
      s.page.people.set({ 'o2|p9': 'MSWDO Staff 1' });
      s.page.handoff.set({
        handoff: { destination_office_id: 'o2', receiver_person_id: 'p9', created_at: '2026-12-24T02:00:00Z' },
        current: true,
      } as never);
      expect(s.page.handoverLine()).toBe(
        'Handed over to MSWDO Staff 1, Municipal Social Welfare and Development Office on ' +
          s.page.time('2026-12-24T02:00:00Z') +
          '. Closure can be proposed once they confirm it in their Receiving inbox.',
      );
      s.page['applyCase'](bundle({ phase: 'responding' }));
      expect(s.page.closure().handoff_required).toBe(false);
    });
    it('the submit button has its own words, and a second press while saving is ignored', async () => {
      const s = await loaded(setup('closure-review'));
      s.page.reviewDecision.set('approve');
      expect(s.page.reviewLabel()).toBe('Close the incident now');
      s.page.writing.set(true);
      expect(s.page.reviewLabel()).toBe('Saving…');
      expect(s.page['canWrite']('Close')).toBe(false);
      expect(s.page.error()).toBe('');
    });
    it('after a decision, the next closure waiting for approval is offered', async () => {
      const s = await loaded(setup('closure-review'));
      s.page.bundle.set(bundle({ phase: 'closed' }));
      s.api.list.mockResolvedValue({
        items: [
          { id: 'case-1', ref: 'IR-2026-0101', updated_at: '2026-12-24T01:00:00Z' },
          { id: 'case-3', ref: 'IR-2026-0103', updated_at: '2026-12-24T03:00:00Z' },
          { id: 'case-2', ref: 'IR-2026-0102', updated_at: '2026-12-24T02:00:00Z' },
        ],
        next_cursor: null,
      });
      await s.page.findNextReview();
      expect(s.api.list).toHaveBeenLastCalledWith({ phase: 'closure_review' }, expect.anything());
      expect(s.page.nextReview()).toEqual({ id: 'case-2', ref: 'IR-2026-0102', count: 2 });
    });
    it('Reopen with no reason says so beside the box; nothing is sent', async () => {
      const s = await loaded(setup('closure-review'));
      s.page.bundle.set(bundle({ phase: 'closed' }));
      const execute = vi.spyOn(s.page, 'executeCase').mockResolvedValue();
      s.page.reopen();
      expect(execute).not.toHaveBeenCalled();
      expect(s.page.reopenTried()).toBe(true);
    });
  });

  describe('A team, vehicle or equipment (E1.1-E1.17)', () => {
    it('a blank form names every missing box, and a new team serves no barangay until chosen', async () => {
      const s = await loaded(setup('resource-edit'));
      expect(s.page.resourceFields().barangay_ids).toEqual([]);
      expect(s.page.resourceMissing().map((m) => m.label)).toEqual([
        'What it can do',
        'Team lead',
        'Barangays it serves',
        'Name',
        'About this team',
      ]);
    });
    it('28 Dec 2026: one tick chooses all barangays or none, and says how many are chosen', async () => {
      const s = await loaded(setup('resource-edit'));
      expect(s.page.barangaysServed()).toBe(0);
      s.page.toggleResourceBarangay('b2', true);
      expect(s.page.barangaysServed()).toBe(1);
      s.page.setAllBarangays(true);
      expect(s.page.resourceFields().barangay_ids).toEqual(['b1', 'b2']);
      expect(s.page.barangaysServed()).toBe(2);
      s.page.setAllBarangays(false);
      expect(s.page.resourceFields().barangay_ids).toEqual([]);
      expect(s.page.resourceMissing().map((m) => m.key)).toContain('barangays');
    });
    it('28 Dec 2026: the staff list says who is on it; when the server can’t give it, a staff ID can still be typed', async () => {
      const s = await loaded(setup('resource-edit'));
      await until(() => s.page.staffListed());
      expect(s.page.staffWhy()).toContain('Municipal Disaster Risk Reduction and Management Office for Command & response are listed.');
      s.api.responders.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x'));
      await s.page.loadStaffChoices();
      expect(s.page.staffListed()).toBe(false);
    });
    it('someone who covers one barangay gets it filled in', async () => {
      const s = await loaded(setup('resource-edit', ALL, { barangays: [BARANGAYS[1]] }));
      expect(s.page.resourceFields().barangay_ids).toEqual(['b2']);
    });
    it('a vehicle has a driver and no roster; equipment is looked after by the person adding it', async () => {
      const s = await loaded(setup('resource-edit'));
      s.page.setResource('lead_person_id', 'p1');
      s.page.setResource('member_person_ids', ['p1', 'p2']);
      s.page.setResource('kind', 'vehicle');
      expect(s.page.resourceFields()).toMatchObject({ member_person_ids: [], quantity: 1 });
      expect(s.page.leadLabel()).toBe('Driver');
      s.page.setResource('lead_person_id', '');
      s.page.setResource('kind', 'equipment');
      await until(() => s.page.resourceFields().lead_person_id === 'me');
      expect(s.page.leadLabel()).toBe('Who looks after it');
    });
    it('changing the office keeps the names and says who is not on its staff', async () => {
      const s = await loaded(setup('resource-edit'));
      s.page.people.set({ 'o1|p1': 'MDRRMO Staff 3' });
      s.page.setResource('lead_person_id', 'p1');
      s.page.setResource('member_person_ids', ['p1']);
      s.page.setResource('office_id', 'o2');
      await until(() => s.page.personMissing('p1'));
      expect(s.page.personShort('p1')).toBe('MDRRMO Staff 3 · not in this office');
      expect(s.page.peopleProblems()[0]).toContain('MDRRMO Staff 3 isn’t on the staff of Municipal Social Welfare');
    });
    it('“How many” 0 or letters is refused, not turned into 1', async () => {
      const s = await loaded(setup('resource-edit'));
      for (const bad of [0, 'abc' as unknown as number]) {
        s.page.setNewCap('quantity', bad);
        s.page.addCapability();
        expect(s.page.capError()).toContain('enter a whole number, 1 or more');
        expect(s.page.resourceFields().capabilities).toEqual([]);
      }
      s.page.setNewCap('quantity', 2);
      expect(s.page.capError()).toBe('');
      s.page.addCapability();
      expect(s.page.resourceFields().capabilities).toEqual([{ capability: 'rescue', quantity: 2, unit: 'persons' }]);
    });
    it('edge check, limits (25 Dec 2026): "How many" stops at what the server takes, before Save', async () => {
      const s = await loaded(setup('resource-edit'));
      s.page.setNewCap('quantity', 100_001);
      s.page.addCapability();
      expect(s.page.capError()).toBe('How many: enter 100,000 or less. Nothing was added.');
      s.page.setResource('kind', 'equipment');
      s.page.setResource('quantity', 10_001);
      expect(s.page.resourceMissing().map((m) => m.key)).toContain('quantity');
      s.page.setResource('quantity', 10_000);
      expect(s.page.resourceMissing().map((m) => m.key)).not.toContain('quantity');
      s.page.needsDraft.set([{ capability: 'rescue', quantity: 100_001, unit: 'persons' }]);
      expect(s.page.needsDraftProblems()).toEqual(['How many: a whole number, from 1 to 100,000.']);
    });
    it('edge checks J7 and J8 (25 Dec 2026): a check with unsaved details says what to press, and a wrong time is named as on the page', async () => {
      const s = await loaded(setup('resource-edit'));
      s.page.resource.set(team('a').resource);
      vi.spyOn(s.page as unknown as { canWrite: () => boolean }, 'canWrite').mockReturnValue(true);
      await s.page.saveResource(true);
      expect(s.page.error()).toBe('You changed its details. Press Save changes first, then save the check.');
      s.page['handle'](new ApiError(400, 'VALIDATION_FAILED', 'x', [{ path: '/readiness/expires_at', message: 'Invalid ISO datetime' }]));
      expect(s.page.error()).toContain('Good until: choose a date and time.');
    });
    it('leaving a half-filled form asks first; the route asks the page', async () => {
      const s = await loaded(setup('resource-edit'));
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
      expect(s.page.leave()).toBe(true);
      expect(ask).not.toHaveBeenCalled();
      s.page.setResource('name', 'Sample Team');
      expect(s.page.leave()).toBe(false);
      expect(ask.mock.calls[0][0]).toContain('Your changes to Sample Team aren’t saved.');
      expect(TestBed.runInInjectionContext(() => leaveCommandResource(s.page, null!, null!, null!))).toBe(false);
    });
    it('25 Dec 2026: so does a readiness check being filled in; one only opened, or put away, does not', async () => {
      const s = await loaded(setup('resource-edit'));
      Object.assign(s.api, { resourceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) });
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
        saved = team('a');
      s.page['applyResource'](saved.resource, saved);
      s.page.openTeamCheck();
      // Opening it already sets "Yes, ready to send".
      expect(s.page.readiness().state).toBe('available');
      expect(s.page.leave()).toBe(true);
      // The same after someone else changed the team first and the page carries on over their version.
      s.page.resourceConflict.set(true);
      s.page.latestResource.set(team('a', { version: 5, notes: 'Sample: now has two boats.' }));
      await s.page.keepResource();
      expect(s.page.resource()!.version).toBe(5);
      expect(s.page.leave()).toBe(true);
      expect(ask).not.toHaveBeenCalled();
      s.page.setReadiness('source', 'The team lead, by radio');
      expect(s.page.leave()).toBe(false);
      expect(ask).toHaveBeenCalledWith('The readiness check for Sample Team A isn’t saved. Leave this page and discard it?');
      s.page.discardReadiness();
      s.page.checkOpen.set(false);
      expect(s.page.leave()).toBe(true);
    });
    it('the team page has its own guard; the Teams list asks for its shift check', () => {
      const shell = routes.find((r) => r.path === '' && r.children)!;
      const own = (path: string) =>
        shell.children!.find((r) => r.path === 'sakuna/command-and-response' + path && r.canMatch?.includes(apiMode))!;
      expect(own('/resource-edit').canDeactivate).toEqual([leaveCommandResource]);
      expect(own('/resource-edit/:id').canDeactivate).toEqual([leaveCommandResource]);
      expect(own('/resources').canDeactivate).toEqual([leaveTyped]);
    });
    it('after Add it, the new resource opens on its own page', async () => {
      const s = await loaded(setup('resource-edit'));
      s.page.people.set({ 'o1|p1': 'MDRRMO Staff 3' });
      s.page.resourceFields.set({
        name: 'Sample Team',
        kind: 'team',
        office_id: 'o1',
        barangay_ids: ['b2'],
        lead_person_id: 'p1',
        member_person_ids: ['p1'],
        quantity: 1,
        capabilities: [{ capability: 'rescue', quantity: 2, unit: 'persons' }],
        notes: 'Sample team.',
      } as never);
      s.api.createResource.mockResolvedValue(team('new').resource);
      await s.page.saveResource();
      expect(s.api.createResource).toHaveBeenCalled();
      expect(s.navigate).toHaveBeenCalledWith(['/sakuna/command-and-response', 'resource-edit', 'new'], { replaceUrl: true });
      expect(s.page.resourceDirty()).toBe(false);
    });
  });
});

describe('Edge cases N25 and N29 (25 Dec 2026): an incident’s step asks before typed work is lost', () => {
  afterEach(() => vi.restoreAllMocks());
  const note = (s: Setup, notes: string) => s.page.triage.update((t) => ({ ...t, notes }));
  /** The center admission's own form, as its box fills it in: the page holds what is on it. */
  const writes = (s: Setup, association: string) =>
    s.page.admissionDraft.update((d) => ({ ...d, association, members: association ? ['one'] : [] }));

  it('Validate: nothing to ask as it opens or after a save; typed notes ask, naming the report', async () => {
    const s = await loaded(setup('validate'));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    s.page['applyCase'](bundle());
    expect(s.page.typed.leave()).toBe(true);
    typing(s, () => note(s, 'Called the reporter back'));
    expect(s.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you entered for IR-2026-0101 isn’t saved. Leave this page and discard it?');
    s.page['applyCase'](bundle({ version: 2 }));
    expect(s.page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it('Closure: what is written in the center admission’s own form asks too, and nothing once that form is put away', async () => {
    const s = await loaded(setup('closure'));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    s.page['applyCase'](bundle({ phase: 'responding', evacuees_transported: true }));
    // The form picks the only transport by itself, and opening a correction writes nothing: neither asks.
    typing(s, () => s.page.admissionDraft.update((d) => ({ ...d, transport: 'trip-1', correcting: true })));
    expect(s.page.typed.leave()).toBe(true);
    typing(s, () => writes(s, 'The driver’s trip sheet'));
    expect(s.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    writes(s, '');
    expect(s.page.typed.leave()).toBe(true);
  });
  it('Closure: the center admission’s own form keeps what is on it when someone else changes the incident', async () => {
    const s = await loaded(setup('closure'));
    vi.spyOn(s.page, 'supporting').mockResolvedValue();
    s.page['applyCase'](bundle({ phase: 'responding', evacuees_transported: true }));
    typing(s, () => writes(s, 'The driver’s trip sheet'));
    // A quiet re-read leaves it alone and says so.
    const now = bundle({ phase: 'responding', evacuees_transported: true, version: 2, updated_at: '2026-12-24T02:00:00Z' });
    s.api.get.mockResolvedValue(now);
    await s.page['pollCase']();
    expect(s.page.bundle()!.incident.version).toBe(1);
    expect(s.page.caseMoved()).toContain('What you typed is kept');
    // Compared, then kept on the newer incident.
    await s.page.compare();
    expect(s.page.typedHere()).toMatchObject({ center_admission: { source_for_the_disaster_link: 'The driver’s trip sheet' } });
    await s.page.keepMine();
    expect(s.page.bundle()!.incident.version).toBe(2);
    expect(s.page.admissionDraft()).toMatchObject({ association: 'The driver’s trip sheet', members: ['one'] });
    expect(s.page.typed.dirty()).toBe(true);
    // Their version instead: the form is empty again, and there is nothing left to ask about.
    s.page.latest.set(bundle({ phase: 'responding', evacuees_transported: true, version: 3 }));
    await s.page.adopt();
    expect(s.page.admissionDraft()).toEqual(emptyAdmissionDraft());
    expect(s.page.typed.dirty()).toBe(false);
  });
  it('a refused read keeps the center admission’s form for when the same person opens the incident again', async () => {
    const s = await loaded(setup('closure'));
    typing(s, () => writes(s, 'The driver’s trip sheet'));
    s.page['handle'](new ApiError(403, 'NO_ACCESS', 'x'));
    expect(s.page.admissionDraft()).toEqual(emptyAdmissionDraft());
    await s.page.load();
    expect(s.page.admissionDraft().association).toBe('The driver’s trip sheet');
    expect(s.page.typed.dirty()).toBe(true);
  });
  it('Closure: confirming the admission in the middle of it keeps the closure being written, and the other way round', async () => {
    const s = await loaded(setup('closure'));
    vi.spyOn(s.page, 'supporting').mockResolvedValue();
    const at = (version: number) => bundle({ phase: 'responding', evacuees_transported: true, version });
    s.page['applyCase'](at(1));
    typing(s, () => s.page.setClosure('summary', 'Sample: two families brought to the school.'));
    typing(s, () => writes(s, 'The driver’s trip sheet'));
    s.page['applySaved']('admission', s.page.bundle()!, at(2));
    expect(s.page.bundle()!.incident.version).toBe(2);
    expect(s.page.closure().summary).toBe('Sample: two families brought to the school.');
    expect(s.page.admissionDraft()).toEqual(emptyAdmissionDraft());
    expect(s.page.typed.dirty()).toBe(true);
    // An update or a handover saved while the admission is still being filled in.
    writes(s, 'The radio log');
    s.page['applySaved']('handoff', s.page.bundle()!, at(3));
    expect(s.page.admissionDraft().association).toBe('The radio log');
    expect(s.page.typed.dirty()).toBe(true);
    // The admission confirmed and nothing else typed: nothing to ask about.
    s.page['applySaved']('admission', s.page.bundle()!, at(4));
    expect(s.page.typed.dirty()).toBe(false);
  });
  it('a choice made with a button is kept when someone else changes the incident', async () => {
    const s = await loaded(setup('response'));
    s.page['applyCase'](bundle());
    typing(s, () => s.page.setResponse('notes', 'On the way'), 'click');
    s.api.get.mockResolvedValue(bundle({ version: 2, updated_at: '2026-12-24T02:00:00Z' }));
    await s.page['pollCase']();
    expect(s.page.response().notes).toBe('On the way');
    expect(s.page.caseMoved()).toContain('What you typed is kept');
  });
  it('a refused read clears the page and keeps the typed notes for when it opens again', async () => {
    const s = await loaded(setup('validate'));
    typing(s, () => note(s, 'Called the reporter back'));
    s.page['handle'](new ApiError(403, 'NO_ACCESS', 'x'));
    expect(s.page.triage().notes).toBe('');
    expect(s.page.context()).toBeNull();
    await s.page.load();
    expect(s.page.triage().notes).toBe('Called the reporter back');
    expect(s.page.notice()).toBe('What you typed before is back. Check it, then save it.');
    expect(s.page.typed.dirty()).toBe(true);
  });
  it('CMD-7: the number typed in the duplicate box comes back with the rest', async () => {
    const s = await loaded(setup('validate'));
    typing(s, () => {
      s.page.setTriage('decision', 'duplicate');
      s.page.setDupRef('IR-2026-0010');
    });
    s.page['handle'](new ApiError(403, 'NO_ACCESS', 'x'));
    expect(s.page.dupShown()).toBe('');
    await s.page.load();
    expect(s.page.triage().duplicate_of).toBe('IR-2026-0010');
    expect(s.page.dupShown()).toBe('IR-2026-0010');
  });
  it('Dispatch: opening a team’s page asks nothing, as what was typed is kept for the way back', async () => {
    const s = await loaded(setup('dispatch'));
    s.page['applyCase'](bundle({ phase: 'validated' }));
    typing(s, () => s.page.dispatchInstructions.set('Bring the boat'));
    expect(s.page.typed.dirty()).toBe(true);
    s.page.keepDispatchDraft();
    expect(s.page.typed.dirty()).toBe(false);
  });
  it('Add a report: what the page filled in asks nothing, a typed title does, and a new form after a save starts clean', async () => {
    const s = await loaded(setup('intake'));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(s.page.officeId()).not.toBe('');
    expect(s.page.typed.leave()).toBe(true);
    typing(s, () => s.page.setFields({ ...s.page.fields(), title: 'Flood at the market' }));
    expect(s.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This report isn’t saved yet. Leave this page and discard it?');
    s.page['applyCase'](bundle());
    typing(s, () => s.page.newIntake());
    expect(s.page.typed.leave()).toBe(true);
  });
  it('25 Dec 2026: the shift check comes back after the page had to clear itself, and asks nothing once it is saved', async () => {
    const s = await loaded(setup('resources'));
    s.api.resources.mockResolvedValue({ items: [team('a'), team('b')], next_cursor: null });
    await s.page.loadResources();
    typing(s, () => s.page.openShift(), 'click');
    expect(s.page.typed.dirty()).toBe(false);
    typing(s, () => s.page.setShift('a', 'roster_checked', true));
    typing(s, () => s.page.shiftSource.set('Team leads, at the roll call'));
    expect(s.page.typed.dirty()).toBe(true);
    s.page['handle'](new ApiError(403, 'NO_ACCESS', 'x'));
    expect(s.page.shiftOpen()).toBe(false);
    expect(s.page.shiftSource()).toBe('');
    // 28 Dec 2026: "Available" never stands under "Needs a check".
    const said = (state: string | null, current: boolean) =>
      s.page.checkedAs(team('a', { readiness: state && { state } }, { readiness_current: current }));
    expect(said('available', true)).toBe('Available');
    expect(said('available', false)).toBe('Last check no longer counts');
    expect(said('maintenance', false)).toBe('Maintenance');
    expect(said(null, false)).toBe('Not checked');
    await s.page.load();
    // Only what was entered: team B was not touched, so it is not ticked.
    expect(s.page.shiftOpen()).toBe(true);
    expect(s.page.shiftSource()).toBe('Team leads, at the roll call');
    expect(s.page.shiftTick('a')).toEqual({ on: true, roster_checked: true, equipment_checked: false, comms_checked: false });
    expect(s.page.shiftTick('b').on).toBe(false);
    expect(s.page.typed.dirty()).toBe(true);
    for (const id of ['a', 'b'])
      for (const k of ['roster_checked', 'equipment_checked', 'comms_checked'] as const) s.page.setShift(id, k, true);
    s.api.readiness.mockResolvedValue({ id: 'a', version: 5 });
    await s.page.saveShift();
    expect(s.api.readiness).toHaveBeenCalledTimes(2);
    expect(s.page.shiftOpen()).toBe(false);
    expect(s.page.typed.dirty()).toBe(false);
  });
  describe('28 Dec 2026: Teams & assets on every barangay', () => {
    type Rows = ReturnType<typeof team>[];
    /** The server's two lists for one barangay (those that serve it, those that don't), in pages. */
    const lists = (s: ReturnType<typeof setup>, serving: Rows[], other: Rows[]) =>
      s.api.resources.mockImplementation(async (_b: string, cursor?: string, _s?: AbortSignal, area?: string) => {
        const pages = area === 'other' ? other : serving,
          at = Number(cursor ?? 0);
        return { items: pages[at] ?? [], next_cursor: at + 1 < pages.length ? String(at + 1) : null };
      });
    const names = (s: ReturnType<typeof setup>) => s.page.resources().map((r) => r.resource.name);
    it('opens on all teams, each once and by name, to the last page of both lists', async () => {
      const s = setup('resources');
      // A page can be empty and still have a next one.
      lists(s, [[team('d')], [team('b')]], [[], [team('c'), team('b')], [team('a')]]);
      await loaded(s);
      expect(s.page.barangayId()).toBe('');
      expect(s.page.allBarangays()).toBe(true);
      expect(names(s)).toEqual(['Sample Team A', 'Sample Team B', 'Sample Team C', 'Sample Team D']);
      expect(s.page.resourceCursor()).toBeNull();
      expect(s.api.resources).toHaveBeenCalledTimes(5);
    });
    it('a cursor that repeats doesn’t read for ever', async () => {
      const s = setup('resources');
      s.api.resources.mockResolvedValue({ items: [team('a')], next_cursor: 'same' });
      await loaded(s);
      expect(names(s)).toEqual(['Sample Team A']);
      expect(s.api.resources).toHaveBeenCalledTimes(4);
    });
    it('half a list is never shown as all: when the second list can’t be read the teams from before stay', async () => {
      const s = setup('resources');
      lists(s, [[team('a')]], [[team('b')]]);
      await loaded(s);
      s.api.resources.mockImplementation(async (_b: string, _c?: string, _s?: AbortSignal, area?: string) => {
        if (area === 'other') throw new ApiError(503, 'UNAVAILABLE', 'x');
        return { items: [team('a')], next_cursor: null };
      });
      await s.page.loadResources();
      expect(names(s)).toEqual(['Sample Team A', 'Sample Team B']);
      expect(s.page.error()).toContain('What you see is from');
    });
    it('one barangay lists its own teams, and All barangays brings everyone back', async () => {
      const s = setup('resources');
      lists(s, [[team('a')]], [[team('b')]]);
      await loaded(s);
      s.page.changeResourceBarangay('b1');
      await until(() => !s.page.busy());
      expect(names(s)).toEqual(['Sample Team A']);
      s.page.changeResourceBarangay('');
      await until(() => !s.page.busy());
      expect(names(s)).toEqual(['Sample Team A', 'Sample Team B']);
    });
    it('someone with one barangay gets that one, with one read', async () => {
      const s = setup('resources', ALL, { barangays: [BARANGAYS[1]] });
      await loaded(s);
      expect(s.page.barangayId()).toBe('b2');
      expect(s.page.allBarangays()).toBe(false);
      expect(s.api.resources).toHaveBeenCalledTimes(1);
      expect(s.api.resources.mock.calls[0][3]).toBeUndefined();
    });
    it('the shift check takes the teams of every barangay, those that need a check first', async () => {
      const s = setup('resources');
      lists(s, [[team('a', {}, { readiness_current: true })]], [[team('b')]]);
      await loaded(s);
      s.page.openShift();
      expect(s.page.shiftRows().map((r) => r.resource.id)).toEqual(['b', 'a']);
      for (const k of ['roster_checked', 'equipment_checked', 'comms_checked'] as const) s.page.setShift('b', k, true);
      s.page.shiftSource.set('Team leads, at the roll call');
      s.api.readiness.mockResolvedValue({ id: 'b', version: 5 });
      await s.page.saveShift();
      expect(s.api.readiness.mock.calls.map((x) => x[0])).toEqual(['b']);
      expect(s.page.shiftOpen()).toBe(false);
    });
    it('says which barangays a team serves, by name while they are few', async () => {
      const s = await loaded(setup('resources'));
      expect(s.page.servesShort(team('a'))).toBe('Tawad');
      expect(s.page.servesShort(team('a', { barangay_ids: ['b1', 'b2'] }))).toBe('all barangays');
      // One this person has no name for is counted, never shown as an id.
      expect(s.page.servesShort(team('a', { barangay_ids: ['b2', 'b9'] }))).toBe('2 barangays');
    });
  });
  it('P3-7 (26 Dec 2026): Reload resources that fails keeps the teams and says from when they are; another barangay’s never stand in', async () => {
    const s = await loaded(setup('resources')),
      down = () => new ApiError(503, 'UNAVAILABLE', 'x'),
      names = () => s.page.resources().map((r) => r.resource.name);
    s.api.resources.mockResolvedValueOnce({ items: [team('a')], next_cursor: null });
    await s.page.loadResources();
    s.api.resources.mockRejectedValueOnce(down());
    await s.page.loadResources();
    expect(names()).toEqual(['Sample Team A']);
    expect(s.page.error()).toMatch(/What you see is from .+ [AP]M\.$/);
    s.api.resources.mockResolvedValueOnce({ items: [team('a'), team('b')], next_cursor: null });
    await s.page.loadResources();
    expect(names()).toEqual(['Sample Team A', 'Sample Team B']);
    expect(s.page.error()).toBe('');
    // Another barangay whose teams can't be read: no old rows, and (with no time of reading) not "no teams serve it".
    s.api.resources.mockRejectedValueOnce(down());
    s.page.changeResourceBarangay('other');
    await until(() => !s.page.busy());
    expect(names()).toEqual([]);
    expect(s.page.resourcesAt()).toBe('');
    expect(s.page.error()).not.toBe('');
    expect(s.page.error()).not.toContain('What you see is from');
  });
  it('choosing a disaster or a phase on the queue is not typed work', async () => {
    const s = await loaded(setup('queue'));
    typing(s, () => s.page.eventId.set('ev1'));
    expect(s.page.typed.dirty()).toBe(false);
  });
  it('the question is on every step, the intake, the inbox and the Teams list (its shift check), not on the queue or the chat', () => {
    const shell = routes.find((r) => r.path === '' && r.children)!;
    const own = (path: string) =>
      shell.children!.find((r) => r.path === 'sakuna/command-and-response' + path && r.canMatch?.includes(apiMode))!;
    for (const view of ['incident', 'validate', 'dispatch', 'response', 'closure', 'closure-review'])
      expect(own('/' + view + '/:id').canDeactivate).toEqual([leaveTyped]);
    for (const path of ['', '/command', '/intake', '/resources']) expect(own(path).canDeactivate).toEqual([leaveTyped]);
    for (const path of ['/queue', '/chat/:id']) expect(own(path).canDeactivate).toBeUndefined();
  });
});

/**
 * Coordinator (25 Dec 2026): the closure's "Who follows it up" is picked by name; the staff ID goes behind it. Both servers
 * (staging 409c87c and main 7f3337e) answer GET /staff/command-people the same way. A server without it keeps the typed ID.
 */
describe('Closure that could not be completed: who follows it up', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const STAFF = [
    { person_id: 'me', name: 'MDRRMO Staff 2', role: 'Response officer' },
    { person_id: 'p-3', name: 'MDRRMO Staff 3', role: null },
    { person_id: 'p-4', name: 'MDRRMO Staff 4', role: 'Dispatcher' },
    { person_id: 'p-5', name: 'MDRRMO Staff 5', role: null },
  ];
  const incident = (over: Record<string, unknown> = {}) =>
    bundle({ phase: 'responding', barangay: 'Tawad', event_id: 'ev1', response_evidence_ids: ['r1'], ...over });
  /** The closure step with everything but the follow-up answered. */
  const closing = async (s: Setup, list: () => Promise<unknown> = async () => ({ items: STAFF })) => {
    const closure = vi.fn();
    Object.assign(s.api, { closure });
    s.api.responders.mockImplementation(list);
    await loaded(s);
    vi.spyOn(s.page, 'supporting').mockResolvedValue();
    s.page['applyCase'](incident());
    s.page.setClosure('summary', 'Sample: the road was cleared as far as the bridge.');
    s.page.setClosure('people', 0);
    s.page.setClosure('no_handoff_reason', 'Sample: no other office needed.');
    s.fixture.detectChanges();
    expect(s.api.responders).not.toHaveBeenCalled();
    s.page.setClosure('outcome', 'unable_to_complete');
    await until(
      () => ['ready', 'unread'].includes(s.page.followersState()),
      () => s.fixture.detectChanges(),
    );
    return { ...s, closure };
  };
  const settled = (s: Setup) =>
    until(
      () => !!s.page.error() && !s.page.writing(),
      () => s.fixture.detectChanges(),
    );

  it('both servers: the staff of the incident’s office by name and office, and the ID goes behind the name', async () => {
    const s = await closing(setup('closure'));
    expect(s.api.responders.mock.calls[0][0]).toBe('o1');
    expect(s.page.followersState()).toBe('ready');
    expect(s.page.followers()).toEqual([
      { id: 'me', name: 'MDRRMO Staff 2', note: 'You · Response officer · ' + OFFICES[0].name },
      { id: 'p-3', name: 'MDRRMO Staff 3', note: OFFICES[0].name },
      { id: 'p-4', name: 'MDRRMO Staff 4', note: 'Dispatcher · ' + OFFICES[0].name },
      { id: 'p-5', name: 'MDRRMO Staff 5', note: OFFICES[0].name },
    ]);
    // This person can't open Office access, so nobody is left out by a guess.
    expect(s.page.cannotFollowIds()).toEqual([]);
    s.page.setFollower('p-4');
    s.page.setClosure('followup', 'Sample: clear the far side of the bridge.');
    expect(s.page.followerWords('p-4')).toBe('MDRRMO Staff 4');
    s.closure.mockReturnValue(new Promise(() => {}));
    s.page.proposeClosure();
    await until(() => s.closure.mock.calls.length > 0);
    expect(s.closure.mock.calls[0][1]).toMatchObject({
      closure: {
        outcome: 'unable_to_complete',
        followup_owner_person_id: 'p-4',
        followup: 'Sample: clear the far side of the bridge.',
      },
    });
    // The names are read once, not again for each answer.
    expect(s.api.responders).toHaveBeenCalledTimes(1);
    expect(s.api.person).not.toHaveBeenCalled();
  });
  it('someone who may open Office access is offered only staff who can open this report', async () => {
    const s = setup('closure');
    const command = person().tabs['sakuna'];
    s.current.set(
      person(ALL, {
        tabs: { sakuna: command, access: { subs: ['permissions', 'admin-users'], items: { Permissions: ['View'] } } },
      }),
    );
    const row = (person_id: string, scope: Person['scope'], tabs: Person['tabs'] = { sakuna: command }) => ({
      person_id,
      super_admin: false,
      person: { superAdmin: false, tabs, scope },
    });
    Object.assign(s.officeAccess, {
      staff: vi.fn().mockResolvedValue([row('me', 'lgu'), row('p-3', ['Bacolod']), row('p-4', ['Tawad']), row('p-5', 'lgu', {})]),
    });
    s.officeAccess.holdings.mockResolvedValue({
      holdings: new Map<string, { extra: string[] | null }>([
        ['me', { extra: null }],
        ['p-3', { extra: null }],
        ['p-4', { extra: ['another'] }],
        ['p-5', { extra: null }],
      ]),
      offices: [],
    });
    const { page } = await closing(s);
    expect(page.cannotFollow()).toEqual({
      'p-3': 'can’t open reports of Brgy. Tawad',
      'p-4': 'isn’t assigned to Typhoon Sample',
      'p-5': 'can’t open Command & response',
    });
  });
  it('asks for the person and what is left before anything is sent, and sends neither once the outcome changes', async () => {
    const s = await closing(setup('closure'));
    s.page.proposeClosure();
    expect(s.page.error()).toContain('Who follows it up: choose who.');
    expect(s.page.error()).toContain('What still needs to be done: say what is left.');
    expect(s.page.followerBad()).toBe(true);
    expect(s.closure).not.toHaveBeenCalled();
    s.page.setFollower('p-3');
    expect(s.page.followerBad()).toBe(false);
    s.page.setClosure('outcome', 'resolved');
    s.closure.mockReturnValue(new Promise(() => {}));
    s.page.proposeClosure();
    await until(() => s.closure.mock.calls.length > 0);
    expect(s.closure.mock.calls[0][1]).toMatchObject({ closure: { outcome: 'resolved', followup_owner_person_id: null, followup: '' } });
  });
  it('a person the server refuses is named, kept on screen and not offered again', async () => {
    const s = await closing(setup('closure'));
    s.page.setFollower('p-3');
    s.page.setClosure('followup', 'Sample: clear the far side of the bridge.');
    s.closure.mockRejectedValue(new ApiError(400, 'FOLLOWUP_OWNER_OUT_OF_SCOPE', 'x'));
    s.page.proposeClosure();
    await settled(s);
    expect(s.page.error()).toBe(
      'Who follows it up: MDRRMO Staff 3 isn’t set up for ' +
        OFFICES[0].name +
        ' in Brgy. Tawad. Choose someone else. Nothing was sent; your entries are kept.',
    );
    expect(s.page.closure().followup_owner_person_id).toBe('p-3');
    expect(s.page.followerBad()).toBe(true);
    expect(s.page.cannotFollowIds()).toEqual(['p-3']);
    // Pressing Send again says the same without asking the server.
    s.page.proposeClosure();
    expect(s.closure).toHaveBeenCalledTimes(1);
    expect(s.page.error()).toContain('MDRRMO Staff 3 isn’t set up for');
    s.page.setFollower('p-4');
    expect(s.page.followerBad()).toBe(false);
  });
  it('a person without this disaster doesn’t put the page away; the sender’s own lost access still does', async () => {
    const s = await closing(setup('closure'));
    const send = () => {
      s.page.setClosure('followup', 'Sample: clear the far side of the bridge.');
      s.page.proposeClosure();
      return settled(s);
    };
    s.closure.mockRejectedValue(new ApiError(403, 'COMMAND_EVENT_OUT_OF_SCOPE', 'x'));
    s.api.get.mockResolvedValue(incident());
    s.page.setFollower('p-3');
    await send();
    expect(s.page.error()).toContain('MDRRMO Staff 3 isn’t assigned to Typhoon Sample. Choose someone else.');
    expect(s.page.bundle()).not.toBeNull();
    expect(s.page.closure().summary).toBe('Sample: the road was cleared as far as the bridge.');
    // The incident no longer opens for the sender either.
    s.page.error.set('');
    s.api.get.mockRejectedValue(new ApiError(403, 'COMMAND_EVENT_OUT_OF_SCOPE', 'x'));
    s.page.setFollower('p-4');
    await send();
    expect(s.page.bundle()).toBeNull();
  });
  it('a server without the list: the staff ID is typed, and only the server judges it', async () => {
    const s = await closing(setup('closure'), async () => {
      throw new ApiError(404, 'NOT_FOUND', 'x');
    });
    expect(s.page.followersState()).toBe('unread');
    typing(s, () => s.page.setFollower(' p-9 '));
    expect(s.page.closure().followup_owner_person_id).toBe('p-9');
    // Its name can't be looked up on that server either: no reason to refuse it here.
    await s.page.nameFollower('p-9');
    expect(s.page.followerWords('p-9')).toBe('Staff ID p-9');
    expect(s.page.followerBad()).toBe(false);
    s.page.setClosure('followup', 'Sample: clear the far side of the bridge.');
    s.closure.mockRejectedValue(new ApiError(400, 'INVALID_RESPONDER', 'x'));
    s.page.proposeClosure();
    await settled(s);
    expect(s.closure.mock.calls[0][1].closure.followup_owner_person_id).toBe('p-9');
    expect(s.page.error()).toContain('Who follows it up: Staff ID p-9 isn’t an active staff member. Choose someone else.');
    expect(s.page.closure().followup_owner_person_id).toBe('p-9');
    // The names come back: the box becomes the picker, with what was typed still chosen.
    s.api.responders.mockResolvedValue({ items: [...STAFF, { person_id: 'p-9', name: 'MDRRMO Staff 9', role: null }] });
    await s.page.loadFollowers();
    expect(s.page.followersState()).toBe('ready');
    expect(s.page.followerWords('p-9')).toBe('MDRRMO Staff 9');
    expect(s.page.closure().followup_owner_person_id).toBe('p-9');
  });
  it('an ID typed in the picker that belongs to nobody in the office is said on the spot', async () => {
    const s = await closing(setup('closure'));
    s.page.setFollower('p-9');
    await until(
      () => !!s.page.followerProblem(),
      () => s.fixture.detectChanges(),
    );
    expect(s.api.person.mock.calls[0].slice(0, 2)).toEqual(['p-9', 'o1']);
    expect(s.page.followerProblem()).toBe('Staff ID p-9 doesn’t belong to anyone set up for ' + OFFICES[0].name + '. Choose someone else.');
  });
  it('picked or typed, it asks before leaving and stays when someone else changes the incident', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    for (const list of [async () => ({ items: STAFF }), async () => Promise.reject(new ApiError(404, 'NOT_FOUND', 'x'))]) {
      localStorage.clear();
      ask.mockClear();
      const s = await loaded(setup('closure'));
      s.api.responders.mockImplementation(list);
      vi.spyOn(s.page, 'supporting').mockResolvedValue();
      const open = {
        outcome: 'unable_to_complete',
        summary: 'Sample: the road was cleared as far as the bridge.',
        people: 0,
        evidence_ids: [],
        exception: '',
        handoff_required: false,
        no_handoff_reason: 'Sample: no other office needed.',
        followup_owner_person_id: null,
        followup: 'Sample: clear the far side of the bridge.',
      };
      s.page['applyCase'](incident({ closure: open }));
      await until(
        () => ['ready', 'unread'].includes(s.page.followersState()),
        () => s.fixture.detectChanges(),
      );
      expect(s.page.typed.leave()).toBe(true);
      typing(s, () => s.page.setFollower('p-3'), s.page.followersState() === 'ready' ? 'click' : 'input');
      expect(s.page.typed.leave()).toBe(false);
      expect(ask).toHaveBeenCalledTimes(1);
      s.api.get.mockResolvedValue(incident({ closure: open, version: 2, updated_at: '2026-12-24T02:00:00Z' }));
      await s.page['pollCase']();
      await s.page.compare();
      expect(s.page.typedHere()).toMatchObject({
        who_follows_it_up: s.page.followersState() === 'ready' ? 'MDRRMO Staff 3' : 'Staff ID p-3',
      });
      await s.page.keepMine();
      expect(s.page.bundle()!.incident.version).toBe(2);
      expect(s.page.closure().followup_owner_person_id).toBe('p-3');
      expect(s.page.typed.dirty()).toBe(true);
      TestBed.resetTestingModule();
    }
  });
});

/**
 * 28 Dec 2026: from a call to a team on its way took some twenty presses and eleven boxes over three pages. A report opens on
 * the step that waits for the person, and Check the report checks it, records the team's quick check and sends the team in
 * one press. What was saved is never sent again.
 */
describe('Check and send on one step', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const PAGES = '/sakuna/command-and-response';
  const report = (over: Record<string, unknown> = {}) =>
    bundle({
      assessment: {
        ...emptyCommandFields(),
        type: 'flood',
        title: 'Sample: family on a roof',
        description: 'Sample: the water is still rising.',
        reported_urgency: 'high',
        people: 3,
        location: { ...emptyCommandFields().location, description: 'Sample: Purok 2' },
      },
      ...over,
    });
  const needs = [{ capability: 'rescue', quantity: 3, unit: 'persons' }];
  const checked = report({ version: 2, phase: 'validated', triage: { decision: 'validate', severity: 'high', requirements: needs } });
  const sent = report({ version: 3, phase: 'dispatched', triage: { decision: 'validate', severity: 'high', requirements: needs } });
  /** Set up for four people; without a current readiness check unless `status` says so. */
  const rescue = (id: string, status: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
    team(id, { capabilities: [{ capability: 'rescue', quantity: 4, unit: 'persons' }], ...over }, { available_quantity: 0, ...status });
  const READY = { readiness_current: true, available_quantity: 1 };
  /** Check the report, marked a real request, with these teams read; who confirmed it and the note are filled in. */
  const open = async (rows: CommandResourceBundle[], start = report()) => {
    const s = await loaded(setup('validate')),
      dispatch = vi.fn().mockResolvedValue(sent);
    vi.spyOn(s.page, 'supporting').mockResolvedValue();
    Object.assign(s.api, { dispatch });
    s.api.resources.mockResolvedValue({ items: rows, next_cursor: null });
    s.api.verify.mockResolvedValue(checked);
    s.api.readiness.mockResolvedValue({ id: 'a', version: 5 });
    s.page['applyCase'](start);
    s.page.setTriage('decision', 'validate');
    await until(
      () => !!s.page.resourcesAt() || !!s.page.teamsUnread(),
      () => s.fixture.detectChanges(),
    );
    s.page.setTriage('source', 'Sample: barangay tanod, by phone');
    s.page.setTriage('notes', 'Sample: confirmed, three people.');
    return { ...s, dispatch };
  };
  /** The team ticked, its quick check answered, and the one tick. */
  const ready = (page: LiveCommandPage, id = 'a') => {
    page.selectResource(
      page.resources().find((r) => r.resource.id === id)!,
      true,
    );
    page.setQuickCheck(id, { source: 'Sample: team lead, by radio', ready: true });
    page.setChecked(true);
  };

  it('one press checks the report, records the team’s quick check and sends it, each on what the one before saved', async () => {
    const { page, api, dispatch, navigate } = await open([rescue('a')]);
    // The severity starts at what was reported, and says so until the person picks one.
    expect(page.triage().severity).toBe('high');
    expect(page.severityReported()).toBe(true);
    page.selectResource(page.fitTeams()[0], true);
    expect(page.dispatchInstructions()).toBe(
      'Sample: family on a roof. Place: Sample: Purok 2. People: 3. They said: “Sample: the water is still rising.”',
    );
    await page.checkAndSend();
    expect(api.verify).not.toHaveBeenCalled();
    expect(page.stillNeeded()).toEqual([
      'Sample Team A: who says it is ready and the tick that it is ready.',
      'I checked the place, who reported it, what is needed, that it isn’t reported already and the team I send: tick this box.',
    ]);
    page.setQuickCheck('a', { source: 'Sample: team lead, by radio', ready: true });
    page.setChecked(true);
    expect(page.stillNeeded()).toEqual([]);
    await page.checkAndSend();
    expect(api.verify.mock.calls[0][1]).toMatchObject({
      expected_version: 1,
      triage: {
        decision: 'validate',
        severity: 'high',
        location_reviewed: true,
        source_checked: true,
        needs_reviewed: true,
        duplicates_checked: true,
        requirements: needs,
      },
    });
    expect(api.readiness).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({
        expected_version: 4,
        readiness: expect.objectContaining({
          state: 'available',
          source: 'Sample: team lead, by radio',
          roster_checked: true,
          equipment_checked: true,
          comms_checked: true,
        }),
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      'case-1',
      expect.objectContaining({
        expected_version: 2,
        resources: [{ resource_id: 'a', expected_version: 5, quantity: 1 }],
        lead_person_id: 'p1',
        proposed_destination: 'Sample: Purok 2',
        suitability_attested: true,
      }),
    );
    expect(navigate).toHaveBeenLastCalledWith([PAGES, 'response', 'case-1']);
    expect(page.error()).toBe('');
  });
  it('a team that is ready needs no quick check: two requests, not three', async () => {
    const { page, api, dispatch } = await open([rescue('a', READY)]);
    page.selectResource(page.fitTeams()[0], true);
    page.setChecked(true);
    await page.checkAndSend();
    expect(api.verify).toHaveBeenCalledTimes(1);
    expect(api.readiness).not.toHaveBeenCalled();
    expect(dispatch.mock.calls[0][1].resources).toEqual([{ resource_id: 'a', expected_version: 4, quantity: 1 }]);
  });
  it('the check refused: nothing else is sent, and everything stays on the page', async () => {
    const { page, api, dispatch, navigate } = await open([rescue('a')]);
    api.verify.mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'x'));
    ready(page);
    await page.checkAndSend();
    expect(api.readiness).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(page.error()).not.toBe('');
    expect(page.selectedResources()).toHaveLength(1);
    expect(page.quickCheck('a').source).toBe('Sample: team lead, by radio');
    // Pressed again once it can be saved: all three go.
    api.verify.mockResolvedValue(checked);
    await page.checkAndSend();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['the team’s quick check', 'readiness'],
    ['the team itself', 'dispatch'],
  ])('%s refused: the report is saved, and Send a team opens with everything filled in and the reason', async (_what, step) => {
    const { page, api, dispatch, navigate } = await open([rescue('a')]);
    (step === 'readiness' ? api.readiness : dispatch).mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    ready(page);
    page.setDispatch('instructions', 'Sample: bring the rubber boat.');
    page.setChecked(true);
    await page.checkAndSend();
    expect(api.verify).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(step === 'dispatch' ? 1 : 0);
    expect(navigate).toHaveBeenLastCalledWith([PAGES, 'dispatch', 'case-1']);
    expect(TestBed.inject(DispatchDrafts).take('staff', 'case-1')).toMatchObject({
      // Named, with who said it is ready while that isn't saved: the next step can't tick a team without a check.
      resources: [
        {
          resource_id: 'a',
          quantity: 1,
          name: 'Sample Team A',
          ...(step === 'readiness' ? { source: 'Sample: team lead, by radio' } : {}),
        },
      ],
      instructions: 'Sample: bring the rubber boat.',
      lead: 'p1',
    });
    const note = TestBed.inject(CommandSavedNotes).on(page.actor(), 'case-1', 'dispatch')!;
    expect(note.kind).toBe('not-sent');
    expect(note.text).toContain('Report IR-2026-0101 is checked and saved, but the team isn’t sent yet.');
    expect(note.text).toContain('changed');
    expect(note.text.includes('Check the team below, then send it.')).toBe(step === 'dispatch');
  });
  it('28 Dec 2026: the team chosen here is named on Send a team, its check opens with who said it is ready, and saving it ticks the team', async () => {
    const { page, navigate } = await open([rescue('a')]);
    ready(page);
    await page.verify();
    await until(() => navigate.mock.calls.length > 0);
    const kept = TestBed.inject(DispatchDrafts).peek('staff', 'case-1')!;
    expect(kept.resources).toEqual([{ resource_id: 'a', quantity: 1, name: 'Sample Team A', source: 'Sample: team lead, by radio' }]);
    TestBed.resetTestingModule();
    const s = await loaded(setup('dispatch'));
    const answered = {
      state: 'available',
      source: 'Sample: team lead, by radio',
      checked_at: '2026-12-28T00:00:00Z',
      expires_at: '2126-12-28T00:00:00Z',
    };
    const now = rescue('a', READY, { version: 5, readiness: answered });
    Object.assign(s.api, {
      getResource: vi.fn().mockResolvedValue(now),
      resourceHistory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    TestBed.inject(DispatchDrafts).keep(kept);
    s.api.resources.mockResolvedValue({ items: [rescue('a'), rescue('b', READY)], next_cursor: null });
    s.page['applyCase'](checked);
    s.page['restoreDispatchDraft']('case-1');
    await s.page.loadResources();
    expect(s.page.selectedResources()).toEqual([]);
    expect(s.page.keptLines()).toEqual([
      'You chose Sample Team A. It has no check since it was added, changed or came back. Save its readiness check below; the team is then ticked.',
    ]);
    expect(s.page.checkingTeam()).toBe('a');
    expect(s.page.readiness().source).toBe('Sample: team lead, by radio');
    for (const k of ['roster_checked', 'equipment_checked', 'comms_checked'] as const) s.page.setReadiness(k, true);
    s.api.readiness.mockResolvedValue(now.resource);
    s.api.resources.mockResolvedValue({ items: [now, rescue('b', READY)], next_cursor: null });
    await s.page.saveResource(true);
    expect(s.api.readiness.mock.calls[0][1].readiness.source).toBe('Sample: team lead, by radio');
    await until(() => s.page.selectedResources().length === 1);
    expect(s.page.selectedResources()).toEqual([{ resource_id: 'a', expected_version: 5, quantity: 1 }]);
    expect(s.page.keptLines()).toEqual([]);
  });
  it('28 Dec 2026: a chosen team that went out or left the list is said by name; ticking another one ends it', async () => {
    const s = await loaded(setup('dispatch'));
    s.page['applyCase'](checked);
    const away = rescue('a', { allocated_to: [{ incident_id: 'other', reference: 'IR-2026-0003' }] }, { reserved_quantity: 1 });
    s.api.resources.mockResolvedValue({ items: [away, rescue('b', READY)], next_cursor: null });
    s.page['restoreSelection'] = [
      { resource_id: 'a', quantity: 1 },
      { resource_id: 'gone', quantity: 1, name: 'Sample Team G' },
    ];
    await s.page.loadResources();
    expect(s.page.keptLines()).toEqual([
      'You chose Sample Team A. On another incident: IR-2026-0003, so it can’t go. Choose another team.',
      'You chose Sample Team G. It isn’t on this list now. Choose a team below.',
    ]);
    expect(s.page.checkingTeam()).toBeNull();
    s.page.selectResource(s.page.resources()[1], true);
    expect(s.page.keptLines()).toEqual([]);
  });
  it('28 Dec 2026: another decision asks for the tick again, as it then says something else', async () => {
    const { page } = await open([rescue('a')]);
    ready(page);
    expect(page.checkedAll()).toBe(true);
    page.setTriage('decision', 'duplicate');
    page.setDupRef('IR-2026-0010');
    expect(page.checkedWords()).toBe('I compared it with the other report');
    expect(page.checkedAll()).toBe(false);
    expect(page.stillNeeded()).toContain('I compared it with the other report: tick this box.');
    page.setChecked(true);
    expect(page.checkedAll()).toBe(true);
    page.setTriage('decision', 'validate');
    expect(page.checkedAll()).toBe(false);
    expect(page.suitability()).toBe(false);
    // The same answer pressed again changes nothing.
    page.setChecked(true);
    page.setTriage('decision', 'validate');
    expect(page.checkedAll()).toBe(true);
  });
  it('28 Dec 2026: a team that can’t be ticked says why, and an old check says what it recorded', async () => {
    const off = (state: string, expires_at: string) => ({
      readiness: { state, source: 'Sample: mechanic', checked_at: '2026-12-24T00:00:00Z', expires_at },
    });
    const repaired = rescue('a', { readiness_current: true, reason: 'maintenance' }, off('maintenance', '2126-12-25T00:00:00Z')),
      ranOut = rescue('b', { reason: 'readiness_missing_or_expired' }, off('unavailable', '2026-12-25T00:00:00Z')),
      changed = rescue('c', { reason: 'readiness_dependency_changed' }, off('available', '2126-12-25T00:00:00Z'));
    const { page } = await open([repaired, ranOut, changed, rescue('d', READY)]);
    expect(page.tickable(repaired)).toBe(false);
    expect(page.teamWhy(repaired)).toMatch(
      /^Recorded as being repaired: .+, confirmed by Sample: mechanic\. Once it is ready, check it again on its own page\.$/,
    );
    expect(page.teamWhy(ranOut)).toMatch(
      /^Its check ran out .+\. It was recorded as not available: .+, confirmed by Sample: mechanic\. Ask before you send it\.$/,
    );
    expect(page.teamWhy(changed)).toBe('Its people or barangays changed since its last check.');
    expect(page.teamWhy(page.resources()[3])).toBe('');
    // Being repaired is not "out on another incident".
    expect(page.fitAway()).toBe(0);
  });
  it('no answer to the sending: the report counts as saved, and Send the same again sends only the team', async () => {
    const { page, api, dispatch, navigate } = await open([rescue('a')]);
    dispatch.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    ready(page);
    await page.checkAndSend();
    expect(page.pendingHere()).not.toBeNull();
    expect(page.error()).toContain('Report IR-2026-0101 is checked and saved. It isn’t known yet whether the team was sent.');
    expect(navigate).not.toHaveBeenCalled();
    await page.retryPending();
    expect(api.verify).toHaveBeenCalledTimes(1);
    expect(api.readiness).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
    expect(navigate).toHaveBeenLastCalledWith([PAGES, 'response', 'case-1']);
  });
  it('no answer to the check: sent again, the team follows by itself', async () => {
    const { page, api, dispatch } = await open([rescue('a')]);
    api.verify.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    ready(page);
    await page.checkAndSend();
    expect(api.readiness).not.toHaveBeenCalled();
    await page.retryPending();
    expect(api.verify.mock.calls[1]).toEqual(api.verify.mock.calls[0]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('Check only, send later saves the check alone; Send a team then opens with the instructions started from the report', async () => {
    const { page, api, dispatch, navigate } = await open([rescue('a')]);
    expect(page.verifyLabel()).toBe('Check only, send later');
    page.setChecked(true);
    await page.verify();
    await until(() => navigate.mock.calls.length > 0);
    expect(api.verify).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenLastCalledWith([PAGES, 'dispatch', 'case-1']);
    // The page filled it in, so leaving Send a team without a change asks nothing.
    const draft = TestBed.inject(DispatchDrafts).take('staff', 'case-1')!;
    expect(draft.filled).toBe(true);
    expect(draft.instructions).toContain('Sample: family on a roof.');
  });
  it('the teams that can do it stand first, to the last page; one that is out or can’t do it can’t be ticked', async () => {
    const { page, api, current } = await open([]);
    api.resources.mockReset();
    api.resources
      .mockResolvedValueOnce({ items: [rescue('a'), team('b', { capabilities: [] }, READY)], next_cursor: 'p2' })
      .mockResolvedValueOnce({
        items: [rescue('c', READY), rescue('d', READY, { reserved_quantity: 1 }), rescue('e', { ...READY, available_quantity: 0 })],
        next_cursor: null,
      });
    await page.readTeamsHere();
    expect(api.resources.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['b2', undefined],
      ['b2', 'p2'],
    ]);
    expect(page.fitTeams().map((r) => r.resource.id)).toEqual(['c', 'd', 'a', 'e']);
    expect(page.tickable(page.fitTeams().at(-1)!)).toBe(false);
    // Someone who covers one barangay may not record a readiness check, so a team without one can't be ticked.
    current.set(person(ALL, { scope: ['b2'] }));
    expect(page.tickable(page.resources()[0])).toBe(false);
  });
  it('the teams can’t be read: it says so, and the report can still be checked', async () => {
    const { page, api } = await open([]);
    api.resources.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await page.readTeamsHere();
    expect(page.teamsUnread()).toContain("The server can't be reached");
    expect(page.error()).toBe('');
    page.setChecked(true);
    await page.verify();
    expect(api.verify).toHaveBeenCalledTimes(1);
  });
  it('a duplicate or a report nobody acts on is saved without a severity nobody chose', async () => {
    const { page, api } = await open([]);
    page.setTriage('decision', 'not_actionable');
    expect(page.asksSeverity()).toBe(false);
    expect(page.checkedWords()).toBe('I checked that it isn’t reported already');
    page.setChecked(true);
    await page.verify();
    await until(() => api.verify.mock.calls.length === 1);
    expect(api.verify.mock.calls[0][1].triage).toMatchObject({ decision: 'not_actionable', severity: 'unknown', location_reviewed: false });
  });
  it('someone else’s change in between: the teams, their quick check and the chosen severity come back with the rest', async () => {
    const { page, fixture } = await open([rescue('a')]);
    page.setTriage('severity', 'critical');
    ready(page);
    page.latest.set(report({ version: 2 }));
    await page.keepMine();
    await until(
      () => page.selectedResources().length === 1,
      () => fixture.detectChanges(),
    );
    expect(page.quickCheck('a')).toEqual({ source: 'Sample: team lead, by radio', ready: true });
    expect(page.triage().severity).toBe('critical');
    expect(page.severityReported()).toBe(false);
    // The team was confirmed on the older copy, so the tick is asked again.
    expect(page.checkedAll()).toBe(false);
  });
  it('a report opens on the step that waits for this person, not on “Continue”', async () => {
    const s = await loaded(setup('incident')),
      at = (over: Record<string, unknown> = {}) => s.page['turnStep'](report(over));
    expect(at()).toBe('validate');
    expect(at({ phase: 'validated' })).toBe('dispatch');
    expect(at({ phase: 'responding' })).toBe('response');
    // Who may approve is known only once the closure is read; a closed report has nothing to do.
    expect(at({ phase: 'closure_review' })).toBeNull();
    expect(at({ phase: 'closed' })).toBeNull();
    // What was typed on the report before the page had to clear itself comes back there.
    TestBed.inject(TypedKeep).put('staff', 'command:incident:case-1', []);
    expect(at()).toBeNull();
    TestBed.inject(TypedKeep).drop();
    // "View" on step 1 and "View" at its files ask for the report itself.
    const snapshot = TestBed.inject(ActivatedRoute).snapshot as unknown as { queryParamMap: unknown };
    for (const asked of [{ view: 'report' }, { files: '1' }]) {
      snapshot.queryParamMap = convertToParamMap(asked);
      expect(at()).toBeNull();
    }
    snapshot.queryParamMap = convertToParamMap({});
    s.current.set(person(['View']));
    expect(at()).toBeNull();
  });
});
