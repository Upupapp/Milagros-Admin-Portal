import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { Clock } from '../../core/clock';
import { ServerClock } from '../../core/server-clock';
import { Disaster, DisasterItem, DisasterSitrep, DisastersApi, DisasterEnds, PinnedDisasters } from '../../core/disasters-api';
import { Disasters, day, disasterViews, endRefusal } from './disasters';
import { ExecutiveApi } from '../../core/executive-api';
import { IncidentRegisterApi, RegisterItem } from '../../core/incident-register-api';
import { SakunaAnalyticsApi } from '../../core/sakuna-analytics-api';
import { ReliefApi, ReliefCycle } from '../../core/relief-api';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefListsApi } from '../../core/relief-lists-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';

// Sakuna step 2 (Kim, 19 Nov 2026): the Disasters dashboard and one disaster's Overview. Sample data only.
const person = (items: Record<string, string[]>, extra: Partial<Person> = {}): Person => ({
  id: 'staff-person',
  name: 'Sample MDRRMO staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: Object.keys(items).map((s) =>
        s
          .toLowerCase()
          .replace(/&/g, 'and')
          .replace(/[^a-z0-9]+/g, '-'),
      ),
      items,
    },
  },
  ...extra,
});
const disaster = (over: Partial<Disaster> = {}): Disaster => ({
  id: 'd1',
  version: 1,
  client_uuid: 'c1',
  name: 'Sample typhoon',
  started_on: '2026-09-24',
  ended_on: null,
  source: 'Sample bulletin',
  hazard: 'typhoon',
  level: 'signal_3',
  state: 'active',
  created_at: '2026-09-24T00:00:00Z',
  updated_at: '2026-09-24T00:00:00Z',
  ...over,
});
const due = (ms: number) => new Date(Date.now() + ms).toISOString();
/** DR-1: Kind has no default, so each start picks one. */
const pickKind = (root: HTMLElement, v: string) => {
  const k = root.querySelector<HTMLSelectElement>('#dz-hazard')!;
  k.value = v;
  k.dispatchEvent(new Event('change'));
};
const sitrep = (over: Partial<DisasterSitrep> = {}): DisasterSitrep => ({
  tier: 'highest',
  every_hours: 1,
  count: 2,
  last_at: '2026-09-24T03:00:00Z',
  next_due_at: due(35 * 60_000),
  overdue: false,
  reports: [
    { id: 'r2', number: 2, created_at: '2026-09-24T03:00:00Z', kind: 'sitrep' },
    { id: 'r1', number: 1, created_at: '2026-09-24T02:00:00Z', kind: 'report' },
  ],
  ...over,
});
const item = (d: Disaster, families: number | null = 120, sr: DisasterSitrep | null = sitrep()): DisasterItem => ({
  disaster: d,
  sitrep: sr,
  figures: {
    incidents: {
      total: 3,
      open: 2,
      by_barangay: [
        { barangay: 'Bangad', total: 2, open: 2 },
        { barangay: 'Bara', total: 1, open: 0 },
      ],
    },
    damage: {
      assessments: 4,
      validated: 2,
      families,
      people: 410,
      houses_total: 5,
      houses_partial: 9,
      by_barangay: [
        { barangay: 'Jamorawon', families: 80, people: 300 },
        { barangay: 'Bangad', families: 40, people: 110 },
      ],
    },
    relief: null,
  },
});

/** A linked incident report as the register lists it (synthetic). */
const linkedRow = (id: string, phase: string, over: Partial<RegisterItem> = {}): RegisterItem => ({
  kind: 'command',
  id,
  ref: 'IR-2026-' + String(parseInt(id, 36)).padStart(4, '0'),
  title: 'Synthetic report ' + id,
  type: 'flood',
  barangay_id: 'b1',
  barangay: 'Bangad',
  location: { description: 'Sample place (test only)', lat: 0.01, lng: 0.02, mode: 'manual' },
  reported_urgency: null,
  reviewed_severity: null,
  phase,
  legacy_status: null,
  resolution: null,
  source: { channel: 'resident_app', staff_channel: null },
  reporter_name: null,
  evidence_count: 0,
  event_id: 'd1',
  received_at: '2026-09-24T03:00:00Z',
  adopted_at: null,
  updated_at: '2026-09-24T03:00:00Z',
  version: 1,
  open: null,
  ...over,
});
const LINKED = [
  linkedRow('c1', 'received', { type: 'sos' }),
  linkedRow('c2', 'responding'),
  linkedRow('c3', 'closed', { location: { description: 'x', lat: 0.02, lng: 0.01, mode: 'manual' } }),
  linkedRow('c4', 'received', { location: null }),
];
const ADVISORIES = {
  contract: 'sakuna-analytics-advisories-v1',
  range: { from: '2026-09-01', to: '2026-09-30' },
  managed: { status: 'available', reasons: [], complete: true, checked_at: '', data: { in_effect_now: 2 } },
  legacy: { status: 'denied', reasons: ['NO_ACCESS'], complete: false, checked_at: '', data: null },
  not_available: [],
  in_effect_items: [
    {
      id: 'a1',
      title: 'Sample flood advisory',
      level: 'danger',
      area_label: 'Bangad',
      published_at: '2026-09-25T00:00:00Z',
      event_id: null,
    },
    {
      id: 'a2',
      title: 'Sample heat advisory',
      level: 'info',
      area_label: 'Whole municipality',
      published_at: '2026-09-25T00:00:00Z',
      event_id: null,
    },
  ],
};

async function setup(
  opts: {
    who?: Person;
    url?: string;
    list?: DisasterItem[];
    one?: DisasterItem;
    linked?: RegisterItem[];
    advisories?: object;
    centres?: object;
    relief?: ReliefCycle[];
    /** What cannot be read when the page opens. */
    down?: ('list' | 'schedule')[];
  } = {},
) {
  const who = opts.who ?? person({ 'Reports & executive': ['View', 'Manage disasters'], 'Evacuee monitoring': ['View'] });
  const api = {
    list: vi.fn().mockResolvedValue({ items: opts.list ?? [] }),
    get: vi.fn().mockResolvedValue(opts.one ?? item(disaster())),
    create: vi.fn().mockResolvedValue(disaster({ id: 'new-one' })),
    createSitrep: vi.fn().mockResolvedValue({ id: 'new-sitrep' }),
    schedule: vi.fn().mockResolvedValue({
      highest_hours: 1,
      middle_hours: 6,
      monitoring_hours: 12,
      version: 0,
      levels: { highest: ['signal_3', 'signal_4', 'signal_5'], middle: ['signal_1', 'signal_2'], monitoring: ['none'] },
    }),
    setSchedule: vi.fn().mockImplementation(async (b: { highest_hours: number; middle_hours: number; monitoring_hours: number }) => ({
      ...b,
      version: 1,
      levels: { highest: [], middle: [], monitoring: [] },
    })),
    update: vi
      .fn()
      .mockImplementation(async (_id: string, b: { level?: string; state?: string }) =>
        disaster({ version: 2, ...(b as Partial<Disaster>), ended_on: b.state === 'completed' ? '2026-09-25' : null }),
      ),
  };
  for (const d of opts.down ?? []) api[d].mockRejectedValueOnce(new ApiError(503, 'SERVICE_UNAVAILABLE', 'x'));
  const pinned = { items: signal<Disaster[]>([]), set: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined) };
  const register = {
    list: vi.fn().mockResolvedValue({ items: opts.linked ?? LINKED, next_cursor: null, sources: {} }),
  };
  const analytics = {
    advisories: vi.fn().mockResolvedValue(opts.advisories ?? ADVISORIES),
    centres: vi
      .fn()
      .mockResolvedValue(opts.centres ?? { managed: { status: 'denied', reasons: [], complete: false, checked_at: '', data: null } }),
  };
  const relief = { cycles: vi.fn().mockResolvedValue({ items: opts.relief ?? [], next_cursor: null }) };
  const intake = { queue: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) };
  /** The reports saved in Reports, for the final reports of a completed disaster. */
  const reports = {
    context: vi.fn().mockResolvedValue({ offices: [{ id: 'o1', name: 'Sample office' }], barangays: [{ id: 'b1', name: 'Bangad' }] }),
    list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'sakuna/disasters', component: Disasters },
        { path: 'sakuna/disasters/:id', component: Disasters },
      ]),
      {
        provide: AccessService,
        useValue: {
          current: signal(who),
          signedIn: signal({ id: who.id }),
          viewingAs: signal(null),
          scopeFilter: signal(null),
          mode: 'api',
        },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: DisastersApi, useValue: api },
      { provide: PinnedDisasters, useValue: pinned },
      { provide: IncidentRegisterApi, useValue: register },
      { provide: SakunaAnalyticsApi, useValue: analytics },
      { provide: ReliefApi, useValue: relief },
      { provide: ReliefIntakeApi, useValue: intake },
      {
        provide: ReliefListsApi,
        useValue: { served: vi.fn().mockResolvedValue([]), lists: vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x')) },
      },
      { provide: ExecutiveApi, useValue: reports },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(opts.url ?? '/sakuna/disasters', Disasters);
  await new Promise((r) => setTimeout(r));
  const el = () => {
    harness.fixture.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  };
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  /** Another tab of the same disaster (`?tab=`), as its link opens it. */
  const go = async (url: string) => {
    await harness.navigateByUrl(url);
    await new Promise((r) => setTimeout(r));
  };
  return { harness, page, api, pinned, el, text, go, register, analytics, relief, intake, reports };
}

describe('Sakuna step 2: Disasters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('formats dates the way staff read them', () => {
    expect(day('2026-09-24')).toBe('24 Sep 2026');
    expect(day(null)).toBe('');
  });

  it('shows active and monitoring disasters as cards and completed ones in a table, and pins the open ones', async () => {
    const list = [
      item(disaster()),
      item(disaster({ id: 'd2', name: 'Sample flood', hazard: 'flood', level: 'none', state: 'monitoring' }), null),
      item(disaster({ id: 'd3', name: 'Old typhoon', state: 'completed', started_on: '2026-08-01', ended_on: '2026-08-04' })),
    ];
    const { text, el, pinned } = await setup({ list });
    const t = text();
    expect(t).toContain('Active and monitored disasters.');
    // Designer (9 Dec 2026): open disasters are rows of a table, active first.
    expect(Array.from(el().querySelectorAll('.drow .dname')).map((h) => h.textContent!.trim())).toEqual(['Sample typhoon', 'Sample flood']);
    expect(t).toContain('Signal no. 3');
    expect(t).toContain('Monitoring');
    expect(t).toContain('2 of 4');
    expect(t).toContain('Completed disasters');
    expect(t).toContain('1 Aug 2026 to 4 Aug 2026');
    expect(pinned.set).toHaveBeenCalledWith(list.map((i) => i.disaster));
  });

  it('lets a manager start a disaster with trimmed details and opens it; others see no button', async () => {
    const s = await setup();
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const button = Array.from(s.el().querySelectorAll('button')).find((b) => b.textContent?.includes('Start a disaster record'))!;
    button.click();
    s.el();
    // Owner, 23 Nov 2026: no Source on the start form; State is a labelled group like the other fields.
    expect(s.el().querySelector('#dz-source')).toBeNull();
    expect(s.el().querySelector('#dz-form')!.textContent).not.toContain('Source');
    const states = s.el().querySelector('#dz-form [role=radiogroup]')!;
    expect(states.getAttribute('aria-labelledby')).toBe('dz-state-l');
    expect(Array.from(states.querySelectorAll('label')).map((l) => l.textContent!.trim())).toEqual(['Active', 'Monitoring']);
    const type = (id: string, v: string) => {
      const i = s.el().querySelector<HTMLInputElement>('#' + id)!;
      i.value = v;
      i.dispatchEvent(new Event('input'));
    };
    type('dz-name', '  Bagyong Sample  ');
    // DR-1: no kind is chosen first; Start says so and sends nothing until one is.
    expect(s.el().querySelector<HTMLSelectElement>('#dz-hazard')!.value).toBe('');
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await until(() => s.text().includes('Choose what kind of disaster it is.'));
    expect(s.api.create).not.toHaveBeenCalled();
    pickKind(s.el(), 'typhoon');
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await vi.waitFor(() => expect(s.api.create).toHaveBeenCalled());
    expect(s.api.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Bagyong Sample', hazard: 'typhoon', level: 'none', state: 'active' }),
    );
    expect(s.api.create.mock.calls[0][0]).not.toHaveProperty('source');
    expect(s.pinned.refresh).toHaveBeenCalledWith(true);
    expect(go).toHaveBeenCalledWith(['/sakuna/disasters', 'new-one']);
    TestBed.resetTestingModule();
    const viewer = await setup({ who: person({ 'Incident reports': ['View'] }) });
    expect(viewer.text()).not.toContain('Start a disaster record');
  });

  it('shows one disaster with its figures, where the damage and incidents are, and changes its level and state', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1' });
    const t = s.text();
    expect(s.api.get).toHaveBeenCalledWith('d1');
    expect(t).toContain('Typhoon · Signal no. 3 · Active · started 24 Sep 2026');
    // Incidents by barangay are a labelled button that shows them, not a stray link.
    expect(t).not.toContain('2 open · 2 in all');
    const brgy = Array.from(s.el().querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Show incidents by barangay')!;
    expect(brgy.getAttribute('aria-expanded')).toBe('false');
    brgy.click();
    expect(s.text()).toContain('2 open · 2 in all');
    expect(brgy.getAttribute('aria-expanded')).toBe('true');
    expect(brgy.textContent!.trim()).toBe('Hide incidents by barangay');
    await s.go('/sakuna/disasters/d1?tab=evacuation');
    expect(s.text()).toContain('People in centers are counted for the whole municipality, not per disaster.');
    await s.go('/sakuna/disasters/d1');
    const select = s.el().querySelector<HTMLSelectElement>('#dz-level-edit')!;
    select.value = 'signal_4';
    select.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r));
    expect(s.api.update).toHaveBeenCalledWith('d1', { expected_version: 1, level: 'signal_4' });
    const complete = Array.from(s.el().querySelectorAll('button')).find((b) => b.textContent?.includes('Mark as completed'))!;
    complete.click();
    s.harness.fixture.detectChanges();
    // Test matrix A: it asks first.
    Array.from(s.el().querySelectorAll('button'))
      .find((b) => b.textContent?.includes('Yes, mark as completed'))!
      .click();
    await new Promise((r) => setTimeout(r));
    expect(s.api.update).toHaveBeenLastCalledWith('d1', { expected_version: 2, state: 'completed' });
    expect(s.text()).toContain('Completed');
  });

  it('FE-40: a new signal level reads the disaster again, so the SitRep line follows it without a reload', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      one: item(disaster({ level: 'signal_2' }), 120, sitrep({ tier: 'middle', every_hours: 6, next_due_at: due(6 * 3_600_000) })),
    });
    await s.go('/sakuna/disasters/d1?tab=sitreps');
    expect(s.text()).toContain('Due every 6 hours · Signal no. 2');
    await s.go('/sakuna/disasters/d1');
    s.api.get.mockResolvedValue(
      item(disaster({ version: 2, level: 'signal_3' }), 120, sitrep({ every_hours: 1, next_due_at: due(3_600_000) })),
    );
    const select = s.el().querySelector<HTMLSelectElement>('#dz-level-edit')!;
    select.value = 'signal_3';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(s.api.get).toHaveBeenCalledTimes(2));
    await s.go('/sakuna/disasters/d1?tab=sitreps');
    await vi.waitFor(() => expect(s.text()).toContain('Due every 1 hour · Signal no. 3'));
    expect(s.text()).not.toContain('Every 6 hours');
  });

  it('opens the Incidents tab on the reports linked to this disaster (Sakuna step 6)', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1', who: person({ 'Reports & executive': ['View'], 'Incident reports': ['View'] }) });
    const tab = Array.from(s.el().querySelectorAll<HTMLAnchorElement>('.btabs a')).find((a) => a.textContent?.includes('Incidents'))!;
    expect(tab.getAttribute('href')).toBe('/sakuna/incident-reports?event=d1');
    expect(tab.textContent).toContain('3');
    // Without a disaster id the tab is the plain list.
    expect(disasterViews('', () => true).find((t) => t.label === 'Incidents')).toEqual({
      label: 'Incidents',
      link: '/sakuna/incident-reports',
      count: null,
    });
  });

  it('shows the Evacuee lists tab after Affected people to those who open Evacuee monitoring, Damage & needs or Reports & executive', () => {
    const labels = (opens: string[], municipal = true) =>
      disasterViews('d1', (s) => opens.includes(s), null, undefined, municipal).map((t) => t.label);
    expect(labels(['damage-and-needs', 'evacuee-monitoring']).slice(0, 5)).toEqual([
      'Response',
      'Affected people',
      'Evacuation',
      'Evacuee lists',
      'Center teams',
    ]);
    for (const sub of ['evacuee-monitoring', 'reports-and-executive']) expect(labels([sub])).toContain('Evacuee lists');
    expect(labels(['incident-reports'])).not.toContain('Evacuee lists');
    // Test matrix A5: past lists are for the whole municipality, and Evacuation only for those who see center figures.
    expect(labels(['damage-and-needs'], false)).not.toContain('Evacuee lists');
    expect(labels(['damage-and-needs', 'reports-and-executive'])).not.toContain('Evacuation');
    for (const sub of ['evacuation-centres', 'centre-profiles', 'centre-readiness', 'evacuee-monitoring'])
      expect(labels([sub])).toContain('Evacuation');
    expect(disasterViews('d1', () => true).find((t) => t.label === 'Evacuee lists')).toEqual({
      label: 'Evacuee lists',
      link: '/sakuna/disasters/d1/evacuee-lists',
      value: 'evacuee-lists',
    });
  });

  it("Connected modules (23 Dec 2026): the Evacuation tab shows today's center figures, fullest first", async () => {
    const managed = {
      status: 'available',
      reasons: [],
      complete: true,
      checked_at: '',
      data: {
        assigned_centres: 2,
        evaluated_centres: 2,
        reported_open_centres: 2,
        current_approved_centres: 2,
        unknown_centres: 0,
        present_people: 30,
        present_families: 8,
        reserved_people: 0,
        approved_capacity_people: 80,
        capacity_residual_people: 50,
        by_centre: [
          { centre_id: 'a', name: 'Sample Center A', present: 5, reserved: 0, capacity: 40, residual: 35 },
          { centre_id: 'b', name: 'Sample Center B', present: 25, reserved: 0, capacity: 40, residual: 15 },
        ],
        excluded: [],
      },
    };
    const s = await setup({ url: '/sakuna/disasters/d1?tab=evacuation', centres: { managed } });
    await vi.waitFor(() => expect(s.text()).toContain('People inside'));
    expect(
      Array.from(s.el().querySelectorAll('.evnums div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent!.trim(),
      ),
    ).toEqual(['People inside 30', 'Families 8', 'Open centers 2', 'Places left 50']);
    expect(
      Array.from(s.el().querySelectorAll('[aria-label="Fullest centers"] li')).map(
        (l) => l.querySelector('.bn')!.textContent + '|' + l.querySelector('.bv')!.textContent!.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual(['Sample Center B|25 of 40', 'Sample Center A|5 of 40']);
    TestBed.resetTestingModule();
    // Without access to the counts, it says so in words, never 0.
    const none = await setup({ url: '/sakuna/disasters/d1?tab=evacuation' });
    await vi.waitFor(() => expect(none.text()).toContain('Today’s counts aren’t in your access.'));
  });

  it('Edge matrix O1 (25 Dec 2026): the list’s search and state chip are in its address, for Back and a reload', async () => {
    const list = [
      item(disaster()),
      item(disaster({ id: 'd2', name: 'Sample flood', hazard: 'flood', level: 'none', state: 'monitoring' }), null),
      item(disaster({ id: 'd3', name: 'Sample quake', state: 'monitoring' }), null),
    ];
    const s = await setup({ list, url: '/sakuna/disasters?state=monitoring&q=flood' });
    const router = TestBed.inject(Router),
      box = () => s.el().querySelector<HTMLInputElement>('input[placeholder="Find a disaster by name"]')!,
      on = () => Array.from(s.el().querySelectorAll('button[aria-pressed="true"]')).map((b) => b.textContent!.trim().split(/\s/)[0]);
    await until(() => s.text().includes('Sample flood'));
    expect(box().value).toBe('flood');
    expect(on()).toEqual(['Monitoring']);
    expect(s.text()).not.toContain('Sample quake');
    box().value = 'quake';
    box().dispatchEvent(new Event('input'));
    await until(() => s.text().includes('Sample quake') && router.url === '/sakuna/disasters?state=monitoring&q=quake');
    // The menu's own link starts over.
    await s.go('/sakuna/disasters');
    await until(() => box().value === '' && on().join() === 'All');
    expect(router.url).toBe('/sakuna/disasters');
  });

  it('Edge matrix M5 and M8 (25 Dec 2026): staff limited to Tawad read whose centers and advisories they see, never the town’s', async () => {
    const managed = {
      status: 'available',
      reasons: [],
      complete: true,
      checked_at: '',
      data: { reported_open_centres: 1, present_people: 5, present_families: 2, capacity_residual_people: 35, by_centre: [] },
    };
    const tawad = person(
      { 'Reports & executive': ['View'], 'Evacuation centres': ['View'], 'Advisories & alerts': ['View'] },
      { scope: ['Tawad'] },
    );
    const s = await setup({
      url: '/sakuna/disasters/d1?tab=evacuation',
      who: tawad,
      centres: { managed },
      advisories: { ...ADVISORIES, managed: { ...ADVISORIES.managed, data: { in_effect_now: 0 } }, in_effect_items: [] },
    });
    await until(() => s.text().includes('People inside'));
    expect(s.text()).toContain('Only the centers in Barangay Tawad are counted, not the whole municipality, and not per disaster.');
    expect(s.text()).not.toContain('counted for the whole municipality');
    await s.go('/sakuna/disasters/d1');
    await until(() => s.text().includes('No advisory that goes only to Barangay Tawad is in effect.'));
    expect(s.text()).toContain(
      'One for the whole municipality may be: read it on Advisories & alerts, under “For the whole municipality”.',
    );
    expect(s.text()).not.toContain('No advisories are in effect now.');
    // The printed page says the same.
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    Array.from(s.el().querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Print situation now')!
      .click();
    await until(() => print.mock.calls.length > 0);
    const sheet = document.querySelector('body > .print-sheet')!.textContent!;
    expect(sheet).toContain('Only the centers in Barangay Tawad, not the whole municipality, and not only for this disaster.');
    expect(sheet).toContain('No advisory that goes only to Barangay Tawad is in effect.');
    TestBed.resetTestingModule();
    // With some listed, the page still says what the list leaves out.
    const some = await setup({ url: '/sakuna/disasters/d1', who: tawad });
    await until(() => some.text().includes('Sample flood advisory'));
    expect(some.text()).toContain('You see only the advisories that go to Barangay Tawad and nowhere else.');
  });

  it('shows the evacuees on record from imported lists on the Overview, linked to the lists, only when there are some', async () => {
    const one = item(disaster());
    one.figures.evacuees_recorded = { families: 12, people: 1234 };
    const s = await setup({ url: '/sakuna/disasters/d1?tab=evacuation', one });
    expect(s.text()).toContain('Evacuees on record');
    expect(s.el().querySelector('.recorded')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      '12 families · 1,234 people on imported evacuee lists',
    );
    expect(Array.from(s.el().querySelectorAll('.bfig')).map((f) => f.textContent!.replace(/\s+/g, ' ').trim())).toContain(
      'families on imported evacuee lists12',
    );
    expect(Array.from(s.el().querySelectorAll<HTMLAnchorElement>('.recorded a'))[0].getAttribute('href')).toBe(
      '/sakuna/disasters/d1/evacuee-lists',
    );
    TestBed.resetTestingModule();
    const none = item(disaster());
    none.figures.evacuees_recorded = { families: 0, people: 0 };
    expect((await setup({ url: '/sakuna/disasters/d1?tab=evacuation', one: none })).text()).not.toContain('Evacuees on record');
    TestBed.resetTestingModule();
    const hidden = item(disaster());
    hidden.figures.evacuees_recorded = null;
    expect((await setup({ url: '/sakuna/disasters/d1?tab=evacuation', one: hidden })).text()).not.toContain('Evacuees on record');
  });

  it('the directory link only for someone who can open Center profiles (live run H2.ADM.2, 25 Dec 2026)', async () => {
    const links = (s: { el: () => HTMLElement }) =>
      Array.from(s.el().querySelectorAll('a')).filter((a) => a.textContent!.includes('See today’s counts'));
    // The Admin role: Evacuation centres, not Center profiles; that page would refuse them.
    const admin = await setup({
      url: '/sakuna/disasters/d1?tab=evacuation',
      who: person({ 'Incident reports': ['View'], 'Evacuation centres': ['View'] }),
    });
    await vi.waitFor(() => expect(admin.text()).toContain('Today’s counts aren’t in your access.'));
    expect(links(admin)).toEqual([]);
    TestBed.resetTestingModule();
    const desk = await setup({
      url: '/sakuna/disasters/d1?tab=evacuation',
      who: person({ 'Incident reports': ['View'], 'Centre profiles': ['View'] }),
    });
    await vi.waitFor(() => expect(links(desk).length).toBe(1));
    expect(links(desk)[0].getAttribute('href')).toBe('/sakuna/evacuation-centres');
  });

  it('a figure outside the person’s access says so, never "Not counted yet" (live run H2.ADM.3, 25 Dec 2026)', async () => {
    const one = item(disaster(), null);
    one.figures.damage = null;
    const s = await setup({ url: '/sakuna/disasters/d1', one, who: person({ 'Incident reports': ['View'] }) });
    const figs = (x: typeof s) => Array.from(x.el().querySelectorAll('.bfig')).map((f) => f.textContent!.replace(/\s+/g, ' ').trim());
    await until(() => figs(s).length > 0);
    expect(figs(s)).toContain('families affectedNot in your access');
    expect(figs(s)).toContain('damage reports validatedNot in your access');
    expect(figs(s).join(' ')).not.toContain('Not counted yet');
    TestBed.resetTestingModule();
    // In the person's access, but nobody has reported it: still "Not counted yet".
    const none = await setup({ url: '/sakuna/disasters/d1', one: item(disaster(), null) });
    await until(() => figs(none).length > 0);
    expect(figs(none)).toContain('families affectedNot counted yet');
    TestBed.resetTestingModule();
    const list = await setup({ list: [one], who: person({ 'Incident reports': ['View'] }) });
    await until(() => !!list.el().querySelector('.drow'));
    expect(list.el().querySelector('[data-label="Damage reports"]')!.textContent!.trim()).toBe('Not in your access');
    expect(list.el().querySelector('[data-label="Affected"]')!.textContent!.trim()).toBe('Not in your access');
  });

  it('linked reports the server refuses read as access, with no Try again (live run H2.TGT.2, 25 Dec 2026)', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1', who: person({ 'Incident reports': ['View'] }) });
    s.register.list.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'No access'));
    await s.page.loadIncidents();
    await until(() => !s.el().querySelector('[aria-labelledby="dz-map-h"]'));
    // Said once, in the incidents card, with whom to ask: no empty map and no empty pipeline beside it (28 Dec 2026).
    const card = s.el().querySelector('[aria-labelledby="dz-inc-h"]')!;
    expect(card.textContent).toContain('Incident figures need Incident reports access. Ask the Super Admin for it.');
    expect(card.textContent).not.toContain('Try again');
    expect(s.el().querySelector('[aria-labelledby="dz-pipe-h"]')).toBeNull();
    expect(s.text().split('Incident figures need').length).toBe(2);
  });

  it('says what is missing when the person cannot see damage or incidents', async () => {
    const one = item(disaster());
    one.figures.damage = null;
    one.figures.incidents = null;
    const s = await setup({ url: '/sakuna/disasters/d1', one, who: person({ 'Reports & executive': ['View'] }) });
    expect(s.text()).toContain('Incident figures need Incident reports access.');
    expect(s.el().querySelector('#dz-level-edit')).toBeNull();
    // Without the list in access nothing is read, and no card links to it.
    expect(s.register.list).not.toHaveBeenCalled();
    // 29 Dec 2026: figures this person may not see are left out; four cards that only said so told nobody anything.
    expect(s.el().querySelector('.cards4')).toBeNull();
    // Without Damage & needs there is no Affected people tab, and the old ?tab=affected opens Response.
    expect(Array.from(s.el().querySelectorAll('.btabs a')).map((a) => a.textContent!.trim())).not.toContain('Affected people');
    await s.go('/sakuna/disasters/d1?tab=affected');
    expect(s.text()).toContain('Incidents linked to this disaster');
  });

  it('says when the next SitRep of each open disaster is due, and when it is overdue', async () => {
    const list = [
      item(disaster()),
      item(
        disaster({ id: 'd2', name: 'Sample flood', state: 'monitoring', level: 'none' }),
        30,
        sitrep({ tier: 'monitoring', every_hours: 12, next_due_at: due(-20 * 60_000), overdue: true }),
      ),
    ];
    const { el } = await setup({ list });
    // Designer (9 Dec 2026): the SitRep column shows when, with the time and how often under it.
    const cell = (i: number) => el().querySelectorAll('.drow')[i].querySelector('td[data-label="SitRep"]')!;
    const words = (e: Element | null) => e!.textContent!.replace(/\s+/g, ' ').trim();
    expect(words(cell(0).querySelector('.due'))).toMatch(/^Due in 3[45] min$/);
    expect(words(cell(0).querySelector('.dmeta'))).toMatch(/^at .+ · every 1 hour$/);
    expect(words(cell(1).querySelector('.due'))).toMatch(/^Overdue, due 2[01] min ago$/);
    expect(words(cell(1).querySelector('.dmeta'))).toBe('every 12 hours');
    expect(el().querySelectorAll('.drow .due.late').length).toBe(1);
  });

  it('lets the MDRRMO head or Super Admin change the SitRep schedule; others read it', async () => {
    const s = await setup({ list: [item(disaster())] });
    const hours = s.el().querySelector<HTMLInputElement>('#dz-h-highest')!;
    expect(hours.value).toBe('1');
    expect(hours.disabled).toBe(false);
    hours.value = '2';
    hours.dispatchEvent(new Event('input'));
    s.el().querySelector<HTMLFormElement>('form.sched')!.dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r));
    expect(s.api.setSchedule).toHaveBeenCalledWith({ expected_version: 0, highest_hours: 2, middle_hours: 6, monitoring_hours: 12 });
    TestBed.resetTestingModule();
    const reader = await setup({ who: person({ 'Reports & executive': ['View'] }), list: [item(disaster())] });
    expect(reader.el().querySelector<HTMLInputElement>('#dz-h-highest')!.disabled).toBe(true);
    expect(reader.text()).toContain('The MDRRMO head and the Super Admin set these.');
    expect(reader.text()).not.toContain('Save schedule');
  });

  it('30 Dec 2026: what could not be read is said: no "0 active disasters", and the SitRep schedule keeps its place', async () => {
    const again = (s: Awaited<ReturnType<typeof setup>>) =>
      Array.from(s.el().querySelectorAll('button')).filter((b) => b.textContent!.includes('Try again'));
    // The whole list: no count, and one button for one problem.
    const none = await setup({ list: [item(disaster())], down: ['list', 'schedule'] });
    expect(none.text()).not.toMatch(/active disasters\s*0(?!\d)/);
    expect(none.text()).toMatch(/active disasters\s*Not counted yet/);
    expect(none.text()).not.toContain('SitRep schedule');
    expect(again(none)).toHaveLength(1);
    again(none)[0].click();
    await until(() => /active disaster\s*1(?!\d)/.test(none.text()));
    expect(none.el().querySelector<HTMLInputElement>('#dz-h-highest')!.value).toBe('1');
    TestBed.resetTestingModule();
    // Only the schedule: its card says so, and is read again by itself.
    const s = await setup({ list: [item(disaster())], down: ['schedule'] });
    expect(s.text()).toContain('The hours couldn’t be read just now.');
    expect(s.el().querySelector('form.sched')).toBeNull();
    again(s)[0].click();
    await until(() => !!s.el().querySelector('form.sched'));
    expect(s.text()).not.toContain('couldn’t be read');
    expect(s.api.list).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    // Refused, or a server without it: no card, as before.
    const refused = await setup({ list: [item(disaster())] });
    refused.api.schedule.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x'));
    await refused.page.load();
    expect(refused.text()).not.toContain('couldn’t be read');
  });

  it('Test matrix F5.6 (24 Dec 2026): a wrong number of hours is explained beside its own box', async () => {
    const s = await setup({ list: [item(disaster())] });
    const hours = s.el().querySelector<HTMLInputElement>('#dz-h-highest')!;
    hours.value = '0';
    hours.dispatchEvent(new Event('input'));
    const box = s.el().querySelector('#dz-h-highest')!;
    const why = box.closest('label')!.querySelector('.ferr');
    expect(why?.textContent).toBe('A whole number of hours, from 1 to 48.');
    expect(box.getAttribute('aria-describedby')).toBe('dz-h-err-highest');
    expect(s.el().querySelector('#dz-h-middle')!.closest('label')!.querySelector('.ferr')).toBeNull();
  });

  it('shows the SitReps on a disaster, generates one in a click, and still links the Incidents report', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1?tab=sitreps',
      who: person({ 'Reports & executive': ['View', 'Generate reports', 'Manage disasters'] }),
    });
    expect(s.text()).toContain('Due every 1 hour · Signal no. 3');
    expect(s.text()).toMatch(/SitRep 3 is due in 3[45] min/);
    const links = Array.from(s.el().querySelectorAll('.timeline a'));
    expect(links.map((a) => a.textContent!.trim())).toEqual(['SitRep 2', 'SitRep 1']);
    expect(links[0]!.getAttribute('href')).toBe('/sakuna/disasters/d1/sitreps/r2');
    expect(links[1]!.getAttribute('href')).toBe('/sakuna/reports-and-executive/library?snapshot=r1');
    // E4 (25 Dec 2026): it was called "a fuller report", and nothing said that it takes a SitRep number.
    const builder = Array.from(s.el().querySelectorAll('a')).find((a) => a.textContent?.trim() === 'make an Incidents report')!;
    expect(builder.getAttribute('href')).toBe('/sakuna/reports-and-executive/library?make=situation&event=d1&from=2026-09-24T03:00:00Z');
    expect(s.text()).toContain('it takes the next SitRep number too, and the time to the next one starts again.');
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    Array.from(s.el().querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Generate SitRep')!
      .click();
    await new Promise((r) => setTimeout(r));
    expect(s.api.createSitrep).toHaveBeenCalledWith('d1', { client_uuid: expect.any(String), last_number: 2 });
    expect(go).toHaveBeenCalledWith(['/sakuna/disasters', 'd1', 'sitreps', 'new-sitrep']);
    TestBed.resetTestingModule();
    const none = await setup({
      url: '/sakuna/disasters/d1',
      one: item(disaster(), 120, null),
      who: person({ 'Incident reports': ['View'] }),
    });
    expect(none.text()).not.toContain('SitReps');
  });

  it('board 6: one row of tabs, Response first, no duplicates; the address keeps the tab so links still work', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      who: person({
        'Reports & executive': ['View'],
        'Damage & needs': ['View'],
        'Evacuee monitoring': ['View'],
        'Relief & logistics': ['View'],
        'Incident reports': ['View'],
      }),
    });
    const tabs = () => Array.from(s.el().querySelectorAll<HTMLAnchorElement>('.btabs a'));
    expect(s.el().querySelectorAll('nav').length).toBe(1);
    const labels = tabs().map((a) => a.textContent!.replace(/\s+/g, ' ').trim());
    expect(labels).toEqual([
      'Response',
      'SitReps',
      'Affected people',
      'Evacuation',
      'Evacuee lists',
      'Center teams',
      'Relief',
      'Damage & needs',
      'Incidents3',
      'Reports',
    ]);
    expect(new Set(labels).size).toBe(labels.length);
    expect(tabs()[0].getAttribute('aria-current')).toBe('page');
    expect(
      tabs()
        .map((a) => a.getAttribute('href'))
        .slice(0, 6),
    ).toEqual([
      '/sakuna/disasters/d1',
      '/sakuna/disasters/d1?tab=sitreps',
      '/sakuna/disasters/d1/affected',
      '/sakuna/disasters/d1?tab=evacuation',
      '/sakuna/disasters/d1/evacuee-lists',
      '/sakuna/disasters/d1/teams',
    ]);
    // Evacuation is this page's tab, and still opens Evacuee monitoring (the row's old Evacuation link).
    await s.go('/sakuna/disasters/d1?tab=evacuation');
    expect(tabs()[3].getAttribute('aria-current')).toBe('page');
    expect(
      Array.from(s.el().querySelectorAll('a'))
        .find((a) => a.textContent!.trim() === 'Open Evacuee monitoring')!
        .getAttribute('href'),
    ).toBe('/sakuna/evacuee-monitoring');
    // The old "Affected families" tab (?tab=affected) opens the Affected people page.
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    await s.go('/sakuna/disasters/d1?tab=affected');
    expect(go).toHaveBeenCalledWith(['/sakuna/disasters', 'd1', 'affected'], { replaceUrl: true });
    go.mockRestore();
    await s.go('/sakuna/disasters/d1?tab=sitreps');
    expect(tabs()[1].getAttribute('aria-current')).toBe('page');
    expect(s.text()).toContain('SitRep 2');
    expect(s.text()).not.toContain('Incidents during this disaster');
    // An unknown tab opens Response.
    await s.go('/sakuna/disasters/d1?tab=nothing');
    expect(s.text()).toContain('Incidents during this disaster');
  });

  it('board 6: the Response tab reads only this disaster’s incidents (event_id), maps them, and counts its own cards', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      who: person({
        'Reports & executive': ['View'],
        'Incident reports': ['View'],
        'Command & response': ['View', 'Edit'],
        'Advisories & alerts': ['View', 'Edit advisory'],
      }),
    });
    await vi.waitFor(() => expect(s.text()).toContain('IR-2026-0433'));
    expect(s.register.list).toHaveBeenCalledWith({ event_id: 'd1', from: '2026-09-24', to: expect.any(String) }, null, 100);
    expect(s.analytics.advisories).toHaveBeenCalledWith(expect.objectContaining({ event_id: 'd1' }));
    const cards = Array.from(s.el().querySelectorAll('.cards4 app-kpi-card')).map((c) => c.textContent!.replace(/\s+/g, ' ').trim());
    expect(cards[0]).toContain('Active incidents2');
    expect(cards[1]).toContain('Awaiting validation2');
    expect(cards[2]).toContain('Responding1');
    // Advisories carry no disaster link yet: every advisory in effect is listed, and the page says so.
    expect(cards[3]).toContain('Advisories in effect2All in effect now, not by disaster');
    // 29 Dec 2026: beside each figure stand the places it counts, and they add up to it.
    const places = Array.from(s.el().querySelectorAll('.cards4 app-kpi-card')).map((c) =>
      Array.from(c.querySelectorAll('.kr')).map((r) => r.textContent!.replace(/\s+/g, ' ').trim()),
    );
    expect(places).toEqual([['Bangad2'], ['Bangad2'], ['Bangad1'], expect.any(Array)]);
    expect(places[3].length).toBeGreaterThan(0);
    expect(s.text()).toContain('Sample flood advisory');
    expect(s.text()).toContain('Sample heat advisory');
    expect(s.text()).toContain('Advisories aren’t linked to a disaster yet; these are all the advisories in effect now.');
    // FI-19: Active incidents opens the open ones only, so the list matches the figure.
    expect(s.el().querySelector('.cards4 a')?.getAttribute('href')).toBe('/sakuna/incident-reports?event=d1&status=open');
    // The map: closed incidents only with "Show closed"; the one without a place is counted, not pinned.
    const pins = () => Array.from(s.el().querySelectorAll('app-incident-map .pin')).map((p) => p.getAttribute('aria-label'));
    expect(pins()).toEqual(['IR-2026-0433, SOS, Brgy. Bangad, Received', 'IR-2026-0434, Flooding, Brgy. Bangad, Responding']);
    expect(s.text()).toContain('3 incidents linked to this disaster · 3 have a location');
    const closed = s.el().querySelector<HTMLInputElement>('app-incident-map input[type=checkbox]')!;
    closed.click();
    expect(pins()).toContain('IR-2026-0435, Flooding, Brgy. Bangad, Closed');
    // The pipeline, the linked list with phase pills, Link an incident and See all in Incident reports (this disaster).
    expect(s.text()).toContain('1 SOS');
    expect(
      Array.from(s.el().querySelectorAll('table.q tbody tr')).map((r) =>
        Array.from(r.querySelectorAll('td'))
          .map((d) => d.textContent!.trim())
          .join(' '),
      )[1],
    ).toContain('IR-2026-0434 Flooding Bangad Responding');
    const link = (t: string) => Array.from(s.el().querySelectorAll('a')).find((a) => a.textContent!.trim().startsWith(t));
    // FI-39 (24 Dec 2026): it carries the disaster, so the list can link ticked reports to it.
    expect(link('Link an incident')!.getAttribute('href')).toBe('/sakuna/incident-reports?event=none&link_to=d1');
    expect(link('See all 3 in Incident reports')!.getAttribute('href')).toBe('/sakuna/incident-reports?event=d1');
    expect(link('Publish an advisory')!.getAttribute('href')).toBe(
      '/sakuna/advisories-and-alerts/compose?disaster=Sample%20typhoon&event=d1',
    );
  });

  it('28 Dec 2026: without one place to show there is no empty map, and the pipeline says so', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      linked: [linkedRow('c4', 'received', { location: null }), linkedRow('c5', 'closed', { location: null })],
      who: person({ 'Reports & executive': ['View'], 'Incident reports': ['View'], 'Command & response': ['View'] }),
    });
    await until(() => s.text().includes('IR-2026-0436'));
    expect(s.el().querySelector('app-incident-map')).toBeNull();
    expect(s.text()).toContain('No linked incident has a location, so there is no map.');
    expect(s.el().querySelector('.rgrid')!.classList).toContain('one');
  });

  it('Edge cases L9: a report already found a duplicate is not counted as awaiting validation', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      linked: [LINKED[0], LINKED[1], linkedRow('c4', 'received', { decision: 'duplicate' })],
      who: person({ 'Reports & executive': ['View'], 'Incident reports': ['View'], 'Command & response': ['View'] }),
    });
    await until(() => s.text().includes('IR-2026-0433'));
    const card = Array.from(s.el().querySelectorAll('.cards4 app-kpi-card'))
      .map((c) => c.textContent!.replace(/\s+/g, ' ').trim())
      .find((c) => c.includes('Awaiting validation'))!;
    expect(card).toContain('Awaiting validation1');
    expect(card).toContain('1 reviewed, to be closed');
    // The linked list names what the review found.
    const row = Array.from(s.el().querySelectorAll('table.q tbody tr')).find((r) => r.textContent!.includes('IR-2026-0436'))!;
    expect(row.textContent).toContain('Duplicate');
  });

  it('board 6: once advisories carry their disaster, only this disaster’s are counted and listed', async () => {
    const linked = { ...ADVISORIES, in_effect_items: ADVISORIES.in_effect_items.map((a, i) => ({ ...a, event_id: i ? 'd2' : 'd1' })) };
    const s = await setup({
      url: '/sakuna/disasters/d1',
      advisories: linked,
      who: person({ 'Reports & executive': ['View'], 'Advisories & alerts': ['View'] }),
    });
    await vi.waitFor(() => expect(s.text()).toContain('Advisories for this disaster'));
    expect(s.text()).toContain('Sample flood advisory');
    expect(s.text()).not.toContain('Sample heat advisory');
    expect(s.text()).toContain('Linked to this disaster');
  });

  it('board 6: an older server without advisories in effect says so; without the actions there is no Link or Publish', async () => {
    const { in_effect_items: _i, ...older } = ADVISORIES;
    const s = await setup({
      url: '/sakuna/disasters/d1',
      advisories: older,
      who: person({ 'Reports & executive': ['View'], 'Incident reports': ['View'], 'Advisories & alerts': ['View'] }),
    });
    await vi.waitFor(() => expect(s.text()).toContain('Advisories for a disaster need the latest server.'));
    expect(s.text()).toContain('This needs the latest server');
    expect(s.text()).not.toContain('Link an incident');
    expect(s.text()).not.toContain('Publish an advisory');
  });

  it('shows a disaster’s source only when it has one (owner, 23 Nov 2026: source is optional)', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1' });
    expect(s.text()).toContain('source: Sample bulletin');
    TestBed.resetTestingModule();
    const none = await setup({ url: '/sakuna/disasters/d1', one: item(disaster({ source: null })) });
    expect(none.text()).toContain('started 24 Sep 2026');
    expect(none.text()).not.toContain('source:');
  });

  it('shows the families on imported evacuee lists in the open row and in the completed table, linked to the lists', async () => {
    const open = item(disaster());
    open.figures.evacuees_recorded = { families: 1, people: 4 };
    const past = item(disaster({ id: 'd3', name: 'Old typhoon', state: 'completed', started_on: '2022-08-01', ended_on: '2022-08-04' }));
    past.figures.evacuees_recorded = { families: 35, people: 140 };
    const s = await setup({ list: [open, past] });
    expect(s.el().querySelector('.drow .recorded')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      '1 family · 4 people on imported evacuee lists',
    );
    expect(s.el().querySelector('.drow .recorded a')!.getAttribute('href')).toBe('/sakuna/disasters/d1/evacuee-lists');
    expect(s.text()).toContain('Families on imported evacuee lists');
    const cell = Array.from(s.el().querySelectorAll<HTMLAnchorElement>('table a')).find((a) => a.textContent!.trim() === '35')!;
    expect(cell.getAttribute('href')).toBe('/sakuna/disasters/d3/evacuee-lists');
    TestBed.resetTestingModule();
    // Without access to the lists (null), neither the line nor the column shows.
    const hidden = await setup({ list: [item(disaster()), item(disaster({ id: 'd3', state: 'completed', ended_on: '2026-09-30' }))] });
    expect(hidden.el().querySelector('.drow .recorded')).toBeNull();
    expect(hidden.text()).not.toContain('Families on imported evacuee lists');
  });

  it('opens the start form from the evacuee list import and goes back to that import with the new disaster', async () => {
    const s = await setup({
      url: '/sakuna/disasters?start=1&then=evacuees',
      who: person({ 'Reports & executive': ['View', 'Manage disasters', 'Import records'] }),
    });
    expect(s.el().querySelector('#dz-form')).not.toBeNull();
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const i = s.el().querySelector<HTMLInputElement>('#dz-name')!;
    i.value = 'Bagyong Sample';
    i.dispatchEvent(new Event('input'));
    pickKind(s.el(), 'typhoon');
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await vi.waitFor(() =>
      expect(go).toHaveBeenCalledWith(['/sakuna/imports/new'], { queryParams: { kind: 'evacuees', event: 'new-one' } }),
    );
    TestBed.resetTestingModule();
    // Someone who cannot start one gets the list without the form.
    const reader = await setup({ url: '/sakuna/disasters?start=1', who: person({ 'Reports & executive': ['View'] }) });
    expect(reader.el().querySelector('#dz-form')).toBeNull();
  });

  it('Connected modules (23 Dec 2026): started from Damage & needs, it goes back there with the new disaster chosen', async () => {
    const s = await setup({
      url: '/sakuna/disasters?start=1&then=damage',
      who: person({ 'Damage & needs': ['View', 'Consolidate assessments'] }),
    });
    expect(s.el().querySelector('#dz-form')).not.toBeNull();
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const i = s.el().querySelector<HTMLInputElement>('#dz-name')!;
    i.value = 'Bagyong Sample';
    i.dispatchEvent(new Event('input'));
    pickKind(s.el(), 'typhoon');
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith(['/sakuna/damage-and-needs'], { queryParams: { event: 'new-one' } }));
  });

  it('a disaster that is saved but whose next page can’t be loaded reads as saved, with the way to it (25 Dec 2026)', async () => {
    const s = await setup({
      url: '/sakuna/disasters?start=1&then=damage',
      who: person({ 'Damage & needs': ['View', 'Consolidate assessments'] }),
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
    const read = s.api.list.mock.calls.length;
    const i = s.el().querySelector<HTMLInputElement>('#dz-name')!;
    i.value = 'Bagyong Sample';
    i.dispatchEvent(new Event('input'));
    pickKind(s.el(), 'typhoon');
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await until(() => s.text().includes('the next page didn’t open'));
    expect(s.text()).toContain(
      'The disaster record for Sample typhoon is saved, but the next page didn’t open. Don’t start it again. Open Sample typhoon to go on.',
    );
    const open = Array.from(s.el().querySelectorAll('.did-note a')).find((a) => a.textContent!.trim() === 'Open Sample typhoon')!;
    expect(open.getAttribute('href')).toBe('/sakuna/disasters/new-one');
    // The form is gone, and the list is read again so the new disaster is on it.
    expect(s.el().querySelector('#dz-form')).toBeNull();
    await until(() => s.api.list.mock.calls.length > read);
    expect(s.api.create).toHaveBeenCalledTimes(1);
  });

  it('Test matrix A (23 Dec 2026): Start with a blank name or a future day names the field in red; Cancel goes back to Damage & needs', async () => {
    const s = await setup({
      url: '/sakuna/disasters?start=1&then=damage',
      who: person({ 'Damage & needs': ['View', 'Consolidate assessments'] }),
    });
    const name = () => s.el().querySelector<HTMLInputElement>('#dz-name')!;
    const day = () => s.el().querySelector<HTMLInputElement>('#dz-start')!;
    const submit = s.el().querySelector<HTMLButtonElement>('#dz-form button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await s.harness.fixture.whenStable();
    s.harness.fixture.detectChanges();
    expect(s.api.create).not.toHaveBeenCalled();
    expect(name().getAttribute('aria-invalid')).toBe('true');
    expect(s.text()).toContain('Enter the disaster’s name.');
    expect(s.text()).toContain('Choose what kind of disaster it is.');
    expect(s.el().querySelector('#dz-hazard')!.getAttribute('aria-invalid')).toBe('true');
    name().value = 'Bagyong Sample';
    name().dispatchEvent(new Event('input'));
    day().value = '2999-01-01';
    day().dispatchEvent(new Event('input'));
    s.harness.fixture.detectChanges();
    expect(name().getAttribute('aria-invalid')).toBeNull();
    expect(s.text()).toContain('The start day can’t be after today.');
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    Array.from(s.el().querySelectorAll<HTMLButtonElement>('#dz-form button'))
      .find((b) => b.textContent!.trim() === 'Cancel')!
      .click();
    expect(go).toHaveBeenCalledWith(['/sakuna/damage-and-needs']);
  });

  it('Test matrix A (23 Dec 2026): Mark as completed asks first; the kind can be corrected', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1' });
    const button = (t: string) => Array.from(s.el().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === t);
    button('Mark as completed')!.click();
    s.harness.fixture.detectChanges();
    expect(s.api.update).not.toHaveBeenCalled();
    expect(s.text()).toContain('as completed? It leaves the open disasters');
    button('Keep it open')!.click();
    s.harness.fixture.detectChanges();
    expect(button('Yes, mark as completed')).toBeUndefined();
    const kind = s.el().querySelector<HTMLSelectElement>('#dz-hazard-edit')!;
    kind.value = 'flood';
    kind.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(s.api.update).toHaveBeenCalledWith('d1', expect.objectContaining({ hazard: 'flood' })));
    await vi.waitFor(() => {
      s.harness.fixture.detectChanges();
      expect(button('Mark as completed')!.disabled).toBe(false);
    });
    button('Mark as completed')!.click();
    s.harness.fixture.detectChanges();
    button('Yes, mark as completed')!.click();
    await vi.waitFor(() => expect(s.api.update).toHaveBeenCalledWith('d1', expect.objectContaining({ state: 'completed' })));
    // Desk check L2 (25 Dec 2026): a completed disaster keeps its kind and signal level until it is marked active again.
    await vi.waitFor(() => expect(s.text()).toContain('Mark it as active to change them.'));
    expect(s.el().querySelector('#dz-hazard-edit')).toBeNull();
    expect(s.el().querySelector('#dz-level-edit')).toBeNull();
  });

  it('S1 (25 Dec 2026): Mark as completed moves focus to the question, and Keep it open gives it back to the button', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1' });
    const button = (t: string) => Array.from(s.el().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === t);
    button('Mark as completed')!.click();
    await until(
      () => document.activeElement?.id === 'dz-done-q',
      () => s.harness.fixture.detectChanges(),
    );
    button('Keep it open')!.click();
    await until(
      () => document.activeElement?.textContent?.trim() === 'Mark as completed',
      () => s.harness.fixture.detectChanges(),
    );
  });

  it('leaving asks first when the end date or a disaster being started was filled in, and not when nothing was (25 Dec 2026)', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const s = await setup({ url: '/sakuna/disasters/d1' });
    const button = (t: string) =>
      Array.from(s.el().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === t)!;
    const type = (id: string, value: string) => {
      const box = s.el().querySelector<HTMLInputElement>('#' + id)!;
      box.value = value;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      s.harness.fixture.detectChanges();
    };
    button('Mark as completed').click();
    await until(() => !!s.el().querySelector('#dz-ended'));
    // The day the page filled in is nobody's work.
    expect(s.page.typed.leave()).toBe(true);
    type('dz-ended', '2026-09-26');
    expect(s.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith(
      'This disaster isn’t marked as completed yet. Leave this page and discard the end date you chose?',
    );
    button('Keep it open').click();
    s.harness.fixture.detectChanges();
    expect(s.page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
    TestBed.resetTestingModule();
    const list = await setup({ url: '/sakuna/disasters?start=1' });
    expect(list.page.typed.leave()).toBe(true);
    const name = list.el().querySelector<HTMLInputElement>('#dz-name')!;
    name.value = 'Sample typhoon';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    list.harness.fixture.detectChanges();
    expect(list.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith('This disaster isn’t started yet. Leave this page and discard what you entered?');
    Array.from(list.el().querySelectorAll<HTMLButtonElement>('#dz-form button'))
      .find((b) => b.textContent!.trim() === 'Cancel')!
      .click();
    list.harness.fixture.detectChanges();
    expect(list.page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  describe('28 Dec 2026: the start form and the SitRep schedule on one page', () => {
    type Page = Awaited<ReturnType<typeof setup>>;
    const type = (s: Page, id: string, value: string) => {
      const box = s.el().querySelector<HTMLInputElement>('#' + id)!;
      box.value = value;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      s.harness.fixture.detectChanges();
    };
    const press = (s: Page, t: string) => {
      Array.from(s.el().querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent!.trim() === t)!
        .click();
      s.harness.fixture.detectChanges();
    };
    const HOURS = 'The SitRep schedule isn’t saved yet. Leave this page and discard the hours you typed?';

    it('a double-click on Start a disaster record leaves the form open, with what was typed; Cancel closes it', async () => {
      const s = await setup();
      press(s, 'Start a disaster record');
      press(s, 'Start a disaster record');
      expect(s.el().querySelector('#dz-form')).not.toBeNull();
      type(s, 'dz-name', 'Sample typhoon');
      press(s, 'Start a disaster record');
      expect(s.el().querySelector<HTMLInputElement>('#dz-name')!.value).toBe('Sample typhoon');
      press(s, 'Cancel');
      expect(s.el().querySelector('#dz-form')).toBeNull();
    });

    it('hours typed in the schedule ask before they are lost, not once they are put back or saved', async () => {
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const s = await setup({ list: [item(disaster())] });
      expect(s.page.typed.leave()).toBe(true);
      type(s, 'dz-h-highest', '2');
      expect(s.page.typed.leave()).toBe(false);
      expect(ask).toHaveBeenLastCalledWith(HOURS);
      type(s, 'dz-h-highest', '1');
      expect(s.page.typed.leave()).toBe(true);
      // An emptied box is a change too.
      type(s, 'dz-h-highest', '');
      expect(s.page.typed.leave()).toBe(false);
      type(s, 'dz-h-highest', '2');
      s.el().querySelector<HTMLFormElement>('form.sched')!.dispatchEvent(new Event('submit'));
      await until(() => s.api.setSchedule.mock.calls.length === 1);
      await new Promise((r) => setTimeout(r));
      expect(s.page.typed.leave()).toBe(true);
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it('opening and canceling the start form doesn’t make the typed hours count as saved', async () => {
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const s = await setup({ list: [item(disaster())] });
      type(s, 'dz-h-middle', '4');
      press(s, 'Start a disaster record');
      expect(s.page.typed.leave()).toBe(false);
      expect(ask).toHaveBeenLastCalledWith(HOURS);
      type(s, 'dz-name', 'Sample typhoon');
      expect(s.page.typed.leave()).toBe(false);
      expect(ask).toHaveBeenLastCalledWith(
        'This disaster isn’t started yet, and the SitRep schedule isn’t saved. Leave this page and discard both?',
      );
      press(s, 'Cancel');
      expect(s.page.typed.leave()).toBe(false);
      expect(ask).toHaveBeenLastCalledWith(HOURS);
    });

    it('the list read again keeps the hours being typed, and a colleague’s newer schedule is said before it is replaced', async () => {
      const s = await setup({ list: [item(disaster())] });
      type(s, 'dz-h-highest', '3');
      s.api.schedule.mockResolvedValue({ version: 4, highest_hours: 2, middle_hours: 6, monitoring_hours: 24, levels: {} });
      await s.page.load();
      expect(s.el().querySelector<HTMLInputElement>('#dz-h-highest')!.value).toBe('3');
      const send = () => s.el().querySelector<HTMLFormElement>('form.sched')!.dispatchEvent(new Event('submit'));
      s.api.setSchedule.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'x'));
      send();
      await until(() => s.text().includes('Not saved: a colleague changed the schedule first.'));
      expect(s.api.setSchedule.mock.calls[0][0].expected_version).toBe(0);
      expect(s.text()).toContain('No signal or monitoring: 24 hours');
      expect(s.el().querySelector<HTMLInputElement>('#dz-h-highest')!.value).toBe('3');
      send();
      await until(() => s.api.setSchedule.mock.calls.length === 2);
      expect(s.api.setSchedule.mock.calls[1][0]).toMatchObject({ expected_version: 4, highest_hours: 3 });
    });
  });

  it('S2, N5 (25 Dec 2026): Cancel returns focus to the button and drops ?start=1; someone who can’t start one is told who can', async () => {
    const s = await setup({ url: '/sakuna/disasters?start=1' });
    expect(s.el().querySelector('#dz-form')).not.toBeNull();
    Array.from(s.el().querySelectorAll<HTMLButtonElement>('#dz-form button'))
      .find((b) => b.textContent!.trim() === 'Cancel')!
      .click();
    await until(
      () => TestBed.inject(Router).url === '/sakuna/disasters' && document.activeElement?.id === 'dz-start-btn',
      () => s.harness.fixture.detectChanges(),
    );
    TestBed.resetTestingModule();
    const reader = await setup({ url: '/sakuna/disasters?start=1', who: person({ 'Reports & executive': ['View'] }) });
    expect(reader.el().querySelector('#dz-form')).toBeNull();
    expect(reader.text()).toContain('The MDRRMO head, or staff who manage disasters, can start one.');
  });

  it('N1 (25 Dec 2026): a link that leads to no disaster shows a panel with the way back, not a Try again that can’t help', async () => {
    const bad = new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid UUID' }]);
    for (const e of [bad, new ApiError(404, 'NOT_FOUND', 'Not found')]) {
      TestBed.resetTestingModule();
      const s = await setup();
      s.api.get.mockRejectedValue(e);
      await s.go('/sakuna/disasters/abc');
      expect(s.text()).toContain('That disaster is not here');
      expect(s.text()).not.toMatch(/enter a valid ID|Try again/);
      const back = Array.from(s.el().querySelectorAll('a')).find((a) => a.textContent!.trim() === 'Back to disasters')!;
      expect(back.getAttribute('href')).toBe('/sakuna/disasters');
    }
  });

  it('Test matrix A (23 Dec 2026): a state chip with nothing in it says so, with Show all', async () => {
    const s = await setup({ list: [item(disaster())] });
    const chip = Array.from(s.el().querySelectorAll<HTMLButtonElement>('.segbar button')).find((b) =>
      b.textContent!.includes('Monitoring'),
    )!;
    chip.click();
    s.harness.fixture.detectChanges();
    expect(s.text()).toContain('No disaster is being monitored now.');
    Array.from(s.el().querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Show all disasters')!
      .click();
    s.harness.fixture.detectChanges();
    expect(s.text()).not.toContain('No disaster is being monitored now.');
  });
});

describe('Sakuna flow improvements (24 Dec 2026): the disaster page', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll('body > .print-sheet').forEach((n) => n.remove());
    document.body.classList.remove('printing');
  });
  const everyone = () =>
    person({
      'Reports & executive': ['View', 'Generate reports', 'Manage disasters'],
      'Incident reports': ['View'],
      'Damage & needs': ['View'],
      'Evacuee monitoring': ['View'],
      'Evacuation centres': ['View'],
      'Centre profiles': ['View'],
      'Relief & logistics': ['View'],
      'Advisories & alerts': ['View'],
    });
  const MANAGED = {
    status: 'available',
    reasons: [],
    complete: true,
    checked_at: '',
    data: {
      assigned_centres: 2,
      evaluated_centres: 2,
      reported_open_centres: 2,
      current_approved_centres: 2,
      unknown_centres: 0,
      present_people: 30,
      present_families: 8,
      reserved_people: 0,
      approved_capacity_people: 80,
      capacity_residual_people: 50,
      by_centre: [
        { centre_id: 'a', name: 'Sample Center A', present: 5, reserved: 0, capacity: 40, residual: 35 },
        { centre_id: 'b', name: 'Sample Center B', present: 25, reserved: 0, capacity: 40, residual: 15 },
      ],
      excluded: [],
    },
  };
  /** A relief operation (synthetic). */
  const op = (id: string, over: Partial<ReliefCycle> = {}) =>
    ({
      id,
      code: 'OP-' + id,
      name: 'Sample relief ' + id,
      event_id: 'd1',
      active: true,
      closed_at: null,
      opens_at: '2026-09-25T00:00:00Z',
      closes_at: '2026-10-25T00:00:00Z',
      ...over,
    }) as ReliefCycle;
  const button = (s: { el: () => HTMLElement }, t: string) =>
    Array.from(s.el().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === t);

  it('FI-41: the start form asks the signal level only for a typhoon or storm surge, and sends none for an earthquake', async () => {
    const s = await setup();
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    button(s, 'Start a disaster record')!.click();
    // DR-1: nothing is chosen first, so no signal level is asked until the kind is a typhoon.
    expect(s.el().querySelector('#dz-level')).toBeNull();
    pickKind(s.el(), 'typhoon');
    s.harness.fixture.detectChanges();
    const level = s.el().querySelector<HTMLSelectElement>('#dz-level')!;
    level.value = 'signal_2';
    level.dispatchEvent(new Event('change'));
    const kind = s.el().querySelector<HTMLSelectElement>('#dz-hazard')!;
    kind.value = 'earthquake';
    kind.dispatchEvent(new Event('change'));
    expect(s.el().querySelector('#dz-level')).toBeNull();
    const name = s.el().querySelector<HTMLInputElement>('#dz-name')!;
    name.value = 'Sample earthquake';
    name.dispatchEvent(new Event('input'));
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await until(() => s.api.create.mock.calls.length > 0);
    expect(s.api.create).toHaveBeenCalledWith(expect.objectContaining({ hazard: 'earthquake', level: 'none' }));
  });

  it('FI-41: an earthquake shows its kind, never "No signal"; a level set before can still be cleared', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1', one: item(disaster({ hazard: 'earthquake', level: 'none' })) });
    expect(s.text()).toContain('Earthquake · Active · started 24 Sep 2026');
    expect(s.text()).toContain('Kind and state');
    expect(s.text()).not.toContain('No signal');
    expect(s.el().querySelector('#dz-level-edit')).toBeNull();
    await s.go('/sakuna/disasters/d1?tab=sitreps');
    expect(s.text()).toContain('Due every 1 hour · Earthquake');
    TestBed.resetTestingModule();
    const old = await setup({ url: '/sakuna/disasters/d1', one: item(disaster({ hazard: 'fire', level: 'signal_2' })) });
    expect(old.el().querySelector('#dz-level-edit')).not.toBeNull();
    expect(old.text()).toContain('Signal level and state');
  });

  it('FI-19: the banner figures open the list they count, only for those who can open it', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1', who: everyone() });
    await until(() => s.text().includes('IR-2026-0433'));
    const fig = (label: string) =>
      Array.from(s.el().querySelectorAll('.bfig'))
        .find((d) => d.querySelector('dt')!.textContent === label)!
        .querySelector('a');
    expect(fig('open incidents')!.getAttribute('href')).toBe('/sakuna/incident-reports?event=d1&status=open');
    expect(fig('families affected')!.getAttribute('href')).toBe('/sakuna/disasters/d1/affected');
    expect(fig('people affected')!.getAttribute('href')).toBe('/sakuna/disasters/d1/affected');
    expect(fig('damage reports validated')!.getAttribute('href')).toBe('/sakuna/damage-and-needs?event=d1&status=validated');
    TestBed.resetTestingModule();
    const few = await setup({ url: '/sakuna/disasters/d1', who: person({ 'Reports & executive': ['View'] }) });
    expect(few.el().querySelector('.bfig a')).toBeNull();
  });

  it('FI-21: Mark as completed lists what is still open, each a link, and completing anyway still works', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      who: everyone(),
      centres: { managed: MANAGED },
      relief: [op('o1'), op('o2', { active: false, closed_at: '2026-09-26T00:00:00Z' }), op('o3', { event_id: 'd2' })],
    });
    await until(() => s.text().includes('Sample flood advisory'));
    button(s, 'Mark as completed')!.click();
    await until(() => !!s.el().querySelector('[aria-label="Still open"]'));
    expect(s.relief.cycles).toHaveBeenCalled();
    const items = Array.from(s.el().querySelectorAll('[aria-label="Still open"] a')).map(
      (a) => a.textContent!.trim() + ' ' + a.getAttribute('href'),
    );
    expect(items).toEqual([
      '2 of 4 damage reports aren’t validated yet, so their families won’t be in the final SitRep /sakuna/damage-and-needs?event=d1',
      '2 incident reports linked to it are still open /sakuna/incident-reports?event=d1&status=open',
      '30 people are still in evacuation centers (all centers, not only for this disaster) /sakuna/evacuation-centres?status=in-use',
      // Matrix S S2.82: the one open operation is named and opens itself.
      'Sample relief o1, its relief operation, is still open /sakuna/relief-and-logistics/operations/o1',
      '2 advisories are still in effect (all advisories, not only for this disaster) /sakuna/advisories-and-alerts',
    ]);
    // DMG-1: the damage reports come first; what is said about the others isn't true of them.
    expect(s.text()).toContain('Have the damage reports sent and validated first; the final SitRep counts only validated ones.');
    expect(s.text()).toContain('The others stay open after the disaster is completed: close them on their own pages.');
    // Matrix S S2.82: the final reports' due dates are said before completing.
    expect(s.el().querySelector('#dz-done-finals')!.textContent).toMatch(
      /^Completing it today starts the final reports: the final SitRep now, the DROMIC terminal report by \d{1,2} \w{3} \d{4} and the lessons-learned report by \d{1,2} \w{3} \d{4}\.$/,
    );
    button(s, 'Yes, mark as completed')!.click();
    await until(() => s.api.update.mock.calls.length > 0);
    expect(s.api.update).toHaveBeenCalledWith('d1', expect.objectContaining({ state: 'completed' }));
  });

  const press = (s: { el: () => HTMLElement }, t: string) => button(s, t)!.click();
  const setEnd = (s: { el: () => HTMLElement }, v: string) => {
    const box = s.el().querySelector<HTMLInputElement>('#dz-ended')!;
    box.value = v;
    box.dispatchEvent(new Event('input'));
  };

  it('desk check L3 (25 Dec 2026): opening a completed disaster again asks first and says what happens to its dates', async () => {
    const ended = disaster({ id: 'l3', state: 'completed', ended_on: '2026-09-30', level: 'none' });
    const s = await setup({ url: '/sakuna/disasters/l3', one: item(ended) });
    press(s, 'Mark as active');
    expect(s.api.update).not.toHaveBeenCalled();
    const q = () => s.el().querySelector('[aria-labelledby="dz-back-q"]')?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(q()).toContain('It is completed and ended on 30 Sep 2026. That end date is taken off while it is open.');
    expect(q()).toContain('their due dates count from the end date you give then; 30 Sep 2026 is filled in for you.');
    press(s, 'Keep it completed');
    expect(q()).toBe('');
    // The older server takes the end date off and says nothing about it: this page still holds it.
    const open = disaster({ id: 'l3', version: 2, state: 'active', ended_on: null, level: 'none' });
    s.api.update.mockResolvedValueOnce(open);
    s.api.get.mockResolvedValue(item(open));
    press(s, 'Mark as active');
    press(s, 'Yes, mark as active');
    await until(() => s.text().includes('It had ended on 30 Sep 2026 before it was opened again.'));
    expect(s.api.update).toHaveBeenCalledWith('l3', { expected_version: 1, state: 'active' });
    await until(() => button(s, 'Mark as completed')?.disabled === false);
    press(s, 'Mark as completed');
    await until(() => !!s.el().querySelector('#dz-ended'));
    expect(s.el().querySelector<HTMLInputElement>('#dz-ended')!.value).toBe('2026-09-30');
    expect(s.el().querySelector('#dz-done-finals')!.textContent).toContain('An end date of 30 Sep 2026 starts the final reports');
    s.api.update.mockResolvedValueOnce(disaster({ id: 'l3', version: 3, state: 'completed', ended_on: '2026-09-30' }));
    press(s, 'Yes, mark as completed');
    await until(() => s.api.update.mock.calls.length === 2);
    expect(s.api.update).toHaveBeenLastCalledWith('l3', { expected_version: 2, state: 'completed', ended_on: '2026-09-30' });
  });

  it('L3: the question takes the focus, and Escape or Keep it completed gives it back to the button that asked', async () => {
    const ended = disaster({ id: 'l3', state: 'completed', ended_on: '2026-09-30', level: 'none' });
    const s = await setup({ url: '/sakuna/disasters/l3', one: item(ended) });
    const question = () => s.el().querySelector<HTMLElement>('[aria-labelledby="dz-back-q"]');
    const focused = (id: string) =>
      until(
        () => document.activeElement?.id === id,
        () => s.harness.fixture.detectChanges(),
      );
    press(s, 'Mark as active');
    await focused('dz-back-q');
    question()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await focused('dz-to-active');
    expect(question()).toBeNull();
    press(s, 'Mark as monitoring');
    await focused('dz-back-q');
    press(s, 'Keep it completed');
    await focused('dz-to-monitoring');
    expect(s.api.update).not.toHaveBeenCalled();
  });

  it('L3: the earlier end date comes from the server when it keeps one', () => {
    const ends = TestBed.inject(DisasterEnds);
    expect(ends.before(disaster({ id: 'x1', previous_ended_on: '2026-10-02' }))).toBe('2026-10-02');
    ends.remember(disaster({ id: 'x2', state: 'completed', ended_on: '2026-10-03' }));
    expect(ends.before(disaster({ id: 'x2' }))).toBe('2026-10-03');
    expect(ends.before(disaster({ id: 'x2', previous_ended_on: null }))).toBeNull();
    expect(ends.before(disaster({ id: 'x2', state: 'completed', ended_on: '2026-10-03' }))).toBeNull();
  });

  it('L3: an end date that can’t be right is said under its box, and the question stays open', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1' });
    press(s, 'Mark as completed');
    await until(() => !!s.el().querySelector('#dz-ended'));
    setEnd(s, '2026-09-01');
    press(s, 'Yes, mark as completed');
    expect(s.el().querySelector('#dz-ended-err')!.textContent).toContain('It started on 24 Sep 2026');
    expect(s.api.update).not.toHaveBeenCalled();
    s.api.update.mockRejectedValueOnce(
      new ApiError(409, 'RECORDS_AFTER_END', 'x', { field: 'ended_on', latest: '2026-10-05', records: { damage_reports: 2, sitreps: 1 } }),
    );
    setEnd(s, '2026-10-01');
    press(s, 'Yes, mark as completed');
    await until(() => !!s.el().querySelector('#dz-ended-err'));
    expect(s.el().querySelector('#dz-ended-err')!.textContent).toBe(
      'It has 2 damage reports and 1 SitRep up to 5 Oct 2026, after this end date. Give 5 Oct 2026 or a later day.',
    );
    expect(s.el().querySelector<HTMLInputElement>('#dz-ended')!.value).toBe('2026-10-01');
    expect(endRefusal(new ApiError(409, 'VERSION_CONFLICT', 'x'))).toBeNull();
  });

  it('desk check L4 (25 Dec 2026): the question asked about one disaster closes when the next one opens', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1', who: everyone(), relief: [op('o1')] });
    press(s, 'Mark as completed');
    await until(() => s.text().includes('Sample relief o1, its relief operation'));
    s.api.get.mockResolvedValue(item(disaster({ id: 'd2', name: 'Sample storm two' })));
    await s.go('/sakuna/disasters/d2');
    await until(() => s.text().includes('Sample storm two'));
    expect(button(s, 'Yes, mark as completed')).toBeUndefined();
    s.relief.cycles.mockReturnValue(new Promise(() => undefined));
    press(s, 'Mark as completed');
    expect(s.text()).toContain('Mark Sample storm two as completed?');
    expect(s.text()).not.toContain('Sample relief o1');
  });

  describe('desk check X2 (25 Dec 2026): Generate never makes a second SitRep by accident', () => {
    const sitreps = async () => {
      const s = await setup({
        url: '/sakuna/disasters/d1?tab=sitreps',
        who: person({ 'Reports & executive': ['View', 'Generate reports', 'Manage disasters'] }),
      });
      const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      return { ...s, go };
    };
    it('after a lost answer the same request is sent again', async () => {
      const s = await sitreps();
      s.api.createSitrep.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
      press(s, 'Generate SitRep');
      await until(() => !!button(s, 'Check and generate') && !button(s, 'Check and generate')!.disabled);
      expect(s.text()).toContain('this SitRep may already be made');
      press(s, 'Check and generate');
      await until(() => s.go.mock.calls.length > 0);
      const [first, second] = s.api.createSitrep.mock.calls;
      expect(second).toEqual(first);
      expect(s.go).toHaveBeenCalledWith(['/sakuna/disasters', 'd1', 'sitreps', 'new-sitrep']);
    });
    it('a SitRep that is made but whose page can’t be loaded reads as saved, with the way to it', async () => {
      const s = await sitreps();
      s.go.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
      s.api.createSitrep.mockResolvedValueOnce({ id: 'r3', number: 3 });
      s.api.get.mockResolvedValue(item(disaster(), 120, sitrep({ count: 3 })));
      press(s, 'Generate SitRep');
      await until(() => s.text().includes('SitRep 3 is made and saved, but its page didn’t open.'));
      expect(s.el().querySelector('.note.warn a')!.getAttribute('href')).toBe('/sakuna/disasters/d1/sitreps/r3');
      expect(s.text()).not.toContain('No clear answer came back');
      // One more press makes the next one on purpose, never the same one again.
      await until(() => !button(s, 'Generate SitRep')!.disabled);
      press(s, 'Generate SitRep');
      await until(() => s.go.mock.calls.length === 2);
      const [first, second] = s.api.createSitrep.mock.calls;
      expect(second[1].last_number).toBe(3);
      expect(second[1].client_uuid).not.toBe(first[1].client_uuid);
    });
    it('a SitRep filed from another tab is shown, and one more press makes the next on purpose', async () => {
      const s = await sitreps();
      s.api.createSitrep.mockRejectedValueOnce(
        new ApiError(409, 'SITREP_ALREADY_MADE', 'x', {
          count: 3,
          latest: { id: 'r3', number: 3, by_name: 'MDRRMO Staff 2', cutoff_at: '2026-09-24T04:00:00Z' },
        }),
      );
      s.api.get.mockResolvedValue(item(disaster(), 120, sitrep({ count: 3 })));
      press(s, 'Generate SitRep');
      await until(() => s.text().includes('SitRep 3 was made by MDRRMO Staff 2'));
      expect(s.el().querySelector('.note.warn a')!.getAttribute('href')).toBe('/sakuna/disasters/d1/sitreps/r3');
      expect(s.go).not.toHaveBeenCalled();
      await until(() => !button(s, 'Generate SitRep')!.disabled);
      press(s, 'Generate SitRep');
      await until(() => s.go.mock.calls.length > 0);
      const [first, second] = s.api.createSitrep.mock.calls;
      expect(second[1].last_number).toBe(3);
      expect(second[1].client_uuid).not.toBe(first[1].client_uuid);
    });
    it('an older server, which doesn’t know the number, is asked for a newer SitRep first, then sent the same reference', async () => {
      const s = await sitreps();
      const old = () => new ApiError(400, 'VALIDATION_FAILED', 'x');
      s.api.createSitrep.mockRejectedValueOnce(old());
      press(s, 'Generate SitRep');
      await until(() => s.go.mock.calls.length > 0);
      const [first, second] = s.api.createSitrep.mock.calls;
      expect(second).toEqual(['d1', { client_uuid: first[1].client_uuid }]);
      // Someone filed SitRep 3 meanwhile: it is shown and nothing is made.
      s.go.mockClear();
      s.api.createSitrep.mockClear();
      s.api.createSitrep.mockRejectedValueOnce(old());
      s.api.get.mockResolvedValue(
        item(disaster(), 120, sitrep({ count: 3, reports: [{ id: 'r3', number: 3, created_at: '2026-09-24T04:00:00Z', kind: 'sitrep' }] })),
      );
      await until(() => !button(s, 'Generate SitRep')!.disabled);
      press(s, 'Generate SitRep');
      await until(() => s.text().includes('SitRep 3 was made'));
      expect(s.api.createSitrep).toHaveBeenCalledTimes(1);
      expect(s.go).not.toHaveBeenCalled();
    });
  });

  describe('E4 (25 Dec 2026): an Incidents report made in Reports takes a SitRep number too', () => {
    const made = (number: number, kind: 'sitrep' | 'report' = 'sitrep') => ({
      id: 'r' + number,
      number,
      created_at: '2026-09-24T02:00:00Z',
      kind,
    });
    const open = (count: number, reports: ReturnType<typeof made>[], actions = ['View']) =>
      setup({
        url: '/sakuna/disasters/d1?tab=sitreps',
        who: person({ 'Reports & executive': actions }),
        one: item(disaster(), 120, sitrep({ count, reports })),
      });
    const missing = 'listed here:';

    it('says which ones they are, and which numbers this person can’t see', async () => {
      const s = await open(5, [made(5), made(3, 'report'), made(2), made(1)]);
      const under = Array.from(s.el().querySelectorAll('.timeline li span')).map((x) => x.textContent!);
      expect(under.map((x) => x.startsWith('Incidents report · '))).toEqual([false, true, false, false]);
      expect(s.text()).toContain('SitRep 4 isn’t listed here: it is an Incidents report you can’t open with your access.');
    });
    it('never says that none is filed when the ones filed can’t be opened', async () => {
      const s = await open(3, []);
      expect(s.text()).toContain('No SitRep you can open is filed for this disaster yet.');
      expect(s.text()).toContain('SitReps 1, 2 and 3 aren’t listed here: they are Incidents reports you can’t open with your access.');
      TestBed.resetTestingModule();
      const none = await open(0, []);
      expect(none.text()).toContain('No SitRep is filed for this disaster yet.');
      expect(none.text()).not.toContain(missing);
    });
    it('says nothing of the older ones the list leaves out, nor of one filed since that could not be read', async () => {
      const latest = Array.from({ length: 12 }, (_, i) => made(20 - i));
      expect((await open(20, latest)).text()).not.toContain(missing);
      TestBed.resetTestingModule();
      const s = await open(2, [made(2), made(1)], ['View', 'Generate reports', 'Manage disasters']);
      s.api.createSitrep.mockRejectedValueOnce(
        new ApiError(409, 'SITREP_ALREADY_MADE', 'x', { count: 3, latest: { id: 'r3', number: 3, by_name: 'MDRRMO Staff 2' } }),
      );
      s.api.get.mockRejectedValue(new ApiError(0, 'NETWORK', 'Network error'));
      press(s, 'Generate SitRep');
      await until(() => s.text().includes('SitRep 3 was made by MDRRMO Staff 2'));
      expect(s.text()).not.toContain(missing);
    });
  });

  /** The disaster with every incident closed and `validated` of its 4 damage reports validated. */
  const quiet = (validated = 4) => {
    const it = item(disaster());
    it.figures.incidents = { total: 1, open: 0, by_barangay: [] };
    it.figures.damage = { ...it.figures.damage!, validated };
    return it;
  };
  const openList = (s: { el: () => HTMLElement }) =>
    Array.from(s.el().querySelectorAll('[aria-label="Still open"] li')).map((li) => li.textContent!.trim());

  it('FI-21: with nothing open the person can see, it says so', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      who: person({ 'Reports & executive': ['View', 'Manage disasters'] }),
      one: quiet(),
    });
    button(s, 'Mark as completed')!.click();
    await until(() => s.text().includes('Nothing you can see is still open.'));
    expect(s.relief.cycles).not.toHaveBeenCalled();
  });

  it('DMG-1 and O4 (25 Dec 2026): Mark as completed lists the damage reports not validated yet, and what to do first', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1',
      who: person({ 'Reports & executive': ['View', 'Manage disasters'], 'Damage & needs': ['View'] }),
      one: quiet(2),
    });
    button(s, 'Mark as completed')!.click();
    await until(() => openList(s).length > 0);
    expect(openList(s)).toEqual(['2 of 4 damage reports aren’t validated yet, so their families won’t be in the final SitRep']);
    expect(s.el().querySelector('[aria-label="Still open"] a')!.getAttribute('href')).toBe('/sakuna/damage-and-needs?event=d1');
    expect(s.text()).toContain('Have the damage reports sent and validated first; the final SitRep counts only validated ones.');
    // Closing a damage report after the disaster is completed is not possible on a newer server.
    expect(s.text()).not.toContain('open after the disaster is completed');
    expect(s.text()).not.toContain('Nothing you can see');
    // Another one was validated meanwhile: asked again, the page counts anew.
    button(s, 'Keep it open')!.click();
    s.api.get.mockResolvedValue(quiet(3));
    button(s, 'Mark as completed')!.click();
    await until(() => openList(s).join().includes('1 of 4'));
    expect(openList(s)).toEqual(['1 of 4 damage reports isn’t validated yet, so its families won’t be in the final SitRep']);
    button(s, 'Keep it open')!.click();
    s.api.get.mockResolvedValue(quiet());
    button(s, 'Mark as completed')!.click();
    await until(() => s.text().includes('Nothing you can see is still open.'));
  });

  describe('finding 9 (25 Dec 2026): Mark as completed when something could not be checked', () => {
    const NONE_IN = { ...MANAGED, data: { ...MANAGED.data, present_people: 0, present_families: 0, by_centre: [] } };
    const opened = (one = quiet()) =>
      setup({
        url: '/sakuna/disasters/d1',
        who: everyone(),
        one,
        centres: { managed: NONE_IN },
        advisories: { ...ADVISORIES, in_effect_items: [] },
      });
    const down = () => new ApiError(503, 'UNAVAILABLE', 'x');

    it('names what failed, and Try again reads only that, keeping the end date typed', async () => {
      const s = await opened();
      s.relief.cycles.mockRejectedValue(down());
      press(s, 'Mark as completed');
      await until(() => s.text().includes('The relief operations could not be checked, so something may still be open.'));
      expect(s.text()).not.toContain('Nothing you can see');
      setEnd(s, '2026-09-26');
      s.relief.cycles.mockResolvedValue({ items: [op('o1')], next_cursor: null });
      const others = () => [s.api.get, s.analytics.centres, s.analytics.advisories].map((f) => f.mock.calls.length);
      const before = others();
      press(s, 'Try again');
      await until(() => openList(s).length > 0);
      expect(openList(s)).toEqual(['Sample relief o1, its relief operation, is still open']);
      expect(s.text()).not.toContain('could not be checked');
      expect(others()).toEqual(before);
      expect(s.el().querySelector<HTMLInputElement>('#dz-ended')!.value).toBe('2026-09-26');
    });

    it('says it beside a list that isn’t empty too, for the disaster’s own figures as well', async () => {
      const s = await opened(quiet(2));
      s.api.get.mockRejectedValue(down());
      s.analytics.centres.mockRejectedValue(down());
      s.analytics.advisories.mockRejectedValue(down());
      press(s, 'Mark as completed');
      await until(() => openList(s).length > 0);
      expect(openList(s)[0]).toContain('2 of 4 damage reports aren’t validated yet');
      expect(s.text()).toContain(
        'The incident and damage reports, the people in evacuation centers and the advisories in effect could not be checked, so more may still be open.',
      );
    });

    it('a read the server refuses is outside the person’s access, not one that failed', async () => {
      const s = await opened();
      s.relief.cycles.mockRejectedValue(new ApiError(403, 'RELIEF_OFFICE_UNASSIGNED', 'x'));
      press(s, 'Mark as completed');
      await until(() => s.text().includes('Nothing you can see is still open.'));
      expect(s.text()).not.toContain('could not be checked');
    });

    it('asked again before the first answers came, it waits for the newer ones', async () => {
      const s = await opened();
      const answers: ((v: { items: ReliefCycle[]; next_cursor: null }) => void)[] = [];
      s.relief.cycles.mockImplementation(() => new Promise((r) => answers.push(r)));
      press(s, 'Mark as completed');
      press(s, 'Keep it open');
      press(s, 'Mark as completed');
      await until(() => answers.length === 2);
      answers[0]({ items: [], next_cursor: null });
      await new Promise((r) => setTimeout(r));
      expect(s.text()).toContain('Checking what is still open…');
      answers[1]({ items: [op('o1')], next_cursor: null });
      await until(() => openList(s).length > 0);
      expect(openList(s)).toEqual(['Sample relief o1, its relief operation, is still open']);
    });
  });

  it('FI-18: Print situation now prints one page with every part, from what the page reads', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const s = await setup({ url: '/sakuna/disasters/d1', who: everyone(), centres: { managed: MANAGED }, relief: [op('o1')] });
    s.intake.queue.mockResolvedValue({
      items: [
        { operation: { id: 'o1' }, family: { family_id: 'f1' } },
        { operation: { id: 'o1' }, family: { family_id: 'f2' } },
      ],
      next_cursor: null,
    });
    await until(() => s.text().includes('Sample flood advisory'));
    button(s, 'Print situation now')!.click();
    await until(() => print.mock.calls.length > 0);
    const sheet = document.querySelector('body > .print-sheet')!;
    expect(sheet.querySelector('h1')!.textContent).toBe('Sample typhoon: situation now');
    expect(Array.from(sheet.querySelectorAll('h2')).map((h) => h.textContent)).toEqual([
      'Incidents by phase',
      'Oldest open incidents',
      'People in evacuation centers',
      'Damage by barangay (validated reports)',
      'Relief operations',
      'Advisories in effect',
    ]);
    const text = sheet.textContent!;
    expect(text).toContain('Typhoon · Signal no. 3 · Active · started 24 Sep 2026');
    expect(text).toContain('Next SitRep (no. 3) due');
    expect(text).toContain('30 people · 8 families · 2 open centers · 50 places left');
    expect(text).toContain('Sample Center B');
    expect(text).toContain('Jamorawon');
    // Matrix S S2.69: the houses damaged are on the sheet.
    expect(text).toContain('Houses damaged: 5 totally · 9 partly');
    expect(text).toContain('Sample flood advisory');
    const relief = sheet.querySelectorAll('.ps-section')[4];
    expect(Array.from(relief.querySelectorAll('tbody td')).map((d) => d.textContent)).toEqual(['Sample relief o1', 'Open', '2']);
    expect(s.intake.queue).toHaveBeenCalledWith(expect.objectContaining({ cycle_id: 'o1', stage: 'given_out' }), undefined);
  });

  describe('E5 (25 Dec 2026): the Mayor’s sheet when the disaster itself can’t be read again', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => {
      vi.useRealTimers();
    });
    const lines = (selector: string) =>
      Array.from(document.querySelectorAll('body > .print-sheet ' + selector + ' .ps-line')).map((l) => l.textContent);
    const OLD = /could not be read again|as read on/i;

    it('says from when its signal, incidents, damage and next SitRep are, and nothing of the kind once it was read', async () => {
      const print = vi.spyOn(window, 'print').mockImplementation(() => {});
      vi.setSystemTime(new Date('2026-12-25T06:10:00Z')); // 2:10 PM in Milagros
      const one = item(disaster());
      one.figures.evacuees_recorded = { families: 120, people: 480 };
      const s = await setup({ url: '/sakuna/disasters/d1', who: everyone(), centres: { managed: MANAGED }, one });
      await until(() => s.text().includes('Sample flood advisory'));
      const said = vi.spyOn(TestBed.inject(Toasts), 'info');
      // 9 PM, on a weak signal: the disaster itself gives no answer, the other parts do.
      vi.setSystemTime(new Date('2026-12-25T13:00:00Z'));
      s.api.get.mockRejectedValue(new ApiError(503, 'UNAVAILABLE', 'x'));
      button(s, 'Print situation now')!.click();
      await until(() => print.mock.calls.length === 1);
      expect(lines('.ps-head').at(-1)).toBe(
        'This disaster could not be read again when this was printed. From 25 Dec, 2:10 PM, and perhaps changed since: the signal level and state, the number of incidents, the imported evacuee lists, the damage figures and the next SitRep.',
      );
      const parts = lines('.ps-section');
      expect(parts).toContain('2 open of 3 linked to this disaster, as read on 25 Dec, 2:10 PM');
      expect(parts).toContain('As read on 25 Dec, 2:10 PM');
      expect(parts).toContain(
        'Evacuees on record (imported lists): 120 families · 480 people, as read on 25 Dec, 2:10 PM, kept apart from the count above',
      );
      await until(() => said.mock.calls.length > 0);
      expect(said.mock.calls[0][0]).toContain('Print it again when the signal is back.');
      // The signal is back: everything on the sheet is of now.
      s.api.get.mockResolvedValue(item(disaster({ level: 'signal_4' })));
      await until(() => button(s, 'Print situation now')?.disabled === false);
      button(s, 'Print situation now')!.click();
      await until(() => print.mock.calls.length === 2);
      expect(lines('.ps-head')[0]).toContain('Signal no. 4');
      expect(document.querySelector('body > .print-sheet')!.textContent).not.toMatch(OLD);
      expect(said).toHaveBeenCalledOnce();
    });

    it('another disaster opened before the reads came back is not printed under the first one’s parts', async () => {
      const print = vi.spyOn(window, 'print').mockImplementation(() => {});
      const s = await setup({ url: '/sakuna/disasters/d1', who: everyone(), relief: [op('o1')] });
      await until(() => s.text().includes('Sample flood advisory'));
      const page = s.page as unknown as { printing: () => boolean };
      let answer: (v: DisasterItem) => void = () => {};
      s.api.get.mockReturnValueOnce(new Promise((r) => (answer = r)));
      button(s, 'Print situation now')!.click();
      await until(() => page.printing());
      s.api.get.mockResolvedValue(item(disaster({ id: 'd2', name: 'Sample storm two' })));
      await s.go('/sakuna/disasters/d2');
      await until(() => s.text().includes('Sample storm two'));
      answer(item(disaster()));
      await until(() => !page.printing());
      expect(print).not.toHaveBeenCalled();
    });
  });

  it('D2 (25 Dec 2026): the Mayor’s sheet says whose relief operations it lists, and that there is none only for the Super Admin', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    /** The relief part of the sheet, as this person prints it. */
    const printed = async (who: Person, relief: ReliefCycle[]) => {
      print.mockClear();
      const s = await setup({ url: '/sakuna/disasters/d1', who, relief });
      await until(() => s.text().includes('Sample flood advisory'));
      button(s, 'Print situation now')!.click();
      await until(() => print.mock.calls.length > 0);
      const part = document.querySelectorAll('body > .print-sheet .ps-section')[4];
      expect(part.querySelector('h2')!.textContent).toBe('Relief operations');
      TestBed.resetTestingModule();
      return part.textContent!;
    };
    // The MDRRMO's own office has none, while the MSWDO's is handing out: the server leaves that one out of the answer.
    const none = await printed(everyone(), []);
    expect(none).toContain(
      'No relief operation of the office that printed this page is recorded for this disaster. Another office may have one.',
    );
    expect(none).not.toContain('No relief operation is recorded for this disaster');
    const some = await printed(everyone(), [op('o1')]);
    expect(some).toContain('Only the relief operations of the office that printed this page are listed; another office may have one');
    // Its families are counted from the requests this person may open.
    expect(some).toContain('in the relief programs and barangays open to the person who printed this page');
    const all = await printed({ ...everyone(), superAdmin: true }, []);
    expect(all).toContain('No relief operation is recorded for this disaster.');
    const whole = await printed({ ...everyone(), superAdmin: true }, [op('o1')]);
    expect(whole).toContain('Families served: families whose relief was handed out');
    expect(whole).not.toContain('open to the person who printed this page');
  });

  it('D2 (25 Dec 2026): before completing a disaster, staff read that other offices’ relief operations aren’t listed', async () => {
    const line = 'Relief operations of other offices aren’t listed here.';
    const asked = async (who: Person) => {
      const s = await setup({ url: '/sakuna/disasters/d1', who });
      button(s, 'Mark as completed')!.click();
      await until(() => /stay open after the disaster is completed|Nothing you can see is still open/.test(s.text()));
      return s.text();
    };
    expect(await asked(everyone())).toContain(line);
    TestBed.resetTestingModule();
    expect(await asked({ ...everyone(), superAdmin: true })).not.toContain(line);
  });

  /** Tawad Covered Court's approval ended: the approved count names it, and only the check-ins hold its 60 people. */
  const ENDED = {
    ...MANAGED,
    status: 'partial',
    data: {
      ...MANAGED.data,
      basis: 'lgu_wide',
      excluded: [{ centre_id: 'court', label: 'Tawad Covered Court', reasons: ['SOURCE_ENDED'] }],
    },
  };
  const CHECKED_IN = {
    status: 'available',
    reasons: [],
    complete: true,
    checked_at: '',
    data: {
      scope: 'your_evacuation_offices_and_barangays',
      present_people: 90,
      by_centre: [
        { centre_id: 'a', name: 'Sample Center A', present_people: 5, present_families: 2 },
        { centre_id: 'b', name: 'Sample Center B', present_people: 25, present_families: 6 },
        { centre_id: 'court', name: 'Tawad Covered Court', present_people: 60, present_families: 14 },
      ],
    },
  };
  const IN_COURT = 'Includes 60 people in Tawad Covered Court, which can’t take new families now. Its places are not counted.';
  const superAdmin = () => ({ ...everyone(), superAdmin: true });

  it('E1 and EC-1 (25 Dec 2026): the Evacuation tab counts the people in a center whose approval ended', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1?tab=evacuation',
      who: superAdmin(),
      centres: { managed: ENDED, roster: CHECKED_IN },
    });
    await until(() => s.text().includes('People inside'));
    expect(
      Array.from(s.el().querySelectorAll('.evnums div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent!.trim(),
      ),
    ).toEqual(['People inside 90', 'Families 22', 'Open centers 2', 'Places left 50']);
    expect(s.text()).toContain(IN_COURT);
    expect(s.el().querySelector('[aria-label="Fullest centers"] li')!.textContent!.trim()).toBe('Tawad Covered Court60');
    TestBed.resetTestingModule();
    // Someone who is given no check-ins reads which center is left out.
    const none = await setup({ url: '/sakuna/disasters/d1?tab=evacuation', who: everyone(), centres: { managed: ENDED } });
    await until(() => none.text().includes('People inside, at least'));
    expect(none.text()).toContain('Tawad Covered Court can’t take new families now and is not counted here, so more people may be inside.');
    expect(none.text()).not.toContain('counted for the whole municipality');
  });

  it('E1 and EC-1: the Mayor’s sheet counts them too, names a center it can’t count, and shows the imported evacuee list', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    /** The part of the sheet about the centers, as this person prints it. */
    const printed = async (who: Person, centres: object, one = item(disaster())) => {
      print.mockClear();
      const s = await setup({ url: '/sakuna/disasters/d1', who, centres, one });
      await until(() => s.text().includes('Sample flood advisory'));
      button(s, 'Print situation now')!.click();
      await until(() => print.mock.calls.length > 0);
      const part = document.querySelectorAll('body > .print-sheet .ps-section')[2];
      expect(part.querySelector('h2')!.textContent).toBe('People in evacuation centers');
      TestBed.resetTestingModule();
      return { text: part.textContent!, cells: Array.from(part.querySelectorAll('tbody td')).map((d) => d.textContent) };
    };
    const all = await printed(superAdmin(), { managed: ENDED, roster: CHECKED_IN });
    expect(all.text).toContain('90 people · 22 families · 2 open centers · 50 places left');
    expect(all.text).toContain(IN_COURT);
    expect(all.text).toContain('All centers in the municipality, not only for this disaster.');
    expect(all.cells.slice(0, 3)).toEqual(['Tawad Covered Court', '60', 'Can’t take new families now']);
    // Every center in use is left out, and this person is given no check-ins: that is not an empty town.
    const nobody = {
      ...ENDED,
      data: { ...ENDED.data, present_people: 0, present_families: 0, by_centre: [] },
    };
    const blind = await printed(everyone(), { managed: nobody });
    expect(blind.text).toContain('Tawad Covered Court can’t take new families now and is not counted here, so more people may be inside.');
    expect(blind.text).toContain('The people in the centers could not be counted.');
    expect(blind.text).not.toContain('No one is in a center');
    expect(blind.text).not.toContain('All centers in the municipality');
    // The families on the disaster's imported list, as on the Evacuation tab and in a SitRep.
    const listed = item(disaster());
    listed.figures.evacuees_recorded = { families: 120, people: 480 };
    const lists = await printed(superAdmin(), { managed: MANAGED }, listed);
    expect(lists.text).toContain('Evacuees on record (imported lists): 120 families · 480 people, kept apart from the count above');
  });

  it('E1 and EC-1: Mark as completed counts the people in a center whose approval ended, or asks to check it', async () => {
    const asked = async (who: Person, centres: object) => {
      const s = await setup({ url: '/sakuna/disasters/d1', who, centres });
      button(s, 'Mark as completed')!.click();
      await until(() => !!s.el().querySelector('[aria-label="Still open"]'));
      const list = Array.from(s.el().querySelectorAll('[aria-label="Still open"] li')).map((li) => li.textContent!.trim());
      TestBed.resetTestingModule();
      return list;
    };
    const all = await asked(superAdmin(), { managed: ENDED, roster: CHECKED_IN });
    expect(all).toContain('90 people are still in evacuation centers (all centers, not only for this disaster)');
    const some = await asked(everyone(), { managed: ENDED });
    expect(some).toContain('At least 30 people are still in evacuation centers (not only for this disaster)');
    expect(some).toContain('The people in Tawad Covered Court could not be counted. Check that no one is inside.');
  });

  it('matrix S S2.69 (25 Dec 2026): Print situation now reads everything again, and marks an advisory naming an older signal', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const s = await setup({ url: '/sakuna/disasters/d1', who: everyone() });
    await until(() => s.text().includes('Sample flood advisory'));
    // Since the page opened, the flood advisory was withdrawn and one naming Signal no. 2 is in effect.
    const signal2 = {
      id: 'a3',
      title: 'Sample typhoon, Signal no. 2: families along the creek, get ready to move',
      level: 'warning',
      area_label: 'Tawad',
      published_at: '2026-09-25T00:00:00Z',
      event_id: null,
    };
    s.analytics.advisories.mockResolvedValue({ ...ADVISORIES, in_effect_items: [signal2] });
    const before = {
      adv: s.analytics.advisories.mock.calls.length,
      get: s.api.get.mock.calls.length,
      inc: s.register.list.mock.calls.length,
    };
    button(s, 'Print situation now')!.click();
    await until(() => print.mock.calls.length > 0);
    expect(s.analytics.advisories.mock.calls.length).toBe(before.adv + 1);
    expect(s.api.get.mock.calls.length).toBe(before.get + 1);
    expect(s.register.list.mock.calls.length).toBe(before.inc + 1);
    const text = document.querySelector('body > .print-sheet')!.textContent!;
    expect(text).not.toContain('Sample flood advisory');
    expect(text).toContain(
      'Out of date: “Sample typhoon, Signal no. 2: families along the creek, get ready to move”. Names Signal no. 2; Sample typhoon is at Signal no. 3 now; a new advisory is needed.',
    );
    expect(text).toContain('Warning · out of date');
    // The page's Advisories list marks it too, and keeps it listed: it is still published.
    await until(() =>
      s.text().includes('Names Signal no. 2; Sample typhoon is at Signal no. 3 now. Publish a new one, then withdraw this one.'),
    );
  });

  it('matrix S S2.69: changing the signal says when an advisory in effect still names the old one', async () => {
    const signal3 = {
      id: 'a3',
      title: 'Sample typhoon, Signal no. 3: move to the evacuation center now',
      level: 'danger',
      area_label: 'Tawad',
      published_at: '2026-09-25T00:00:00Z',
      event_id: null,
    };
    const s = await setup({ url: '/sakuna/disasters/d1', who: everyone(), advisories: { ...ADVISORIES, in_effect_items: [signal3] } });
    await until(() => s.text().includes('Signal no. 3: move to the evacuation center now'));
    expect(s.text()).not.toContain('Publish a new one, then withdraw this one.');
    const success = vi.spyOn(TestBed.inject(Toasts), 'success');
    s.api.get.mockResolvedValue(item(disaster({ version: 2, level: 'signal_2' })));
    const select = s.el().querySelector<HTMLSelectElement>('#dz-level-edit')!;
    select.value = 'signal_2';
    select.dispatchEvent(new Event('change'));
    await until(() => success.mock.calls.length > 0);
    expect(success).toHaveBeenCalledWith('Sample typhoon updated. 1 advisory in effect names the old signal: publish a new one.');
    await until(() => s.text().includes('Names Signal no. 3; Sample typhoon is at Signal no. 2 now.'));
  });

  it('DR-74: a completed disaster lists the final reports with their due dates, each linked for whoever can make it', async () => {
    // Completing a disaster is a change, so the server moves its updated_at to that moment (30 Sep 1:00 PM in Manila); its
    // SitReps from the 24th came before it.
    const completed = () => disaster({ state: 'completed', ended_on: '2026-09-30', updated_at: '2026-09-30T05:00:00Z' });
    const s = await setup({
      url: '/sakuna/disasters/d1',
      who: person({ 'Reports & executive': ['View', 'Generate reports', 'Manage disasters'] }),
      one: item(completed(), 120, sitrep({ tier: null, every_hours: null, next_due_at: null })),
    });
    const card = s.el().querySelector('#dz-finals')!;
    expect(card.querySelector('h2')!.textContent).toBe('Final reports to file');
    const rows = Array.from(card.querySelectorAll('li')).map((l) => l.textContent!.replace(/\s+/g, ' '));
    expect(rows[0]).toContain('Final SitRep');
    expect(rows[0]).toContain('Make it now');
    expect(rows[1]).toContain('DROMIC terminal report');
    expect(rows[1]).toContain('Was due 20 Oct 2026');
    expect(rows[2]).toContain('Final report with lessons learned');
    expect(rows[2]).toContain('14 Oct 2026');
    const links = Array.from(card.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links[0]).toBe('/sakuna/disasters/d1?tab=sitreps');
    expect(links[1]).toBe('/sakuna/reports-and-executive/library?make=evacuation&event=d1');
    expect(links[2]).toBe('/sakuna/reports-and-executive/library?make=afteraction&event=d1');
    TestBed.resetTestingModule();
    // Without Generate reports, the dates show and only the SitReps they can open is linked.
    const reader = await setup({
      url: '/sakuna/disasters/d1',
      who: person({ 'Reports & executive': ['View'] }),
      one: item(completed(), 120, sitrep({ tier: null, every_hours: null, next_due_at: null })),
    });
    expect(Array.from(reader.el().querySelectorAll('#dz-finals a')).map((a) => a.textContent)).toEqual(['Open SitReps']);
    TestBed.resetTestingModule();
    // Matrix S S7.21: once the final SitRep is made, the list says so instead of "Make it now". Review (25 Dec 2026): made
    // after the moment it was completed (30 Sep 1:00 PM in Manila), not only on that day.
    const finalsWith = async (reports: { id: string; number: number; created_at: string; kind: 'sitrep' }[]) => {
      const s = await setup({
        url: '/sakuna/disasters/d1',
        who: person({ 'Reports & executive': ['View'] }),
        one: item(completed(), 120, sitrep({ tier: null, every_hours: null, next_due_at: null, reports })),
      });
      const first = s.el().querySelector('#dz-finals li')!.textContent!.replace(/\s+/g, ' ');
      TestBed.resetTestingModule();
      return first;
    };
    const made = await finalsWith([
      { id: 'r3', number: 3, created_at: '2026-09-30T06:00:00Z', kind: 'sitrep' },
      { id: 'r2', number: 2, created_at: '2026-09-24T03:00:00Z', kind: 'sitrep' },
    ]);
    expect(made).toContain('Made: SitRep 3');
    expect(made).not.toContain('Make it now');
    // The scheduled SitRep that morning (9:00 AM) came before it was completed: the final one is still to make.
    const morning = await finalsWith([{ id: 'r3', number: 3, created_at: '2026-09-30T01:00:00Z', kind: 'sitrep' }]);
    expect(morning).toContain('Make it now');
    expect(morning).not.toContain('Made');
    const open = await setup({ url: '/sakuna/disasters/d1' });
    expect(open.el().querySelector('#dz-finals')).toBeNull();
  });

  describe('E6 (25 Dec 2026): the final reports stop being asked for once they are made', () => {
    /** The page of a disaster completed on 30 Sep, once its saved reports were read. */
    const finals = async (over: Partial<Disaster> = {}, extra: Partial<Person> = {}) => {
      const s = await setup({
        url: '/sakuna/disasters/d1',
        who: person({ 'Reports & executive': ['View', 'Generate reports'] }, extra),
        one: item(disaster({ state: 'completed', ended_on: '2026-09-30', completed_at: '2026-09-30T05:00:00Z', ...over })),
      });
      const card = () => s.el().querySelector('#dz-finals')!;
      const words = () => card().textContent!.replace(/\s+/g, ' ');
      const read = () => until(() => !words().includes('Checking which ones are made already…'));
      await read();
      return { ...s, card, words, read };
    };

    it('says which are made and by when they are to be sent, and opens them', async () => {
      const s = await finals();
      expect(s.words()).toContain('Was due 20 Oct 2026');
      expect(s.words()).toContain('A report made for other offices or barangays doesn’t show as made here.');
      const made = (id: string, kind: string) => ({ id, created_at: '2026-10-01T02:00:00Z', manifest: { kind } });
      s.reports.list.mockResolvedValue({ items: [made('dswd', 'evacuation'), made('ocd', 'afteraction')], next_cursor: null });
      await (s.page as unknown as { loadSaved: () => Promise<void> }).loadSaved();
      const rows = Array.from(s.card().querySelectorAll('li')).map((l) => l.textContent!.replace(/\s+/g, ' '));
      expect(rows[1]).toContain('Made: 1 Oct 2026');
      expect(rows[1]).toContain('To DSWD, by 20 Oct 2026.');
      expect(rows[2]).toContain('Made: 1 Oct 2026');
      expect(s.words()).not.toContain('Was due');
      expect(s.words()).not.toContain('doesn’t show as made here');
      expect(
        Array.from(s.card().querySelectorAll('a'))
          .slice(1)
          .map((a) => [a.textContent!.trim(), a.getAttribute('href')]),
      ).toEqual([
        ['Open the evacuation & relief report', '/sakuna/reports-and-executive/library?snapshot=dswd'],
        ['Open the after-action report', '/sakuna/reports-and-executive/library?snapshot=ocd'],
      ]);
    });
    it('one that may not be the final one can be opened and made anew', async () => {
      const s = await finals({ ended_on: '2026-09-28' });
      s.reports.list.mockResolvedValue({
        items: [{ id: 'dswd', created_at: '2026-09-29T02:00:00Z', manifest: { kind: 'evacuation' } }],
        next_cursor: null,
      });
      await (s.page as unknown as { loadSaved: () => Promise<void> }).loadSaved();
      const row = Array.from(s.card().querySelectorAll('li'))[1]!;
      expect(row.textContent).toContain('If not, make a new one.');
      expect(Array.from(row.querySelectorAll('a')).map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
        ['Open the evacuation & relief report', '/sakuna/reports-and-executive/library?snapshot=dswd'],
        ['Make the evacuation & relief report', '/sakuna/reports-and-executive/library?make=evacuation&event=d1'],
      ]);
    });
    it('says so when it can’t know: after a failed read with Try again, and with one barangay’s access', async () => {
      const s = await finals();
      s.reports.list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
      await (s.page as unknown as { loadSaved: () => Promise<void> }).loadSaved();
      expect(s.words()).toContain('Not every saved report could be checked, so one listed as due may be made already.');
      // A date that has passed isn't marked as late while nobody could check.
      expect(s.card().querySelector('.tone-rose')).toBeNull();
      Array.from(s.card().querySelectorAll('button'))
        .find((b) => b.textContent!.trim() === 'Try again')!
        .click();
      await s.read();
      expect(s.words()).not.toContain('could be checked');
      TestBed.resetTestingModule();
      const one = await finals({}, { scope: ['Bangad'] });
      expect(one.words()).toContain('With your access this page can’t tell whether the DSWD and OCD reports are made already.');
      expect(one.reports.list).not.toHaveBeenCalled();
    });
    it('asks for none when the disaster was added here after they were due', async () => {
      const s = await finals({ started_on: '2024-08-12', ended_on: '2024-08-14', completed_at: null });
      expect(s.words()).toContain('This disaster was added here on 24 Sep 2026, after its final reports were due, so none is asked for.');
      expect(s.words()).not.toContain('Was due');
      expect(s.card().querySelector('a')!.getAttribute('href')).toBe('/sakuna/reports-and-executive/library?event=d1');
    });
  });

  it('L1: a completed disaster offers a final SitRep and says what it is', async () => {
    const s = await setup({
      url: '/sakuna/disasters/d1?tab=sitreps',
      who: person({ 'Reports & executive': ['View', 'Generate reports', 'Manage disasters'] }),
      one: item(
        disaster({ state: 'completed', ended_on: '2026-09-30' }),
        120,
        sitrep({ tier: null, every_hours: null, next_due_at: null }),
      ),
    });
    expect(s.text()).toContain('None due: this disaster is completed. A final SitRep saves its figures at the close.');
    expect(button(s, 'Generate final SitRep')).toBeTruthy();
    expect(button(s, 'Generate SitRep')).toBeUndefined();
  });
});

describe('Edge checks (25 Dec 2026): a page left open, and slips of the year', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const type = (root: HTMLElement, sel: string, v: string) => {
    const box = root.querySelector<HTMLInputElement>(sel)!;
    box.value = v;
    box.dispatchEvent(new Event('input'));
  };
  const at = (iso: string) => {
    vi.setSystemTime(new Date(iso));
    TestBed.inject(Clock).tick();
  };
  const openStart = (s: { el: () => HTMLElement }) =>
    Array.from(s.el().querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Start a disaster record')!
      .click();
  const submit = (s: { el: () => HTMLElement }) => s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));

  it('J1: a page opened before midnight starts the form on the new day, and takes that day', async () => {
    vi.setSystemTime(new Date('2026-12-24T15:50:00Z')); // 24 Dec, 11:50 PM in Milagros
    const s = await setup();
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    // 25 Dec, 12:10 AM: nothing told the page yet; opening the form reads the clock.
    vi.setSystemTime(new Date('2026-12-24T16:10:00Z'));
    openStart(s);
    const day = () => s.el().querySelector<HTMLInputElement>('#dz-start')!;
    expect(day().value).toBe('2026-12-25');
    expect(day().max).toBe('2026-12-25');
    type(s.el(), '#dz-name', 'Sample fire');
    pickKind(s.el(), 'fire');
    submit(s);
    await until(() => s.api.create.mock.calls.length > 0);
    expect(s.api.create).toHaveBeenCalledWith(expect.objectContaining({ started_on: '2026-12-25' }));
  });

  it('J1: a form left open past midnight moves on only while it is blank; a day staff picked stays', async () => {
    vi.setSystemTime(new Date('2026-12-24T15:50:00Z'));
    const s = await setup({ url: '/sakuna/disasters?start=1' });
    const day = () => s.el().querySelector<HTMLInputElement>('#dz-start')!;
    expect(day().value).toBe('2026-12-24');
    at('2026-12-24T16:10:00Z');
    expect(day().value).toBe('2026-12-25');
    type(s.el(), '#dz-start', '2026-12-25');
    at('2026-12-25T16:10:00Z');
    expect(day().value).toBe('2026-12-25');
    expect(day().max).toBe('2026-12-26');
  });

  /** What an answer of the disasters reads says of the time: 26 Dec, 10:00 AM in Milagros, in its Date header only. */
  const saysThe26th = () => TestBed.inject(ServerClock).learn({ items: [] }, Date.now(), Date.now(), 'Sat, 26 Dec 2026 02:00:00 GMT');

  it('goes by the server’s day on a computer two days ahead: today is offered, and no later day is taken (live check, 26 Dec 2026)', async () => {
    vi.setSystemTime(new Date('2026-12-28T02:00:00Z'));
    const s = await setup({ url: '/sakuna/disasters?start=1' });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const day = () => s.el().querySelector<HTMLInputElement>('#dz-start')!;
    // No answer told the time yet: the computer's own day.
    expect([day().value, day().max]).toEqual(['2026-12-28', '2026-12-28']);
    type(s.el(), '#dz-name', 'Sample fire');
    pickKind(s.el(), 'fire');
    saysThe26th();
    expect([day().value, day().max]).toEqual(['2026-12-26', '2026-12-26']);
    type(s.el(), '#dz-start', '2026-12-27');
    submit(s);
    expect(s.text()).toContain('The start day can’t be after today.');
    expect(s.api.create).not.toHaveBeenCalled();
    type(s.el(), '#dz-start', '2026-12-26');
    submit(s);
    await until(() => s.api.create.mock.calls.length > 0);
    expect(s.api.create).toHaveBeenCalledWith(expect.objectContaining({ started_on: '2026-12-26' }));
  });

  it('goes by the server’s day on a computer two days behind, also when a disaster is completed (live check, 26 Dec 2026)', async () => {
    vi.setSystemTime(new Date('2026-12-24T02:00:00Z'));
    const s = await setup({ one: item(disaster({ id: 'l9' })) });
    saysThe26th();
    openStart(s);
    expect(s.el().querySelector<HTMLInputElement>('#dz-start')!.value).toBe('2026-12-26');
    expect(s.el().querySelector<HTMLInputElement>('#dz-start')!.max).toBe('2026-12-26');
    await s.go('/sakuna/disasters/l9');
    const done = () =>
      Array.from(s.el().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Mark as completed');
    await until(() => done()?.disabled === false);
    done()!.click();
    await until(() => !!s.el().querySelector('#dz-ended'));
    const end = s.el().querySelector<HTMLInputElement>('#dz-ended')!;
    expect([end.value, end.max]).toEqual(['2026-12-26', '2026-12-26']);
  });

  it('J2: refuses the year 1900 and says why; a drought that began long ago is asked about once', async () => {
    vi.setSystemTime(new Date('2026-12-25T02:00:00Z'));
    const s = await setup({ url: '/sakuna/disasters?start=1' });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    type(s.el(), '#dz-name', 'Sample drought');
    pickKind(s.el(), 'drought');
    type(s.el(), '#dz-start', '1900-01-01');
    submit(s);
    expect(s.text()).toContain('The year 1900 can’t be right.');
    expect(s.el().querySelector('#dz-year-ok')).toBeNull();
    type(s.el(), '#dz-start', '2025-08-01');
    submit(s);
    expect(s.text()).toContain('Is this the right year? 1 Aug 2025 is more than a year ago.');
    expect(s.api.create).not.toHaveBeenCalled();
    const yes = s.el().querySelector<HTMLInputElement>('#dz-year-ok')!;
    yes.checked = true;
    yes.dispatchEvent(new Event('change'));
    expect(s.text()).not.toContain('Is this the right year?');
    submit(s);
    await until(() => s.api.create.mock.calls.length > 0);
    expect(s.api.create.mock.calls[0][0]).toEqual({
      client_uuid: expect.any(String),
      name: 'Sample drought',
      hazard: 'drought',
      level: 'none',
      started_on: '2025-08-01',
      state: 'active',
    });
  });

  it('R2: a SitRep that falls due while the page is open turns overdue without a reload', async () => {
    vi.setSystemTime(new Date('2026-12-25T09:30:00Z')); // 5:30 PM
    const sr = sitrep({ next_due_at: '2026-12-25T10:00:00Z', overdue: false });
    const s = await setup({ list: [item(disaster(), 120, sr)], one: item(disaster(), 120, sr) });
    const words = () => s.el().querySelector('.drow .due')!.textContent!.replace(/\s+/g, ' ').trim();
    expect(words()).toBe('Due in 30 min');
    at('2026-12-25T10:05:00Z');
    expect(words()).toBe('Overdue, due 5 min ago');
    expect(s.el().querySelectorAll('.drow .due.late').length).toBe(1);
    // The disaster's own SitReps tab says it too.
    vi.setSystemTime(new Date('2026-12-25T09:30:00Z'));
    TestBed.inject(Clock).tick();
    await s.go('/sakuna/disasters/d1?tab=sitreps');
    await until(
      () => !!s.el().querySelector('.due.big'),
      () => s.el(),
    );
    expect(s.el().querySelector('.due.big')!.classList.contains('late')).toBe(false);
    at('2026-12-25T10:05:00Z');
    expect(s.el().querySelector('.due.big')!.textContent).toContain('Overdue: SitRep 3 was due 5 min ago');
  });

  it('K2: "nino " finds the disaster named with Niño', async () => {
    vi.setSystemTime(new Date('2026-12-25T02:00:00Z'));
    const s = await setup({
      list: [
        item(disaster({ name: 'Flooding with Tropical Storm Niño' }), 1, null),
        item(disaster({ id: 'd2', name: 'Sample fire' }), 1, null),
      ],
    });
    const names = () => Array.from(s.el().querySelectorAll('.drow .dname')).map((h) => h.textContent!.trim());
    expect(names()).toHaveLength(2);
    type(s.el(), 'input[type="search"]', 'nino ');
    expect(names()).toEqual(['Flooding with Tropical Storm Niño']);
  });
});
