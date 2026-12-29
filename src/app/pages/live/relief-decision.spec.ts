import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefDecisionModel } from '../../core/relief-decision-model';
import type { DecisionEditorIntent } from '../relief-decision-editor';
import { ReliefDecisionPage, offListError } from './relief-decision';
import { ApiError } from '../../core/api-client';
import { Toasts } from '../../core/toast';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; api?: object; stub?: boolean } = {}) {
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
      { provide: ReliefCoverageApi, useValue: opts.api ?? {} },
    ],
  });
  // A page whose steps are read through the model alone: its template (the editor) is left out.
  if (opts.stub) TestBed.overrideComponent(ReliefDecisionPage, { set: { template: '' } });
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
    const moved = vi.fn();
    x.page.changed.subscribe(moved);
    await x.page.dispatch({ kind: 'recover' } as DecisionEditorIntent);
    expect(recover).toHaveBeenCalledOnce();
    expect(moved).not.toHaveBeenCalled();
    // 30 Dec 2026: a check that finds the decision says so, and the request moves on.
    recover.mockResolvedValue(true);
    x.page.model.context.set({ manual_decision: { kind: 'approve' } } as never);
    await x.page.dispatch({ kind: 'recover' } as DecisionEditorIntent);
    expect(TestBed.inject(Toasts).list().at(-1)!.text).toBe('It was saved. Nothing was saved twice.');
    expect(moved).toHaveBeenCalledOnce();
  });

  /** 30 Dec 2026: the step closes when a colleague decided first, and it said "You can do it again" for a moment. */
  it('says in the corner that a colleague was first, and the page around it reads the request again', async () => {
    const x = await setup(),
      moved = vi.fn(),
      said = () =>
        TestBed.inject(Toasts)
          .list()
          .map((t) => [t.tone, t.text]);
    x.page.changed.subscribe(moved);
    const answer = (stage: string, manual_decision: unknown, error: string) =>
      vi.spyOn(x.page.model, 'recover').mockImplementation(async () => {
        x.page.model.context.set({ intake: { stage }, manual_decision } as never);
        x.page.model.error.set(error);
        return false;
      });
    answer('under_review', null, 'It was not saved. You can do it again.');
    await x.page.dispatch({ kind: 'recover' } as DecisionEditorIntent);
    expect([said(), moved.mock.calls.length]).toEqual([[], 0]);
    answer('approved', { kind: 'approve' }, 'This request was decided meanwhile.');
    await x.page.dispatch({ kind: 'recover' } as DecisionEditorIntent);
    expect([said(), moved.mock.calls.length]).toEqual([[['info', 'This request was decided meanwhile.']], 1]);
  });

  it('29 Dec 2026: says what was decided and who acts next', async () => {
    const x = await setup(),
      said = () => TestBed.inject(Toasts).list().at(-1)?.text;
    const decide = vi.spyOn(x.page.model, 'decide').mockResolvedValue(true);
    const press = async (kind: 'approve' | 'decline', manual_decision: unknown) => {
      x.page.model.context.set({ manual_decision } as never);
      await x.page.dispatch({ kind, fields: {} } as unknown as DecisionEditorIntent);
      return said();
    };
    expect(await press('approve', { kind: 'approve' })).toBe('Relief approved. Next: scan the family’s relief QR on hand-out day.');
    expect(await press('approve', { kind: 'approve', make_up: { approval: null } })).toBe(
      'Make-up pack sent for a second approval. Someone else approves it next.',
    );
    expect(await press('decline', { kind: 'decline' })).toBe('Relief declined.');
    TestBed.inject(Toasts).clear();
    decide.mockResolvedValue(false);
    expect(await press('approve', { kind: 'approve' })).toBeUndefined();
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

  it('26 Dec 2026: with another request’s decision waiting to be checked, the other steps and a new reading still open', async () => {
    const x = await setup();
    x.page.model.pending.set({ intake_id: 'intake-7', uuid: '00000000-0000-4000-8000-000000000002' } as never);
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
    for (const kind of ['refresh', 'compare'] as const) {
      x.init.mockClear();
      await x.page.dispatch({ kind });
      expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
    }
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

  describe('live test G1.7 (24 Dec 2026): take a request off the waiting list', () => {
    const closed = { allowed: false, reasons: [] },
      /** A waiting request's decision context; `backToReview` is what the server says, left out as an older server does. */
      waitingWith = (backToReview?: { allowed: boolean; reasons: { code: string; detail: string }[] }) =>
        ({
          intake: { id: 'intake-1', version: 4, stage: 'waiting' },
          capabilities: { approve: closed, decline: closed, ...(backToReview ? { back_to_review: backToReview } : {}) },
        }) as never,
      waiting = waitingWith({ allowed: true, reasons: [] });

    it('a make-up pack’s Approve and Refuse only with both rights, as the server asks (26 Dec 2026)', async () => {
      const may = async (...actions: string[]) => {
        const x = await setup({ who: person(['View', ...actions]), api: {}, stub: true });
        const yes = x.page.canApproveMakeUp();
        TestBed.resetTestingModule();
        return yes;
      };
      expect(await may('Approve make-up packs')).toBe(false);
      expect(await may('Approve relief')).toBe(false);
      expect(await may('Approve make-up packs', 'Approve relief')).toBe(true);
    });
    it('the server says it is open: taken off the list, back to To review, read again, and said so', async () => {
      const backToReview = vi.fn().mockResolvedValue({
        contract: 'S07-RELIEF-DECISION-1',
        intake_id: 'intake-1',
        intake_version: 5,
        stage: 'under_review',
        recorded_at: '2026-12-24T10:00:00Z',
      });
      const x = await setup({ who: person(['View', 'Approve relief']), api: { backToReview }, stub: true });
      const refresh = vi.spyOn(x.page.model, 'refresh').mockResolvedValue(undefined as never);
      const events: string[] = [];
      x.page.backInReview.subscribe(() => events.push('back in review'));
      x.page.changed.subscribe(() => events.push('changed'));
      x.page.model.context.set(waiting);
      expect(x.page.canBackToReview()).toBe(true);
      await x.page.dispatch({ kind: 'back-to-review' });
      expect(backToReview).toHaveBeenCalledOnce();
      const [id, body] = backToReview.mock.calls[0];
      expect(id).toBe('intake-1');
      expect(body).toMatchObject({ contract: 'S07-RELIEF-DECISION-1', expected_intake_version: 4, note: null });
      expect(body.client_uuid).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.attempt_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(refresh).toHaveBeenCalledOnce();
      expect(events).toEqual(['back in review', 'changed']);
      expect(
        TestBed.inject(Toasts)
          .list()
          .map((t) => t.text),
      ).toContain('Taken off the waiting list. It is back in To review: decide it now.');
      expect(x.page.model.error()).toBe('');
    });

    it('not offered, and nothing sent, when the server leaves it out (an older server) or says it is closed', async () => {
      const backToReview = vi.fn();
      const x = await setup({ who: person(['View', 'Approve relief']), api: { backToReview }, stub: true });
      expect(x.page.canBackToReview()).toBe(false);
      for (const context of [
        waitingWith(),
        waitingWith({ allowed: false, reasons: [{ code: 'MISSING_ACTION', detail: 'Approve relief is needed' }] }),
        {
          intake: { id: 'intake-1', version: 4, stage: 'under_review' },
          capabilities: {
            approve: closed,
            decline: closed,
            back_to_review: { allowed: false, reasons: [{ code: 'DECISION_STAGE_REQUIRED', detail: 'Not on the waiting list' }] },
          },
        } as never,
      ]) {
        x.page.model.context.set(context);
        expect(x.page.canBackToReview()).toBe(false);
        await x.page.dispatch({ kind: 'back-to-review' });
      }
      expect(backToReview).not.toHaveBeenCalled();
      expect(x.page.model.error()).toBe('');
    });

    it('a refusal says what to do: not waiting any more, a changed request, or a server without the action yet', async () => {
      const backToReview = vi.fn().mockRejectedValue(new ApiError(409, 'DECISION_STAGE_REQUIRED', 'Not on the waiting list'));
      const x = await setup({ who: person(['View', 'Approve relief']), api: { backToReview }, stub: true });
      const changed = vi.fn();
      x.page.changed.subscribe(changed);
      x.page.model.context.set(waiting);
      await x.page.dispatch({ kind: 'back-to-review' });
      expect(x.page.model.error()).toBe('This request is no longer on the waiting list. Reload it to see where it is now.');
      expect(changed).not.toHaveBeenCalled();
      expect(offListError(new ApiError(409, 'DECISION_CHANGED', 'x'))).toBe(
        'This request changed since you opened it. Reload it and decide again.',
      );
      expect(offListError(new ApiError(404, 'NOT_FOUND', 'This page or action does not exist.'))).toBe(
        'Taking a request off the waiting list isn’t open on this server yet. It comes back to To review by itself on its date.',
      );
    });
  });
});
