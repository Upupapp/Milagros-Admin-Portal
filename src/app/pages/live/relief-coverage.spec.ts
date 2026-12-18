import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefCoverageModel } from '../../core/relief-coverage-model';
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
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/needs/:id/coverage', component: ReliefCoveragePage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefCoverageApi, useValue: {} },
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
  return { harness, page, init, current, signedIn, viewingAs, render };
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
    // Flow 3 (14 Dec 2026): the stepper names every step of the request.
    expect(x.render()).toContain('Decision');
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
    expect(add).toHaveBeenCalledWith({ note: 'a' });
    expect(correct).toHaveBeenCalledWith('entry-1', { note: 'b' });
    expect(review).toHaveBeenCalledWith({ note: 'c' });
    expect(sources).toHaveBeenCalledOnce();
    expect(entries).toHaveBeenCalledOnce();
    expect(recover).toHaveBeenCalledOnce();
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
});
