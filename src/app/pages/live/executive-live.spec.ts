import { TestBed } from '@angular/core/testing';
import { signal, type WritableSignal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { until } from '../../../testing/until';
import { asTyped } from '../../../testing/typed';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import {
  ExecutiveApi,
  ExecutiveContext,
  ExecutiveImprovement,
  ExecutiveKind,
  ExecutiveParams,
  ExecutiveReport,
} from '../../core/executive-api';
import { LiveExecutivePage, reportFileName } from './executive-live';
import { DisastersApi } from '../../core/disasters-api';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
const person: Person = {
  id: 'synthetic',
  name: 'Synthetic staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['reports-and-executive'],
      items: { 'Reports & executive': ['View', 'Generate reports', 'Export reports', 'Edit improvements', 'Close improvements'] },
    },
  },
};
const context: ExecutiveContext = {
  person_id: 'synthetic',
  offices: [{ id: 'office', name: 'Synthetic office' }],
  barangays: [{ id: 'barangay', name: 'Synthetic barangay' }],
  events: [{ id: 'event', name: 'Synthetic event', started_on: '2026-10-15' }],
  roles: [],
};
const report = (): ExecutiveReport => ({
  id: 'report',
  version: 1,
  created_at: '2026-10-15T01:00:00Z',
  updated_at: '2026-10-15T01:00:00Z',
  manifest_sha256: 'hash',
  manifest: {
    schema_version: 'S09-1',
    kind: 'damage',
    params: {
      kind: 'damage',
      event_id: 'event',
      office_ids: ['office'],
      barangay_ids: ['barangay'],
      from: '2026-10-15T00:00:00Z',
      through: '2026-10-15T01:00:00Z',
      cutoff: null,
    },
    effective_cutoff: '2026-10-15T01:00:00Z',
    cutoff_mode: 'current_atomic',
    generated_at: '2026-10-15T01:00:00Z',
    event_name: 'SYNTHETIC-PROTECTED-EVENT',
    display_timezone: 'Asia/Manila',
    interval_semantics: 'inclusive',
    scope_key: 'scope',
    units_policy: 'separate_units_and_loss_categories',
    metrics: [],
    provenance: [],
    dependencies: [],
    improvements: [],
  },
});
function setup(get: () => Promise<ExecutiveReport>) {
  const actor = signal(structuredClone(person));
  TestBed.configureTestingModule({
    imports: [LiveExecutivePage],
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({ snapshot: 'report' })) } },
      { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
      {
        provide: ExecutiveApi,
        useValue: { context: async () => context, get, list: async () => ({ items: [report()], next_cursor: null }) },
      },
    ],
  });
  const fixture = TestBed.createComponent(LiveExecutivePage);
  return { actor, fixture, page: fixture.componentInstance };
}
describe('S09 protected actor boundary', () => {
  it('distinguishes an uncommitted DOM date value from an actual input event', async () => {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.startMake('damage');
    fixture.detectChanges();
    await fixture.whenStable();
    const before = page.params().from;
    const input = fixture.nativeElement.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    input.value = '2026-11-03T08:00';
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(input.value).toBe('2026-11-03T08:00');
    expect(page.params().from).toBe(before);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.params().from).toBe('2026-11-03T00:00:00.000Z');
  });
  it('uses committed datetime input events in the exact generated request', async () => {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.startMake('damage');
    fixture.detectChanges();
    await fixture.whenStable();
    const inputs = fixture.nativeElement.querySelectorAll('input[type="datetime-local"]') as NodeListOf<HTMLInputElement>;
    inputs[0].value = '2026-11-03T08:00';
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    inputs[1].value = '2026-11-03T21:00';
    inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.params().from).toBe('2026-11-03T00:00:00.000Z');
    expect(page.params().through).toBe('2026-11-03T13:00:00.000Z');
    const generate = vi.fn(async (_params: ExecutiveParams) => report());
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    await page.generate();
    expect(generate.mock.calls[0][0]).toMatchObject({
      from: '2026-11-03T00:00:00.000Z',
      through: '2026-11-03T13:00:00.000Z',
      cutoff: null,
    });
  });
  it('captures generation authority and exact request until dispatch, and refuses View as writes', async () => {
    const { actor, fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    let guard!: () => boolean;
    const generate = vi.fn(async (_p: ExecutiveParams, _key: string, g: () => boolean) => {
      guard = g;
      expect(g()).toBe(true);
      return report();
    });
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    page.startMake('damage');
    await page.generate();
    expect(guard()).toBe(true);
    page.setParam('event_id', 'other-event');
    expect(guard()).toBe(false);
    page.useSavedParams();
    await page.generate();
    actor.set({ ...person, tabs: {} });
    expect(guard()).toBe(false);
    actor.set(structuredClone(person));
    (page.access as unknown as { viewingAs: () => boolean }).viewingAs = () => true;
    const before = generate.mock.calls.length;
    await page.generate();
    expect(generate.mock.calls.length).toBe(before);
  });
  it('compares frozen parameters by values across server key order and equivalent timezone representation', async () => {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    const saved = page.report()!;
    // The saved report's own settings (Make it again moves the period to now, F4.12).
    page.params.set(structuredClone(saved.manifest.params));
    let guard!: () => boolean;
    (page.api as unknown as { generate: unknown }).generate = vi.fn(async (_p: ExecutiveParams, _key: string, g: () => boolean) => {
      guard = g;
      return saved;
    });
    await page.generate();
    page.params.set({
      event_id: 'event',
      kind: 'damage',
      barangay_ids: ['barangay'],
      office_ids: ['office'],
      cutoff: null,
      through: '2026-10-15T09:00:00+08:00',
      from: '2026-10-15T08:00:00+08:00',
    });
    expect(guard()).toBe(true);
    page.setParam('event_id', 'different-event');
    expect(guard()).toBe(false);
    expect(page.report()).toBe(saved);
  });
  it('keeps current scoped sources out of historical and unsupported templates without reinterpreting a saved damage report', async () => {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    const saved = page.report();
    page.setParam('kind', 'vulnerability');
    page.setSourceBasis('current_scoped');
    page.setKnowledgeMode('historical');
    expect(page.knowledgeMode()).toBe('current');
    expect(page.params().cutoff).toBeNull();
    expect(page.params().source_basis).toBe('current_scoped');
    expect(page.report()).toBe(saved);
    expect(page.report()?.manifest.schema_version).toBe('S09-1');
    page.setParam('kind', 'damage');
    expect(page.params().source_basis).toBeUndefined();
    page.useSavedParams();
    // F4.12 (24 Dec 2026): the same settings, with the period (just as long) ending now.
    const again = page.params();
    expect({ ...again, from: saved!.manifest.params.from, through: saved!.manifest.params.through }).toEqual(saved!.manifest.params);
    expect(Date.now() - Date.parse(again.through)).toBeLessThan(5000);
    expect(Date.parse(again.through) - Date.parse(again.from)).toBe(3600000);
    expect(page.currentScoped()).toBe(false);
  });
  it('rejects an explicit historical cutoff in current scoped mode before any generation request', async () => {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    const generate = vi.fn(async () => report());
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    page.startMake('situation');
    page.setParam('cutoff', '2026-10-15T01:00:00Z');
    await page.generate();
    expect(generate).not.toHaveBeenCalled();
    expect(page.error()).toContain('Current scoped sources require');
    expect(page.report()?.id).toBe('report');
  });
  it('retains historical mode and frozen output when a cutoff is cleared or invalid, and never generates current knowledge implicitly', async () => {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    const generate = vi.fn(async (_params: ExecutiveParams, _key: string) => report());
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    const saved = page.report();
    page.startMake('damage');
    // The period ends before the cut-off used below.
    page.setParam('from', '2026-10-14T00:00:00.000Z');
    page.setParam('through', '2026-10-15T00:00:00.000Z');
    page.setKnowledgeMode('historical');
    page.setTime('cutoff', '');
    fixture.detectChanges();
    expect(page.knowledgeMode()).toBe('historical');
    expect(fixture.nativeElement.textContent).toContain('Past cut-off time');
    expect(fixture.nativeElement.textContent).not.toContain('PHT');
    await page.generate();
    expect(generate).not.toHaveBeenCalled();
    expect(page.report()).toBe(saved);
    expect(page.error()).toContain('A past cutoff time is needed');
    page.setTime('cutoff', 'invalid');
    await page.generate();
    expect(generate).not.toHaveBeenCalled();
    expect(page.knowledgeMode()).toBe('historical');
    page.setTime('cutoff', '2026-10-15T09:00');
    await page.generate();
    expect(generate.mock.calls[0][0].cutoff).toBe('2026-10-15T01:00:00.000Z');
    page.setKnowledgeMode('current');
    await page.generate();
    expect(generate.mock.calls[1][0].cutoff).toBeNull();
  });
  it('clears frozen snapshots, source/private plan caches and visible text on grant removal', async () => {
    const { actor, fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    expect(fixture.nativeElement.textContent).toContain('SYNTHETIC-PROTECTED-EVENT');
    actor.set({ ...person, tabs: {} });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.report()).toBeNull();
    expect(page.selectedPlan()).toBeNull();
    expect(page.source()).toBeNull();
    expect(page.history()).toEqual([]);
    expect(fixture.nativeElement.textContent).not.toContain('SYNTHETIC-PROTECTED-EVENT');
  });
  it('ignores a late snapshot read after access changes', async () => {
    let resolve!: (r: ExecutiveReport) => void, started!: () => void;
    const pending = new Promise<ExecutiveReport>((r) => (resolve = r)),
      requested = new Promise<void>((r) => (started = r));
    const { actor, fixture, page } = setup(() => {
      started();
      return pending;
    });
    fixture.detectChanges();
    await requested;
    actor.set({ ...person, tabs: {} });
    fixture.detectChanges();
    resolve(report());
    await pending;
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.report()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('SYNTHETIC-PROTECTED-EVENT');
  });
});

describe('AC 1.3 office assignment hint on the report library', () => {
  async function render(offices: number, items: ExecutiveReport[] = []) {
    const actor = signal(structuredClone(person)),
      hint = officeHint({ offices, extra: null });
    const api = {
      context: async () => (items.length ? context : { ...context, offices: [] }),
      list: vi.fn().mockResolvedValue({ items, next_cursor: null }),
    };
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
        { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false, mode: 'api' } },
        { provide: ExecutiveApi, useValue: api },
        hint.provider,
      ],
    });
    const fixture = TestBed.createComponent(LiveExecutivePage);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () =>
        !!fixture.componentInstance.context() &&
        !fixture.componentInstance.busy() &&
        (items.length ? fixture.componentInstance.reports().length > 0 : text().includes('No report yet')),
      () => fixture.detectChanges(),
    );
    if (!items.length) await settleHint(fixture, hint.asked);
    else {
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, hint };
  }
  afterEach(() => vi.restoreAllMocks());
  it('explains an empty library to staff with Reports & executive but no office', async () => {
    const { fixture, hint } = await render(0);
    expect(hint.asked).toEqual(['report']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain('report library (Reports) shows only records from the offices assigned to you');
  });
  it('stays hidden once an office is assigned', async () => {
    const { fixture } = await render(1);
    expect(hintText(fixture)).toBe('');
  });
  it('is not on a library that has snapshots', async () => {
    const { fixture } = await render(0, [report()]);
    expect(hintText(fixture)).toBe('');
  });
});

// Sakuna step 3 (Kim, 19 Nov 2026): "Generate SitRep" on a disaster opens the situation report with that disaster,
// every office and barangay the person may use, and the period since the last SitRep.
describe('Sakuna step 3: Generate SitRep preset', () => {
  it('chooses the disaster, every office and barangay, and the period since the last SitRep', async () => {
    const actor = signal(structuredClone(person));
    const ctx: ExecutiveContext = {
      ...context,
      offices: [...context.offices, { id: 'office2', name: 'Second sample office' }],
      barangays: [...context.barangays, { id: 'barangay2', name: 'Second sample barangay' }],
      events: [{ id: 'older', name: 'Older sample event', started_on: '2026-09-01' }, ...context.events],
    };
    const query = convertToParamMap({ make: 'situation', event: 'event', from: '2026-10-15T00:00:00Z' });
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(query) } },
        { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
        {
          provide: ExecutiveApi,
          useValue: { context: async () => ctx, get: async () => report(), list: async () => ({ items: [], next_cursor: null }) },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveExecutivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    await until(
      () => !page.busy() && page.pop() === 'make',
      () => fixture.detectChanges(),
    );
    expect(page.params()).toMatchObject({
      kind: 'situation',
      event_id: 'event',
      office_ids: ['office', 'office2'],
      barangay_ids: ['barangay', 'barangay2'],
      source_basis: 'current_scoped',
      from: '2026-10-15T00:00:00.000Z',
    });
  });
});
// Live test F4.1 (24 Dec 2026): the library opened on a completed disaster while two were still going on.
describe('Live test F4.1: the reports library opens on a disaster still going on', () => {
  async function open(events: ExecutiveContext['events'], states: Record<string, string> = {}) {
    const actor = signal(structuredClone(person));
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
        { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
        {
          provide: ExecutiveApi,
          useValue: {
            context: async () => ({ ...context, events }),
            get: async () => report(),
            list: async () => ({ items: [], next_cursor: null }),
          },
        },
        {
          provide: DisastersApi,
          useValue: { list: async () => ({ items: Object.entries(states).map(([id, state]) => ({ disaster: { id, state } })) }) },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveExecutivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    await until(
      () => !page.busy() && !!page.scope(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page, el: fixture.nativeElement as HTMLElement };
  }
  const flood = { id: 'flood', name: 'Sample shear line flooding', started_on: '2026-12-20' },
    typhoon = { id: 'typhoon', name: 'Sample typhoon', started_on: '2026-12-18' };
  it('lists the open disasters first, marks the ended ones, and opens on an open one', async () => {
    const { page, el } = await open([
      { ...typhoon, state: 'active', open: true, ended_on: null },
      { ...flood, state: 'completed', open: false, ended_on: '2026-12-22' },
    ]);
    expect(page.scope()!.event_id).toBe('typhoon');
    expect(page.context()!.events.map((e) => e.id)).toEqual(['typhoon', 'flood']);
    const options = [...el.querySelectorAll('select[aria-label=Disaster] option')].map((o) => o.textContent!.trim());
    expect(options).toEqual(['Sample typhoon', 'Sample shear line flooding (ended)']);
  });
  it('live run L1.2: with an older server, New report lists the current disasters first, newest first, by the register', async () => {
    const drought = { id: 'drought', name: 'Sample drought', started_on: '2026-12-21' },
      storm = { id: 'storm', name: 'Sample storm', started_on: '2026-12-19' };
    const { fixture, page, el } = await open([typhoon, drought, flood, storm], {
      typhoon: 'active',
      storm: 'monitoring',
      drought: 'completed',
      flood: 'completed',
    });
    expect(page.scope()!.event_id).toBe('storm');
    page.startMake('damage');
    fixture.detectChanges();
    await until(
      () => el.querySelectorAll('select[name="report-event"] option').length === 4,
      () => fixture.detectChanges(),
    );
    expect([...el.querySelectorAll('select[name="report-event"] option')].map((o) => o.textContent!.trim())).toEqual([
      'Sample storm',
      'Sample typhoon',
      'Sample drought (ended)',
      'Sample shear line flooding (ended)',
    ]);
    expect(page.params().event_id).toBe('storm');
  });
  it('an older server that doesn’t say opens on the newest disaster, as before', async () => {
    const { page } = await open([typhoon, flood]);
    expect(page.scope()!.event_id).toBe('flood');
    expect(page.eventLabel(flood)).toBe('Sample shear line flooding');
  });
});
// Owner, 16 Dec 2026: the first office and barangay were ticked already, so they got into reports by mistake.
describe('The report area starts as everything, said openly', () => {
  async function open() {
    const { fixture, page } = setup(async () => report());
    fixture.detectChanges();
    await until(
      () => !!page.report() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.context.set({
      ...context,
      offices: [...context.offices, { id: 'office2', name: 'Second sample office' }],
      barangays: [...context.barangays, { id: 'barangay2', name: 'Second sample barangay' }],
    });
    fixture.detectChanges();
    return { fixture, page, el: fixture.nativeElement as HTMLElement };
  }
  it('chooses every office and barangay the person may use, and says so', async () => {
    const { page, fixture, el } = await open();
    page.startMake('damage');
    expect(page.params()).toMatchObject({ office_ids: ['office', 'office2'], barangay_ids: ['barangay'] });
    page.pickMakeArea('');
    expect(page.params().barangay_ids).toEqual(['barangay', 'barangay2']);
    expect(page.makeArea()).toBe('');
    fixture.detectChanges();
    expect(el.querySelector('[name="report-area"] option')?.textContent).toBe('All 2');
    page.pickMakeArea('barangay2');
    expect([page.makeArea(), page.params().barangay_ids]).toEqual(['barangay2', ['barangay2']]);
    page.pickMakeArea('some');
    expect([page.makeArea(), page.params().barangay_ids]).toEqual(['some', []]);
  });
  it('asks for an office before it sends a request for none', async () => {
    const { page } = await open();
    const generate = vi.fn();
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    page.chooseAll('office_ids', false);
    await page.generate();
    expect(generate).not.toHaveBeenCalled();
    expect(page.error()).toBe('Choose a disaster and at least one office and barangay.');
  });
});

// Owner, 18 Dec 2026: six cards, the open report as charts, and one pop-up for each form.
describe('Reports: six cards, one place to make a report', () => {
  const saved = (id: string, kind: ExecutiveKind, hour: number): ExecutiveReport => {
    const r = report();
    r.id = id;
    r.created_at = `2026-10-15T0${hour}:00:00Z`;
    r.manifest.kind = kind;
    r.manifest.params.kind = kind;
    return r;
  };
  const plan = (id: string, stage: string, due: string) =>
    ({
      id,
      version: 1,
      stage,
      office_id: 'office',
      barangay_id: 'barangay',
      completion: stage === 'completed' ? 'Checked at the drill' : null,
      completed_at: stage === 'completed' ? '2026-10-20T00:00:00Z' : null,
      plan: {
        finding: 'Sample finding ' + id,
        observed_at: '2026-10-15T00:00:00Z',
        evidence: 'Sample',
        owner_role_id: 'role',
        due,
        success_measure: 'Sample measure',
      },
    }) as unknown as ExecutiveImprovement;
  async function library(
    items: ExecutiveReport[],
    query: Record<string, string> = {},
    plans: ExecutiveImprovement[] = [],
    has: Partial<ExecutiveContext> = {},
    disaster: () => Promise<object> = async () => ({ sitrep: null }),
  ) {
    const actor = signal(structuredClone(person)),
      params = new BehaviorSubject(convertToParamMap(query));
    const api = {
      context: async () => ({ ...context, ...has, roles: [{ id: 'role', title: 'Sample role', office: 'Synthetic office' }] }),
      list: vi.fn(async () => ({ items, next_cursor: null as string | null })),
      get: vi.fn(async (id: string) => items.find((r) => r.id === id)!),
      improvements: vi.fn(async () => ({ items: plans, next_cursor: null })),
      improvement: vi.fn(async (id: string) => plans.find((p) => p.id === id)!),
      history: vi.fn(async () => ({ items: [], next_cursor: null })),
      compare: vi.fn(async () => ({ compatible: true, reason: '', rows: [] })),
      create: vi.fn(),
      close: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: ActivatedRoute, useValue: { queryParamMap: params } },
        { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
        { provide: ExecutiveApi, useValue: api },
        { provide: DisastersApi, useValue: { list: async () => ({ items: [] }), get: disaster } },
        officeHint({ offices: 1, extra: null }).provider,
      ],
    });
    // The page follows the address: what it navigates to comes back as its query.
    const went = vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_to, extras) => {
      params.next(convertToParamMap((extras?.queryParams as Record<string, string>) ?? {}));
      return true;
    });
    const fixture = TestBed.createComponent(LiveExecutivePage),
      page = fixture.componentInstance,
      el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await until(
        () => !!page.context() && !page.busy(),
        () => fixture.detectChanges(),
      );
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    return { fixture, page, el, api, went, params, settle };
  }
  const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const press = (root: ParentNode, name: string | RegExp) =>
    Array.from(root.querySelectorAll('button'))
      .find((b) => (typeof name === 'string' ? words(b) === name : name.test(b.getAttribute('aria-label') ?? '')))!
      .click();
  afterEach(() => vi.restoreAllMocks());

  it('shows one card per kind with its latest report, and lists the earlier ones', async () => {
    const { page, el, fixture, went, settle } = await library([
      saved('old', 'damage', 1),
      saved('new', 'damage', 3),
      saved('incidents', 'situation', 2),
    ]);
    // DR-72: each kind is named for what it holds, with what the LGU files it for under it.
    expect(Array.from(el.querySelectorAll('.kt h2')).map(words)).toEqual([
      'Damage summary',
      'Incidents',
      'Damage & needs',
      'Evacuation & relief',
      'Vulnerability & preparedness',
      'After-action',
    ]);
    expect(Array.from(el.querySelectorAll('.kt .kfor')).map(words)).toEqual([
      'Damage at a glance, for the Mayor',
      'The incidents part of the SitRep (NDRRMC)',
      'For the RDANA (OCD)',
      'For the DROMIC report (DSWD)',
      'Who is at risk, for preparedness planning',
      'Lessons learned, for the final report',
    ]);
    const cards = el.querySelectorAll('.kt');
    expect(words(cards[0])).toContain('No report yet');
    expect(words(cards[2])).toContain('1 earlier');
    press(cards[2], '1 earlier');
    fixture.detectChanges();
    expect(el.querySelectorAll('.rows button')).toHaveLength(2);
    expect(words(el.querySelector('.rows button'))).toContain('Latest');
    page.closePop();
    press(cards[2], 'Damage & needs');
    await settle();
    expect(went.mock.calls.at(-1)![1]).toMatchObject({ queryParams: { snapshot: 'new' } });
    expect(page.report()?.id).toBe('new');
    press(el, 'All reports');
    await settle();
    expect(page.report()).toBeNull();
    expect(el.querySelectorAll('.kt')).toHaveLength(6);
  });
  it('opens a report as cards, with the lists in Details and both downloads in one menu', async () => {
    const { el, fixture } = await library([saved('r', 'damage', 1)], { snapshot: 'r' });
    expect(Array.from(el.querySelectorAll('.rx h2')).map(words)).toEqual([
      'Damage & needs',
      'Houses damaged',
      'Damage cost',
      'Barangays that reported',
      'Needs',
    ]);
    expect(el.querySelector('table')).toBeNull();
    expect(Array.from(el.querySelectorAll('app-action-menu .list button')).map(words)).toEqual(['Print', 'Excel', 'Data file']);
    press(el, 'Details');
    fixture.detectChanges();
    expect(words(el.querySelector('app-report-pop'))).toContain('A saved report never changes.');
  });
  it('matrix S S7-DATA-2 (25 Dec 2026): Damage & needs lists its needs, or says it holds none and links to Damage & needs', async () => {
    const r = saved('r', 'damage', 1);
    const none = await library([r], { snapshot: 'r' });
    const card = () => none.el.querySelector('section[aria-labelledby="rp-n"]');
    expect(words(card())).toContain('No need is written on the damage reports in this report.');
    // Without Damage & needs, no link to it.
    expect(card()!.querySelector('a')).toBeNull();
    const actor = TestBed.inject(AccessService).current as unknown as WritableSignal<Person>;
    actor.set({ ...person, tabs: { sakuna: { ...person.tabs['sakuna']!, subs: ['reports-and-executive', 'damage-and-needs'] } } });
    // A change of access reloads the page (nothing read under the earlier access stays), and it opens the report again.
    await none.settle();
    expect(words(card())).toContain('No need is written on the damage reports in this report.');
    expect(card()!.querySelector('a')!.getAttribute('href')).toBe('/sakuna/damage-and-needs?event=event');
    TestBed.resetTestingModule();
    const withNeeds = saved('w', 'damage', 1);
    withNeeds.manifest.metrics = [
      {
        domain: 'damage',
        metric: 'need:drinking water',
        label: 'Need: drinking water',
        kind: 'Snapshot',
        unit: 'litres',
        validation: 'Validated',
        value: '1200',
        known: 1,
        unknown: 0,
        coverage: ['barangay'],
        qualification: '',
      },
    ];
    const listed = await library([withNeeds], { snapshot: 'w' });
    // Each row is a grid: what is needed and how much side by side, where under them.
    const items = Array.from(listed.el.querySelectorAll('section[aria-labelledby="rp-n"] li')).map((li) =>
      ['span', 'b', 'small'].map((part) => words(li.querySelector(`:scope > ${part}`))),
    );
    expect(items).toEqual([['Drinking water', '1,200 liters', '1 barangay']]);
    // Other kinds have no Needs card.
    TestBed.resetTestingModule();
    const summary = await library([saved('s', 'executive', 1)], { snapshot: 's' });
    expect(summary.el.querySelector('section[aria-labelledby="rp-n"]')).toBeNull();
  });
  it('FI-56 (24 Dec 2026): prints the open report, its figures and notes, on A4', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    try {
      const { page, el } = await library([saved('r', 'damage', 1)], { snapshot: 'r' });
      press(el.querySelector('app-action-menu .list')!, 'Print');
      expect(print).toHaveBeenCalledTimes(1);
      const sheet = document.querySelector('body > .print-sheet')!;
      expect(sheet.querySelector('h1')!.textContent).toBe('Damage & needs report');
      expect(Array.from(sheet.querySelectorAll('thead th')).map((t) => t.textContent)).toEqual([
        'Figure',
        'Validated',
        'Not validated yet',
        'No data from',
      ]);
      expect(sheet.querySelectorAll('tbody tr').length).toBe(Math.max(1, page.figures().length));
    } finally {
      document.querySelectorAll('body > .print-sheet').forEach((n) => n.remove());
      document.body.classList.remove('printing');
      print.mockRestore();
    }
  });
  it('25 Dec 2026: says in a sentence why a source is not complete, once, in Details and on the printed sheet, and shows no code', async () => {
    const r = saved('r', 'vulnerability', 1);
    const source = (name: string, status: string, reasons: string[]) => ({
      source: name,
      status,
      checked_at: '2026-10-15T01:00:00Z',
      known_records: 3,
      unknown_records: 1,
      reasons,
    });
    const sources = [
      source('household_support', 'available', ['RESOURCE_CENTRE_HANDOFF_READINESS_UNAVAILABLE']),
      source('preparedness', 'partial', ['PREPAREDNESS_ASSESSMENT_MISSING']),
      source('centre_readiness', 'partial', ['CENTRE_OVER_CAPACITY', 'SOMETHING_NEW']),
      source('relief_inventory', 'denied', ['RELIEF_OFFICE_UNASSIGNED']),
    ];
    // The server repeats each source's reasons as the report's dependencies.
    r.manifest = {
      ...r.manifest,
      schema_version: 'S09-2',
      current_sources: sources,
      dependencies: sources.flatMap((s) => s.reasons.map((reason) => ({ domain: s.source, reason }))),
    } as unknown as ExecutiveReport['manifest'];
    const code = /[A-Z]{3,}[ _][A-Z]{3,}/;
    const support =
      'The support figures are what families have on record. They don’t say if teams, centers or supplies are ready for them.';
    const { el, fixture } = await library([r], { snapshot: 'r' });
    press(el, 'Details');
    fixture.detectChanges();
    const details = words(el.querySelector('app-report-pop'));
    expect(details).not.toMatch(code);
    for (const said of [
      support,
      'Some barangays have no preparedness record yet.',
      'More people are present or expected than the center’s person limit.',
      'Some records are left out: whoever made this report has no access to them.',
    ])
      expect(details.split(said)).toHaveLength(2);
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    try {
      press(el.querySelector('app-action-menu .list')!, 'Print');
      expect(print).toHaveBeenCalledTimes(1);
      const sheet = words(document.querySelector('body > .print-sheet'));
      expect(sheet).not.toMatch(code);
      expect(sheet).toContain('Household support: ' + support);
      expect(sheet).toContain('Center readiness: More people are present or expected');
    } finally {
      document.querySelectorAll('body > .print-sheet').forEach((n) => n.remove());
      document.body.classList.remove('printing');
      print.mockRestore();
    }
  });
  it('reads every page of saved reports before it chooses the latest', async () => {
    const { page, api } = await library([]);
    api.list.mockResolvedValueOnce({ items: [saved('a', 'damage', 1)], next_cursor: 'next' });
    api.list.mockResolvedValueOnce({ items: [saved('b', 'damage', 2)], next_cursor: null });
    await page.loadLibrary();
    expect(page.reports().map((r) => r.id)).toEqual(['b', 'a']);
    expect(page.moreReports()).toBe(false);
  });
  describe('E3 (25 Dec 2026): one saved report outside the person’s access', () => {
    const has: Partial<ExecutiveContext> = {
      events: [
        { id: 'event', name: 'Synthetic event', started_on: '2026-10-15' },
        { id: 'older', name: 'Synthetic older event', started_on: '2026-09-01' },
      ],
    };
    const locked = () => new ApiError(403, 'SOURCE_OFFICE_OUT_OF_SCOPE', 'x');
    const box = (el: HTMLElement) => el.querySelector<HTMLSelectElement>('select[aria-label="Disaster"]');
    const none = 'One of this disaster’s saved reports can’t be opened with your access, so none can be listed here.';

    it('keeps the boxes and the six cards, says why, and another disaster still loads', async () => {
      const { page, el, api, fixture, settle } = await library([], {}, [], has);
      expect(words(el.querySelector('.kt .big'))).toBe('No report yet for your office');
      api.list.mockRejectedValueOnce(locked());
      await page.loadLibrary();
      fixture.detectChanges();
      expect(words(el)).toContain(none);
      expect(words(el)).toContain('Choose another disaster or barangay, or ask whoever made the report for a printed copy.');
      expect(words(el)).not.toContain('The reports did not load');
      // Nothing is claimed about the kinds: some may well be there.
      expect(Array.from(el.querySelectorAll('.kt .big')).map(words)).toEqual(Array(6).fill('Not shown'));
      box(el)!.value = 'older';
      box(el)!.dispatchEvent(new Event('change'));
      await settle();
      expect(api.list.mock.calls.at(-1)).toEqual([expect.objectContaining({ event_id: 'older' }), undefined, expect.anything()]);
      expect(words(el)).not.toContain(none);
      expect(words(el.querySelector('.kt .big'))).toBe('No report yet for your office');
    });
    it('keeps the reports read before the refused one, and says the list isn’t whole', async () => {
      const { page, el, api, fixture } = await library([], {}, [], has);
      api.list.mockResolvedValueOnce({ items: [saved('a', 'damage', 1)], next_cursor: 'next' });
      api.list.mockRejectedValueOnce(locked());
      await page.loadLibrary();
      fixture.detectChanges();
      expect(page.reports().map((r) => r.id)).toEqual(['a']);
      expect(words(el)).toContain('so not every report is listed here.');
    });
    it('a link to such a report says it can’t be opened, and the page stays usable', async () => {
      const { page, el, api, params, fixture } = await library([], {}, [], has);
      api.get.mockRejectedValue(locked());
      params.next(convertToParamMap({ snapshot: 'locked' }));
      await until(
        () => words(el).includes('This saved report can’t be opened with your access. Ask whoever made it for a printed copy.'),
        () => fixture.detectChanges(),
      );
      expect(page.report()).toBeNull();
      expect(box(el)).not.toBeNull();
      expect(el.querySelectorAll('.kt')).toHaveLength(6);
    });
    it('when the person’s access really changed, everything is cleared as before', async () => {
      for (const now of ['refused', 'fewer offices']) {
        const { page, el, api, fixture } = await library([saved('a', 'damage', 1)], {}, [], has);
        expect(page.reports()).toHaveLength(1);
        api.list.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'x'));
        api.context = async () => {
          if (now === 'refused') throw new ApiError(403, 'NO_ACCESS', 'x');
          return { ...context, offices: [], roles: [] };
        };
        await page.loadLibrary();
        fixture.detectChanges();
        expect(page.context()).toBeNull();
        expect(page.reports()).toEqual([]);
        expect(words(el)).toContain('The reports did not load.');
        TestBed.resetTestingModule();
        vi.restoreAllMocks();
      }
    });
  });
  describe('P3-7 (26 Dec 2026): Refresh', () => {
    const down = () => new ApiError(503, 'UNAVAILABLE', 'x');
    const again = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('button[aria-label="Refresh the reports"]');
    const alerts = (el: HTMLElement) => Array.from(el.querySelectorAll('[role="alert"]')).map(words);
    const figures = (el: HTMLElement) => Array.from(el.querySelectorAll('.kt .big')).map(words);

    it('brings in a report a colleague just made, and the cards stay while it is read', async () => {
      const { page, el, api, fixture, settle } = await library([saved('a', 'damage', 1)]);
      expect(words(el.querySelector('app-as-of'))).toMatch(/^As of \d{1,2}:\d\d [AP]M$/);
      const before = figures(el);
      let answer!: () => void;
      const held = new Promise<void>((done) => (answer = done));
      api.list.mockImplementationOnce(async () => {
        await held;
        return { items: [saved('a', 'damage', 1), saved('b', 'situation', 2)], next_cursor: null };
      });
      again(el)!.click();
      fixture.detectChanges();
      expect(again(el)!.disabled).toBe(true);
      expect(figures(el)).toEqual(before);
      answer();
      await settle();
      expect(page.reports().map((r) => r.id)).toEqual(['b', 'a']);
      expect(el.querySelectorAll('.kt .hit')).toHaveLength(2);
      expect(again(el)!.disabled).toBe(false);
    });
    it('that fails keeps the cards and says from when they are, with one "Try again" that works', async () => {
      const { page, el, api, settle } = await library([saved('a', 'damage', 1)]);
      const before = figures(el);
      api.list.mockRejectedValueOnce(down());
      again(el)!.click();
      await settle();
      expect(figures(el)).toEqual(before);
      expect(page.reports().map((r) => r.id)).toEqual(['a']);
      expect(alerts(el)).toEqual([expect.stringMatching(/What you see is from .+ [AP]M\. Try again$/)]);
      press(el, 'Try again');
      await settle();
      expect(alerts(el)).toEqual([]);
    });
    it('another disaster takes the cards of the one before away at once; one never read says "Not shown", not "No report yet"', async () => {
      const { el, api, fixture, settle } = await library([saved('a', 'damage', 1)], {}, [], {
        events: [
          { id: 'event', name: 'Synthetic event', started_on: '2026-10-15' },
          { id: 'older', name: 'Synthetic older event', started_on: '2026-09-01' },
        ],
      });
      api.list.mockRejectedValueOnce(down());
      const box = el.querySelector<HTMLSelectElement>('select[aria-label="Disaster"]')!;
      box.value = 'older';
      box.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(figures(el)).toEqual(Array(6).fill('Loading…'));
      await settle();
      expect(figures(el)).toEqual(Array(6).fill('Not shown'));
      expect(again(el)).toBeNull();
      expect(alerts(el)).toHaveLength(1);
      expect(alerts(el)[0]).not.toContain('What you see is from');
      press(el, 'Try again');
      await settle();
      expect(el.querySelectorAll('.kt .hit')).toHaveLength(1);
      expect(alerts(el)).toEqual([]);
    });
    it('30 Dec 2026: SitReps that can’t be read are said; the incidents card is "Not shown", never "No report yet"', async () => {
      let off = true;
      const { el, settle } = await library([], {}, [], {}, async () => {
        if (off) throw down();
        return { sitrep: { reports: [{ id: 's1', number: 1, kind: 'sitrep', created_at: '2026-10-20T00:00:00.000Z' }] } };
      });
      const card = () => words(el.querySelector('section[aria-label="Incidents"] .big'));
      expect(card()).toBe('Not shown');
      expect(figures(el).filter((f) => f.startsWith('No report yet'))).toHaveLength(5);
      expect(alerts(el)).toEqual(['The disaster’s SitReps could not be read. Try again']);
      off = false;
      press(el, 'Try again');
      await settle();
      expect(card()).toContain('SitRep 1');
      expect(alerts(el)).toEqual([]);
    });
    it('improvements that can’t be counted again keep their number, and the page says from when it is', async () => {
      const { el, api, settle } = await library([saved('r', 'afteraction', 1)], {}, [plan('p', 'open', '2026-12-01')]);
      const before = figures(el);
      api.improvements.mockRejectedValueOnce(down());
      again(el)!.click();
      await settle();
      expect(figures(el)).toEqual(before);
      expect(alerts(el)).toEqual([
        expect.stringMatching(/^The improvements could not be counted again\. What you see is from .+ [AP]M\. Try again$/),
      ]);
    });
    it('an open report whose earlier ones can’t be read says so beside "Compare with"', async () => {
      const { el, api, fixture, settle, params } = await library([saved('r', 'damage', 2), saved('before', 'damage', 1)]);
      const other = saved('r', 'damage', 2);
      other.manifest.params.event_id = 'older';
      api.get.mockResolvedValueOnce(other);
      api.list.mockRejectedValueOnce(down());
      params.next(convertToParamMap({ snapshot: 'r' }));
      await until(
        () => alerts(el).length > 0,
        () => fixture.detectChanges(),
      );
      await settle();
      expect(alerts(el)).toEqual([expect.stringMatching(/^The earlier reports could not be read, .+ Try again$/)]);
      expect(words(el.querySelector('select[aria-label="Compare with an earlier report"]'))).toBe('Not read');
    });
  });
  it('offers only earlier reports of the same kind, area and length to compare with', async () => {
    const longer = saved('longer', 'damage', 1);
    longer.manifest.params.from = '2026-10-10T00:00:00Z';
    const { page, el, api, settle } = await library(
      [saved('r', 'damage', 4), saved('before', 'damage', 2), saved('after', 'damage', 5), saved('other', 'situation', 1), longer],
      { snapshot: 'r' },
    );
    expect(page.comparable().map((r) => r.id)).toEqual(['before']);
    await page.compare('before');
    await settle();
    expect(api.compare).toHaveBeenCalledWith('r', 'before', expect.anything());
    expect(words(el)).toContain('No change to show.');
    await page.compare('');
    await settle();
    expect(words(el)).not.toContain('No change to show.');
  });
  it('Edge matrix O8 (25 Dec 2026): the disaster and the barangay chosen stay in the address', async () => {
    const has = {
      events: [
        { id: 'event', name: 'Synthetic event', started_on: '2026-10-15' },
        { id: 'older', name: 'Synthetic older event', started_on: '2026-09-01' },
      ],
      barangays: [
        { id: 'barangay', name: 'Synthetic barangay' },
        { id: 'other', name: 'Synthetic other' },
      ],
    };
    const { page, went, settle } = await library([], { event: 'older', barangay: 'Synthetic other' }, [], has);
    expect(page.scope()).toMatchObject({ event_id: 'older', barangay_ids: ['other'] });
    const last = () => went.mock.calls.at(-1)![1];
    page.pickArea('');
    expect(last()).toEqual({ queryParams: { event: 'older' }, replaceUrl: true });
    page.pickEvent('event');
    expect(last()).toEqual({ queryParams: {}, replaceUrl: true });
    page.pickArea('other');
    expect(last()).toEqual({ queryParams: { barangay: 'Synthetic other' }, replaceUrl: true });
    await settle();
  });
  it('an address with ?make opens the pop-up with that kind, and closing it takes it off the address', async () => {
    const { page, el, went, settle } = await library([], { make: 'vulnerability' });
    expect(page.pop()).toBe('make');
    expect(page.params()).toMatchObject({ kind: 'vulnerability', source_basis: 'current_scoped' });
    press(el.querySelector('app-report-pop')!, 'Cancel');
    await settle();
    expect(page.pop()).toBe('');
    expect(went.mock.calls.at(-1)![1]).toEqual({ queryParams: {}, replaceUrl: true });
  });
  it('N6 (25 Dec 2026): a link to an unknown disaster or kind says so and leaves the choice empty, never another disaster', async () => {
    const { page, el, api, fixture, settle } = await library([], { make: 'bogus', event: 'not-there' });
    expect(page.pop()).toBe('make');
    expect(page.params().event_id).toBe('');
    const pop = () => el.querySelector('app-report-pop');
    expect(words(pop())).toContain('The link names a disaster that isn’t in your list. Choose the disaster.');
    expect(words(pop())).toContain('The link names a kind of report that doesn’t exist.');
    expect(api.list).not.toHaveBeenCalled();
    page.closePop();
    await settle();
    // On the page the box is empty too, until one is chosen.
    const box = el.querySelector<HTMLSelectElement>('select[aria-label="Disaster"]')!;
    expect(box.selectedOptions[0].textContent).toBe('Choose the disaster');
    expect(words(el)).toContain('The link names a disaster that isn’t in your list.');
    box.value = context.events[0].id;
    box.dispatchEvent(new Event('change'));
    await settle();
    fixture.detectChanges();
    expect(words(el)).not.toContain('isn’t in your list');
    expect(api.list).toHaveBeenCalled();
  });
  it('says a future end time beside the dates and sends nothing', async () => {
    const { fixture, page, el } = await library([], { make: 'situation' });
    const generate = vi.fn(async () => report());
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    expect(page.periodProblem()).toBe('');
    page.setParam('through', new Date(Date.now() + 3600000).toISOString());
    fixture.detectChanges();
    expect(el.querySelector('#period-problem')?.textContent).toBe('The end time can’t be in the future.');
    await page.generate();
    expect(generate).not.toHaveBeenCalled();
    page.setParam('through', new Date(Date.now() - 2 * 86400000).toISOString());
    expect(page.periodProblem()).toBe('The period must start before it ends.');
    // Edge check J34 (25 Dec 2026): the same minute twice covers no time.
    page.setParam('from', page.params().through);
    expect(page.periodProblem()).toBe('The period must start before it ends.');
    page.setParam('from', new Date(Date.now() - 400 * 86400000).toISOString());
    expect(page.periodProblem()).toBe('Choose a period of 366 days or less.');
    page.setParam('from', new Date(Date.now() - 3 * 86400000).toISOString());
    await page.generate();
    expect(generate).toHaveBeenCalledOnce();
  });
  it('E4 (25 Dec 2026): says that an Incidents report takes the next SitRep number, before it is made', async () => {
    const { fixture, page, el } = await library([], { make: 'situation' });
    const box = () => words(el.querySelector('app-report-pop'));
    const says = 'An Incidents report counts as the disaster’s next SitRep: it takes the next number';
    expect(box()).toContain(says + ', and the time to the next one starts again. The SitRep itself is made on the disaster’s page.');
    const link = Array.from(el.querySelectorAll('app-report-pop a')).find((a) => words(a) === 'the disaster’s page')!;
    expect(link.getAttribute('href')).toBe('/sakuna/disasters/event?tab=sitreps');
    // No disaster chosen yet: nothing to open.
    page.setParam('event_id', '');
    fixture.detectChanges();
    expect(box()).toContain('is made on the disaster’s page.');
    expect(el.querySelector('app-report-pop a')).toBeNull();
    // The other kinds take no number.
    page.setKind('damage');
    fixture.detectChanges();
    expect(box()).not.toContain('SitRep');
  });
  it('E4: nothing is due again for a disaster that has ended', async () => {
    const { el } = await library([], { make: 'situation' }, [], {
      events: [{ id: 'event', name: 'Synthetic event', started_on: '2026-10-15', state: 'completed', open: false, ended_on: '2026-10-20' }],
    });
    expect(words(el.querySelector('app-report-pop'))).toContain('SitRep: it takes the next number. The SitRep itself');
  });
  it('keeps the past cut-off under More options, open once it is used', async () => {
    const { fixture, page, el } = await library([], { make: 'damage' });
    const more = () => el.querySelector('details.more') as HTMLDetailsElement;
    expect(more().open).toBe(false);
    page.setKnowledgeMode('historical');
    fixture.detectChanges();
    expect(more().open).toBe(true);
  });
  it('lists improvements, open ones first, and asks for every field before it saves one', async () => {
    const { page, el, api, fixture } = await library([saved('r', 'afteraction', 1)], { snapshot: 'r' }, [
      plan('done', 'completed', '2026-11-01'),
      plan('late', 'open', '2026-12-01'),
      plan('soon', 'open', '2026-11-01'),
    ]);
    expect(Array.from(el.querySelectorAll('.plan h3')).map(words)).toEqual([
      'Sample finding soon',
      'Sample finding late',
      'Sample finding done',
    ]);
    expect(words(el.querySelector('.plan'))).toContain('Sample role');
    press(el, 'Improvement');
    fixture.detectChanges();
    await page.savePlan();
    // F4.13 (24 Dec 2026): the empty boxes are named and turn red.
    expect(page.error()).toBe(
      'Fill in the boxes in red: What needs to improve, Barangay, In charge, Due, How we know, How we will know it is fixed. Nothing was saved.',
    );
    fixture.detectChanges();
    expect(el.querySelector('textarea[name="finding"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('select[name="plan-barangay"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(api.create).not.toHaveBeenCalled();
    // The role in charge says which office it belongs to.
    page.setOwner('role');
    expect(page.planOffice()).toBe('office');
  });
  it('live run L1.2 (25 Dec 2026): closing New report asks when something was chosen, and nothing when it was only opened', async () => {
    const { page, el, fixture } = await library([]);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const escape = () => {
      el.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      fixture.detectChanges();
    };
    page.startMake('situation');
    fixture.detectChanges();
    escape();
    expect(page.pop()).toBe('');
    expect(ask).not.toHaveBeenCalled();
    page.startMake('situation');
    fixture.detectChanges();
    // A form's box answers to a choice only once Angular has registered it, just after it is drawn.
    await fixture.whenStable();
    const kind = el.querySelector<HTMLSelectElement>('[role="dialog"] select[name="report-area"]')!;
    // Another choice than the one it opened with (its only barangay).
    kind.value = 'some';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    fixture.detectChanges();
    escape();
    expect(ask).toHaveBeenCalledWith('This report isn’t made yet. Discard what you chose?');
    expect(page.pop()).toBe('make');
    // The page itself asks too, before a link leads away from the open box.
    expect(page.typed.leave()).toBe(false);
    ask.mockReturnValue(true);
    escape();
    expect(page.pop()).toBe('');
  });
  it('25 Dec 2026: Back with a half-filled improvement asks first; "stay" keeps the report, the box and the words', async () => {
    const { page, el, fixture, went, params, settle } = await library([saved('r', 'afteraction', 1), saved('other', 'damage', 2)], {
      snapshot: 'r',
    });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    /** The browser's own Back (or Forward) only changes the address. */
    const address = async (query: Record<string, string>) => {
      params.next(convertToParamMap(query));
      await settle();
    };
    press(el, 'Add what to do better next time');
    fixture.detectChanges();
    asTyped(el, () => page.setPlan('finding', 'Sample: the radio had no spare battery.'));
    await address({});
    expect(ask).toHaveBeenCalledWith('This improvement isn’t saved. Discard what you typed?');
    expect(page.report()?.id).toBe('r');
    expect(page.pop()).toBe('plan');
    expect(page.plan().finding).toBe('Sample: the radio had no spare battery.');
    expect(went.mock.calls.at(-1)![1]).toMatchObject({ queryParams: { snapshot: 'r' } });
    // Forward to another report asks the same.
    await address({ snapshot: 'other' });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(page.report()?.id).toBe('r');
    expect(page.pop()).toBe('plan');
    ask.mockReturnValue(true);
    await address({});
    expect(ask).toHaveBeenCalledTimes(3);
    expect(page.report()).toBeNull();
    expect(page.pop()).toBe('');
  });
  it('closes an improvement only with what shows it is done and the tick', async () => {
    const { page, api } = await library([saved('r', 'afteraction', 1)], { snapshot: 'r' }, [plan('p', 'open', '2026-12-01')]);
    await page.openPlan('p', 'close');
    expect(page.pop()).toBe('close');
    page.setCompletion('Checked at the drill');
    await page.closePlan();
    expect(api.close).not.toHaveBeenCalled();
    page.attest(true);
    api.close.mockResolvedValue(plan('p', 'completed', '2026-12-01'));
    await page.closePlan();
    expect(api.close).toHaveBeenCalledWith('p', expect.objectContaining({ evidence: 'Checked at the drill', attested: true }));
    expect(page.pop()).toBe('');
  });
  it('keeps what was typed when someone else saved first', async () => {
    const { page, el, api, fixture } = await library([saved('r', 'afteraction', 1)], { snapshot: 'r' }, [plan('p', 'open', '2026-12-01')]);
    (api as unknown as { save: unknown }).save = vi.fn().mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'Changed'));
    await page.openPlan('p');
    page.setPlan('finding', 'My wording');
    await page.savePlan();
    fixture.detectChanges();
    expect(page.conflict()).toBe(true);
    expect(page.plan().finding).toBe('My wording');
    expect(words(el.querySelector('app-report-pop'))).toContain(
      'Someone saved a newer version while you were working. Your changes are kept here',
    );
  });
  it('Test matrix F4.17 (24 Dec 2026): a newer version is said once; Show both uses the form words, and Keep mine saves yours over it', async () => {
    const { page, el, api, fixture } = await library([saved('r', 'afteraction', 1)], { snapshot: 'r' }, [plan('p', 'open', '2026-12-01')]);
    const save = vi.fn().mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'Changed'));
    (api as unknown as { save: unknown }).save = save;
    await page.openPlan('p');
    page.setPlan('finding', 'My wording');
    await page.savePlan();
    // No second line telling them to reload: the box above the form says it once.
    expect(page.error()).toBe('');
    expect(page.conflict()).toBe(true);
    const newer = { ...plan('p', 'in_progress', '2026-12-15'), version: 2 } as ExecutiveImprovement;
    api.improvement.mockResolvedValueOnce(newer);
    await page.comparePlan();
    fixture.detectChanges();
    const rows = Array.from(el.querySelectorAll('table.clash tbody tr')).map((tr) => Array.from(tr.children).map(words));
    expect(rows[0]).toEqual(['What needs to improve', 'Sample finding p', 'My wording']);
    expect(rows).toContainEqual(['Status', 'Open', 'Open']);
    expect(Array.from(el.querySelectorAll('table.clash tr.differs th')).map(words)).toEqual(['What needs to improve', 'Due']);
    press(el, 'Keep mine');
    expect(page.conflict()).toBe(false);
    expect(page.plan().finding).toBe('My wording');
    expect(page.notice()).toBe('Your changes are kept on the newer version. Press Save to save them.');
    save.mockResolvedValueOnce({ ...newer, version: 3, plan: { ...newer.plan, finding: 'My wording', due: '2026-12-01' } });
    await page.savePlan();
    expect(save).toHaveBeenLastCalledWith(
      'p',
      expect.objectContaining({ expected_version: 2, plan: expect.objectContaining({ finding: 'My wording', due: '2026-12-01' }) }),
    );
  });
  it('Test matrix F4.19 (24 Dec 2026): typing the proof after the tick keeps the tick', async () => {
    const { page, api } = await library([saved('r', 'afteraction', 1)], { snapshot: 'r' }, [plan('p', 'open', '2026-12-01')]);
    await page.openPlan('p', 'close');
    page.attest(true);
    page.setCompletion('Checked at the drill');
    expect(page.completionAttested()).toBe(true);
    api.close.mockResolvedValue(plan('p', 'completed', '2026-12-01'));
    await page.closePlan();
    expect(api.close).toHaveBeenCalledWith('p', expect.objectContaining({ evidence: 'Checked at the drill', attested: true }));
  });
  it('Test matrix F4.20 (24 Dec 2026): the history says Added, Changed and Marked done, who did it and which boxes changed', async () => {
    const { page, el, api, fixture } = await library([saved('r', 'afteraction', 1)], { snapshot: 'r' }, [plan('p', 'open', '2026-12-01')]);
    const step = (id: string, version: number, action: string, due: string, by: string) => ({
      id,
      action,
      recorded_at: '2026-10-1' + version + 'T00:00:00Z',
      acting_person_id: by,
      snapshot: { ...plan('p', 'open', due), version },
    });
    const steps = [
      step('h3', 3, 'close', '2026-12-15', 'someone'),
      step('h2', 2, 'save', '2026-12-15', 'synthetic'),
      step('h1', 1, 'create', '2026-12-01', 'synthetic'),
    ];
    api.history.mockImplementation(async () => ({ items: steps as never[], next_cursor: null }));
    await page.openPlan('p');
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('details.member > summary')).map(words)).toEqual([
      expect.stringMatching(/^Marked done by another staff member · /),
      expect.stringMatching(/^Changed by you · .+ · changed Due$/),
      expect.stringMatching(/^Added by you · /),
    ]);
  });
  it('Test matrix F4.14 (24 Dec 2026): the improvement form lists its barangays A to Z', async () => {
    const r = saved('r', 'afteraction', 1);
    r.manifest.params.barangay_ids = ['z', 'm', 'a'];
    const { page } = await library([r], { snapshot: 'r' });
    page.context.update((c) => ({
      ...c!,
      barangays: [
        { id: 'z', name: 'Tawad' },
        { id: 'a', name: 'Bacolod' },
        { id: 'm', name: 'Jamorawon' },
      ],
    }));
    expect(page.planBarangays().map((id) => page.barangayName(id))).toEqual(['Bacolod', 'Jamorawon', 'Tawad']);
  });
});

// Test matrix F4.8 (24 Dec 2026): five kinds downloaded under one name; each now says its kind and disaster.
describe('Report downloads are named by kind and disaster', () => {
  it('names the kind and the disaster', () => {
    expect(reportFileName('Damage & needs', 'Typhoon Ben', 'xlsx')).toMatch(
      /^milagros-damage-needs-report-typhoon-ben-\d{4}-\d\d-\d\d\.xlsx$/,
    );
    expect(reportFileName('After-action', 'Typhoon Ben', 'json')).toMatch(
      /^milagros-after-action-report-typhoon-ben-\d{4}-\d\d-\d\d\.json$/,
    );
    expect(reportFileName('Executive', null, 'xlsx')).toMatch(/^milagros-executive-report-\d{4}-\d\d-\d\d\.xlsx$/);
  });
});

// Test matrix F4.1 and F5.8 (24 Dec 2026): the library opened on a completed disaster while a typhoon was on, and a
// disaster's SitRep did not show in Reports.
describe('The library opens on the newest disaster and shows its SitRep', () => {
  it('picks the newest disaster and puts its latest SitRep on the Incidents card', async () => {
    const actor = signal(structuredClone(person));
    const ctx: ExecutiveContext = {
      ...context,
      events: [
        { id: 'old', name: 'Sample shear line', started_on: '2026-11-02' },
        { id: 'new', name: 'Sample typhoon', started_on: '2026-12-23' },
      ],
    };
    const get = vi.fn(async () => ({
      sitrep: {
        reports: [
          { id: 's1', number: 1, created_at: '2026-12-23T01:00:00Z', kind: 'sitrep' },
          { id: 's2', number: 2, created_at: '2026-12-23T07:00:00Z', kind: 'sitrep' },
          { id: 'b', number: 3, created_at: '2026-12-23T09:00:00Z', kind: 'report' },
        ],
      },
    }));
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
        { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
        { provide: ExecutiveApi, useValue: { context: async () => ctx, list: async () => ({ items: [], next_cursor: null }) } },
        { provide: DisastersApi, useValue: { get } },
      ],
    });
    const fixture = TestBed.createComponent(LiveExecutivePage),
      page = fixture.componentInstance,
      el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await until(
      () => !page.busy() && !!page.sitrep(),
      () => fixture.detectChanges(),
    );
    expect(page.scope()?.event_id).toBe('new');
    expect(get).toHaveBeenCalledWith('new', expect.anything());
    fixture.detectChanges();
    // DR-72 (24 Dec 2026): the Situation card holds incidents only, so it reads "Incidents"; the SitRep is still on it.
    const card = el.querySelector('section[aria-label="Incidents"]');
    expect((card?.textContent ?? '').replace(/\s+/g, ' ')).toContain('SitRep 2');
    expect(card?.querySelector('a')?.getAttribute('href')).toBe('/sakuna/disasters/new/sitreps/s2');
  });
});
