import { SakunaAnalyticsApi } from '../../core/sakuna-analytics-api';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter, convertToParamMap } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, of } from 'rxjs';
import { routes } from '../../app.routes';
import { AccessService, Person } from '../../core/access';
import { CommandApi, CommandBundle, CommandCase } from '../../core/command-api';
import { EvacBundle, EvacuationApi } from '../../core/evacuation-api';
import { API_SESSION_KEY } from '../../core/session';
import { LiveCommandPage } from '../live/command-live';
import { LiveEvacuees } from '../live/evacuees';
import { until } from '../../../testing/until';
import { IncidentPanel } from './incident-panel';

/** FE-06: Command & response and Evacuee monitoring on the board kit, in both builds. */

const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
const context = {
  person_id: 'staff',
  offices: [{ id: 'office', name: 'Sample office' }],
  barangays: [{ id: 'b1', name: 'Tawad' }],
  event_ids: null,
  server_time: '2026-11-09T00:00:00Z',
  media: {
    citizen: files,
    staff: files,
    video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
    originals: 'private',
    malware_scan: 'sample',
  },
};
const location = { mode: 'manual', description: 'Sample reported area', lat: null, lng: null, accuracy_m: null, observed_at: null };
const fields = (title: string) => ({
  type: 'flood',
  title,
  reported_urgency: 'high',
  description: 'Sample',
  people: null,
  households: 2,
  location,
  relation: { kind: 'none', reported_id: '', source: '' },
  evidence_ids: [],
});
const cmdCase = (id: string, phase: string): CommandCase =>
  ({
    id,
    version: 1,
    created_at: '2026-11-09T00:00:00Z',
    updated_at: '2026-11-09T00:00:00Z',
    incident_id: id,
    ref: 'IR-2026-' + String(parseInt(id, 36)).padStart(4, '0'),
    owner_user_id: null,
    office_id: 'office',
    barangay_id: 'b1',
    barangay: 'Tawad',
    event_id: null,
    intake: fields('Sample ' + id),
    assessment: fields('Sample ' + id),
    reporter: 'Sample reporter',
    intake_source: 'citizen',
    phase,
    legacy_origin: null,
    content_revision: 1,
    verified_revision: null,
    triage: null,
    response_revision: 0,
    receiving_status: 'not_requested',
    evacuees_transported: false,
    closure: null,
    active_assignment_id: null,
    response_evidence_ids: [],
  }) as unknown as CommandCase;
const commandPerson = (actions: string[]): Person => ({
  id: 'staff',
  name: 'Synthetic',
  role: 'test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['incident-reports', 'command-and-response'], items: { 'Command & response': actions } } },
});

async function command(view: string, actions: string[], id: string | null = null) {
  localStorage.clear();
  const current = signal(commandPerson(actions));
  const api = {
    context: vi.fn().mockResolvedValue(context),
    events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    list: vi.fn().mockResolvedValue({ items: [cmdCase('a', 'received'), cmdCase('b', 'validated')], next_cursor: null }),
    overview: vi.fn().mockResolvedValue({
      phases: { received: 4, validated: 2 },
      scope: { office_ids: null, barangay_ids: [], event_ids: null },
      resources: null,
      centres: null,
      stock: null,
      advisory_coverage: null,
      dependencies: [],
    }),
    legacy: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    get: vi.fn().mockResolvedValue({
      incident: cmdCase('a', 'received'),
      evidence: [],
      evidence_digest: 'd',
      dependencies: {},
    } as unknown as CommandBundle),
    history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    assignments: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    getHandoff: vi.fn().mockResolvedValue(null),
  };
  TestBed.configureTestingModule({
    imports: [LiveCommandPage],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
      { provide: CommandApi, useValue: api },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap(id ? { id } : {})) } },
    ],
  });
  const fixture = TestBed.createComponent(LiveCommandPage);
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, api, page: fixture.componentInstance };
}

describe('FE-06 Command & response board (API builds)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('shows the queue as a list with the first incident in the panel, phase options with the server totals, and its next step', async () => {
    const { fixture, el } = await command('queue', ['View', 'Verify']);
    await until(
      () =>
        !fixture.componentInstance.busy() &&
        (el.textContent ?? '').includes('IR-2026-0011') &&
        !!el.querySelector('select[aria-label="Phase"] option')?.textContent?.includes('('),
      () => fixture.detectChanges(),
    );
    // One bar per page (owner, 11 Dec 2026): the phases are a dropdown beside Event, each with its server total.
    // 020f454 (14 Dec 2026): each phase also names the resident's word in the app, as the incident register does.
    expect(
      Array.from(el.querySelectorAll('select[aria-label="Phase"] option'))
        .map((o) => o.textContent!.replace(/\s+/g, ' ').trim())
        .slice(0, 3),
    ).toEqual(['Any phase (6)', 'Received (4)', 'Validated (2)']);
    const panel = el.querySelector('aside.bpanel')!;
    expect(panel.querySelector('h2')?.textContent).toBe('Sample a');
    expect(panel.querySelector('a.btn.primary')?.getAttribute('href')).toBe('/sakuna/command-and-response/validate/a');
    // Edge check K3 (25 Dec 2026): what was reported is in the panel, so the report need not be opened to read it.
    expect(panel.querySelector('.said')!.textContent).toBe('What was reportedSample');
    // It is for the screen only: the browser's own Print leaves it out.
    const css = ((IncidentPanel as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles ?? []).join('\n');
    expect(css).toMatch(/@media print\s*\{\s*\.said\[[^\]]+\]\s*\{\s*display:\s*none/);
    // Test matrix C5.2: View and Verify only, so no "Add a report" (the intake needs Edit).
    expect(Array.from(el.querySelectorAll('app-board-tabs a')).map((a) => a.childNodes[0].textContent!.trim())).toEqual([
      'Reports',
      'Incident queue',
      'Command overview',
      'Teams & assets',
    ]);
    expect(el.querySelector('app-board-tabs a.on')?.childNodes[0].textContent?.trim()).toBe('Incident queue');
    expect(Array.from(el.querySelectorAll('.bfig dt')).map((d) => d.textContent)).toEqual([
      'Active incidents',
      'Waiting to be validated',
      'Responding',
      'Waiting for approval',
    ]);
    // Picking the second row moves the panel; Validated without Dispatch offers only the incident itself.
    el.querySelectorAll<HTMLButtonElement>('table.blist button.rowpick')[1].click();
    fixture.detectChanges();
    expect(panel.querySelector('h2')?.textContent).toBe('Sample b');
    expect(Array.from(panel.querySelectorAll('app-incident-panel .foot a')).map((a) => a.textContent!.replace(/\s+/g, ' ').trim())).toEqual(
      ['Open report IR-2026-0011'],
    );
  });

  it('keeps the queue when the phase totals cannot be read (the phase options just have no counts)', async () => {
    const { fixture, el, api } = await command('queue', ['View']);
    api.overview.mockRejectedValue(new Error('offline'));
    await until(
      () => !fixture.componentInstance.busy() && (el.textContent ?? '').includes('IR-2026-0010'),
      () => fixture.detectChanges(),
    );
    const options = Array.from(el.querySelectorAll('select[aria-label="Phase"] option')).map((o) => o.textContent!.trim());
    expect(options[0]).toBe('Any phase');
    expect(options.some((t) => /\(\d+\)/.test(t))).toBe(false);
    expect(fixture.componentInstance.error()).toBe('');
  });

  it('owner (16 Dec 2026): the Command overview opens under the same banner and tabs as the other sections', async () => {
    const { fixture, el } = await command('command', ['View']);
    await until(
      () => !fixture.componentInstance.busy() && !!el.querySelector('app-board-tabs a.on'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('app-board-tabs a.on')?.childNodes[0].textContent?.trim()).toBe('Command overview');
    expect(el.querySelector('.pagehead')).toBeNull();
    expect(el.querySelector('dl.figcards')).toBeNull();
  });

  it("opens an incident (the Incident reports board's Open report) with that report selected in the panel", async () => {
    const { fixture, el, api } = await command('incident', ['View', 'Verify'], 'a');
    await until(
      () => !fixture.componentInstance.busy() && !!el.querySelector('aside.bpanel h2'),
      () => fixture.detectChanges(),
    );
    expect(api.get).toHaveBeenCalledWith('a', expect.anything());
    const panel = el.querySelector('aside.bpanel')!;
    expect(panel.getAttribute('aria-label')).toBe('Selected report');
    // Redesign 2 (8 Dec 2026): the reference heads the page, under the incident's name; a back link to the Incident
    // reports list replaces the group chips; the incident's own screens are one row of stages, the open one marked.
    expect(el.querySelector('.pagehead .csub')?.textContent).toContain('IR-2026-0010');
    expect(el.querySelector('.pagehead a.back')?.getAttribute('href')).toBe('/sakuna/incident-reports');
    expect(el.querySelector('app-board-tabs')).toBeNull();
    // Redesign A (16 Dec 2026): the six workflow steps one under the other, the report open; its chat is in the header.
    const steps = el.querySelectorAll('ol.csteps > li.cstep');
    expect(steps).toHaveLength(6);
    expect(steps[0].classList).toContain('open');
    expect(el.querySelector('.pagehead .phact a[href="/sakuna/command-and-response/chat/a"]')).not.toBeNull();
  });
});

const evacPerson = (): Person => ({
  id: 'actor',
  name: 'Synthetic staff',
  role: 'Viewer',
  superAdmin: false,
  scope: ['Bacolod'],
  tabs: { sakuna: { subs: ['evacuee-monitoring', 'centre-profiles'], items: { 'Evacuee monitoring': ['View', 'Manage evacuation'] } } },
});
const evacFamily = (id: string, name: string, current = true): EvacBundle => ({
  aggregate: {
    id,
    version: 1,
    created_at: 'now',
    updated_at: 'now',
    family_id: 'f-' + id,
    household_id: 'h-' + id,
    owner_account_id: 'o',
    owner_user_id: 'u',
    barangay_id: 'b',
    office_id: 'office',
    state: { stays: [], transfers: [] },
  },
  display: { family_name: name, members: [{ member_id: 'm', name: 'Synthetic head', is_head: true }] },
  office: { id: 'office', name: 'Sample office' },
  server_time: '2026-10-16T00:00:00Z',
  freshness: 'server_rechecked',
  dependencies: { admission: 'unavailable', relief: 'unavailable' },
  private_needs: null,
  identity_current: current,
});

describe('FE-06 Evacuee monitoring board (API builds)', () => {
  it('lists the registry with the selected family in the panel and its next steps', async () => {
    sessionStorage.setItem(API_SESSION_KEY, JSON.stringify({ token: 'synthetic-unit-session', sessionId: 'session-a' }));
    const current = signal(evacPerson());
    const api = {
      context: vi.fn().mockResolvedValue({
        office_ids: ['office'],
        receiving_centre_ids: [],
        admission: 'unavailable',
        relief: 'unavailable',
        server_time: 'now',
      }),
      list: vi.fn().mockResolvedValue({
        items: [evacFamily('r1', 'Synthetic family one'), evacFamily('r2', 'Synthetic family two', false)],
        next_cursor: 'more',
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
          useValue: { current, signedIn: current, viewingAs: signal(false), scopeFilter: signal('ALL'), barangaysFor: () => null },
        },
        { provide: EvacuationApi, useValue: api },
        // Board 4's centre figures and family needs read the centre analytics (none here: an older server).
        { provide: SakunaAnalyticsApi, useValue: { centres: vi.fn().mockResolvedValue({ contract: 'x', not_available: [] }) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveEvacuees);
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => !fixture.componentInstance.busy() && !!el.querySelector('aside.bpanel h2'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('aside.bpanel h2')?.textContent).toBe('Synthetic family one');
    expect(Array.from(el.querySelectorAll('.bfig')).map((f) => f.textContent!.trim())).toEqual([
      'Registered families2+',
      // FI-19/FI-51 (24 Dec 2026): status figures that open the list narrowed to that status.
      'Checked in now0+',
      'In transit0+',
      'Family details changed1',
    ]);
    expect(Array.from(el.querySelectorAll('aside.bpanel .bfoot a')).map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/evacuee-monitoring/r1/arrival',
      '/sakuna/evacuee-monitoring/family/r1',
    ]);
    el.querySelectorAll<HTMLButtonElement>('table.blist button.rowpick')[1].click();
    fixture.detectChanges();
    expect(el.querySelector('aside.bpanel h2')?.textContent).toBe('Synthetic family two');
    expect(el.querySelector('aside.bpanel .tag')?.textContent).toContain('The family’s details changed');
    expect(Array.from(el.querySelectorAll('app-board-tabs a')).map((a) => a.childNodes[0].textContent!.trim())).toEqual([
      'Centers',
      'Evacuees',
      'Receiving',
      'Family profiling',
    ]);
    expect(el.querySelector('app-board-tabs a.on')?.childNodes[0].textContent?.trim()).toBe('Evacuees');
    sessionStorage.clear();
  });
});

describe('FE-06 boards in the sample-data build', () => {
  async function open(url: string) {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('sa');
    await harness.navigateByUrl(url);
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    return harness.routeNativeElement!.ownerDocument.body;
  }

  it('the command queue is a list with the selected incident and its next step; the shell row gives way to chips', async () => {
    const body = await open('/sakuna/command-and-response/queue');
    expect(body.querySelector('main nav.grouptabs')).toBeNull();
    expect(body.querySelector('main app-board-tabs a.on')?.childNodes[0].textContent?.trim()).toBe('Incident queue');
    const panel = body.querySelector('main aside.bpanel')!;
    expect(panel.querySelector('.ref')?.textContent).toBe('INC-EX-001');
    expect(panel.querySelector('a.btn.primary')?.getAttribute('href')).toBe('/sakuna/command-and-response/validate/INC-EX-001');
  });

  it('the Command overview leads Back too (Incident reports when opened directly)', async () => {
    const body = await open('/sakuna/command-and-response');
    const back = body.querySelector<HTMLAnchorElement>('main a.back')!;
    expect(back.textContent?.trim()).toBe('Back');
    expect(back.getAttribute('href')).toBe('/sakuna/incident-reports');
  });

  it('an incident opens with its workflow chips and the report in the panel', async () => {
    const body = await open('/sakuna/command-and-response/incident/INC-EX-001');
    expect(body.querySelector('main aside.bpanel[aria-label="Selected report"] .ref')?.textContent).toBe('INC-EX-001');
    const steps = body.querySelector('main app-board-tabs[label="Incident workflow"]')!;
    expect(steps.querySelector('a.on')?.childNodes[0].textContent?.trim()).toBe('Incident detail');
  });

  it('evacuee monitoring opens on its board with the Evacuation centers chips (sample tabs only)', async () => {
    const body = await open('/sakuna/evacuee-monitoring');
    expect(body.querySelector('main h1')?.textContent).toBe('Evacuee registration and monitoring');
    expect(Array.from(body.querySelectorAll('main app-board-tabs a')).map((a) => a.childNodes[0].textContent!.trim())).toEqual([
      'Centers',
      'Map',
      'Configuration',
      'Evacuees',
    ]);
    expect(body.querySelector('main app-board-tabs a.on')?.childNodes[0].textContent?.trim()).toBe('Evacuees');
  });
});
