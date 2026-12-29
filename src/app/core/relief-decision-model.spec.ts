import { ReliefDecisionModel, decisionBasisChanges } from './relief-decision-model';
import { assessmentBodyHash } from './relief-intake-assessment';
import type { ApproveFields, DeclineFields } from './relief-decision-model';
import { ReliefCoverageApi } from './relief-coverage-api';
import { mappingPendingKey } from './relief-b-pending';
import { ApiError } from './api-client';
import type { DecisionDetailR2, DecisionOutcomeR2 } from './relief-coverage-extension';
import type { Decide } from './relief-coverage-types';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  time = '2026-10-18T10:00:00Z',
  actor = { user_id: id(1), person_id: 'reviewer' },
  clone = <V>(v: V): V => structuredClone(v),
  unit = { unit_code: 'kg', precision: 3, item_version: 1 };
function context(): DecisionDetailR2 {
  const program = { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' as const },
    cycle = {
      id: id(6),
      version: 1,
      label: 'SYNTHETIC cycle',
      office: { id: id(10), label: 'SYNTHETIC office' },
      opens_at: time,
      closes_at: '2027-01-01T00:00:00Z',
      active: true,
    },
    item = { id: id(8), version: 1, label: 'SYNTHETIC rice', office: clone(cycle.office), unit: clone(unit), active: true };
  return {
    contract: 'S07-RELIEF-DECISION-1',
    actor: clone(actor),
    intake: { id: id(2), version: 4, stage: 'under_review', need: 'SYNTHETIC family need', family_label: 'SYNTHETIC family' },
    operation: { id: id(11), version: 1 },
    applicable_assignment: { id: id(3), version: 1, scope: { kind: 'tulong_overall' } },
    identity: { status: 'current', fingerprint: 'SYNTHETIC identity', source_label: 'SYNTHETIC source', checked_at: time, reasons: [] },
    coverage: {
      scope: {
        id: id(4),
        version: 1,
        target: { kind: 'canonical_family', id: id(5), label: 'SYNTHETIC family', identity_fingerprint: 'SYNTHETIC identity' },
        program,
        cycle: { id: cycle.id, version: 1, label: cycle.label, starts_at: time, ends_at: cycle.closes_at },
        item: { id: item.id, version: 1, label: item.label, unit: clone(unit) },
      },
      generation: 'SYNTHETIC-gen-1',
      status: 'current',
      gaps: [],
    },
    mapping: {
      version: 1,
      program,
      publication: { id: id(12), revision: 1, material_hash: 'a'.repeat(64) },
      eligibility: {
        key: 'synthetic',
        label: 'SYNTHETIC source',
        program_key: 'synthetic',
        service_version: 1,
        window_version: 0,
        source_hash: 'b'.repeat(64),
      },
      cycle,
      line: { item, quantity: '2.000' },
      identity_fingerprint: 'SYNTHETIC identity',
      coverage_generation: 'SYNTHETIC-gen-1',
      recorded_at: time,
      actor: clone(actor),
      assignment_id: id(3),
      assignment_version: 1,
    },
    evaluation: {
      status: 'eligible',
      intake_id: id(2),
      intake_version: 4,
      operation_version: 1,
      mapping_version: 1,
      publication_id: id(12),
      publication_revision: 1,
      material_hash: 'a'.repeat(64),
      identity_fingerprint: 'SYNTHETIC identity',
      coverage_generation: 'SYNTHETIC-gen-1',
      binding: 'SYNTHETIC binding',
      reasons: [],
      evaluated_at: time,
      valid_until: null,
      manual_approval_recorded: false,
      stock_effect: 'none',
    },
    manual_decision: null,
    capabilities: { approve: { allowed: true, reasons: [] }, decline: { allowed: true, reasons: [] } },
    stock_effect: 'none',
    server_time: time,
  };
}
function fields(c = context()): ApproveFields {
  return {
    decision: 'approve',
    expected_intake_version: 4,
    expected_operation_version: 1,
    expected_mapping_version: 1,
    expected_publication_id: id(12),
    expected_rule_revision: 1,
    expected_material_hash: 'a'.repeat(64),
    expected_identity_fingerprint: c.identity.fingerprint,
    expected_coverage_generation: c.coverage.generation,
    expected_scope_version: 1,
    evaluation_binding: 'SYNTHETIC binding',
    note: null,
    supporting_reference: null,
    lines: [{ item_id: id(8), unit: clone(unit), quantity: '2.000' }],
    citizen_reason: null,
  };
}
function outcome(c: DecisionDetailR2, b: Decide): DecisionOutcomeR2 {
  const current = clone(c);
  current.intake.version = 5;
  current.intake.stage = b.decision === 'approve' ? (b.make_up ? 'make_up_pending' : 'approved') : 'declined';
  current.operation.version = 2;
  current.evaluation = null;
  current.make_up_evaluation = null;
  current.capabilities.approve.allowed = false;
  current.capabilities.decline.allowed = false;
  current.manual_decision = {
    id: id(13),
    version: 1,
    kind: b.decision,
    actor: clone(actor),
    assignment_id: id(3),
    assignment_version: 1,
    mapping_version: 1,
    publication: clone(c.mapping!.publication),
    identity_fingerprint: c.identity.fingerprint,
    coverage_generation: c.coverage.generation,
    line: b.decision === 'approve' ? clone(b.lines[0]) : null,
    claim:
      b.decision === 'approve'
        ? {
            id: id(14),
            version: 1,
            scope_id: c.coverage.scope.id,
            target: clone(c.coverage.scope.target),
            program_key: 'synthetic',
            cycle_id: id(6),
            item_id: id(8),
            unit: clone(unit),
            quantity: '2.000',
            state: 'approved',
            decision_id: id(13),
            recorded_at: time,
          }
        : null,
    citizen_reason: b.citizen_reason,
    note: b.note,
    supporting_reference: b.supporting_reference,
    recorded_at: time,
    ...(b.decision === 'approve' && b.make_up ? { make_up: { ...b.make_up, approval: null } } : {}),
  };
  return {
    original: {
      namespace: b.contract,
      kind: b.decision,
      client_uuid: b.client_uuid,
      attempt_id: b.attempt_id,
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      intake_id: c.intake.id,
      before_intake_version: 4,
      intake_version: 5,
      before_operation_version: 1,
      operation_version: 2,
      decision_id: id(13),
      decision_version: 1,
      claim_id: b.decision === 'approve' ? id(14) : null,
      claim_version: b.decision === 'approve' ? 1 : null,
      recorded_at: time,
    },
    current,
  };
}
function fixture(c = context()) {
  const rows = new Map<string, string>(),
    store = {
      getItem: (k: string) => rows.get(k) ?? null,
      setItem: (k: string, v: string) => {
        rows.set(k, v);
      },
      removeItem: (k: string) => {
        rows.delete(k);
      },
    },
    api = {
      decision: vi.fn<ReliefCoverageApi['decision']>(async () => clone(c)),
      decide: vi.fn<ReliefCoverageApi['decide']>(),
      decisionOriginal: vi.fn<ReliefCoverageApi['decisionOriginal']>(),
    };
  return { rows, api, m: new ReliefDecisionModel(api, store, 'synthetic') };
}
describe('assigned manual relief decision boundaries', () => {
  it('approves the explicitly reviewed mapped quantity with a historical coverage claim and no stock effect', async () => {
    const c = context(),
      { m, api } = fixture(c);
    api.decide.mockImplementation(async (_, b) => outcome(c, b));
    await m.initialize(actor.person_id, c.intake.id);
    expect(await m.decide('approve', fields(c))).toBe(true);
    expect(m.context()?.manual_decision?.claim?.state).toBe('approved');
    expect(m.context()?.stock_effect).toBe('none');
    expect(m.pending()).toBeNull();
  });
  it('declines without an eligibility binding or approved line and requires a safe reason', async () => {
    const c = context();
    c.evaluation = null;
    const { m, api } = fixture(c);
    api.decide.mockImplementation(async (_, b) => outcome(c, b));
    await m.initialize(actor.person_id, c.intake.id);
    const f: DeclineFields = { ...fields(c), decision: 'decline', evaluation_binding: null, lines: [], citizen_reason: '' };
    expect(await m.decide('decline', f)).toBe(false);
    f.citizen_reason = 'SYNTHETIC safe reason';
    expect(await m.decide('decline', f)).toBe(true);
    expect(m.context()?.manual_decision?.claim).toBeNull();
    expect(api.decide.mock.calls[0][1].lines).toEqual([]);
  });
  it('refuses quantity changes, stale bindings and unknown coverage before dispatch', async () => {
    const c = context(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    const f = fields(c);
    f.lines[0].quantity = '3';
    expect(await m.decide('approve', f)).toBe(false);
    f.lines[0].quantity = '2';
    f.evaluation_binding = 'stale';
    expect(await m.decide('approve', f)).toBe(false);
    expect(api.decide).not.toHaveBeenCalled();
    const unknown = context();
    unknown.coverage.status = 'needs_verification';
    const other = fixture(unknown);
    await other.m.initialize(actor.person_id, c.intake.id);
    expect(other.m.context()).toBeNull();
    expect(other.api.decide).not.toHaveBeenCalled();
  });
  it('recovers an original approval after release while preserving the historical approved claim', async () => {
    const c = context(),
      { m, api } = fixture(c);
    let saved: DecisionOutcomeR2;
    api.decide.mockImplementation(async (_, b) => {
      saved = outcome(c, b);
      throw new ApiError(502, 'UNCONFIRMED', 'Unconfirmed');
    });
    await m.initialize(actor.person_id, c.intake.id);
    await m.decide('approve', fields(c));
    saved!.current.intake.stage = 'released';
    saved!.current.intake.version = 7;
    saved!.current.operation.version = 8;
    api.decisionOriginal.mockResolvedValue(saved!);
    await m.recover();
    expect(m.pending()).toBeNull();
    expect(m.context()?.intake.stage).toBe('released');
    expect(m.context()?.manual_decision?.claim?.state).toBe('approved');
    expect(m.original()?.intake_version).toBe(5);
    expect(api.decide).toHaveBeenCalledTimes(1);
  });
  /** 30 Dec 2026: a decision that never reached the server stayed unconfirmed for good, and nobody else could be decided. */
  it('lets go of a decision the server doesn’t know once the request is read again; no answer or a failed read keeps it', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    api.decide.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    await m.initialize(actor.person_id, c.intake.id);
    expect(await m.decide('approve', fields(c))).toBe(false);
    api.decisionOriginal.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await m.recover()).toBe(false);
    expect([m.pending()?.kind, rows.size, m.locked()]).toEqual(['approve', 1, true]);
    api.decisionOriginal.mockRejectedValue(new ApiError(404, 'DECISION_COMMAND_UNRESOLVED', 'Unresolved'));
    api.decision.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await m.recover()).toBe(false);
    expect([m.pending()?.kind, rows.size, m.locked()]).toEqual(['approve', 1, true]);
    expect(m.error()).not.toContain('not saved');
    expect(await m.recover()).toBe(false);
    expect([m.pending(), rows.size, m.locked()]).toEqual([null, 0, false]);
    expect(m.error()).toBe('It was not saved. You can do it again.');
    // Done again, it is a request of its own.
    api.decide.mockImplementation(async (_, b) => outcome(c, b));
    expect(await m.decide('approve', fields(c))).toBe(true);
    expect(api.decide.mock.calls[1][1].client_uuid).not.toBe(api.decide.mock.calls[0][1].client_uuid);
  });
  it('a decision that comes in while the request is read again counts as saved (30 Dec 2026)', async () => {
    const c = context(),
      { m, api } = fixture(c);
    let saved: DecisionOutcomeR2;
    api.decide.mockImplementation(async (_, b) => {
      saved = outcome(c, b);
      throw new ApiError(0, 'NETWORK', 'Network error');
    });
    await m.initialize(actor.person_id, c.intake.id);
    await m.decide('approve', fields(c));
    api.decisionOriginal
      .mockRejectedValueOnce(new ApiError(404, 'DECISION_COMMAND_UNRESOLVED', 'Unresolved'))
      .mockResolvedValueOnce(saved!);
    expect(await m.recover()).toBe(true);
    expect(m.pending()).toBeNull();
    expect(m.context()?.manual_decision?.kind).toBe('approve');
    expect(m.error()).toBe('');
  });
  /** 30 Dec 2026: today's decision was compared with the one that was sent, so the check failed every time after a change. */
  it('still confirms a saved decision when another one stands there today: a refused make-up pack, an appealed decline', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    let saved: DecisionOutcomeR2;
    api.decide.mockImplementation(async (_, b) => {
      saved = outcome(c, b);
      throw new ApiError(0, 'NETWORK', 'Network error');
    });
    await m.initialize(actor.person_id, c.intake.id);
    expect(await m.decide('approve', fields(c))).toBe(false);
    // The second approver refused the pack: the same decision, now declined by somebody else.
    const now = saved!.current;
    now.intake.stage = 'declined';
    now.intake.version = 6;
    now.operation.version = 3;
    now.manual_decision = {
      ...now.manual_decision!,
      version: 2,
      kind: 'decline',
      actor: { user_id: id(90), person_id: 'second-approver' },
      line: null,
      claim: null,
      citizen_reason: 'SYNTHETIC safe reason',
    };
    api.decisionOriginal.mockResolvedValue(saved!);
    expect(await m.recover()).toBe(true);
    expect([m.pending(), rows.size, m.locked(), m.error()]).toEqual([null, 0, false, '']);
    expect(m.context()?.manual_decision?.kind).toBe('decline');
    expect(api.decide).toHaveBeenCalledTimes(1);
  });
  it('a decision that never arrived says so when a colleague decided first, or nothing waits any more (30 Dec 2026)', async () => {
    const c = context(),
      closed = (stage: 'approved' | 'cancelled', b: Decide) => {
        const now = outcome(c, b).current;
        now.intake.stage = stage;
        if (stage === 'cancelled') now.manual_decision = null;
        else now.manual_decision!.actor = { user_id: id(91), person_id: 'colleague' };
        return now;
      };
    for (const [stage, text] of [
      ['approved', 'This request was decided meanwhile, so your decision was not saved. The saved one is shown in step 4.'],
      ['cancelled', 'This request no longer waits for a decision, so yours was not saved.'],
    ] as const) {
      const { m, api, rows } = fixture(c);
      api.decide.mockRejectedValue(new ApiError(0, 'NETWORK', 'Network error'));
      await m.initialize(actor.person_id, c.intake.id);
      await m.decide('approve', fields(c));
      api.decisionOriginal.mockRejectedValue(new ApiError(404, 'DECISION_COMMAND_UNRESOLVED', 'Unresolved'));
      api.decision.mockResolvedValue(closed(stage, api.decide.mock.calls[0][1]));
      expect(await m.recover()).toBe(false);
      expect([m.pending(), rows.size]).toEqual([null, 0]);
      expect(m.error()).toBe(text);
      expect(m.context()?.intake.stage).toBe(stage);
    }
  });
  it('blocks a decision until the earlier mapping original is resolved', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    rows.set(
      mappingPendingKey('synthetic', actor),
      JSON.stringify({
        namespace: 'S07-RELIEF-ASSESSMENT-2',
        environment: 'synthetic',
        actor,
        kind: 'map',
        intake_id: c.intake.id,
        uuid: id(80),
        attempt_id: id(81),
      }),
    );
    await m.initialize(actor.person_id, c.intake.id);
    expect(await m.decide('approve', fields(c))).toBe(false);
    expect(m.blockingMapping()?.uuid).toBe(id(80));
    expect(api.decide).not.toHaveBeenCalled();
  });
  it('retains an unconfirmed command on wrong actor outcome and denial clears private details', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    api.decide.mockImplementation(async (_, b) => {
      const r = outcome(c, b);
      r.original.actor_user_id = id(99);
      return r;
    });
    await m.initialize(actor.person_id, c.intake.id);
    expect(await m.decide('approve', fields(c))).toBe(false);
    expect(m.pending()).not.toBeNull();
    api.decisionOriginal.mockRejectedValue(new ApiError(403, 'DENIED', 'Denied'));
    await m.recover();
    expect(m.context()).toBeNull();
    expect(m.pending()).not.toBeNull();
    expect([...rows.values()].join('')).not.toContain('SYNTHETIC family');
    expect(api.decide).toHaveBeenCalledTimes(1);
  });
});

describe('Final-QA F-3: a human-paced relief approval', () => {
  // The server renews the evaluation binding about once a minute; only the binding, its window and the read times change.
  const renewed = (c: DecisionDetailR2, n: number) => {
    const r = clone(c);
    r.evaluation!.binding = 'SYNTHETIC binding ' + n;
    r.evaluation!.evaluated_at = '2026-10-18T10:0' + n + ':00Z';
    r.evaluation!.valid_until = '2026-10-18T10:0' + (n + 1) + ':00Z';
    r.identity.checked_at = r.evaluation!.evaluated_at;
    r.server_time = r.evaluation!.evaluated_at;
    return r;
  };
  const bindingChanged = async (b: Decide) =>
    new ApiError(409, 'DECISION_BINDING_CHANGED', 'Obtain and use a current eligible evaluation binding', {
      rejection: {
        namespace: b.contract,
        kind: b.decision,
        target: { intake_id: id(2) },
        actor_user_id: actor.user_id,
        acting_person_id: actor.person_id,
        client_uuid: b.client_uuid,
        attempt_id: b.attempt_id,
        request_hash: await assessmentBodyHash(b),
        invocation: 'rejected_no_commit',
        original_uuid: 'not_resolved_by_this_proof',
        first_dispatch_only: true,
      },
    });
  it('reads the basis again just before sending and approves with the renewed binding', async () => {
    const c = context(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    api.decision.mockResolvedValue(renewed(c, 2));
    api.decide.mockImplementation(async (_, b) => outcome(c, b));
    expect(await m.decide('approve', fields(c))).toBe(true);
    expect(api.decision).toHaveBeenCalledTimes(2);
    expect(api.decide).toHaveBeenCalledTimes(1);
    const sent = api.decide.mock.calls[0][1];
    expect(sent.decision === 'approve' && sent.evaluation_binding).toBe('SYNTHETIC binding 2');
    expect(m.error()).toBe('');
    expect(m.conflict()).toBe(false);
    expect(m.pending()).toBeNull();
    expect(m.context()?.manual_decision?.kind).toBe('approve');
  });
  /** A family that got its pack today, as the server tells it: an ordinary pack isn't open, a make-up pack is. */
  const gotOne = () => {
    const c = context();
    c.make_up_evaluation = { ...clone(c.evaluation!), binding: 'SYNTHETIC make-up binding' };
    c.evaluation = { ...clone(c.evaluation!), status: 'ineligible', binding: null };
    c.capabilities.approve.allowed = false;
    return c;
  };
  const makeUp = (c: DecisionDetailR2): ApproveFields => ({
    ...fields(c),
    evaluation_binding: 'SYNTHETIC make-up binding',
    make_up: { reason_code: 'other', note: 'SYNTHETIC: the pack got wet' },
  });
  it('sends a make-up pack for a family that got its pack, and it waits for the second person (practice run, 26 Dec 2026)', async () => {
    const c = gotOne(),
      { m, api } = fixture(c);
    api.decide.mockImplementation(async (_, b) => outcome(c, b));
    await m.initialize(actor.person_id, c.intake.id);
    // The server renews this result as well, about once a minute: the newest one goes along.
    const later = clone(c);
    later.make_up_evaluation = {
      ...later.make_up_evaluation!,
      binding: 'SYNTHETIC make-up binding 2',
      evaluated_at: '2026-10-18T10:02:00Z',
    };
    api.decision.mockResolvedValue(later);
    expect(await m.decide('approve', makeUp(c))).toBe(true);
    const sent = api.decide.mock.calls[0][1];
    expect(sent.decision === 'approve' && [sent.evaluation_binding, sent.make_up]).toEqual([
      'SYNTHETIC make-up binding 2',
      { reason_code: 'other', note: 'SYNTHETIC: the pack got wet' },
    ]);
    expect(m.context()?.intake.stage).toBe('make_up_pending');
    expect(m.context()?.manual_decision?.make_up?.approval).toBeNull();
    expect(m.error()).toBe('');
    expect(m.pending()).toBeNull();
  });
  it('an ordinary pack for that family is not sent, and the page says so instead of doing nothing', async () => {
    const c = gotOne(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    expect(await m.decide('approve', { ...makeUp(c), make_up: null })).toBe(false);
    expect(api.decide).not.toHaveBeenCalled();
    expect(m.error()).toContain('Nothing was sent');
  });
  it('sends no make-up pack that closed meanwhile, and names what changed', async () => {
    const c = gotOne(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    const closed = clone(c);
    closed.make_up_evaluation = { ...closed.make_up_evaluation!, status: 'ineligible', binding: null };
    api.decision.mockResolvedValue(closed);
    expect(await m.decide('approve', makeUp(c))).toBe(false);
    expect(api.decide).not.toHaveBeenCalled();
    expect(decisionBasisChanges(c, closed)).toEqual(['the eligibility result']);
  });
  it('retries once, with a new command, when the binding renews while the approval is in flight', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    api.decision.mockResolvedValueOnce(renewed(c, 2)).mockResolvedValueOnce(renewed(c, 3));
    api.decide
      .mockImplementationOnce(async (_, b) => {
        throw await bindingChanged(b);
      })
      .mockImplementationOnce(async (_, b) => outcome(c, b));
    expect(await m.decide('approve', fields(c))).toBe(true);
    expect(api.decide).toHaveBeenCalledTimes(2);
    const [first, second] = api.decide.mock.calls.map((call) => call[1]);
    expect(first.client_uuid).not.toBe(second.client_uuid);
    expect(second.decision === 'approve' && second.evaluation_binding).toBe('SYNTHETIC binding 3');
    expect(m.error()).toBe('');
    expect(m.conflict()).toBe(false);
    expect(m.pending()).toBeNull();
    expect(rows.size).toBe(0);
  });
  it('does not retry without end: a second renewal in flight is shown as changed evidence and nothing stays pending', async () => {
    const c = context(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    api.decision.mockResolvedValue(renewed(c, 2));
    api.decide.mockImplementation(async (_, b) => {
      throw await bindingChanged(b);
    });
    expect(await m.decide('approve', fields(c))).toBe(false);
    expect(api.decide).toHaveBeenCalledTimes(2);
    expect(m.conflict()).toBe(true);
    expect(m.pending()).toBeNull();
    expect(m.error()).toContain('nothing was recorded');
    // Edge matrix I32 (24 Dec 2026): the line names the card's real button, and no button that is not there.
    expect(m.error()).toContain('Press Load the latest details');
    expect(m.error()).not.toContain('Compare current decision evidence');
  });
  it('sends nothing when what the reviewer saw changed, and names it', async () => {
    const c = context(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    const changed = renewed(c, 2);
    changed.intake.version = 5;
    changed.evaluation!.intake_version = 5;
    api.decision.mockResolvedValue(changed);
    expect(await m.decide('approve', fields(c))).toBe(false);
    expect(api.decide).not.toHaveBeenCalled();
    expect(m.context()?.intake.version).toBe(5);
    expect(m.pending()).toBeNull();
    expect(decisionBasisChanges(c, changed)).toEqual(['the request', 'the eligibility result']);
  });
  it('treats a renewed binding, validity window or read time as no change', () => {
    const c = context();
    expect(decisionBasisChanges(c, renewed(c, 4))).toEqual([]);
    const lost = renewed(c, 4);
    lost.evaluation!.binding = null;
    expect(decisionBasisChanges(c, lost)).toEqual(['the eligibility result']);
  });
});
describe('QA follow-up: a decision recorded elsewhere', () => {
  it('sends nothing and says so when another session decided the request', async () => {
    const c = context(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake.id);
    const other = outcome(c, {
      ...fields(c),
      contract: 'S07-RELIEF-DECISION-1',
      client_uuid: id(70),
      attempt_id: id(71),
    } as Decide).current;
    api.decision.mockResolvedValue(other);
    expect(await m.decide('approve', fields(c))).toBe(false);
    expect(api.decide).not.toHaveBeenCalled();
    expect(m.context()?.manual_decision?.id).toBe(other.manual_decision!.id);
    expect(m.error()).toBe(
      'This request was decided elsewhere while you were reviewing; nothing you entered was sent. The recorded decision is shown below.',
    );
    expect(m.pending()).toBeNull();
  });
});
