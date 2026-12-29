import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefCoverageModel } from '../../core/relief-coverage-model';
import type { CoverageContextR3 } from '../../core/relief-coverage-read-types';
import { ApiError } from '../../core/api-client';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { Toasts } from '../../core/toast';
import type { CoverageEditorIntent } from '../relief-coverage-editor';
import { ReliefCoveragePage } from './relief-coverage';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; id?: string } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefCoverageModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  const operations = { operation: vi.fn().mockRejectedValue(new ApiError(409, 'RELIEF_INTAKE_STAGE', 'synthetic')) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/needs/:id/coverage', component: ReliefCoveragePage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefCoverageApi, useValue: {} },
      { provide: ReliefOperationsApi, useValue: operations },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(
    '/sakuna/relief-and-logistics/needs/' + (opts.id ?? 'intake-1') + '/coverage',
    ReliefCoveragePage,
  );
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, operations, current, signedIn, viewingAs, render };
}

describe('ReliefCoveragePage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('initializes the coverage register for the actual staff member and the routed need', async () => {
    const x = await setup();
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
    // Step 2's read is made only once this step's lists are there.
    expect(x.operations.operation).not.toHaveBeenCalled();
    // Flow 3 (14 Dec 2026): the stepper names every step of the request.
    expect(x.render()).toContain('Approve or decline');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Checking past relief needs your own staff account with Relief & logistics access.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('reads again for the new account when the signed-in account changes, and stops when access is lost', async () => {
    const x = await setup();
    x.current.set(person(['View'], 'second-person'));
    x.signedIn.set({ id: 'second-person' });
    x.render();
    expect(x.init).toHaveBeenLastCalledWith('second-person', 'intake-1');
    const calls = x.init.mock.calls.length;
    x.current.set(person([], 'second-person'));
    x.render();
    expect(x.init.mock.calls.length).toBe(calls);
  });

  it('routes each editor intent to the matching coverage command', async () => {
    const x = await setup();
    const m = x.page.model;
    const add = vi.spyOn(m, 'add').mockResolvedValue(true),
      correct = vi.spyOn(m, 'correct').mockResolvedValue(true),
      review = vi.spyOn(m, 'review').mockResolvedValue(true);
    const sources = vi.spyOn(m, 'nextSources').mockResolvedValue(undefined as never),
      entries = vi.spyOn(m, 'nextEntries').mockResolvedValue(undefined as never),
      recover = vi.spyOn(m, 'recover').mockResolvedValue(undefined as never);
    await x.page.dispatch({ kind: 'add_entry', fields: { note: 'a' } } as unknown as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'correct_entry', entry_id: 'entry-1', fields: { note: 'b' } } as unknown as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'review', fields: { note: 'c' } } as unknown as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'sources' } as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'entries' } as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'recover' } as CoverageEditorIntent);
    // 29 Dec 2026: each one says that it was saved, and the check says what comes next.
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['Past relief added to the list.', 'Past relief corrected.', 'Past relief checked. Next: approve or decline.']);
    expect(add).toHaveBeenCalledWith({ note: 'a' });
    expect(correct).toHaveBeenCalledWith('entry-1', { note: 'b' });
    expect(review).toHaveBeenCalledWith({ note: 'c' });
    expect(sources).toHaveBeenCalledOnce();
    expect(entries).toHaveBeenCalledOnce();
    expect(recover).toHaveBeenCalledOnce();
    // 30 Dec 2026: a check that finds the save says so, and the request moves on.
    const moved = vi.fn();
    x.page.changed.subscribe(moved);
    recover.mockResolvedValue(true);
    m.context.set({ intake_id: 'intake-1' } as never);
    await x.page.dispatch({ kind: 'recover' } as CoverageEditorIntent);
    expect(TestBed.inject(Toasts).list().at(-1)!.text).toBe('It was saved. Nothing was saved twice.');
    expect(moved).toHaveBeenCalledOnce();
    m.context.set(null);
    x.init.mockClear();
    await x.page.dispatch({ kind: 'refresh' } as CoverageEditorIntent);
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
  });

  it('blocks every write while a coverage command for another need is unconfirmed, and links to it', async () => {
    const x = await setup();
    const add = vi.spyOn(x.page.model, 'add').mockResolvedValue(true);
    x.page.model.pending.set({ intake_id: 'intake-9', uuid: '00000000-0000-4000-8000-000000000001' } as never);
    expect(x.page.pendingElsewhere()).toBe(true);
    await x.page.dispatch({ kind: 'add_entry', fields: {} } as unknown as CoverageEditorIntent);
    expect(add).not.toHaveBeenCalled();
    expect(x.render()).toContain('Another past relief check is not confirmed yet');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/sakuna/relief-and-logistics/needs/intake-9/coverage"]'),
    ).not.toBeNull();
  });

  it('26 Dec 2026: with another request’s check waiting, more pages, a new reading and the decision still open', async () => {
    const x = await setup(),
      sources = vi.spyOn(x.page.model, 'nextSources').mockResolvedValue(undefined as never),
      entries = vi.spyOn(x.page.model, 'nextEntries').mockResolvedValue(undefined as never),
      navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    x.page.model.pending.set({ intake_id: 'intake-9', uuid: '00000000-0000-4000-8000-000000000001' } as never);
    await x.page.dispatch({ kind: 'sources' } as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'entries' } as CoverageEditorIntent);
    await x.page.dispatch({ kind: 'decision' } as CoverageEditorIntent);
    expect(sources).toHaveBeenCalledOnce();
    expect(entries).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith(['/sakuna/relief-and-logistics/needs', 'intake-1', 'decision']);
    x.init.mockClear();
    await x.page.dispatch({ kind: 'compare' } as CoverageEditorIntent);
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
  });

  it('shows a read failure with a refresh, and an unconfirmed decision elsewhere as a blocking link', async () => {
    const x = await setup();
    x.page.model.error.set('Synthetic read failure');
    x.page.model.blockingDecision.set({ intake_id: 'intake-2' } as never);
    const text = x.render();
    expect(text).toContain('Synthetic read failure');
    expect(text).toContain('Try again');
    expect(text).toContain('Another step on this request is not confirmed yet');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/sakuna/relief-and-logistics/needs/intake-2/decision"]'),
    ).not.toBeNull();
  });

  it('a read refused for access says which office, with no Try again (live run H1.3, 25 Dec 2026)', async () => {
    const { page, harness } = await setup();
    page.model.busy.set(false);
    page.model.context.set(null);
    page.model.error.set("You don't have access to the evacuation office of this record.");
    page.model.refused.set('COVERAGE_EVAC_OFFICE_SCOPE');
    harness.fixture.detectChanges();
    const text = (harness.routeNativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('kept by an office you aren’t assigned to');
    expect(text).toContain('Ask the Super Admin to set it for you for Evacuees, in Admin users under Offices.');
    expect(text).not.toContain('Try again');
  });

  it('reads step 2’s record of the request once, for relief given through this system, and says nothing extra when refused', async () => {
    const x = await setup();
    const t = '2026-12-22T02:00:00Z',
      context = {
        contract: 'S07-RELIEF-COVERAGE-1',
        actor: { user_id: 'synthetic-user', person_id: 'staff-person' },
        intake_id: 'intake-1',
        intake_stage: 'under_review',
        intake_version: 1,
        operation_version: 1,
        applicable_assignment: null,
        scope: {
          id: 'scope',
          version: 1,
          target: { kind: 'canonical_family', id: 'family', label: 'SYNTHETIC family', identity_fingerprint: 'f' },
          program: { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' },
          cycle: { id: 'cycle', version: 1, label: 'SYNTHETIC cycle', starts_at: t, ends_at: t },
          item: { id: 'item', version: 1, label: 'SYNTHETIC rice', unit: { unit_code: 'kg', precision: 3, item_version: 1 } },
        },
        generation: 'g',
        source_inventory_hash: 'h',
        source_count: 0,
        entry_count: 0,
        status: 'needs_verification',
        gaps: [],
        gaps_complete: true,
        sources: { items: [], next_cursor: null, complete_page: true, server_time: t },
        entries: { items: [], next_cursor: null, complete_page: true, server_time: t },
        review: null,
        capabilities: {
          add_entry: { allowed: false, reasons: [] },
          correct_entry: { allowed: false, reasons: [] },
          review: { allowed: false, reasons: [] },
        },
        server_time: t,
      } as unknown as CoverageContextR3;
    x.page.model.context.set(context);
    x.render();
    await vi.waitFor(() => expect(x.operations.operation).toHaveBeenCalledWith('intake-1', expect.any(AbortSignal)));
    x.page.model.context.set({ ...context, generation: 'g2' });
    x.render();
    expect(x.operations.operation).toHaveBeenCalledTimes(1);
    expect(x.page.systemRelief()).toEqual({ state: 'unknown' });
    expect(x.render()).toContain('No relief found for this family in these lists.');
  });
});
