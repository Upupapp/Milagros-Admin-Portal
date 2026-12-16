import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ExecutiveApi, ExecutiveContext, ExecutiveParams, ExecutiveReport } from '../../core/executive-api';
import { LiveExecutivePage } from './executive-live';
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
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { data: { view: 'damage' } }, queryParamMap: new BehaviorSubject(convertToParamMap({ snapshot: 'report' })) },
      },
      { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
      { provide: ExecutiveApi, useValue: { context: async () => context, get } },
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
    page.params.set({
      event_id: 'event',
      kind: 'damage',
      barangay_ids: ['barangay'],
      office_ids: ['office'],
      cutoff: null,
      through: '2026-10-15T09:00:00+08:00',
      from: '2026-10-15T08:00:00+08:00',
    });
    expect(page.filtersChanged()).toBe(false);
    page.setParam('event_id', 'different-event');
    expect(page.filtersChanged()).toBe(true);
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
    expect(page.params()).toEqual(saved!.manifest.params);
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
    page.setParam('kind', 'situation');
    page.setSourceBasis('current_scoped');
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
    // The period ends before the cut-off used below.
    page.setParam('from', '2026-10-14T00:00:00.000Z');
    page.setParam('through', '2026-10-15T00:00:00.000Z');
    page.setKnowledgeMode('historical');
    page.setTime('cutoff', '');
    fixture.detectChanges();
    expect(page.knowledgeMode()).toBe('historical');
    expect(fixture.nativeElement.textContent).toContain('Historical knowledge cutoff');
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
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { view: 'library' } }, queryParamMap: new BehaviorSubject(convertToParamMap({})) },
        },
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
        (items.length ? fixture.componentInstance.reports().length > 0 : text().includes('No saved reports for this area yet')),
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
    expect(hintText(fixture)).toContain('Reports & executive report library shows only records from the offices assigned to you');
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
    const query = convertToParamMap({ event: 'event', from: '2026-10-15T00:00:00Z' });
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { view: 'situation' }, queryParamMap: query }, queryParamMap: new BehaviorSubject(query) },
        },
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
      () => !page.busy() && !!page.params().event_id,
      () => fixture.detectChanges(),
    );
    expect(page.params()).toMatchObject({
      kind: 'situation',
      event_id: 'event',
      office_ids: ['office', 'office2'],
      barangay_ids: ['barangay', 'barangay2'],
      from: '2026-10-15T00:00:00.000Z',
    });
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
    const { page } = await open();
    page.chooseAll('office_ids', true);
    page.chooseAll('barangay_ids', true);
    expect(page.params()).toMatchObject({ office_ids: ['office', 'office2'], barangay_ids: ['barangay', 'barangay2'] });
    expect(page.scopes().map((g) => g.text)).toEqual(['All 2', 'All 2']);
    page.toggleScope('office_ids', 'office', false);
    expect(page.scopes()[0].text).toBe('Second sample office');
    page.setFind('barangay_ids', 'second');
    expect(page.scopes()[1].shown.map((o) => o.id)).toEqual(['barangay2']);
  });
  it('asks for an office before it sends a request for none', async () => {
    const { page, fixture } = await open();
    const generate = vi.fn();
    (page.api as unknown as { generate: typeof generate }).generate = generate;
    page.chooseAll('office_ids', false);
    fixture.detectChanges();
    expect(page.scopes()[0].text).toBe('None chosen');
    await page.generate();
    expect(generate).not.toHaveBeenCalled();
    expect(page.error()).toBe('Choose an event and at least one office and barangay.');
  });
});

// E2E review (16 Dec 2026), section 08: one library with a kind filter, the report on one page, the date problem by the dates.
describe('Reports: one library, one place to make a report', () => {
  async function library(items: ExecutiveReport[], view = 'library') {
    const actor = signal(structuredClone(person));
    const api = {
      context: async () => context,
      list: vi.fn(async () => ({ items, next_cursor: null })),
      get: vi.fn(async () => items[0]),
      improvements: vi.fn(async () => ({ items: [], next_cursor: null })),
    };
    TestBed.configureTestingModule({
      imports: [LiveExecutivePage],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
        { provide: AccessService, useValue: { current: actor, signedIn: actor, viewingAs: () => false } },
        { provide: ExecutiveApi, useValue: api },
        officeHint({ offices: 1, extra: null }).provider,
      ],
    });
    const fixture = TestBed.createComponent(LiveExecutivePage),
      page = fixture.componentInstance,
      el = fixture.nativeElement as HTMLElement;
    await until(
      () => !!page.context() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page, el, api };
  }
  const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll('button, a')).map((b) => b.textContent!.trim());
  it('shows four screens instead of eight, and filters the one library by kind', async () => {
    const other = report();
    other.id = 'other';
    other.manifest.kind = 'situation';
    const { fixture, page, el } = await library([report(), other]);
    expect(Array.from(el.querySelectorAll('.section-nav a')).map((a) => a.textContent)).toEqual([
      'Report library',
      'Make a report',
      'Relief distribution',
      'After-action',
    ]);
    expect(el.querySelectorAll('article.rrow')).toHaveLength(2);
    page.kindFilter.set('damage');
    fixture.detectChanges();
    expect(el.querySelectorAll('article.rrow')).toHaveLength(1);
    page.kindFilter.set('evacuation');
    fixture.detectChanges();
    expect(el.textContent).toContain('No Evacuation & relief report here yet.');
    expect(el.textContent).not.toContain('No saved report selected');
  });
  it('opens a report on one page: figures and downloads first, the rest folded, no steps', async () => {
    const r = report();
    const { fixture, page, el } = await library([r]);
    await page.open(r.id);
    fixture.detectChanges();
    expect(el.querySelector('.steps')).toBeNull();
    expect(el.querySelector('section.card h2')?.textContent).toContain('Damage & needs report · SYNTHETIC-PROTECTED-EVENT');
    expect(buttons(el.querySelector('section.card')!)).toContain('Download spreadsheet');
    expect(Array.from(el.querySelectorAll('details.fold')).every((d) => !(d as HTMLDetailsElement).open)).toBe(true);
    page.closeReport();
    fixture.detectChanges();
    expect(el.textContent).toContain('Saved reports');
  });
  it('says a future end time beside the dates and sends nothing', async () => {
    const { fixture, page, el } = await library([], 'situation');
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
    page.setParam('from', new Date(Date.now() - 400 * 86400000).toISOString());
    expect(page.periodProblem()).toBe('Choose a period of 366 days or less.');
    page.setParam('from', new Date(Date.now() - 3 * 86400000).toISOString());
    await page.generate();
    expect(generate).toHaveBeenCalledOnce();
  });
  it('keeps the past cut-off under More options, open once it is used', async () => {
    const { fixture, page, el } = await library([], 'damage');
    const more = () => el.querySelector('details.more') as HTMLDetailsElement;
    expect(more().open).toBe(false);
    page.setKnowledgeMode('historical');
    fixture.detectChanges();
    expect(more().open).toBe(true);
  });
});
