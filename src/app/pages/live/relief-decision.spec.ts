import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefDecisionModel } from '../../core/relief-decision-model';
import type { DecisionEditorIntent } from '../relief-decision-editor';
import { ReliefDecisionPage } from './relief-decision';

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
  const init = vi.spyOn(ReliefDecisionModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/needs/:id/decision', component: ReliefDecisionPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefCoverageApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/needs/intake-1/decision', ReliefDecisionPage);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, navigate, current, signedIn, render };
}

describe('ReliefDecisionPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('initializes the decision for the actual staff member and the routed need', async () => {
    const x = await setup();
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
    expect(x.render()).toContain('Past relief');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Deciding on this request needs your own staff account with Relief & logistics access.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('shows private notes only with View relief notes', async () => {
    const x = await setup();
    expect(x.page.canNote()).toBe(false);
    x.current.set(person(['View', 'View relief notes']));
    expect(x.page.canNote()).toBe(true);
  });

  it('sends approve and decline as decisions and moves to the sibling pages for the other intents', async () => {
    const x = await setup();
    const decide = vi.spyOn(x.page.model, 'decide').mockResolvedValue(true),
      recover = vi.spyOn(x.page.model, 'recover').mockResolvedValue(undefined as never);
    await x.page.dispatch({ kind: 'approve', fields: { reason: 'a' } } as unknown as DecisionEditorIntent);
    await x.page.dispatch({ kind: 'decline', fields: { reason: 'b' } } as unknown as DecisionEditorIntent);
    expect(decide.mock.calls).toEqual([
      ['approve', { reason: 'a' }],
      ['decline', { reason: 'b' }],
    ]);
    for (const [kind, page] of [
      ['coverage', 'coverage'],
      ['mapping', 'assessment'],
      ['physical', 'physical'],
    ] as const) {
      await x.page.dispatch({ kind } as DecisionEditorIntent);
      expect(x.navigate).toHaveBeenLastCalledWith(['/sakuna/relief-and-logistics/needs', 'intake-1', page], {
        queryParamsHandling: 'preserve',
      });
    }
    await x.page.dispatch({ kind: 'recover' } as DecisionEditorIntent);
    expect(recover).toHaveBeenCalledOnce();
  });

  it('blocks a decision while another need has an unconfirmed decision, and links to it', async () => {
    const x = await setup();
    const decide = vi.spyOn(x.page.model, 'decide').mockResolvedValue(true);
    x.page.model.pending.set({ intake_id: 'intake-7', uuid: '00000000-0000-4000-8000-000000000002' } as never);
    await x.page.dispatch({ kind: 'approve', fields: {} } as unknown as DecisionEditorIntent);
    expect(decide).not.toHaveBeenCalled();
    expect(x.render()).toContain('Another decision is not confirmed yet');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/sakuna/relief-and-logistics/needs/intake-7/decision"]'),
    ).not.toBeNull();
  });

  it('names an unconfirmed coverage command and an unconfirmed mapping before any decision', async () => {
    const x = await setup();
    x.page.model.blockingCoverage.set({ intake_id: 'intake-1' } as never);
    x.page.model.blockingMapping.set({ intake_id: 'intake-1' } as never);
    const text = x.render();
    expect(text).toContain('Another step on this request is not confirmed yet');
    expect(text).toContain('An earlier program choice is not confirmed yet');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/sakuna/relief-and-logistics/mapping-recovery"]'),
    ).not.toBeNull();
  });
});
