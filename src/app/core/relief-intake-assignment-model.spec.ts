import { ReliefIntakeAssignmentModel } from './relief-intake-assignment-model';
import { ReliefIntakeAssignmentApi, INTAKE_ASSIGNMENTS_CONTRACT as C } from './relief-intake-assignment-api';
import { ApiError } from './api-client';
import type * as T from './relief-intake-assignment-types';

const actor = { user_id: '11111111-1111-4111-8111-111111111111', person_id: 'controller' };
const target = 'reviewer';
const time = '2026-10-18T08:00:00.000Z';
function control(): T.AssignmentControl {
  return {
    contract: C,
    actor,
    target: { user_id: '22222222-2222-4222-8222-222222222222', person_id: target, label: 'Generated reviewer', active: true },
    capabilities: { grant: { allowed: true, reasons: [] }, revoke: { allowed: true, reasons: [] } },
    assignments: [],
    programs: [],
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
  const api = { control: vi.fn(async () => control()), update: vi.fn(), recover: vi.fn() };
  const model = new ReliefIntakeAssignmentModel(api as unknown as ReliefIntakeAssignmentApi, store, 'generated');
  return { rows, store, api, model };
}
function outcome(body: T.AssignmentBody): T.AssignmentOutcome {
  const assignment: T.AssignmentRecord = {
    id: '33333333-3333-4333-8333-333333333333',
    version: body.expected_version + 1,
    person_id: target,
    active: body.active,
    scope: { kind: 'tulong_overall' },
    recorded_at: time,
  };
  return {
    original: {
      namespace: C,
      client_uuid: body.client_uuid,
      attempt_id: body.attempt_id,
      kind: body.active ? 'assign' : 'revoke',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      target_person_id: target,
      before_version: body.expected_version,
      assignment,
      recorded_at: time,
    },
    current: { ...control(), assignments: [structuredClone(assignment)] },
  };
}
describe('normal intake assignment command boundaries', () => {
  it('requires an explicit choice, permits overall without configured programs, and does not add fine grants', async () => {
    const { api, model } = fixture();
    await model.initialize(actor.person_id, target);
    expect(model.canActivate()).toBe(false);
    model.select('overall');
    expect(model.canActivate()).toBe(true);
    api.update.mockImplementation(async (_target, body) => outcome(body));
    await model.change(true);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update.mock.calls[0][1]).toEqual(
      expect.objectContaining({ scope: { kind: 'tulong_overall' }, expected_version: 0, active: true }),
    );
    expect(Object.keys(api.update.mock.calls[0][1]).sort()).toEqual([
      'active',
      'attempt_id',
      'client_uuid',
      'contract',
      'expected_version',
      'scope',
    ]);
    expect(model.pending()).toBeNull();
    expect(model.original()?.assignment.active).toBe(true);
  });
  it('blocks reactivation of an active binding and revokes only its exact version', async () => {
    const { api, model } = fixture();
    api.control.mockResolvedValue(
      outcome({
        contract: C,
        client_uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
        scope: { kind: 'tulong_overall' },
        expected_version: 2,
        active: true,
      }).current,
    );
    await model.initialize(actor.person_id, target);
    model.select('overall');
    expect(model.canActivate()).toBe(false);
    api.update.mockImplementation(async (_target, body) => outcome(body));
    await model.change(false);
    expect(api.update.mock.calls[0][1]).toEqual(expect.objectContaining({ expected_version: 3, active: false }));
    expect(model.original()?.kind).toBe('revoke');
  });
  it('allows revocation but blocks activation for a disabled target', async () => {
    const { api, model } = fixture();
    const value = outcome({
      contract: C,
      client_uuid: crypto.randomUUID(),
      attempt_id: crypto.randomUUID(),
      scope: { kind: 'tulong_overall' },
      expected_version: 0,
      active: true,
    }).current;
    value.target.active = false;
    api.control.mockResolvedValue(value);
    await model.initialize(actor.person_id, target);
    model.select('overall');
    expect(model.canActivate()).toBe(false);
    expect(model.canRevoke()).toBe(true);
  });
  it('retains minimal uncertainty across reload and unknown GET without a second PUT', async () => {
    const { api, model, rows, store } = fixture();
    api.update.mockRejectedValue(new Error('lost response'));
    await model.initialize(actor.person_id, target);
    model.select('overall');
    await model.change(true);
    expect(model.pending()).not.toBeNull();
    expect(model.control()).toBeNull();
    const raw = [...rows.values()][0];
    expect(raw).not.toContain('Generated reviewer');
    expect(raw).not.toContain('request_hash');
    const reload = new ReliefIntakeAssignmentModel(api as unknown as ReliefIntakeAssignmentApi, store, 'generated');
    await reload.initialize(actor.person_id, target);
    api.recover.mockRejectedValue(new ApiError(404, 'UNKNOWN', 'Not resolved'));
    await reload.recover();
    await reload.change(true);
    expect(reload.pending()).not.toBeNull();
    expect(api.update).toHaveBeenCalledTimes(1);
  });
  it('keeps an immutable recovered original separate from a later revoked current binding', async () => {
    const { api, model } = fixture();
    let saved: T.AssignmentOutcome | undefined;
    api.update.mockImplementation(async (_target, body) => {
      saved = outcome(body);
      throw new Error('lost');
    });
    await model.initialize(actor.person_id, target);
    model.select('overall');
    await model.change(true);
    const result = structuredClone(saved!);
    result.current.assignments[0].version++;
    result.current.assignments[0].active = false;
    api.recover.mockResolvedValue(result);
    await model.recover();
    expect(model.pending()).toBeNull();
    expect(model.original()?.assignment.active).toBe(true);
    expect(model.control()?.assignments[0].active).toBe(false);
  });
  it('fails closed before dispatch when storage cannot retain the command marker', async () => {
    const { api, model, store } = fixture();
    await model.initialize(actor.person_id, target);
    store.setItem = () => {};
    model.select('overall');
    await model.change(true);
    expect(api.update).not.toHaveBeenCalled();
    expect(model.storageError()).toBe(true);
  });
  it('rejects a control response for a different actual actor', async () => {
    const { api, model } = fixture();
    const value = control();
    value.actor = { ...actor, person_id: 'someone-else' };
    api.control.mockResolvedValue(value);
    await model.initialize(actor.person_id, target);
    expect(model.control()).toBeNull();
    expect(model.canActivate()).toBe(false);
  });
  it('clears the choice when a conflict comparison is adopted', async () => {
    const { model } = fixture();
    await model.initialize(actor.person_id, target);
    model.select('overall');
    await model.compare();
    expect(model.canActivate()).toBe(false);
    model.adopt();
    expect(model.selected()).toBe('');
    expect(model.conflict()).toBe(false);
  });
});
