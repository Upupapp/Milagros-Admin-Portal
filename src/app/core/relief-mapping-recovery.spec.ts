import { ReliefMappingRecoveryModel } from './relief-mapping-recovery';
import { canonicalAssessmentJSON } from './relief-intake-assessment';
import { ApiError } from './api-client';
import type { MappedRecoveryOutcome } from './relief-mapping-recovery-types';
import type { OperationPending } from './relief-operation-model';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  time = '2026-10-18T10:00:00Z',
  actor = { user_id: id(1), person_id: 'reviewer' },
  pending: OperationPending = {
    namespace: 'S07-RELIEF-ASSESSMENT-2',
    environment: 'synthetic',
    actor,
    kind: 'map',
    intake_id: id(2),
    uuid: id(3),
    attempt_id: id(4),
  },
  key = 'milagros.relief.mapping.pending.v2:synthetic:' + encodeURIComponent(canonicalAssessmentJSON(actor));
function outcome(): MappedRecoveryOutcome {
  return {
    original: {
      namespace: pending.namespace,
      kind: 'map',
      client_uuid: pending.uuid,
      attempt_id: pending.attempt_id,
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      intake_id: pending.intake_id,
      intake_version: 3,
      operation_id: id(5),
      before_version: 0,
      operation_version: 1,
      mapping_version: 1,
      publication_id: id(6),
      publication_revision: 1,
      assignment_id: id(7),
      assignment_version: 1,
      recorded_at: time,
    },
    current: {
      contract: 'S07-RELIEF-MAPPING-RECOVERY-3',
      actor,
      intake: {
        id: pending.intake_id,
        version: 6,
        stage: 'released',
        need: 'SYNTHETIC unchanged need',
        original_program: null,
        family_label: 'SYNTHETIC family',
      },
      operation: { id: id(5), version: 5 },
      applicable_assignment: {
        id: id(8),
        version: 2,
        scope: { kind: 'program', program: { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' } },
      },
      identity: { status: 'current', fingerprint: 'SYNTHETIC-current-id', source_label: 'SYNTHETIC source', checked_at: time, reasons: [] },
      mapping: null,
      manual_decision: { id: id(9), version: 1, kind: 'approve', recorded_at: time, citizen_reason: null },
      capabilities: { map: { allowed: false, reasons: [] } },
      read_effect: 'none',
      server_time: time,
    },
  };
}
function fixture() {
  const rows = new Map([[key, JSON.stringify(pending)]]),
    storage = {
      getItem: (k: string) => rows.get(k) ?? null,
      setItem: (k: string, v: string) => {
        rows.set(k, v);
      },
      removeItem: (k: string) => {
        rows.delete(k);
      },
    },
    context = {
      context: vi.fn(async () => ({
        contract: 'S07-ASSESSMENT-1' as const,
        actor,
        assignments: [],
        capabilities: { view_queue: { allowed: false, reasons: [] }, start_assessment: { allowed: false, reasons: [] } },
        server_time: time,
      })),
    },
    api = { get: vi.fn() };
  return { rows, storage, context, api, m: new ReliefMappingRecoveryModel(context, api, storage, 'synthetic') };
}
describe('B recovery of existing A mapping uncertainty', () => {
  it('restores the exact A marker and uses only the explicitly selected new GET against a later truthful stage', async () => {
    const { m, api, rows } = fixture();
    api.get.mockResolvedValue(outcome());
    await m.initialize(actor.person_id);
    expect(m.pending()).toEqual(pending);
    await m.recover();
    expect(api.get).toHaveBeenCalledWith('/staff/relief-mapping-command-tracking/' + pending.uuid, {
      query: { contract: 'S07-RELIEF-MAPPING-RECOVERY-3' },
      signal: expect.any(AbortSignal),
    });
    expect(m.result()?.original.operation_version).toBe(1);
    expect(m.result()?.current.intake.stage).toBe('released');
    expect(m.result()?.current.operation.version).toBe(5);
    expect(m.pending()).toBeNull();
    expect(rows.has(key)).toBe(false);
    await m.recover();
    expect(api.get).toHaveBeenCalledTimes(1);
  });
  it('retains unknown, unavailable and access-denied results without interpreting GET as non-commit proof', async () => {
    const { m, api, rows } = fixture();
    await m.initialize(actor.person_id);
    for (const [status, code] of [
      [404, 'NOT_FOUND'],
      [503, 'MAPPING_COMMAND_UNRESOLVED'],
      [403, 'MAPPING_COMMAND_UNRESOLVED'],
      [401, 'MAPPING_COMMAND_UNRESOLVED'],
    ] as const) {
      api.get.mockRejectedValue(new ApiError(status, code, 'SYNTHETIC pending'));
      await m.recover();
      expect(m.pending()).toEqual(pending);
      expect(m.result()).toBeNull();
      expect(m.notSaved()).toBe('');
      expect(rows.get(key)).toBe(JSON.stringify(pending));
    }
  });
  /** 30 Dec 2026: a choice that never reached the server stayed unconfirmed for good, and no program could be chosen any more. */
  it('lets go of a choice the server doesn’t know, asked twice with a signal in between', async () => {
    const { m, api, context, rows } = fixture();
    await m.initialize(actor.person_id);
    api.get.mockRejectedValue(new ApiError(404, 'MAPPING_COMMAND_UNRESOLVED', 'SYNTHETIC unknown'));
    context.context.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    await m.recover();
    expect([m.pending(), m.notSaved(), rows.size]).toEqual([pending, '', 1]);
    await m.recover();
    expect([m.pending(), m.notSaved(), rows.size, m.error()]).toEqual([null, pending.intake_id, 0, '']);
    expect(m.result()).toBeNull();
  });
  it('rejects a foreign original or operation mismatch and preserves the exact marker', async () => {
    for (const change of [
      (v: MappedRecoveryOutcome) => {
        v.original.actor_user_id = id(99);
      },
      (v: MappedRecoveryOutcome) => {
        v.current.operation.id = id(99);
      },
      (v: MappedRecoveryOutcome) => {
        v.current.intake.version = 2;
      },
      (v: MappedRecoveryOutcome) => {
        v.current.capabilities.map.allowed = true;
      },
    ]) {
      const { m, api } = fixture(),
        v = outcome();
      change(v);
      api.get.mockResolvedValue(v);
      await m.initialize(actor.person_id);
      await m.recover();
      expect(m.pending()).toEqual(pending);
      expect(m.result()).toBeNull();
    }
  });
  it('does not clear a marker replaced while its GET was in flight', async () => {
    const { m, api, rows } = fixture();
    api.get.mockImplementation(async () => {
      rows.set(key, JSON.stringify({ ...pending, uuid: id(100) }));
      return outcome();
    });
    await m.initialize(actor.person_id);
    await m.recover();
    expect(m.pending()).toEqual(pending);
    expect(JSON.parse(rows.get(key)!).uuid).toBe(id(100));
    expect(m.result()).toBeNull();
  });
  it('ignores a stale response after account teardown and never reads another actor marker', async () => {
    const { m, api, context, rows } = fixture();
    let finish!: (v: MappedRecoveryOutcome) => void;
    api.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await m.initialize(actor.person_id);
    const action = m.recover();
    m.destroy();
    finish(outcome());
    await action;
    expect(m.result()).toBeNull();
    expect(rows.get(key)).toBe(JSON.stringify(pending));
    context.context.mockResolvedValue({ ...(await context.context()), actor: { user_id: id(100), person_id: 'other' } });
    await m.initialize('other');
    expect(m.pending()).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});
