import { ReliefIntakeAssessmentModel, canonicalAssessmentJSON, assessmentBodyHash } from './relief-intake-assessment';
import { ReliefIntakeApi, ASSESSMENT_CONTRACT as C } from './relief-intake-api';
import { ApiError } from './api-client';
import type * as T from './relief-intake-types';
import { until } from '../../testing/until';
const actor = { user_id: '11111111-1111-4111-8111-111111111111', person_id: 'reviewer' };
const id = '22222222-2222-4222-8222-222222222222',
  time = '2026-10-18T08:00:00.000Z';
const assignment: T.Assignment = { id: '33333333-3333-4333-8333-333333333333', version: 1, scope: { kind: 'tulong_overall' } };
function context(): T.StaffContext {
  return {
    contract: C,
    actor,
    assignments: [assignment],
    capabilities: { view_queue: { allowed: true, reasons: [] }, start_assessment: { allowed: true, reasons: [] } },
    server_time: time,
  };
}
function detail(): T.StaffDetail {
  return {
    contract: C,
    actor,
    intake: {
      contract: 'S07-OWN-RELIEF-1',
      id,
      version: 1,
      need: 'SYNTHETIC water need',
      program: null,
      stage: 'requested',
      capabilities: { edit: false, submit: false },
      item: null,
      requested_quantity: null,
      approved_quantity: null,
      released_quantity: null,
      received_quantity: null,
      variance: null,
      decision: null,
      dependency: { status: 'needs_configuration', reasons: ['No published ration mapping'] },
      history_complete: true,
      history: [{ id: '44444444-4444-4444-8444-444444444444', version: 1, kind: 'requested', recorded_at: time }],
      server_time: time,
    },
    family: { family_id: '55555555-5555-4555-8555-555555555555', family_name: 'Generated family', members: [] },
    program: null,
    applicable_assignment: assignment,
    assessment: null,
    capabilities: { start_assessment: { allowed: true, reasons: [] } },
    rules_evaluated: false,
    stock_effect: 'none',
    server_time: time,
  };
}
function fixture() {
  const rows = new Map<string, string>();
  const store = {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => {
      rows.set(key, value);
    },
    removeItem: (key: string) => {
      rows.delete(key);
    },
  };
  const api = {
    context: vi.fn(async () => context()),
    detail: vi.fn(async () => detail()),
    queue: vi.fn(),
    start: vi.fn(),
    recover: vi.fn(),
  };
  const model = new ReliefIntakeAssessmentModel(api as unknown as ReliefIntakeApi, store, 'generated');
  return { rows, store, api, model };
}
function outcome(body: T.StartAssessment): T.AssessmentOutcome {
  const current = detail();
  current.intake.version = 2;
  current.intake.stage = 'under_review';
  current.intake.history.push({ id: '66666666-6666-4666-8666-666666666666', version: 2, kind: 'under_review', recorded_at: time });
  current.assessment = {
    started_at: time,
    actor_user_id: actor.user_id,
    acting_person_id: actor.person_id,
    assignment_id: assignment.id,
    assignment_version: assignment.version,
  };
  return {
    original: {
      namespace: C,
      client_uuid: body.client_uuid,
      attempt_id: body.attempt_id,
      kind: 'start_assessment',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      intake_id: id,
      before_version: 1,
      intake_version: 2,
      program_key: null,
      assignment_id: assignment.id,
      assignment_version: 1,
      stage: 'under_review',
      rule_revision: null,
      stock_effect: 'none',
      recorded_at: time,
    },
    current,
  };
}
describe('intake assessment command boundaries', () => {
  it('unlocks only an exact first-dispatch no-commit proof, then requires current-record review', async () => {
    const { model, api } = fixture();
    api.start.mockImplementation(async (_id, body) => {
      throw new ApiError(409, 'VERSION_CHANGED', 'Changed', {
        rejection: {
          namespace: C,
          client_uuid: body.client_uuid,
          attempt_id: body.attempt_id,
          kind: 'start_assessment',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          request_hash: await assessmentBodyHash(body),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await model.initialize(actor.person_id, id);
    await model.start();
    expect(model.pending()).toBeNull();
    expect(model.conflict()).toBe(true);
    expect(model.canStart()).toBe(false);
    await model.compare(id);
    model.adopt();
    expect(model.canStart()).toBe(true);
    expect(api.start).toHaveBeenCalledTimes(1);
  });
  it('retains uncertainty for an unmatched proof rather than inferring rejection', async () => {
    const { model, api } = fixture();
    api.start.mockRejectedValue(
      new ApiError(409, 'CHANGED', 'Unverified', {
        rejection: {
          namespace: C,
          kind: 'start_assessment',
          request_hash: '0'.repeat(64),
          invocation: 'rejected_no_commit',
          first_dispatch_only: true,
        },
      }),
    );
    await model.initialize(actor.person_id, id);
    await model.start();
    expect(model.pending()).not.toBeNull();
    expect(model.conflict()).toBe(false);
    expect(model.canStart()).toBe(false);
  });
  it('edge matrix N21 (24 Dec 2026): a wrong or removed request link is gone, a server fault is not', async () => {
    const { model, api } = fixture();
    await model.initialize(actor.person_id, 'abc');
    expect(model.error()).toBe('That link doesn’t lead to a request. Open the request from the list instead.');
    expect(model.gone()).toBe(true);
    api.detail.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    await model.initialize(actor.person_id, id);
    expect(model.error()).not.toBe('');
    expect(model.gone()).toBe(true);
    api.detail.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'x'));
    await model.initialize(actor.person_id, id);
    expect(model.error()).not.toBe('');
    expect(model.gone()).toBe(false);
  });
  it('allows an explicitly assigned reviewer to start without configured ration rules', async () => {
    const { model, api } = fixture();
    await model.initialize(actor.person_id, id);
    expect(model.canStart()).toBe(true);
    api.start.mockImplementation(async (_id, body) => outcome(body));
    await model.start();
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(model.detail()?.intake.stage).toBe('under_review');
    expect(model.original()?.stock_effect).toBe('none');
    expect(model.original()?.rule_revision).toBeNull();
    expect(model.canStart()).toBe(false);
  });
  it('does not infer an assignment from broad permission capabilities', async () => {
    const { model, api } = fixture();
    api.context.mockResolvedValue({ ...context(), assignments: [] });
    await model.initialize(actor.person_id, id);
    expect(model.detail()).toBeNull();
    expect(model.canStart()).toBe(false);
  });
  it('rejects a staff draft or future stock-changing response', async () => {
    const { model, api } = fixture();
    const value = detail();
    value.intake.stage = 'draft';
    api.detail.mockResolvedValue(value);
    await model.initialize(actor.person_id, id);
    expect(model.detail()).toBeNull();
    value.intake.stage = 'requested';
    value.stock_effect = 'changed' as 'none';
    await model.initialize(actor.person_id, id);
    expect(model.detail()).toBeNull();
  });
  it('keeps unknown recovery unresolved across reload and never repeats POST', async () => {
    const { model, api, rows, store } = fixture();
    api.start.mockRejectedValue(new Error('lost response'));
    await model.initialize(actor.person_id, id);
    await model.start();
    expect(model.detail()).toBeNull();
    expect([...rows.values()][0]).not.toContain('SYNTHETIC water');
    const reload = new ReliefIntakeAssessmentModel(api as unknown as ReliefIntakeApi, store, 'generated');
    await reload.initialize(actor.person_id, id);
    api.recover.mockRejectedValue(new ApiError(404, 'UNKNOWN', 'Unresolved'));
    await reload.recover();
    await reload.start();
    expect(reload.pending()).not.toBeNull();
    expect(api.start).toHaveBeenCalledTimes(1);
  });
  /** 30 Dec 2026: a start that never reached the server stayed unconfirmed for good, and no review could be started any more. */
  it('lets go of a start the server doesn’t know once the request is read again; a failed read keeps it', async () => {
    const { model, api, rows } = fixture();
    api.start.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    await model.initialize(actor.person_id, id);
    await model.start();
    api.recover.mockRejectedValue(new ApiError(404, 'ASSESSMENT_COMMAND_UNRESOLVED', 'Unresolved'));
    api.detail.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await model.recover()).toBe(false);
    expect([model.pending()?.intake_id, rows.size]).toEqual([id, 1]);
    expect(await model.recover()).toBe(false);
    expect([model.pending(), rows.size]).toEqual([null, 0]);
    expect(model.error()).toBe('The review was not started. You can start it again.');
    expect(model.canStart()).toBe(true);
    api.start.mockImplementation(async (_id, body) => outcome(body));
    await model.start();
    expect(model.original()?.intake_version).toBe(2);
    expect(api.start.mock.calls[1][1].client_uuid).not.toBe(api.start.mock.calls[0][1].client_uuid);
  });
  it('says who was first when the start never arrived: a colleague started it, or the request moved on (30 Dec 2026)', async () => {
    for (const [stage, text] of [
      ['under_review', 'Someone else started this review meanwhile. You can go on from there.'],
      ['declined', 'This request moved on meanwhile. Its steps below show where it is now.'],
    ] as const) {
      const { model, api, rows } = fixture();
      api.start.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
      await model.initialize(actor.person_id, id);
      await model.start();
      const now = outcome(api.start.mock.calls[0][1]).current;
      now.intake.stage = stage;
      now.assessment = { ...now.assessment!, acting_person_id: 'colleague' };
      now.capabilities.start_assessment.allowed = false;
      if (stage === 'declined') now.intake.decision = { kind: 'decline', recorded_at: time, citizen_reason: 'SYNTHETIC safe reason' };
      api.recover.mockRejectedValue(new ApiError(404, 'ASSESSMENT_COMMAND_UNRESOLVED', 'Unresolved'));
      api.detail.mockResolvedValue(now);
      expect(await model.recover()).toBe(false);
      expect([model.pending(), rows.size]).toEqual([null, 0]);
      expect(model.error()).toBe(text);
      expect(model.canStart()).toBe(false);
    }
  });
  it('resolves only the original correlated GET outcome', async () => {
    const { model, api } = fixture();
    let saved: T.AssessmentOutcome | undefined;
    api.start.mockImplementation(async (_id, body) => {
      saved = outcome(body);
      throw new Error('lost');
    });
    await model.initialize(actor.person_id, id);
    await model.start();
    api.recover.mockResolvedValue(saved!);
    await model.recover();
    expect(model.pending()).toBeNull();
    expect(model.original()?.intake_version).toBe(2);
    expect(api.start).toHaveBeenCalledTimes(1);
  });
  it('blocks dispatch if durable recovery metadata cannot be retained', async () => {
    const { model, api, store } = fixture();
    await model.initialize(actor.person_id, id);
    store.setItem = () => {};
    await model.start();
    expect(api.start).not.toHaveBeenCalled();
    expect(model.storageError()).toBe(true);
  });
  it('rejects a context for another actual actor', async () => {
    const { model, api } = fixture();
    api.context.mockResolvedValue({ ...context(), actor: { ...actor, person_id: 'other' } });
    await model.initialize(actor.person_id, id);
    expect(model.context()).toBeNull();
    expect(api.detail).not.toHaveBeenCalled();
  });
  it('accepts truthful later V1 stages without inventing unavailable quantities or reopening assessment', async () => {
    const { model, api } = fixture();
    for (const stage of ['approved', 'reserved', 'released', 'delivery_recorded', 'received', 'declined'] as const) {
      const value = detail();
      value.intake.version = 5;
      value.intake.stage = stage;
      value.intake.decision = {
        kind: stage === 'declined' ? 'decline' : 'approve',
        recorded_at: time,
        citizen_reason: stage === 'declined' ? 'SYNTHETIC safe reason' : null,
      };
      value.capabilities.start_assessment.allowed = false;
      value.intake.history.push({ id: '77777777-7777-4777-8777-777777777777', version: 5, kind: stage, recorded_at: time });
      api.detail.mockResolvedValue(value);
      await model.initialize(actor.person_id, id);
      expect(model.detail()?.intake.stage).toBe(stage);
      expect(model.detail()?.intake.received_quantity).toBeNull();
      expect(model.canStart()).toBe(false);
    }
    expect(api.start).not.toHaveBeenCalled();
  });
  it('recovers the historical assessment original after an independently recorded approval', async () => {
    const { model, api } = fixture();
    let saved: T.AssessmentOutcome;
    api.start.mockImplementation(async (_id, body) => {
      saved = outcome(body);
      throw new Error('lost');
    });
    await model.initialize(actor.person_id, id);
    await model.start();
    saved!.current.intake.stage = 'approved';
    saved!.current.intake.version = 3;
    saved!.current.intake.decision = { kind: 'approve', recorded_at: time, citizen_reason: null };
    saved!.current.capabilities.start_assessment.allowed = false;
    api.recover.mockResolvedValue(saved!);
    await model.recover();
    expect(model.pending()).toBeNull();
    expect(model.original()?.intake_version).toBe(2);
    expect(model.detail()?.intake.stage).toBe('approved');
    expect(api.start).toHaveBeenCalledTimes(1);
  });
  it('matches V6 canonical numeric keys, nested arrays, unicode and null vectors', async () => {
    expect(
      await assessmentBodyHash({
        need: 'SYNTHETIC water need',
        expected_version: 1,
        contract: 'S07-INTAKE-1',
        client_uuid: '00000000-0000-4000-8000-000000000001',
        attempt_id: '00000000-0000-4000-8000-000000000002',
      }),
    ).toBe('967c86f99a1487a78ee1be707179b20940007bc6b26e94996411b0af3f961ad7');
    const numeric = { '10': 'ten', '2': 'two', b: false, a: null };
    expect(canonicalAssessmentJSON(numeric)).toBe('{"2":"two","10":"ten","a":null,"b":false}');
    expect(await assessmentBodyHash(numeric)).toBe('4ad9a49a6f07ec217eab256fd2f7da042dc9f54df5cc6d2998aff82b3908b5d4');
    expect(await assessmentBodyHash({ z: [{ b: 2, a: 1 }, null, 'é'], a: 'SYNTHETIC' })).toBe(
      '7ccb7b74ff0b64a77ec0866046ad30a1ec462776ffeca0137365a316289f3a32',
    );
    expect(await assessmentBodyHash({ a: null })).not.toBe(await assessmentBodyHash({}));
    expect(
      await assessmentBodyHash({
        program_key: null,
        need: 'SYNTHETIC need\nWater – tubig',
        catalogue_choice: null,
        contract: 'S07-INTAKE-1',
        client_uuid: '00000000-0000-4000-8000-000000000003',
        attempt_id: '00000000-0000-4000-8000-000000000004',
      }),
    ).toBe('e483a1384860c83c28a1f527be0656fe84fa51b0d613abf2279e8fc6f7d01ea0');
  });
});
describe('Edge cases L23 (25 Dec 2026): handed out means the family received it', () => {
  const uid = (n: number) => '88888888-8888-4888-8888-' + String(n).padStart(12, '0');
  const at = (n: number, stage: T.StaffDetail['intake']['stage']): T.StaffQueue['items'][number] => {
    const d = detail();
    return {
      intake: { ...d.intake, id: uid(n), version: 5, stage, decision: { kind: 'approve', recorded_at: time, citizen_reason: null } },
      family: { ...d.family, family_id: uid(100 + n) },
      program: null,
      applicable_assignment: assignment,
      assessment: null,
      capabilities: { start_assessment: { allowed: false, reasons: [] } },
    };
  };
  const reply = (items: T.StaffQueue['items'], more: Partial<T.StaffQueue> = {}): T.StaffQueue => ({
    contract: C,
    actor,
    items,
    next_cursor: null,
    complete_page: true,
    server_time: time,
    ...more,
  });
  const stagesOf = (model: ReliefIntakeAssessmentModel) => model.page()?.items.map((i) => i.intake.stage);

  it('an older server: Approved also shows the packs that left the warehouse, first, and Handed out leaves them out', async () => {
    const { api, model } = fixture();
    api.queue.mockImplementation(async (q: T.StaffQueueQuery) =>
      q.stage === 'approved'
        ? reply([at(1, 'approved'), at(2, 'reserved')])
        : q.cursor
          ? reply([at(5, 'delivery_recorded')])
          : reply([at(3, 'released'), at(4, 'received')], { next_cursor: 'p2' }),
    );
    await model.initialize('reviewer', undefined, { stage: 'approved' });
    await until(() => stagesOf(model)?.length === 4);
    expect(stagesOf(model)).toEqual(['released', 'delivery_recorded', 'approved', 'reserved']);
    expect(model.releasedUnread()).toBe(false);
    model.filter.update((f) => ({ ...f, stage: 'given_out' }));
    await model.loadQueue();
    expect(stagesOf(model)).toEqual(['received']);
    expect(model.error()).toBe('');
  });
  it('an older server: a Handed out page of packs not received yet reads on to the ones that were, at most ten pages', async () => {
    const { api, model } = fixture();
    const pages: Record<string, T.StaffQueue> = {
      first: reply([at(1, 'released')], { next_cursor: 'p2' }),
      p2: reply([at(2, 'delivery_recorded')], { next_cursor: 'p3' }),
      p3: reply([at(3, 'released'), at(4, 'received')], { next_cursor: 'p4' }),
    };
    api.queue.mockImplementation(async (q: T.StaffQueueQuery) => pages[q.cursor ?? 'first']);
    await model.initialize('reviewer', undefined, { stage: 'given_out' });
    expect(stagesOf(model)).toEqual(['received']);
    // Next goes on after the last page read.
    expect(model.page()!.next_cursor).toBe('p4');
    expect(model.error()).toBe('');
    // Nothing to show for a long way: it stops, and the page still offers Next.
    api.queue.mockClear();
    api.queue.mockImplementation(async () => reply([at(1, 'released')], { next_cursor: 'more' }));
    await model.loadQueue();
    expect(api.queue).toHaveBeenCalledTimes(11);
    expect(stagesOf(model)).toEqual([]);
    expect(model.page()!.next_cursor).toBe('more');
    expect(model.busy()).toBe(false);
  });
  it('a server that lists them under Approved is taken as it is, and nothing more is read', async () => {
    const { api, model } = fixture();
    api.queue.mockResolvedValue(reply([at(1, 'approved'), at(3, 'released')]));
    await model.initialize('reviewer', undefined, { stage: 'approved' });
    expect(stagesOf(model)).toEqual(['approved', 'released']);
    expect(api.queue).toHaveBeenCalledTimes(1);
    // With none released on the page, the stages the server names say the same.
    api.queue.mockResolvedValue(reply([at(1, 'approved')], { stages: ['approved', 'reserved', 'released', 'delivery_recorded'] }));
    await model.loadQueue();
    expect(api.queue).toHaveBeenCalledTimes(2);
  });
  it('says so when those packs could not be read, and keeps the list', async () => {
    const { api, model } = fixture();
    api.queue.mockImplementation(async (q: T.StaffQueueQuery) => {
      if (q.stage === 'given_out') throw new Error('lost');
      return reply([at(1, 'approved')]);
    });
    await model.initialize('reviewer', undefined, { stage: 'approved' });
    await until(() => model.releasedUnread());
    expect(stagesOf(model)).toEqual(['approved']);
    expect(model.error()).toBe('');
  });
});
describe('live test M11 (24 Dec 2026): the relief requests list by barangay', () => {
  const page = (family: Partial<T.CanonicalFamilyDisplay> = {}): T.StaffQueue => ({
    contract: C,
    actor,
    items: [
      {
        intake: detail().intake,
        family: { ...detail().family, ...family },
        program: null,
        applicable_assignment: assignment,
        assessment: null,
        capabilities: { start_assessment: { allowed: true, reasons: [] } },
      },
    ],
    next_cursor: null,
    complete_page: true,
    server_time: time,
  });
  it('sends the barangay chosen at the top, and notes a server that names each family’s barangay', async () => {
    const { api, model } = fixture();
    api.queue.mockResolvedValue(page({ barangay: 'Tawad', barangay_id: '77777777-7777-4777-8777-777777777777' }));
    model.barangay.set('Tawad');
    await model.initialize('reviewer');
    expect(api.queue.mock.calls[0][0]).toMatchObject({ contract: C, barangay: 'Tawad' });
    expect(model.page()?.items[0].family.barangay).toBe('Tawad');
    expect(model.familiesNamed()).toBe(true);
    expect(model.barangayRefused()).toBe(false);
    // A reset (a new read) keeps the barangay; the page sets it again when the top filter changes.
    model.destroy();
    expect(model.barangay()).toBe('Tawad');
  });
  it('sends no barangay while every barangay is chosen', async () => {
    const { api, model } = fixture();
    api.queue.mockResolvedValue(page());
    await model.initialize('reviewer');
    expect(api.queue.mock.calls[0][0]).not.toHaveProperty('barangay');
    expect(model.familiesNamed()).toBe(false);
  });
  it('a server that refuses the barangay lists without it, and remembers that until the next reset', async () => {
    for (const refusal of [
      new ApiError(400, 'VALIDATION_FAILED', 'x', [{ path: '/barangay', message: 'Unknown barangay "Tawad"' }]),
      new ApiError(403, 'OUT_OF_SCOPE', 'Outside your barangays'),
    ]) {
      const { api, model } = fixture();
      api.queue.mockRejectedValueOnce(refusal).mockResolvedValue(page());
      model.barangay.set('Tawad');
      await model.initialize('reviewer');
      await until(() => !!model.page());
      expect(api.queue).toHaveBeenCalledTimes(2);
      expect(api.queue.mock.calls[0][0]).toMatchObject({ barangay: 'Tawad' });
      expect(api.queue.mock.calls[1][0]).not.toHaveProperty('barangay');
      expect(model.barangayRefused()).toBe(true);
      expect(model.error()).toBe('');
      await model.loadQueue();
      expect(api.queue.mock.calls[2][0]).not.toHaveProperty('barangay');
    }
  });
});
