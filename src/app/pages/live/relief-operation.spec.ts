import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefOperationModel } from '../../core/relief-operation-model';
import { ReliefAssessmentEditor } from '../relief-assessment-editor';
import type { AssessmentEditorIntent } from '../relief-assessment-editor';
import { ReliefOperationPage, capabilityReasons } from './relief-operation';
import { Toasts } from '../../core/toast';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local' } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefOperationModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/needs/:id/assessment', component: ReliefOperationPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefOperationsApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/needs/intake-1/assessment', ReliefOperationPage);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, navigate, render };
}
const unit = { unit_code: 'kg', precision: 3, item_version: 1 };
const mapIntent = (lines: unknown[]) =>
  ({
    kind: 'map',
    fields: { program_key: 'sample-program', expected_rule_version: 2, cycle_id: 'cycle-1', expected_intake_version: 5, lines },
  }) as unknown as AssessmentEditorIntent;

describe('ReliefOperationPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('initializes the assessment for the actual staff member and the routed need', async () => {
    const x = await setup();
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
    // Flow 3 (14 Dec 2026): the stepper names every step of the request.
    expect(x.render()).toContain('Past relief');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Choosing what to give needs your own staff account with Relief & logistics access.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('maps exactly one line, with the reviewed rule and need versions', async () => {
    const x = await setup();
    const map = vi.spyOn(x.page.model, 'map').mockResolvedValue(false);
    await x.page.dispatch(mapIntent([{ item_id: 'item-1', unit, quantity: '1.500' }]));
    expect(map).toHaveBeenCalledExactlyOnceWith(
      { program_key: 'sample-program', rule_revision: 2, cycle_id: 'cycle-1', item_id: 'item-1', unit, quantity: '1.500' },
      5,
    );
    await x.page.dispatch(
      mapIntent([
        { item_id: 'item-1', unit, quantity: '1' },
        { item_id: 'item-2', unit, quantity: '1' },
      ]),
    );
    await x.page.dispatch(mapIntent([]));
    expect(map).toHaveBeenCalledOnce();
  });

  /** 30 Dec 2026: the check had a page of its own, so what was typed was gone when it had not been saved. */
  it('checks an unconfirmed choice here; only a request that moved on meanwhile has its own page for it', async () => {
    const x = await setup(),
      said = () =>
        TestBed.inject(Toasts)
          .list()
          .map((t) => t.text),
      moved = vi.fn(),
      recover = vi.spyOn(x.page.model, 'recover'),
      check = () => x.page.dispatch({ kind: 'recover' } as AssessmentEditorIntent);
    x.page.changed.subscribe(moved);
    // It was not saved: the step says so and stays as it was filled in.
    recover.mockResolvedValue(false);
    await check();
    expect([x.navigate.mock.calls.length, moved.mock.calls.length, said()]).toEqual([0, 0, []]);
    recover.mockResolvedValue(true);
    await check();
    expect([x.navigate.mock.calls.length, moved.mock.calls.length, said()]).toEqual([0, 1, ['It was saved. Nothing was saved twice.']]);
    // Decided meanwhile, so this step can't read the request any more.
    recover.mockImplementation(async () => {
      x.page.model.pending.set({ intake_id: 'intake-1', uuid: '00000000-0000-4000-8000-000000000005' } as never);
      x.page.model.conflict.set(true);
      return false;
    });
    await check();
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics/mapping-recovery']);
    expect(moved).toHaveBeenCalledOnce();
  });

  it('names past relief as next for another program, operation or item, not when only the amount changed (30 Dec 2026)', async () => {
    const x = await setup();
    vi.spyOn(x.page.model, 'map').mockResolvedValue(true);
    Object.assign(x.page, { view: () => null });
    const save = async (item_id: string, quantity: string) => {
      await x.page.dispatch(mapIntent([{ item_id, unit, quantity }]));
      return TestBed.inject(Toasts).list().at(-1)!.text;
    };
    expect(await save('item-1', '1')).toBe('What to give is saved. Past relief is checked next.');
    const saved = { mapping: { program: { key: 'sample-program' }, cycle: { id: 'cycle-1' }, line: { item: { id: 'item-1' } } } };
    vi.spyOn(x.page.model, 'context').mockReturnValue(saved as never);
    expect(await save('item-1', '2')).toBe('What to give is saved.');
    expect(await save('item-2', '2')).toBe('What to give is saved. Past relief is checked next.');
  });

  it('moves to the decision to evaluate, and reads the request again to refresh', async () => {
    const x = await setup();
    await x.page.dispatch({ kind: 'evaluate' } as AssessmentEditorIntent);
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics/needs', 'intake-1', 'decision']);
    x.init.mockClear();
    await x.page.dispatch({ kind: 'refresh' } as AssessmentEditorIntent);
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
  });

  it('blocks mapping while another need has an unconfirmed mapping, and links to it', async () => {
    const x = await setup();
    const map = vi.spyOn(x.page.model, 'map').mockResolvedValue(true);
    x.page.model.pending.set({ intake_id: 'intake-8', uuid: '00000000-0000-4000-8000-000000000005' } as never);
    await x.page.dispatch(mapIntent([{ item_id: 'item-1', unit, quantity: '1' }]));
    expect(map).not.toHaveBeenCalled();
    expect(x.render()).toContain('Another program choice is not confirmed yet');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/sakuna/relief-and-logistics/mapping-recovery"]')!.textContent,
    ).toContain('Check the earlier program choice');
  });

  it('26 Dec 2026: another request’s waiting choice stops only saving, and one card says where to check it', async () => {
    const x = await setup(),
      open = { allowed: true, reasons: [] },
      time = '2026-12-26T01:00:00.000Z';
    x.page.model.context.set({
      intake: { id: 'intake-1', version: 1, stage: 'under_review', need: 'Sample need', family_label: 'Sample family' },
      applicable_assignment: { id: 'a1', version: 1, scope: { kind: 'tulong_overall' } },
      programs: [],
      mapping: null,
      identity: { status: 'current', source_label: 'Sample record', checked_at: time, reasons: [] },
      coverage: { status: 'current', complete_family_and_centre: true, generation: 'g', checked_at: null, reasons: [], entries: [] },
      evaluation: null,
      capabilities: { map: open, evaluate: open },
      server_time: time,
    } as never);
    x.page.model.pending.set({ intake_id: 'intake-8', uuid: '00000000-0000-4000-8000-000000000005' } as never);
    const text = x.render();
    expect(text).toContain('Another program choice is not confirmed yet');
    expect(text).not.toContain('We could not confirm your last save');
    const editor = x.harness.fixture.debugElement.query((d) => d.componentInstance instanceof ReliefAssessmentEditor);
    expect((editor.componentInstance as ReliefAssessmentEditor).locked()).toBe(true);
    await x.page.dispatch({ kind: 'coverage' } as AssessmentEditorIntent);
    expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics/needs', 'intake-1', 'coverage']);
    x.init.mockClear();
    await x.page.dispatch({ kind: 'compare' } as AssessmentEditorIntent);
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
  });

  it('shows the pending reference for this need while its details are unavailable', async () => {
    const x = await setup();
    x.page.model.pending.set({ intake_id: 'intake-1', uuid: '00000000-0000-4000-8000-000000000006' } as never);
    const text = x.render();
    expect(text).toContain('We could not confirm your last save');
    expect(text).toContain('00000000-0000-4000-8000-000000000006');
  });

  it('does not say a permission is missing just because no program is saved yet', () => {
    const caps = { map: { reasons: [] }, evaluate: { reasons: [{ code: 'RULE_ACTION_REQUIRED' }] } };
    expect(capabilityReasons(caps, false)).toEqual([]);
    expect(capabilityReasons(caps, true)).toEqual([expect.stringContaining('Ask the Super Admin')]);
  });
});
