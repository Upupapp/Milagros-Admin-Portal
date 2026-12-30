import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Component, EnvironmentInjector, Type, createComponent, signal } from '@angular/core';
import { NavigationStart, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefIntakeAssessmentModel } from '../../core/relief-intake-assessment';
import type { StaffDetail } from '../../core/relief-intake-types';
import type { DecisionDetailR2 } from '../../core/relief-coverage-extension';
import { ReliefIntakesPage, requestNow, requestSteps } from './relief-intakes';
import { stepRecord } from './relief-step-record';
import { ApiError } from '../../core/api-client';
import { asTyped } from '../../../testing/typed';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { decisionFixture, declinedFixture } from '../../../testing/relief-decision.fixtures';
import { reliefNeedsMatcher } from '../../core/relief-needs-route';
import { CurrentRound } from '../../core/relief-current-round';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { NavHistory } from '../../core/nav-history';
import { physicalFixture } from '../../core/relief-physical-fixtures';
import { ReliefPhysicalModel } from '../../core/relief-physical-model';
import { leaveTyped } from '../../core/typed-work';
import { ReliefAssessmentEditor, type ReliefAssessmentContext } from '../relief-assessment-editor';
import { ReliefPhysicalEditor, type PhysicalEditorIntent } from '../relief-physical-editor';
import { ReliefPhysicalPage } from './relief-physical';
import { ReliefCoveragePage } from './relief-coverage';
import { ReliefDecisionPage } from './relief-decision';
import { ReliefOperationPage } from './relief-operation';
import { ReliefDecisionModel } from '../../core/relief-decision-model';
import { ReliefOperationModel } from '../../core/relief-operation-model';
import { ReliefCoverageModel } from '../../core/relief-coverage-model';

@Component({ template: '' })
class Elsewhere {}

/** What the server sends for "What to give" on a request with nothing chosen yet. */
const TO_GIVE: ReliefAssessmentContext = {
  request: { id: 'intake-3', version: 3, family_label: 'Sample family', need: 'Sample need', stage: 'under_review' },
  actor_label: 'Sample reviewer',
  assignment: { id: 'assignment-1', version: 1, label: 'All of Tulong' },
  programs: [
    {
      key: 'sample-food',
      label: 'Sample food packs',
      rule_id: 'rule-1',
      rule_version: 2,
      cycle: { id: 'cycle-1', label: 'Sample operation' },
      items: [{ id: 'item-1', label: 'Sample pack', unit: { unit_code: 'pack', precision: 0, item_version: 1 } }],
    },
  ],
  mapped: null,
  identity: { status: 'current', source_label: 'Sample record', checked_at: '2026-12-25T01:00:00.000Z', reasons: [] },
  coverage: { status: 'unknown', includes_family_and_centre: false, binding: null, checked_at: null, reasons: [], entries: [] },
  evaluation: null,
  capabilities: { map: true, evaluate: true, reasons: [] },
  server_time: '2026-12-25T01:00:00.000Z',
};

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
/** A list row as the server sends it (with its family), for tests that render the list beside an open request. */
const listRow = (id: string, stage = 'approved') => ({
  intake: { id, need: 'Sample need', stage, history: [] },
  family: { family_id: 'f-' + id, family_name: 'Sample family ' + id, members: [] },
  program: null,
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; url?: string; scope?: string } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal<string | null>(opts.scope ?? null);
  const init = vi.spyOn(ReliefIntakeAssessmentModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { matcher: reliefNeedsMatcher, component: ReliefIntakesPage, canDeactivate: [leaveTyped] },
        { path: 'elsewhere', component: Elsewhere },
        { path: 'sakuna/relief-and-logistics/distribution-lookup', component: Elsewhere },
      ]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefIntakeApi, useValue: {} },
      { provide: ReliefCoverageApi, useValue: { decision: vi.fn() } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(opts.url ?? '/sakuna/relief-and-logistics/needs', ReliefIntakesPage);
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, current, signedIn, render };
}

describe('ReliefIntakesPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('loads the list, and the open request beside it, for the actual staff member', async () => {
    const queue = await setup();
    expect(queue.init).toHaveBeenCalledWith('staff-person', undefined, {});
    expect(queue.init).toHaveBeenCalledTimes(1);
    queue.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    expect(queue.render()).toContain('Relief requests');
    expect(queue.render()).toContain('Hand out');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const one = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3/coverage' });
    expect(one.init).toHaveBeenCalledWith('staff-person', undefined, {});
    expect(one.init).toHaveBeenCalledWith('staff-person', 'intake-3');
    expect(one.page.id()).toBe('intake-3');
    expect(one.page.stepParam()).toBe('coverage');
  });

  it('somebody who reviews nothing reads why, how to become a reviewer, and who can review them now (29 Dec 2026)', async () => {
    const x = await setup();
    x.page.list.context.set({
      assignments: [],
      capabilities: { view_queue: { allowed: false, reasons: [{ code: 'INTAKE_PERMISSION_REQUIRED', detail: '' }] } },
    } as never);
    const t = x.render();
    expect(t).toContain('You don’t review relief requests yet');
    expect(t).toContain('The Super Admin can make you a reviewer: Admin users, your name, Relief reviews.');
    expect(t).toContain('Who can review them now: the relief reviewers of the MSWDO and the Super Admins.');
  });

  it('live run H1.15: the open request is scrolled into the list beside it, inside the list, not the page', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i9' });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('ul.rows')) return { top: 100, bottom: 500, height: 400 } as DOMRect;
      if (this.matches('.row.on')) return { top: 900, bottom: 960, height: 60 } as DOMRect;
      return { top: 0, bottom: 0, height: 0 } as DOMRect;
    });
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.list.page.set({ items: [listRow('i2'), listRow('i9')], next_cursor: null } as never);
    x.render();
    await until(() => ((x.harness.routeNativeElement as HTMLElement).querySelector('ul.rows')?.scrollTop ?? 0) > 0);
  });

  it('says why nothing loads without an API connection or without the actual authorized account', async () => {
    const local = await setup({ mode: 'local' });
    expect(local.init).not.toHaveBeenCalled();
    expect(local.render()).toContain("Families' relief requests show here once the portal is connected to the server.");
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Sign in with your own staff account to see relief requests.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('starts an assessment only with Approve relief and a startable need, in one press (FI-12: no tick here)', async () => {
    const x = await setup({ who: person(['View', 'Approve relief']) });
    const start = vi.spyOn(x.page.model, 'start').mockResolvedValue(undefined as never);
    const startable = vi.spyOn(x.page.model as unknown as { canStart: () => boolean }, 'canStart').mockReturnValue(false);
    x.page.start();
    expect(start).not.toHaveBeenCalled();
    startable.mockReturnValue(true);
    x.page.start();
    expect(start).toHaveBeenCalledOnce();
    x.current.set(person(['View']));
    expect(x.page.canReview()).toBe(false);
    x.page.start();
    expect(start).toHaveBeenCalledOnce();
  });

  it('updates the queue filter unless a read is running; a name being typed is always kept', async () => {
    const x = await setup();
    const load = vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never);
    x.page.setFilter('query', 'Sample');
    expect(x.page.list.filter().query).toBe('Sample');
    expect(load).not.toHaveBeenCalled();
    x.page.setFilter('stage', 'requested');
    expect(load).toHaveBeenCalledOnce();
    x.page.list.busy.set(true);
    x.page.setFilter('stage', 'approved');
    expect(x.page.list.filter().stage).toBe('requested');
    x.page.setFilter('query', 'Sample two');
    expect(x.page.list.filter().query).toBe('Sample two');
  });

  it('live run X6 (25 Dec 2026): the list follows a name as it is typed, once, with no Enter and no name in the address', async () => {
    const x = await setup();
    x.page.model.context.set({ capabilities: { view_queue: { allowed: true, reasons: [] } }, assignments: [] } as never);
    x.page.list.context.set(x.page.model.context());
    const asked: string[] = [];
    vi.spyOn(x.page.list, 'loadQueue').mockImplementation(async () => {
      asked.push(x.page.list.filter().query);
      x.page.list.applied.set({ ...x.page.list.filter(), query: x.page.list.filter().query.trim() });
    });
    x.render();
    // A form's box answers to typing only once Angular has registered it, just after it is drawn.
    await x.harness.fixture.whenStable();
    const box = (x.harness.routeNativeElement as HTMLElement).querySelector<HTMLInputElement>('input[name="query"]')!;
    const type = (words: string) => {
      box.value = words;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      x.render();
    };
    // A name no sample row has: other test files leave theirs in this browser's storage.
    for (const words of ['Q', 'Qu', 'Quilantang']) type(words);
    await until(
      () => asked.length > 0,
      () => x.render(),
    );
    expect(asked).toEqual(['Quilantang']);
    // The box stays open while the list is read, and what is typed meanwhile is asked next.
    x.page.list.busy.set(true);
    x.render();
    expect(box.disabled).toBe(false);
    type('Quilantang two');
    x.page.list.busy.set(false);
    await until(
      () => asked.length > 1,
      () => x.render(),
    );
    expect(asked).toEqual(['Quilantang', 'Quilantang two']);
    expect(TestBed.inject(Router).url).not.toContain('Quilantang');
    expect(JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage)])).not.toContain('Quilantang');
  });

  /** One of the request's own steps, open on the page: the real editor, with no more than what the server sent. */
  function openStep<T>(x: Awaited<ReturnType<typeof setup>>, editor: Type<T>, context: unknown): T {
    const step = createComponent(editor, {
      environmentInjector: TestBed.inject(EnvironmentInjector),
      elementInjector: x.harness.routeDebugElement!.injector,
      hostElement: x.harness.routeNativeElement!.appendChild(document.createElement('div')),
    });
    step.setInput('context', context);
    step.changeDetectorRef.detectChanges();
    return step.instance;
  }
  it.each([
    [
      'What to give',
      (x: Awaited<ReturnType<typeof setup>>) => {
        const step = openStep(x, ReliefAssessmentEditor, TO_GIVE);
        return () => step.changeQuantity('2');
      },
    ],
    [
      'the hand-out',
      (x: Awaited<ReturnType<typeof setup>>) => {
        const step = openStep(x, ReliefPhysicalEditor, physicalFixture());
        return () => step.update('source', 'Sample source');
      },
    ],
  ])('what was entered on %s asks before the request is left; an opened or a saved step does not (25 Dec 2026)', async (_, open) => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' }),
      host = x.harness.routeNativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      router = TestBed.inject(Router);
    let type!: () => void;
    asTyped(host, () => (type = open(x)));
    expect(x.page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    asTyped(host, type);
    // The list is the same page, and so is the next request: both ask.
    expect(await router.navigateByUrl('/sakuna/relief-and-logistics/needs')).toBe(false);
    expect(await router.navigateByUrl('/elsewhere')).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you entered on this request isn’t saved. Leave it and discard what you entered?');
    ask.mockClear();
    await x.page.moved();
    expect(await router.navigateByUrl('/elsewhere')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('Edge matrix O14 (25 Dec 2026): Next page applies a search typed without Enter, from its first page', async () => {
    const x = await setup();
    const load = vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never);
    x.page.list.page.set({ items: [], next_cursor: 'c2' } as never);
    x.page.list.applied.set(x.page.list.filter());
    x.page.nextPage();
    expect(load).toHaveBeenLastCalledWith('c2');
    expect(x.page.pageNo()).toBe(1);
    // Spaces around it are not a new search.
    x.page.setFilter('query', '  ');
    x.page.nextPage();
    expect(load).toHaveBeenLastCalledWith('c2');
    expect(x.page.pageNo()).toBe(2);
    x.page.setFilter('query', 'Sample');
    x.page.nextPage();
    expect(load.mock.lastCall).toEqual([]);
    expect(x.page.pageNo()).toBe(0);
  });

  it('Walkthrough (23 Dec 2026): We could not confirm your last action shows only once Start the review is no longer on its way', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' });
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.model.pending.set({ intake_id: 'intake-3', kind: 'start_assessment' } as never);
    x.page.model.sending.set(true);
    expect(x.render()).not.toContain('We could not confirm your last action');
    x.page.model.sending.set(false);
    expect(x.render()).toContain('We could not confirm your last action');
  });

  it('Refresh the list reads it again from its first page, keeping the filter (walkthrough, 23 Dec 2026)', async () => {
    const x = await setup();
    const load = vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never);
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.list.filter.update((f) => ({ ...f, stage: 'requested' }));
    x.render();
    const button = (x.harness.routeNativeElement as HTMLElement).querySelector(
      'button[aria-label="Refresh the list"]',
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    button.click();
    expect(load).toHaveBeenCalledExactlyOnceWith();
    expect(x.page.list.filter().stage).toBe('requested');
    x.page.list.busy.set(true);
    x.page.refreshList();
    expect(load).toHaveBeenCalledOnce();
    // P3-7 (26 Dec 2026): when it can't be read again the last rows stay, and the reason says from when they are.
    x.page.list.busy.set(false);
    x.page.list.page.set({ items: [], next_cursor: null } as never);
    x.render();
    x.page.list.page.set(null);
    x.page.list.error.set('The server can’t be reached.');
    expect(x.render()).toMatch(/The server can’t be reached\. What you see is from .+ [AP]M\./);
  });

  it('30 Dec 2026: a list that could not be read is not "No requests to review"; its own Try again reads the list', async () => {
    const x = await setup();
    const load = vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never);
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    // Not read yet: nothing is said of what is in it.
    expect(x.render()).not.toContain('No requests to review');
    x.page.list.error.set('The server can’t be reached.');
    expect(x.render()).toContain('The requests couldn’t be read, so some may be waiting.');
    expect(x.render()).not.toContain('No requests to review');
    Array.from((x.harness.routeNativeElement as HTMLElement).querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Try again')!
      .click();
    expect(load).toHaveBeenCalledOnce();
    x.page.list.error.set('');
    x.page.list.page.set({ items: [], next_cursor: null } as never);
    expect(x.render()).toContain('No requests to review. New ones from the app show here.');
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

  it('a start to check, or one that was not made, has its own button and no Try again beside the message (30 Dec 2026)', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' }),
      shows = (words: string) => x.render().includes(words);
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.model.error.set("The server can't be reached. Check your connection and try again.");
    expect(shows('Try again')).toBe(true);
    // The card below asks the server about it.
    x.page.model.pending.set({ intake_id: 'intake-3' } as never);
    expect([shows('Try again'), shows('Check if it was saved')]).toEqual([false, true]);
    // Checked, and not saved: the request stands there with its own Reload, below what happened.
    x.page.model.pending.set(null);
    x.page.model.error.set('The review was not started. You can start it again.');
    x.page.model.detail.set({
      intake: { id: 'intake-3', stage: 'requested', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
      family: { family_name: 'Sample family', members: [] },
      assessment: null,
      capabilities: { start_assessment: { allowed: true, reasons: [] } },
    } as never);
    expect([shows('Try again'), shows('Reload'), shows('The review was not started.')]).toEqual([false, true, true]);
  });

  it('says what became of a start that was checked, and reads the list again; not known yet says nothing (30 Dec 2026)', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' }),
      said = () =>
        TestBed.inject(Toasts)
          .list()
          .map((t) => t.text),
      list = vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never),
      pending = { intake_id: 'intake-3' } as never,
      answers = [
        { left: pending, saved: false },
        { left: null, saved: false },
        { left: null, saved: true },
      ];
    const recover = vi.spyOn(x.page.model, 'recover').mockImplementation(async () => {
      const a = answers.shift()!;
      x.page.model.pending.set(a.left);
      return a.saved;
    });
    for (const [lists, toasts] of [
      [0, []],
      [1, []],
      [2, ['The review was started. Next: choose what to give.']],
    ] as const) {
      x.page.model.pending.set(pending);
      x.page.recover();
      await until(() => recover.mock.settledResults.length === 3 - answers.length);
      await Promise.resolve();
      expect([list.mock.calls.length, said()]).toEqual([lists, toasts]);
    }
  });

  it('lists assigned programs once, notes an overall assignment, and labels history and the assessor', async () => {
    const x = await setup();
    x.page.list.context.set({
      assignments: [
        { scope: { kind: 'program', program: { key: 'p1', label: 'Sample program' } } },
        { scope: { kind: 'program', program: { key: 'p1', label: 'Sample program' } } },
        { scope: { kind: 'tulong_overall' } },
      ],
    } as never);
    // Until the relief rules are read no program is offered, so Tulong programs never flash in the filter (owner, 19 Dec 2026).
    expect(x.page.programs()).toEqual([]);
    (x.page as unknown as { reliefKeys: { set(v: Set<string>): void } }).reliefKeys.set(new Set(['p1']));
    expect(x.page.programs()).toEqual([{ key: 'p1', label: 'Sample program' }]);
    expect(x.page.hasOverall()).toBe(true);
    expect(x.page.historyLabel('requested')).toBe('Request sent');
    // Relief plan 8.3: no "Recorded stage: …"; a later stage reads as its status.
    expect(x.page.historyLabel('approved')).toBe('Approved');
    expect(x.page.assessmentActor({ assessment: { acting_person_id: 'staff-person' } } as StaffDetail)).toBe(
      'Synthetic relief staff (this account)',
    );
    expect(x.page.assessmentActor({ assessment: { acting_person_id: 'someone' } } as StaffDetail)).toBe('Assigned staff account');
  });

  it('matrix G G2.10: the relief programs come from the shared read, with no rules read for each request or list read', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3' });
    const round = TestBed.inject(CurrentRound),
      rules = vi.spyOn(TestBed.inject(ReliefOperationsApi), 'rules'),
      load = vi.spyOn(round, 'load');
    round.summaries.set([
      { key: 'tulong_food', label: 'Food / Relief Assistance', state: 'published', summary: '', cycleId: null },
      { key: 'tulong_burial', label: 'Burial Assistance', state: 'none', summary: '', cycleId: null },
    ]);
    round.rows.set([]);
    // A context as the server sends it: with its capabilities, which the page reads as it renders.
    const assigned = {
      assignments: [
        { scope: { kind: 'program', program: { key: 'tulong_food', label: 'Food / Relief Assistance' } } },
        { scope: { kind: 'program', program: { key: 'tulong_burial', label: 'Burial Assistance' } } },
      ],
      capabilities: { view_queue: { allowed: true, reasons: [] } },
    };
    x.page.list.context.set(assigned as never);
    x.render();
    expect(x.page.programs()).toEqual([{ key: 'tulong_food', label: 'Food / Relief Assistance' }]);
    // The list is read again after a save (a new context object): still nothing read.
    x.page.list.context.set({ ...assigned } as never);
    x.render();
    expect(x.page.programs()).toEqual([{ key: 'tulong_food', label: 'Food / Relief Assistance' }]);
    expect(rules).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('names the operation each request was matched to, on a server that sends it (22 Dec 2026)', async () => {
    const x = await setup();
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    const row = (id: string, operation: { id: string; code: string; name: string } | null | undefined) => ({
      intake: {
        id,
        need: 'Food for the family (synthetic)',
        stage: 'approved',
        item: { label: 'Family food pack', unit_code: 'pack', precision: 0 },
        submitted_at: '2026-12-21T00:00:00Z',
        history: [],
      },
      family: { family_id: 'f-' + id, family_name: 'Sample family ' + id, members: [] },
      program: null,
      ...(operation === undefined ? {} : { operation }),
    });
    x.page.list.page.set({
      items: [row('i1', { id: 'op-1', code: 'SAMPLE-OP-1', name: 'Sample typhoon relief (synthetic)' }), row('i2', null)],
      next_cursor: null,
    } as never);
    x.render();
    const el = x.harness.routeNativeElement as HTMLElement;
    const heads = [...el.querySelectorAll('.reqtable thead th')].map((d) => d.textContent!.trim());
    expect(heads).toContain('Operation');
    const cells = [...el.querySelectorAll('.reqtable tbody td')].map((d) => d.textContent!.trim());
    expect(cells).toContain('Sample typhoon relief (synthetic)');
    expect(cells).toContain('Not chosen yet');
    // An older server sends no operation: no column.
    x.page.list.page.set({ items: [row('i3', undefined)], next_cursor: null } as never);
    x.render();
    expect([...el.querySelectorAll('.reqtable thead th')].map((d) => d.textContent!.trim())).not.toContain('Operation');
  });

  it('matrix G G1.8: the Relief column says what step 2 saved, and never "Not chosen yet" once it is chosen', async () => {
    const x = await setup();
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    const row = (id: string, operation: { id: string; code: string; name: string } | null) => ({
      intake: { id, need: 'Food for the family (synthetic)', stage: 'under_review', item: null, history: [] },
      family: { family_id: 'f-' + id, family_name: 'Sample family ' + id, members: [] },
      program: null,
      operation,
    });
    x.page.list.page.set({
      items: [row('i5', { id: 'op-1', code: 'SAMPLE-OP-1', name: 'Sample relief (synthetic)' }), row('i6', null)],
      next_cursor: null,
    } as never);
    const cells = () => {
      x.render();
      return [...(x.harness.routeNativeElement as HTMLElement).querySelectorAll('.reqtable tbody td[data-label=Relief]')].map((d) =>
        d.textContent!.trim(),
      );
    };
    // Matched to an operation in step 2, but not opened in this browser yet: chosen, not "Not chosen yet".
    expect(cells()).toEqual(['Chosen in step 2', 'Not chosen yet']);
    vi.mocked(TestBed.inject(ReliefCoverageApi).decision).mockResolvedValue({
      intake: { id: 'i5' },
      mapping: { line: { item: { label: 'Family food pack', unit: { unit_code: 'pack' } }, quantity: '1' } },
    } as never);
    await (x.page as unknown as { loadDecision(d: unknown): Promise<void> }).loadDecision({ intake: { id: 'i5', stage: 'under_review' } });
    expect(cells()).toEqual(['Family food pack · 1 pack', 'Not chosen yet']);
    // A reload in the same session keeps it.
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const again = await setup();
    again.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    again.page.list.page.set({ items: [row('i5', null)], next_cursor: null } as never);
    expect(again.page.cell(again.page.rows()[0]!)).toEqual({ text: 'Family food pack · 1 pack', unset: false });
  });

  it('Relief plan B7: Open the next request opens the one after this request in the filtered list, never this one', async () => {
    const rows = (ids: string[]) => ({ items: ids.map((id) => ({ intake: { id } })), next_cursor: null }) as never;
    const mid = await setup({ url: '/sakuna/relief-and-logistics/needs/i2' });
    mid.page.list.page.set(rows(['i1', 'i2', 'i3']));
    expect(mid.page.nextRequest()).toBe('i3');
    mid.page.list.page.set(rows(['i1', 'i2']));
    expect(mid.page.nextRequest()).toBe('i1');
    mid.page.list.page.set(rows(['i2']));
    expect(mid.page.nextRequest()).toBeNull();
    // A decided request leaves the To review list: the first request still waiting opens.
    mid.page.list.page.set(rows(['i4', 'i5']));
    expect(mid.page.nextRequest()).toBe('i4');
  });

  it('matrix G Q9 / FI-11: the list opens on the filter in the address, and keeps it in every request link', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs?stage=given_out&q=Cruz' });
    expect(x.init).toHaveBeenCalledWith('staff-person', undefined, { stage: 'given_out', query: 'Cruz' });
    // A family's name works once from an older link, then it is taken out of the address (25 Dec 2026).
    const router = TestBed.inject(Router);
    await until(
      () => router.url === '/sakuna/relief-and-logistics/needs?stage=given_out',
      () => x.render(),
    );
    x.page.list.applied.set({ stage: 'given_out', program: '', query: 'Cruz' });
    expect(x.page.listQuery()).toEqual({ stage: 'given_out' });
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const odd = await setup({ url: '/sakuna/relief-and-logistics/needs?stage=bogus' });
    expect(odd.init).toHaveBeenCalledWith('staff-person', undefined, {});
    odd.page.list.applied.set({ stage: 'waiting', program: '', query: '' });
    expect(odd.page.listQuery()).toEqual({ stage: 'waiting' });
  });

  it('a family searched for is never in the address or the browser’s storage; Back brings it back, another person gets none (25 Dec 2026)', async () => {
    const base = '/sakuna/relief-and-logistics/needs',
      x = await setup({ url: base });
    const router = TestBed.inject(Router);
    vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never);
    x.page.setFilter('query', ' Samplename ');
    x.page.setFilter('stage', 'approved');
    await until(
      () => router.url === base + '?stage=approved',
      () => x.render(),
    );
    await x.harness.navigateByUrl('/elsewhere');
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('Samplename');
    x.init.mockClear();
    expect(TestBed.inject(NavHistory).back()).toBe(true);
    await until(
      () => x.init.mock.calls.length > 0,
      () => x.render(),
    );
    expect(x.init).toHaveBeenLastCalledWith('staff-person', undefined, { stage: 'approved', query: 'Samplename' });
    x.current.set(person(['View'], 'someone-else'));
    x.signedIn.set({ id: 'someone-else' });
    await until(
      () => x.init.mock.calls.length > 1,
      () => x.render(),
    );
    expect(x.init).toHaveBeenLastCalledWith('someone-else', undefined, { stage: 'approved' });
  });

  it('FI-32: an operation’s Requests button opens its own requests, says so, and Show all requests lists every one', async () => {
    const cycle = '576a1a92-0000-4000-8000-000000000001';
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs?cycle_id=' + cycle });
    expect(x.init).toHaveBeenCalledWith('staff-person', undefined, { cycle });
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.list.filter.set({ stage: '', program: '', query: '', cycle });
    x.page.list.applied.set({ stage: '', program: '', query: '', cycle });
    expect(x.page.listQuery()).toEqual({ cycle_id: cycle });
    expect(x.render()).toContain('Only the requests of one relief operation.');
    const load = vi.spyOn(x.page.list, 'loadQueue').mockResolvedValue(undefined as never);
    const all = Array.from((x.harness.routeNativeElement as HTMLElement).querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Show all requests',
    )!;
    all.click();
    expect(x.page.list.filter().cycle).toBe('');
    expect(load).toHaveBeenCalledOnce();
    expect(x.render()).not.toContain('Only the requests of one relief operation.');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const odd = await setup({ url: '/sakuna/relief-and-logistics/needs?cycle_id=not-an-id' });
    expect(odd.init).toHaveBeenCalledWith('staff-person', undefined, {});
  });

  it('matrix G: an unknown step address says the step is not here and leads back to the request', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/intake-3/bogus-step' });
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    expect(x.page.badStep()).toBe(true);
    const text = x.render();
    expect(text).toContain('That step is not here');
    const back = [...(x.harness.routeNativeElement as HTMLElement).querySelectorAll('a')].find(
      (a) => a.textContent!.trim() === 'Back to the request',
    )!;
    expect(back.getAttribute('href')).toBe('/sakuna/relief-and-logistics/needs/intake-3');
  });

  it('desk check (25 Dec 2026): All requests and Hand out go back to that page where it was left, not to its top', async () => {
    const needs = '/sakuna/relief-and-logistics/needs',
      handOut = '/sakuna/relief-and-logistics/distribution-lookup';
    for (const [list, request, label] of [
      [needs + '?stage=under_review', needs + '/i2?stage=under_review', 'All requests'],
      [handOut, needs + '/i2?stage=approved&from=handout', 'Hand out'],
    ]) {
      const x = await setup(),
        router = TestBed.inject(Router),
        history = TestBed.inject(NavHistory);
      await x.harness.navigateByUrl(list);
      await x.harness.navigateByUrl(request);
      const page = x.harness.routeDebugElement!.componentInstance as ReliefIntakesPage;
      page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
      x.render();
      const link = [...x.harness.routeNativeElement!.querySelectorAll<HTMLAnchorElement>('a.backall')].find(
        (a) => a.textContent!.trim() === label,
      )!;
      expect(link.getAttribute('href')!.split('?')[0]).toBe(list.split('?')[0]);
      // The shell opens a page the person goes back to where they left it, and any other page at its top (return-place.ts).
      let returning = false;
      router.events.subscribe((e) => {
        if (e instanceof NavigationStart) returning = history.returning();
      });
      link.click();
      await until(
        () => router.url.split('?')[0] === list.split('?')[0],
        () => x.render(),
      );
      expect(returning).toBe(true);
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
      sessionStorage.clear();
    }
  });

  it('FI-11: once approved or on the waiting list, the page says so and offers the next request', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2' });
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.list.page.set({ items: [{ intake: { id: 'i2' } }, { intake: { id: 'i3' } }], next_cursor: null } as never);
    x.page.model.detail.set({
      intake: { id: 'i2', stage: 'approved', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
      family: { family_name: 'Sample family', members: [] },
      assessment: null,
      capabilities: { start_assessment: { allowed: false, reasons: [] } },
    } as never);
    // The decision read has finished (no program read in this test); the steps follow the stage.
    x.page.decisionFor.set('i2');
    expect(x.page.ready()).toBe(true);
    expect(x.page.decidedCard()?.title).toBe('Approved');
    expect(x.page.nextRequest()).toBe('i3');
    x.page.model.detail.update((d) => ({ ...d!, intake: { ...d!.intake, stage: 'waiting', eligible_from: '2026-12-30' } }) as never);
    expect(x.page.decidedCard()).toEqual({
      title: 'On the waiting list',
      line: "It comes back to To review on 30 Dec 2026. The family's app shows Waiting.",
    });
    // Practice run (26 Dec 2026): a make-up pack is the turn of whoever may give the second yes, so nothing there says that
    // someone else does it; anyone without that right is told who does.
    x.page.model.detail.update((d) => ({ ...d!, intake: { ...d!.intake, stage: 'make_up_pending' } }) as never);
    expect(x.page.decidedCard()?.title).toBe('Waiting for a second approval');
    x.current.set(person(['View', 'Approve relief', 'Approve make-up packs']));
    expect(x.page.decidedCard()).toBeNull();
    // While a fresh copy loads after a save, the steps wait rather than show the old state.
    x.page.decisionFor.set('');
    expect(x.page.steps()).toEqual([]);
  });

  it('A6 (25 Dec 2026): why a hand-over stopped half way stays on the request’s page', async () => {
    const why = 'Hand over stopped. Saved: stock held. Not saved: released from the warehouse. Sample reason.';
    vi.spyOn(ReliefPhysicalModel.prototype, 'initialize').mockImplementation(async function (this: ReliefPhysicalModel) {
      this.context.set(physicalFixture('reserved'));
    });
    const handOver = vi.spyOn(ReliefPhysicalModel.prototype, 'handOver').mockImplementation(async function (this: ReliefPhysicalModel) {
      this.error.set(why);
      return { saved: ['reserve'], stopped: 'release' };
    });
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2' });
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.model.detail.set({
      intake: { id: 'i2', stage: 'approved', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
      family: { family_name: 'Sample family', members: [] },
      assessment: null,
      capabilities: { start_assessment: { allowed: false, reasons: [] } },
    } as never);
    const step = () => x.harness.routeDebugElement!.query(By.directive(ReliefPhysicalPage))?.componentInstance as ReliefPhysicalPage;
    await until(
      () => !!step()?.model.context(),
      () => x.render(),
    );
    const press = { kind: 'handover', reserve: {}, at: { source: 'Sample desk', recipient: {} } } as unknown as PhysicalEditorIntent,
      reads = x.init.mock.calls.length;
    await step().dispatch(press);
    expect(handOver).toHaveBeenCalledOnce();
    expect(x.render()).toContain(why);
    expect(x.init).toHaveBeenCalledTimes(reads);
    // A finished one: the page reads the request again and opens the step to do next, as before.
    handOver.mockResolvedValue({ saved: ['reserve', 'release', 'receive'], stopped: null });
    await step().dispatch(press);
    expect(x.init).toHaveBeenCalledTimes(reads + 1);
    expect(x.init).toHaveBeenLastCalledWith('staff-person', 'i2');
  });

  describe('A6 (25 Dec 2026): what the hand-out step finds out reaches the page around it', () => {
    /** The hand-out step's own copy of request i2, at a stage. */
    const own = (stage: 'approved' | 'reserved' | 'released') => {
      const c = physicalFixture(stage);
      return { ...c, intake: { ...c.intake, id: 'i2' } };
    };
    /** Request i2 as this page read it (approved), with its hand-out step open at `stage`. */
    async function handOut(stage: 'approved' | 'reserved') {
      vi.spyOn(ReliefPhysicalModel.prototype, 'initialize').mockImplementation(async function (this: ReliefPhysicalModel) {
        this.context.set(own(stage));
      });
      vi.spyOn(ReliefPhysicalModel.prototype, 'loadStock').mockResolvedValue(undefined);
      const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2' });
      x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
      x.page.model.detail.set({
        intake: { id: 'i2', stage: 'approved', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
        family: { family_name: 'Sample family', members: [] },
        assessment: null,
        capabilities: { start_assessment: { allowed: false, reasons: [] } },
      } as never);
      const part = <T>(type: Type<T>) => x.harness.routeDebugElement!.query(By.directive(type))?.componentInstance as T;
      await until(
        () => !!part(ReliefPhysicalPage)?.model.context() && !!part(ReliefPhysicalEditor),
        () => x.render(),
      );
      return { ...x, step: part(ReliefPhysicalPage), editor: part(ReliefPhysicalEditor), part };
    }

    it('says how far the hand-out is after a stop, and does not offer the next request before it is finished', async () => {
      const x = await handOut('approved');
      expect(x.render()).toContain('The resident sees: Approved');
      expect(x.page.decidedCard()?.title).toBe('Approved');
      // Hand over now held the stock, then stopped: this page is not read again, so that the reason stays.
      x.step.model.context.set(own('reserved'));
      const text = x.render();
      expect(text).toContain('The resident sees: Ready to collect');
      expect(text).toContain('Stock is held. Next: release it from the warehouse.');
      expect(x.page.decidedCard()).toBeNull();
      expect(text).not.toContain("The family's app shows Approved.");
      // The same step stays open, with what it says.
      expect(x.part(ReliefPhysicalPage)).toBe(x.step);
      x.step.model.context.set(own('released'));
      expect(x.render()).toContain('The resident sees: Being handed out');
    });

    it('closes the form of a step that Check if it was saved finds saved, and never says that nothing was sent', async () => {
      const x = await handOut('reserved'),
        pending = { intake_id: 'i2', uuid: '00000000-0000-4000-8000-000000000077' } as never;
      x.editor.choose('release');
      x.editor.update('source', 'Sample logbook page 4');
      x.step.model.pending.set(pending);
      x.render();
      // It never reached the server: the form stays as it was typed, to be sent again.
      const recover = vi.spyOn(x.step.model, 'recover').mockImplementation(async () => {
        x.step.model.pending.set(null);
        return false;
      });
      await x.step.dispatch({ kind: 'recover' });
      x.render();
      expect([x.editor.kind(), x.editor.source(), x.editor.changed()]).toEqual(['release', 'Sample logbook page 4', false]);
      // It was saved.
      x.step.model.pending.set(pending);
      x.render();
      recover.mockImplementation(async () => {
        x.step.model.pending.set(null);
        x.step.model.context.set(own('released'));
        return true;
      });
      await x.step.dispatch({ kind: 'recover' });
      const text = x.render();
      expect(x.editor.kind()).toBe('');
      expect(x.editor.changed()).toBe(false);
      expect(text).not.toContain('Nothing was sent');
    });
  });

  it('FI-13: opened from Hand out, a family handed out ends on Next ready family and Back to Hand out', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2?stage=approved&from=handout' });
    expect(x.init).toHaveBeenCalledWith('staff-person', undefined, { stage: 'approved' });
    expect(x.page.fromHandout()).toBe(true);
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.list.applied.set({ stage: 'approved', program: '', query: '' });
    expect(x.page.listQuery()).toEqual({ stage: 'approved', from: 'handout' });
    x.page.list.page.set({ items: [listRow('i2'), listRow('i3')], next_cursor: null } as never);
    x.page.model.detail.set({
      intake: { id: 'i2', stage: 'received', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
      family: { family_name: 'Sample family', members: [] },
      assessment: null,
      capabilities: { start_assessment: { allowed: false, reasons: [] } },
    } as never);
    x.page.decisionFor.set('i2');
    x.render();
    expect(x.page.finished()).toBe(true);
    const links = () =>
      Object.fromEntries(
        [...(x.harness.routeNativeElement as HTMLElement).querySelectorAll('.alldone a')].map((a) => [
          a.textContent!.trim(),
          a.getAttribute('href'),
        ]),
      );
    expect(links()).toEqual({
      'Back to Hand out': '/sakuna/relief-and-logistics/distribution-lookup',
      'Next ready family': '/sakuna/relief-and-logistics/needs/i3?stage=approved&from=handout',
    });
    // The last ready family: only the way back, and it says so.
    x.page.list.page.set({ items: [listRow('i2')], next_cursor: null } as never);
    expect(x.render()).toContain('No other family is ready to hand out.');
    expect(Object.keys(links())).toEqual(['Back to Hand out']);
    // 30 Dec 2026: a list that was never read, or failed, is not "no other family".
    x.page.list.page.set(null);
    (x.page as unknown as { lastPage: { set(v: null): void } }).lastPage.set(null);
    x.page.list.error.set('The service is not available right now.');
    const said = x.render();
    expect(said).toContain('The list couldn’t be read, so others may be waiting.');
    expect(said).not.toContain('No other family is ready to hand out.');
  });

  it('FI-13: opened from the review queue, a finished request offers the next request, and the next QR code', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2' });
    expect(x.page.fromHandout()).toBe(false);
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    x.page.list.page.set({ items: [listRow('i2', 'received'), listRow('i3', 'under_review')], next_cursor: null } as never);
    x.page.model.detail.set({
      intake: { id: 'i2', stage: 'received', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
      family: { family_name: 'Sample family', members: [] },
      assessment: null,
      capabilities: { start_assessment: { allowed: false, reasons: [] } },
    } as never);
    x.page.decisionFor.set('i2');
    const text = x.render();
    expect(text).toContain('Open the next request');
    expect(text).not.toContain('Back to Hand out');
    // 28 Dec 2026: at the counter the next family is a scan away, not a walk back through the menu.
    expect(
      [...(x.harness.routeNativeElement as HTMLElement).querySelectorAll('.alldone a')].map((a) => [
        a.textContent!.trim(),
        a.getAttribute('href'),
      ])[0],
    ).toEqual(['Scan the next family’s QR', '/sakuna/relief-and-logistics/distribution-lookup']);
  });

  it('28 Dec 2026: saving what to give checks past relief with it, for a verified family only', async () => {
    for (const type of [ReliefDecisionPage, ReliefOperationPage, ReliefCoveragePage])
      TestBed.overrideComponent(type as Type<unknown>, { set: { template: '' } });
    vi.spyOn(ReliefDecisionModel.prototype, 'initialize').mockResolvedValue(undefined as never);
    vi.spyOn(ReliefOperationModel.prototype, 'initialize').mockResolvedValue(undefined as never);
    vi.spyOn(ReliefCoverageModel.prototype, 'initialize').mockResolvedValue(undefined as never);
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2' }),
      read = (identity: string, status = 'needs_verification') =>
        ({
          intake: { id: 'i2' },
          mapping: {
            program: { key: 'food', label: 'Sample food packs' },
            cycle: { id: 'c1', label: 'Sample operation' },
            line: { item: { label: 'Sample pack', unit: { unit_code: 'pack' } }, quantity: '1' },
          },
          identity: { status: identity, reasons: [] },
          coverage: { status, gaps: [] },
          evaluation: null,
          manual_decision: null,
        }) as unknown as DecisionDetailR2,
      decision = vi.mocked(TestBed.inject(ReliefCoverageApi).decision),
      // Each read of the request brings a new copy, and the decision is read for it.
      open = async (answer: DecisionDetailR2) => {
        decision.mockResolvedValue(answer);
        x.page.model.detail.set({
          intake: { id: 'i2', stage: 'under_review', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
          family: { family_name: 'Sample family', members: [] },
          assessment: null,
          capabilities: { start_assessment: { allowed: false, reasons: [] } },
        } as never);
        await until(
          () => x.page.decisionFor() === 'i2' && x.page.decision() === answer,
          () => x.harness.fixture.detectChanges(),
        );
        x.render();
      },
      step = () => x.harness.routeDebugElement!.query(By.directive(ReliefCoveragePage))?.componentInstance as ReliefCoveragePage;
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    // A request found at this step: the person confirms.
    await open(read('current'));
    expect(step().autoConfirm()).toBe(false);
    await x.page.moved('program');
    await open(read('current'));
    expect(step().autoConfirm()).toBe(true);
    await x.page.moved('program');
    await open(read('needs_verification'));
    expect(step().autoConfirm()).toBe(false);
    // The check found nothing: step 3 says so beside the decision.
    step().foundNone.emit();
    await x.page.moved();
    await open(read('current', 'current'));
    expect(x.page.open()).toBe('decision');
    expect(x.page.steps().find((s) => s.key === 'coverage')?.line).toBe('Checked: no relief found for this family in this operation.');
  });

  /**
   * 30 Dec 2026: a new arrival at a center makes the past-relief check old, so step 3 is due again. An approval sent before
   * that could not be checked: step 4 did not open, and step 3 said to check the decision first.
   */
  it('opens the step whose save is unconfirmed, though another one is due, so that it can be checked', async () => {
    for (const type of [ReliefDecisionPage, ReliefOperationPage, ReliefCoveragePage])
      TestBed.overrideComponent(type as Type<unknown>, { set: { template: '' } });
    vi.spyOn(ReliefDecisionModel.prototype, 'initialize').mockResolvedValue(undefined as never);
    vi.spyOn(ReliefOperationModel.prototype, 'initialize').mockResolvedValue(undefined as never);
    vi.spyOn(ReliefCoverageModel.prototype, 'initialize').mockResolvedValue(undefined as never);
    const read = {
      intake: { id: 'i2' },
      mapping: {
        program: { key: 'food', label: 'Sample food packs' },
        cycle: { id: 'c1', label: 'Sample operation' },
        line: { item: { label: 'Sample pack', unit: { unit_code: 'pack' } }, quantity: '1' },
      },
      identity: { status: 'current', reasons: [] },
      coverage: { status: 'needs_verification', gaps: [] },
      evaluation: null,
      manual_decision: null,
    } as unknown as DecisionDetailR2;
    const open = async (step: string, held: 'coverage' | 'decision' | '', of = 'i2') => {
      sessionStorage.clear();
      if (held)
        sessionStorage.setItem(
          'milagros.relief.' + held + '.pending.v1:' + encodeURIComponent('https://api.test/api/v1') + ':someone',
          JSON.stringify({ actor: { user_id: 'u1', person_id: 'staff-person' }, intake_id: of }),
        );
      const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2/' + step });
      vi.mocked(TestBed.inject(ReliefCoverageApi).decision).mockResolvedValue(read);
      x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
      x.page.model.detail.set({
        intake: { id: 'i2', stage: 'under_review', history: [], need: 'Sample need', dependency: { reasons: [], status: 'available' } },
        family: { family_name: 'Sample family', members: [] },
        assessment: null,
        capabilities: { start_assessment: { allowed: false, reasons: [] } },
      } as never);
      await until(
        () => x.page.decisionFor() === 'i2' && x.page.decision() === read,
        () => x.harness.fixture.detectChanges(),
      );
      x.render();
      const got = {
        open: x.page.open(),
        record: x.page.record(),
        line: x.page.steps().find((s) => s.key === 'decision')?.line,
        there: !!x.harness.routeDebugElement!.query(By.directive(ReliefDecisionPage)),
      };
      TestBed.resetTestingModule();
      for (const type of [ReliefDecisionPage, ReliefOperationPage, ReliefCoveragePage])
        TestBed.overrideComponent(type as Type<unknown>, { set: { template: '' } });
      return got;
    };
    // Nothing unconfirmed, or only of another request: the step that is due opens.
    expect(await open('decision', '')).toMatchObject({ open: 'coverage', there: false });
    expect(await open('decision', 'decision', 'i3')).toMatchObject({ open: 'coverage', there: false });
    expect(await open('decision', 'decision')).toEqual({
      open: 'decision',
      record: null,
      line: 'Open because your last save here was not confirmed.',
      there: true,
    });
    expect(await open('coverage', 'coverage')).toMatchObject({ open: 'coverage', there: false });
  });

  describe('live run H1.3 and H1.4 (25 Dec 2026): a finished step reads as a record', () => {
    const handedOut = {
      intake: {
        id: 'i2',
        stage: 'received',
        history: [],
        need: 'Sample need',
        item: { label: 'Family food pack', unit_code: 'pack', precision: 0 },
        requested_quantity: null,
        approved_quantity: '1.000',
        decision: { kind: 'approve', recorded_at: '2026-12-13T03:20:00Z', citizen_reason: 'Sample reason' },
        dependency: { reasons: [], status: 'available' },
      },
      family: { family_name: 'Sample family', members: [] },
      program: { key: 'food', label: 'Food / Relief Assistance', label_source: 'current_lookup' },
      operation: { id: 'o1', code: 'S-1', name: 'Sample relief operation' },
      assessment: null,
      capabilities: { start_assessment: { allowed: false, reasons: [] } },
    } as unknown as StaffDetail;
    const open = async (step: string, who = person()) => {
      const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2/' + step, who });
      // The server refuses the decision read: the family's evacuation record is another office's.
      (TestBed.inject(ReliefCoverageApi) as unknown as { decision: ReturnType<typeof vi.fn> }).decision.mockRejectedValue(
        new ApiError(403, 'COVERAGE_EVAC_OFFICE_SCOPE', 'Current explicit evacuation office scope required'),
      );
      x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
      x.page.model.detail.set(handedOut as never);
      await until(
        () => x.page.decisionFor() === 'i2',
        () => x.harness.fixture.detectChanges(),
      );
      const text = x.render().replace(/\s+/g, ' ');
      const facts = Array.from((x.harness.routeNativeElement as HTMLElement).querySelectorAll('.sbody dl > div')).map(
        (d) => d.querySelector('dt')!.textContent + ': ' + d.querySelector('dd')!.textContent,
      );
      return { ...x, text, facts };
    };

    it('Approve or decline shows what was decided, with no error and no Try again', async () => {
      const { text, facts } = await open('decision');
      expect(facts).toEqual([
        'Decision: Approved',
        'Decided on: 13 Dec 2026, 11:20 AM',
        'Approved amount: 1 pack',
        'Reason the family was given: Sample reason',
      ]);
      expect(text).toContain('Approved · 1 pack');
      expect(text).not.toContain('Try again');
      expect(text).not.toContain("You don't have access to the evacuation office of this record");
      // Why the rest isn't shown is said once, with who can change it.
      expect(text.split('kept by an office you aren’t assigned to').length).toBe(2);
      expect(text).toContain('Ask the Super Admin to set it for you for Evacuees, in Admin users under Offices.');
      expect(text).not.toContain('Select Reload');
    });

    it('What to give shows the program, the item and the operation, never "Start the assessment"', async () => {
      const { facts, text } = await open('assessment');
      expect(facts).toEqual([
        'Program: Food / Relief Assistance',
        'What to give: Family food pack: 1 pack',
        'Relief operation: Sample relief operation',
      ]);
      expect(text).not.toContain('Start the assessment');
    });

    it('26 Dec 2026: someone who sets offices for others is told whom to ask too, with no link: their own they can’t set', async () => {
      const me = person(),
        access = { subs: ['admin-users', 'permissions'], items: { Permissions: ['View', 'Grant', 'Revoke'], 'Admin users': ['View'] } };
      const { text, facts, harness } = await open('coverage', { ...me, tabs: { ...me.tabs, access } });
      expect(facts).toEqual(['Past relief: Checked before the decision']);
      expect(text).toContain('Ask the Super Admin to set it for you for Evacuees, in Admin users under Offices.');
      expect((harness.routeNativeElement as HTMLElement).querySelector('a[href*="office-access"]')).toBeNull();
    });

    it('uses the decision read when the server sent it', () => {
      const facts = stepRecord('decision', handedOut, {
        manual_decision: {
          kind: 'decline',
          line: null,
          recorded_at: '2026-12-13T03:20:00Z',
          citizen_reason: 'Not in this operation',
        },
      } as never);
      expect(facts.map((f) => f.value)).toEqual(['Declined', '13 Dec 2026, 11:20 AM', 'Not in this operation']);
    });
  });

  it('Redesign A: the step to do follows the status, the program and the past relief check', () => {
    expect(requestNow('requested', false, null)).toBe('request');
    expect(requestNow('under_review', false, null)).toBe('program');
    expect(requestNow('under_review', true, false)).toBe('coverage');
    expect(requestNow('under_review', true, null)).toBe('coverage');
    expect(requestNow('under_review', true, true)).toBe('decision');
    for (const stage of ['approved', 'reserved', 'released', 'in_transit', 'delivery_recorded'])
      expect(requestNow(stage, true, true)).toBe('handout');
    for (const stage of ['received', 'declined', 'cancelled']) expect(requestNow(stage, true, true)).toBeNull();
  });

  it('Redesign A: finished steps read as one line, the step to do is marked, and later steps say when they open', () => {
    const detail = (stage: string) =>
      ({
        intake: { stage, history: [{ kind: 'under_review', recorded_at: '2026-12-16T08:16:00Z' }] },
        program: null,
      }) as unknown as StaffDetail;
    const decision = (checked: boolean, made: unknown = null) =>
      ({
        intake: { id: 'i1' },
        coverage: { status: checked ? 'current' : 'needs_verification' },
        mapping: {
          program: { label: 'Sample program' },
          line: { item: { label: 'Food pack', unit: { unit_code: 'pack' } }, quantity: '1.000' },
        },
        manual_decision: made,
      }) as never;
    const states = (steps: ReturnType<typeof requestSteps>) => steps.map((s) => s.state).join(' ');
    expect(states(requestSteps(detail('requested'), null))).toBe('now later later later later');
    const choosing = requestSteps(detail('under_review'), null);
    expect(states(choosing)).toBe('done now later later later');
    expect(choosing[0].line).toContain('Review started');
    expect(choosing[2].line).toBe('Opens once what to give is chosen.');
    expect(states(requestSteps(detail('under_review'), decision(false)))).toBe('done done now later later');
    const deciding = requestSteps(detail('under_review'), decision(true));
    expect(states(deciding)).toBe('done done done now later');
    expect(deciding[1].line).toBe('Sample program · Food pack: 1 pack');
    const approved = requestSteps(
      detail('approved'),
      decision(true, { kind: 'approve', line: { quantity: '1.000', unit: { unit_code: 'pack' } } }),
    );
    expect(states(approved)).toBe('done done done done now');
    expect(approved[3].line).toBe('Approved · 1 pack');
    const declined = requestSteps(detail('declined'), decision(true, { kind: 'decline', citizen_reason: 'Sample reason' }));
    expect(states(declined)).toBe('done done done done skip');
    expect(declined[3].line).toBe('Declined: Sample reason');
    expect(states(requestSteps(detail('received'), null))).toBe('done done done done done');
    // Edge matrix L22 (24 Dec 2026): a cancelled request was never handed out, so step 5 is not ticked.
    const cancelled = requestSteps(detail('cancelled'), null);
    expect(states(cancelled)).toBe('done done done done skip');
    expect(cancelled[4].line).toBe('Cancelled: the approved relief was not handed out.');
    // Edge matrix L21: a make-up pack waits for a second person; the one who asked is not told it is their turn.
    const makeUp = (asker: string, secondYes?: boolean) =>
      requestSteps(
        detail('make_up_pending'),
        {
          ...(decision(true, { kind: 'approve', actor: { person_id: asker }, make_up: { approval: null } }) as object),
          actor: { person_id: 'me' },
        } as never,
        undefined,
        undefined,
        secondYes,
      );
    const mine = makeUp('me');
    expect(states(mine)).toBe('done done done now later');
    expect(mine[3].others).toBe(true);
    expect(mine[3].line).toContain('You asked for this make-up pack, so someone else approves it.');
    expect(mine[3].line).not.toContain('Approve or decline the request');
    const theirs = makeUp('someone else');
    expect(theirs[3].others).toBeUndefined();
    expect(theirs[3].line).toContain('A make-up pack waits for a second approval.');
    // Practice run (26 Dec 2026): nor is it the turn of somebody who has no right to give the second yes.
    const nobodys = makeUp('someone else', false);
    expect(nobodys[3].others).toBe(true);
    expect(nobodys[3].line).toBe('A make-up pack waits for a second approval. It can’t be handed out until then.');
    // 28 Dec 2026: nor is any step before the hand-out the turn of somebody who can only read the request.
    for (const [stage, at] of [
      ['requested', 0],
      ['under_review', 1],
      ['appeal_under_review', 3],
    ] as const) {
      const reads = requestSteps(
        detail(stage),
        stage === 'appeal_under_review' ? decision(true, { kind: 'decline' }) : null,
        null,
        null,
        true,
        false,
      );
      expect(reads[at].state).toBe('now');
      expect(reads[at].others).toBe(true);
      expect(reads[at].line).toBe('You can read this request, but not decide it.');
    }
    expect(requestSteps(detail('approved'), decision(true, { kind: 'approve' }), null, null, true, false)[4].others).toBeUndefined();
    // Matrix G G1.7: a waiting request is not "Your turn": it says until when, and comes back by itself.
    const waiting = requestSteps(
      { ...(detail('waiting') as object), intake: { ...(detail('waiting').intake as object), eligible_from: '2026-12-30' } } as never,
      decision(true),
    );
    expect(waiting[3].waiting).toBe(true);
    expect(waiting[3].line).toBe('On the waiting list until 30 Dec 2026. It comes back to To review by itself.');
    // G1.5n: only the next pack date stops the pack: one instruction, never "not eligible" as well.
    const notYet = requestSteps(detail('under_review'), {
      ...(decision(true) as object),
      evaluation: { status: 'ineligible' },
      allowance: { reason_code: 'RELIEF_NOT_YET_ELIGIBLE', next_pack_date: '2026-12-30' },
    } as never);
    expect(notYet[3].line).toBe(
      "Not yet: the family's next pack date (30 Dec 2026) hasn't come. Put it on the waiting list, or decline it.",
    );
    // G2.9: an appeal whose past-relief check went stale says so on step 3 and step 4.
    const appeal = requestSteps(detail('appeal_under_review'), decision(false, { kind: 'decline' }));
    expect(states(appeal)).toBe('done done done now later');
    expect(appeal[2].line).toBe('Checked before the decline. Check it again to approve on appeal.');
    expect(appeal[3].line).toContain('check past relief again first');
  });

  it('practice run NP2 (26 Dec 2026): no step says "approve" or "hold the stock" when neither can be done', () => {
    const at = (stage: string, over: object, handout: string[] = []) =>
      requestSteps(
        { intake: { stage, history: [] }, program: null } as unknown as StaffDetail,
        {
          intake: { id: 'i1' },
          coverage: { status: 'current' },
          mapping: {
            program: { label: 'Sample program' },
            line: { item: { label: 'Food pack', unit: { unit_code: 'pack' } }, quantity: '1.000' },
          },
          manual_decision: null,
          ...over,
        } as never,
        { approved: { reasons: handout.map((code) => ({ code })) } },
      );
    const why = (code: string) => ({ evaluation: { status: 'needs_configuration', reasons: [{ code }] } });
    const deciding = (stage: string, over: object) => at(stage, over)[3].line;
    expect(deciding('under_review', { evaluation: { status: 'eligible', reasons: [] } })).toBe(
      'Everything is checked. Approve or decline the request.',
    );
    expect(deciding('under_review', why('RELIEF_PROGRAM_ARCHIVED'))).toBe(
      'Its program was archived. Choose another program in step 2, or decline the request.',
    );
    expect(deciding('under_review', why('RELIEF_PROGRAM_PAUSED'))).toBe(
      'Its program is paused. Wait until it is resumed, or choose another program in step 2.',
    );
    expect(deciding('under_review', why('PROGRAMME_WINDOW_CLOSED'))).toContain('It can’t be approved yet.');
    // Whether another operation runs isn't known here, so it is never promised.
    expect(deciding('under_review', { ...why('MAPPING_OR_PUBLICATION_CHANGED'), operation: { ended: true } })).toBe(
      'Its relief operation has ended. Choose one that is running now in step 2, or decline the request if there is none.',
    );
    expect(deciding('appeal_under_review', why('RELIEF_PROGRAM_ARCHIVED'))).toContain('Keep the decline, or choose another program');
    // The hand-out step: from the approval's own reasons, before and after the stock is held.
    const handingOut = (stage: string, ...codes: string[]) => at(stage, {}, codes)[4].line;
    expect(handingOut('approved')).toContain('On hand-out day: hold the stock');
    expect(handingOut('approved', 'APPROVED_PROGRAM_ARCHIVED')).toContain('its program was archived. Cancel the approved relief');
    expect(handingOut('reserved', 'APPROVED_PROGRAM_PAUSED')).toContain('until its program is resumed');
    expect(handingOut('approved', 'APPROVED_SOURCE_CHANGED')).toContain('something changed after the approval');
    // Once it left the warehouse, the receipt can still be recorded.
    expect(handingOut('released', 'APPROVED_PROGRAM_ARCHIVED')).toBe('Released. Next: record what the family received.');
  });

  describe('26 Dec 2026: what was chosen no longer holds', () => {
    /** A full decision read, as the decision step needs it too; `over` changes parts of its parts. */
    const read = (codes: string[], over: object = {}) => {
      const parts: Record<string, unknown> = { ...decisionFixture() },
        change = (by: object) => {
          for (const [key, to] of Object.entries(by)) parts[key] = to && typeof to === 'object' ? { ...(parts[key] as object), ...to } : to;
        };
      change({
        intake: { id: 'i2', stage: 'under_review' },
        server_time: '2026-12-26T01:00:00.000Z',
        operation: { ended: false },
        coverage: { status: 'current' },
        evaluation: { status: codes.length ? 'needs_configuration' : 'eligible', reasons: codes.map((code) => ({ code })) },
        capabilities: { approve: { allowed: !codes.length, reasons: [] }, decline: { allowed: true, reasons: [] } },
      });
      change(over);
      return parts as unknown as DecisionDetailR2;
    };
    const CHANGED = 'MAPPING_OR_PUBLICATION_CHANGED',
      ARCHIVED = 'RELIEF_PROGRAM_ARCHIVED';
    const steps = (stage: string, decision: DecisionDetailR2, own = decision) =>
      requestSteps({ intake: { id: 'i2', stage, history: [] }, program: null } as unknown as StaffDetail, decision, null, own);
    const states = (s: ReturnType<typeof requestSteps>) => s.map((x) => x.state).join(' ');

    it('What to give is the next step, before past relief is checked for a choice that has to change', () => {
      const s = steps('under_review', read([CHANGED], { coverage: { status: 'needs_verification' } }));
      expect(states(s)).toBe('done now later later later');
      expect(s[1].line).toContain('Choose what to give again: the family’s record');
      // Only the page's own read moves the steps: what the open decision step learns changes its line, never closes it.
      const typing = steps('under_review', read([CHANGED]), read([]));
      expect(states(typing)).toBe('done done done now later');
      expect(typing[3].line).toContain('Choose what to give again in step 2, then decide.');
    });

    it('past relief isn’t asked for, or ticked, for an ended operation or an archived program', () => {
      const unchecked = { coverage: { status: 'needs_verification' } };
      for (const decision of [read([CHANGED], { ...unchecked, operation: { ended: true } }), read([ARCHIVED], unchecked)]) {
        const s = steps('under_review', decision);
        expect(states(s)).toBe('done done skip now later');
        expect(s[2].line).toBe('Not needed now: nothing can be given from the choice in step 2.');
      }
      expect(states(steps('under_review', read([ARCHIVED])))).toBe('done done done now later');
      expect(states(steps('under_review', read([], unchecked)))).toBe('done done now later later');
    });

    it('a chosen operation that opens on a later day is waited for: the step order stays, and the day is named', () => {
      const early = (over: object = {}) => read([CHANGED], { mapping: { cycle: { opens_at: '2026-12-28T00:00:00+08:00' } }, ...over });
      expect(states(steps('under_review', early({ coverage: { status: 'needs_verification' } })))).toBe('done done now later later');
      const s = steps('under_review', early());
      expect(states(s)).toBe('done done done now later');
      expect(s[3].line).toBe('Its relief operation opens on 28 Dec 2026. Decide it from then, or choose another operation in step 2.');
    });

    it('a choice made minutes ago that still can’t be given stays the chosen one: no step asks for it once more', () => {
      const s = steps('under_review', read([CHANGED], { mapping: { recorded_at: '2026-12-26T00:55:00.000Z' } }));
      expect(states(s)).toBe('done done done now later');
      expect(s[3].line).toBe('Nothing can be given from the choice in step 2 yet. What may be in the way is said below.');
    });

    it('an appeal names the new choice only on a server that opens step 2 for it', () => {
      const own = { manual_decision: { kind: 'decline' } },
        closed = { capabilities: { approve: { allowed: false, reasons: [] }, decline: { allowed: false, reasons: [] } } };
      const asked = steps('appeal_under_review', read([CHANGED], own)),
        refused = steps('appeal_under_review', read([CHANGED], { ...own, ...closed }));
      expect(asked[3].line).toContain('choose what to give again in step 2 first');
      expect(refused[3].line).not.toContain('step 2');
      // Step 2 stays ticked in an appeal, so it says the same as step 4.
      expect(asked[1].line).toContain('. Choose it again to approve on appeal.');
      expect(refused[1].line).not.toContain('Choose it again');
      expect(steps('appeal_under_review', read([ARCHIVED], own))[1].line).toContain('Its program was archived: choose another one');
    });

    async function appealed(step: string, first: DecisionDetailR2) {
      TestBed.overrideComponent(ReliefDecisionPage, { set: { template: '' } });
      TestBed.overrideComponent(ReliefOperationPage, { set: { template: '' } });
      vi.spyOn(ReliefDecisionModel.prototype, 'initialize').mockResolvedValue(undefined as never);
      vi.spyOn(ReliefOperationModel.prototype, 'initialize').mockResolvedValue(undefined as never);
      vi.spyOn(ReliefCoverageModel.prototype, 'initialize').mockResolvedValue(undefined as never);
      const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i2/' + step });
      vi.mocked(TestBed.inject(ReliefCoverageApi).decision).mockResolvedValue(first);
      x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
      x.page.model.detail.set({
        intake: {
          id: 'i2',
          stage: 'appeal_under_review',
          history: [],
          need: 'Sample need',
          dependency: { reasons: [], status: 'available' },
        },
        family: { family_name: 'Sample family', members: [] },
        assessment: null,
        capabilities: { start_assessment: { allowed: false, reasons: [] } },
      } as never);
      await until(
        () => x.page.decisionFor() === 'i2',
        () => x.harness.fixture.detectChanges(),
      );
      x.render();
      const part = <T>(type: Type<T>) => x.harness.routeDebugElement!.query(By.directive(type))?.componentInstance as T | undefined;
      return { ...x, part };
    }
    const appeal = { intake: { id: 'i2', stage: 'appeal_under_review' }, manual_decision: declinedFixture() },
      closed = { capabilities: { approve: { allowed: false, reasons: [] }, decline: { allowed: false, reasons: [] } } };

    it('opens What to give in an appeal, with the reason, when the server opens it too', async () => {
      const x = await appealed('assessment', read([CHANGED], appeal));
      expect(x.page.record()).toBeNull();
      expect(x.part(ReliefOperationPage)!.again()).toBe('changed');
    });

    it('a choice made in the appeal can still be corrected, though it holds', async () => {
      const sent = {
          appeal: { reason: 'Sample: the water came again', sent_at: '2026-12-26T00:10:00.000Z', declined_at: '2026-12-25T01:00:00.000Z' },
        },
        x = await appealed('assessment', read([], { ...appeal, ...sent, mapping: { recorded_at: '2026-12-26T00:40:00.000Z' } }));
      expect(x.page.record()).toBeNull();
      expect(x.part(ReliefOperationPage)!.again()).toBe('');
    });

    it('saved again in an appeal, past relief opens next, unless it is checked already; the decision follows', async () => {
      for (const [status, step] of [
        ['needs_verification', 'coverage'],
        ['current', 'decision'],
      ]) {
        const x = await appealed('assessment', read([CHANGED], appeal));
        vi.spyOn(x.page.model, 'initialize').mockImplementation(async () => {
          x.page.model.detail.update((d) => ({ ...d! }));
        });
        vi.mocked(TestBed.inject(ReliefCoverageApi).decision).mockResolvedValue(read([], { ...appeal, coverage: { status } }));
        await x.page.moved('program');
        await until(
          () => x.page.ready() && x.page.open() === step,
          () => x.render(),
        );
        // The decision is the step to do, so it needs no address of its own.
        expect(TestBed.inject(Router).url).toMatch(step === 'coverage' ? /\/needs\/i2\/coverage$/ : /\/needs\/i2$/);
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
      }
    });

    it('stays a record in an appeal whose choice holds, whose operation has ended, or on a server that refuses it', async () => {
      for (const kept of [
        read([], appeal),
        read([CHANGED], { ...appeal, operation: { ended: true } }),
        read([CHANGED], { ...appeal, ...closed }),
      ]) {
        const x = await appealed('assessment', kept);
        expect(x.page.record()).toBe('program');
        expect(x.part(ReliefOperationPage)).toBeUndefined();
        vi.restoreAllMocks();
        TestBed.resetTestingModule();
      }
    });

    it('the decision step’s own button leads to an open step 2, though this page read the request before the program was archived', async () => {
      const x = await appealed('decision', read([], appeal)),
        step = x.part(ReliefDecisionPage)!;
      step.model.context.set(read([ARCHIVED], { ...appeal, server_time: '2026-12-26T01:05:00.000Z' }));
      expect(x.render()).toContain('its program was archived');
      await step.dispatch({ kind: 'mapping' });
      await until(
        () => !!x.part(ReliefOperationPage),
        () => x.render(),
      );
      expect(x.page.record()).toBeNull();
      expect(x.part(ReliefOperationPage)!.again()).toBe('archived');
    });
  });

  it('live test M11 (24 Dec 2026): the list follows the barangay chosen at the top, and says so only when the server applied it', async () => {
    const x = await setup({ scope: 'Tawad' });
    expect(x.page.list.barangay()).toBe('Tawad');
    x.page.list.context.set({ assignments: [], capabilities: { view_queue: { allowed: true, reasons: [] } } } as never);
    const row = (id: string, barangay?: string) => ({
      intake: { id, need: 'Food for the family (synthetic)', stage: 'under_review', item: null, history: [] },
      family: { family_id: 'f-' + id, family_name: 'Sample family ' + id, members: [], ...(barangay ? { barangay } : {}) },
      program: null,
    });
    const el = x.harness.routeNativeElement as HTMLElement;
    x.page.list.page.set({ items: [row('i1', 'Tawad')], next_cursor: null } as never);
    expect(x.render()).toContain('Barangay Tawad only');
    expect(x.page.scopeApplied()).toBe(true);
    expect(el.querySelector('.reqtable .famcell .fambrgy')!.textContent).toBe('Barangay Tawad');
    // An older server ignores the filter: its rows name no barangay, so the banner keeps Whole town.
    x.page.list.page.set({ items: [row('i2')], next_cursor: null } as never);
    expect(x.render()).toContain('Whole town: this page doesn’t filter by barangay');
    expect(el.querySelector('.reqtable .fambrgy')).toBeNull();
    // A server that refused the barangay lists the whole town, and says so.
    x.page.list.page.set({ items: [row('i1', 'Tawad')], next_cursor: null } as never);
    x.page.list.barangayRefused.set(true);
    expect(x.page.scopeApplied()).toBe(false);
    expect(x.render()).toContain('Whole town: this page doesn’t filter by barangay');
    // With no rows, the filter counts as applied once this server has named a family's barangay.
    x.page.list.barangayRefused.set(false);
    x.page.list.page.set({ items: [], next_cursor: null } as never);
    expect(x.page.scopeApplied()).toBe(false);
    x.page.list.familiesNamed.set(true);
    expect(x.page.scopeApplied()).toBe(true);
  });

  it('live test M11: every barangay chosen sends none, and the narrow list names the family’s barangay too', async () => {
    const x = await setup({ scope: 'ALL', url: '/sakuna/relief-and-logistics/needs/i1' });
    expect(x.page.list.barangay()).toBe('');
    expect(x.page.familyPlace({ family_id: 'f', family_name: 'Sample', members: [], barangay: 'Bara' })).toBe('Barangay Bara');
    expect(x.page.familyPlace({ family_id: 'f', family_name: 'Sample', members: [] })).toBe('');
  });

  it('live test G1.7 (24 Dec 2026): a request taken off the waiting list turns a Waiting list to To review', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/needs/i1?stage=waiting' });
    x.page.list.filter.set({ stage: 'waiting', program: '', query: '' });
    x.page.pageNo.set(2);
    x.page.backInReview();
    expect(x.page.list.filter().stage).toBe('');
    expect(x.page.pageNo()).toBe(0);
    // Any other list stays where it is.
    x.page.list.filter.set({ stage: 'all', program: '', query: '' });
    x.page.backInReview();
    expect(x.page.list.filter().stage).toBe('all');
  });

  it('live test G2.8 (24 Dec 2026): an appeal or a decline of an ended relief operation says what is left to do', () => {
    const detail = (stage: string, appeal?: object) =>
      ({ intake: { stage, history: [], ...(appeal ? { appeal } : {}) }, program: null }) as unknown as StaffDetail;
    const decision = (made: unknown, ended?: boolean) =>
      ({
        intake: { id: 'i1' },
        operation: { id: 'op-1', version: 1, ...(ended === undefined ? {} : { ended }) },
        coverage: { status: 'current' },
        mapping: {
          program: { label: 'Sample program' },
          line: { item: { label: 'Food pack', unit: { unit_code: 'pack' } }, quantity: '1.000' },
        },
        manual_decision: made,
      }) as never;
    const ended = { allowed: true, last_day: '2027-01-20', sent_at: null, reason: null, operation_ended: true };
    expect(requestSteps(detail('appeal_under_review'), decision({ kind: 'decline' }, true))[3].line).toBe(
      'The family appealed the decline. This relief operation has ended: you can keep the decline; approving needs a new request in an open operation.',
    );
    // The request's own appeal says it when the decision read doesn't.
    expect(requestSteps(detail('appeal_under_review', ended), decision({ kind: 'decline' }))[3].line).toContain(
      'This relief operation has ended',
    );
    // An older server says neither: the line is as before.
    expect(requestSteps(detail('appeal_under_review'), decision({ kind: 'decline' }))[3].line).toBe(
      'The family appealed the decline. Look at the request again, then approve or decline it.',
    );
    // Practice run MU.8a (26 Dec 2026): before the family's next pack date only these answers are open.
    const early = (makeUpOpen: boolean, closes_at = '2027-02-01T00:00:00Z') =>
      requestSteps(detail('appeal_under_review'), {
        ...(decision({ kind: 'decline' }) as object),
        mapping: {
          cycle: { closes_at },
          program: { label: 'Sample program' },
          line: { item: { label: 'Food pack', unit: { unit_code: 'pack' } }, quantity: '1.000' },
        },
        evaluation: { status: 'ineligible' },
        allowance: { reason_code: 'RELIEF_NOT_YET_ELIGIBLE', next_pack_date: '2027-01-02' },
        make_up_evaluation: makeUpOpen ? { status: 'eligible' } : null,
      } as never)[3].line;
    expect(early(true)).toBe(
      'The family appealed the decline. Its next pack date (2 Jan 2027) hasn’t come: send a make-up pack for a second approval, or keep the decline with a reason.',
    );
    expect(early(false)).toBe(
      'The family appealed the decline. Its next pack date (2 Jan 2027) hasn’t come: keep the decline with a reason, or approve it from that day.',
    );
    // Its operation closes on the last day before that: no day is promised that never opens.
    expect(early(false, '2027-01-01T16:00:00Z')).toBe(
      'The family appealed the decline. Its next pack date (2 Jan 2027) hasn’t come: keep the decline with a reason. Its relief operation closes before that day, so approving needs a new request in an open operation.',
    );
    expect(early(false, '2027-01-01T16:00:01Z')).toContain('or approve it from that day.');
    expect(requestSteps(detail('declined', ended), decision({ kind: 'decline', citizen_reason: 'Sample reason.' }))[3].line).toBe(
      'Declined: Sample reason. Its relief operation has ended: an appeal can keep the decline; approving needs a new request in an open operation.',
    );
    expect(requestSteps(detail('declined'), decision({ kind: 'decline', citizen_reason: 'Sample reason' }))[3].line).toBe(
      'Declined: Sample reason',
    );
  });
});
