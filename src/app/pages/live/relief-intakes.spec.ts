import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefIntakeAssessmentModel } from '../../core/relief-intake-assessment';
import type { StaffDetail } from '../../core/relief-intake-types';
import { ReliefIntakesPage } from './relief-intakes';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; url?: string } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefIntakeAssessmentModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        ['sakuna/relief-and-logistics/needs', 'sakuna/relief-and-logistics/needs/:id'].map((path) => ({
          path,
          component: ReliefIntakesPage,
        })),
      ),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefIntakeApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(opts.url ?? '/sakuna/relief-and-logistics/needs', ReliefIntakesPage);
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, current, render };
}

describe('ReliefIntakesPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('loads the queue, or one routed need, for the actual staff member', async () => {
    const queue = await setup();
    expect(queue.init).toHaveBeenCalledWith('staff-person', undefined);
    expect(queue.render()).toContain('Submitted relief needs');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const one = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' });
    expect(one.init).toHaveBeenCalledWith('staff-person', 'intake-3');
    expect(one.render()).toContain('Family relief request');
  });

  it('says why nothing loads without an API connection or without the actual authorized account', async () => {
    const local = await setup({ mode: 'local' });
    expect(local.init).not.toHaveBeenCalled();
    expect(local.render()).toContain('Submitted-need assessment is unavailable.');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Sign in with your own staff account to see submitted needs.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('starts an assessment only with Approve relief, an explicit review and a startable need', async () => {
    const x = await setup({ who: person(['View', 'Approve relief']) });
    const start = vi.spyOn(x.page.model, 'start').mockResolvedValue(undefined as never);
    vi.spyOn(x.page.model as unknown as { canStart: () => boolean }, 'canStart').mockReturnValue(true);
    x.page.start();
    expect(start).not.toHaveBeenCalled();
    x.page.reviewed.set(true);
    x.page.start();
    expect(start).toHaveBeenCalledOnce();
    x.current.set(person(['View']));
    expect(x.page.canReview()).toBe(false);
    x.page.reviewed.set(true);
    x.page.start();
    expect(start).toHaveBeenCalledOnce();
  });

  it('updates the queue filter unless a read is running', async () => {
    const x = await setup();
    x.page.setFilter('query', 'Sample');
    expect(x.page.model.filter().query).toBe('Sample');
    x.page.model.busy.set(true);
    x.page.setFilter('query', 'Ignored');
    expect(x.page.model.filter().query).toBe('Sample');
  });

  it('recovers only its own pending start, not one for another need', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' });
    const recover = vi.spyOn(x.page.model, 'recover').mockResolvedValue(undefined as never);
    x.page.model.pending.set({ intake_id: 'intake-4' } as never);
    x.page.recover();
    expect(recover).not.toHaveBeenCalled();
    x.page.model.pending.set({ intake_id: 'intake-3' } as never);
    x.page.recover();
    expect(recover).toHaveBeenCalledOnce();
  });

  it('lists assigned programs once, notes an overall assignment, and labels history and the assessor', async () => {
    const x = await setup();
    x.page.model.context.set({
      assignments: [
        { scope: { kind: 'program', program: { key: 'p1', label: 'Sample program' } } },
        { scope: { kind: 'program', program: { key: 'p1', label: 'Sample program' } } },
        { scope: { kind: 'tulong_overall' } },
      ],
    } as never);
    expect(x.page.programs()).toEqual([{ key: 'p1', label: 'Sample program' }]);
    expect(x.page.hasOverall()).toBe(true);
    expect(x.page.historyLabel('requested')).toBe('Request submitted');
    expect(x.page.historyLabel('other')).toBe('Recorded stage: other');
    expect(x.page.assessmentActor({ assessment: { acting_person_id: 'staff-person' } } as StaffDetail)).toBe(
      'Synthetic relief staff (this account)',
    );
    expect(x.page.assessmentActor({ assessment: { acting_person_id: 'someone' } } as StaffDetail)).toBe('Assigned staff account');
  });

  it('Flow 3: a request card’s button is the next thing to do, and opens the page where it is done', async () => {
    const { page } = await setup();
    const n = '/sakuna/relief-and-logistics/needs/';
    expect(page.nextAction('i1', 'requested', false)).toEqual({ label: 'Start the review', link: [n.slice(0, -1), 'i1'], request: true });
    expect(page.nextAction('i1', 'under_review', false)).toEqual({
      label: 'Choose a program',
      link: [n.slice(0, -1), 'i1', 'assessment'],
      request: false,
    });
    expect(page.nextAction('i1', 'under_review', true)?.link.at(-1)).toBe('coverage');
    expect(page.nextAction('i1', 'approved', true)?.label).toBe('Hand out relief');
    expect(page.nextAction('i1', 'released', true)?.link.at(-1)).toBe('physical');
    expect(page.nextAction('i1', 'declined', true)).toBeNull();
    expect(page.nextAction('i1', 'received', true)).toBeNull();
  });
});
