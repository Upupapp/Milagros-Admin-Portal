import { ApiError } from './api-client';
import { assessmentBodyHash } from './relief-intake-assessment';
import { ReliefRuleModel } from './relief-rule-model';
import { ReliefOperationModel } from './relief-operation-model';
import { ReliefOperationsApi } from './relief-operations-api';
import { projectRules } from './relief-operation-projections';
import { ruleDraftToForm, ruleFormToDraft } from './relief-rule-form';
import { blankRuleDraft, completeRuleMaterial } from './relief-rule-editor';
import { ruleEditorFixture } from '../pages/relief-rule-preview';
import type * as T from './relief-operations-types';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  stamp = '2026-10-18T10:00:00Z',
  hash = 'a'.repeat(64),
  clone = <V>(v: V): V => structuredClone(v);
const actor = { user_id: id(1), person_id: 'sa' },
  assignment = { id: id(2), version: 1, scope: { kind: 'tulong_overall' as const } };
function storage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
}
function rules(): T.RuleContext {
  const f = ruleEditorFixture('ready'),
    draft = clone(f.record!.draft!);
  draft.cycle = id(3);
  draft.item = id(4);
  const material = completeRuleMaterial(f.record!.draft!, f)! as T.RuleMaterial;
  material.eligibility.window_version = 0;
  material.cycle_id = id(3);
  material.items[0].item_id = id(4);
  return {
    contract: 'S07-PROGRAM-RULES-2',
    actor: clone(actor),
    program: { key: 'generated-program', label: 'SYNTHETIC program', label_source: 'current_lookup' },
    applicable_assignment: clone(assignment),
    head: {
      id: id(5),
      version: 1,
      program_key: 'generated-program',
      publication_sequence: 1,
      active: { id: id(7), revision: 1, material: clone(material), material_hash: hash, published_at: stamp, actor: clone(actor) },
      draft: {
        id: id(6),
        version: 1,
        form: ruleDraftToForm(draft),
        form_hash: hash,
        preview: { material: clone(material), material_hash: hash, issues: [], not_applicable_fields: [] },
        updated_at: stamp,
      },
      last_revocation: null,
    },
    options: {
      eligibility: [
        {
          key: 'generated-source',
          label: 'SYNTHETIC source',
          program_key: 'generated-program',
          service_version: 2,
          window_version: 0,
          source_hash: hash,
        },
      ],
      cycles: [
        {
          id: id(3),
          version: 1,
          label: 'SYNTHETIC cycle',
          office: { id: id(10), label: 'SYNTHETIC office' },
          opens_at: stamp,
          closes_at: '2027-01-01T00:00:00Z',
          active: true,
        },
      ],
      items: [
        {
          id: id(4),
          version: 1,
          label: 'SYNTHETIC rice',
          office: { id: id(10), label: 'SYNTHETIC office' },
          unit: { unit_code: 'kg', precision: 3, item_version: 1 },
          active: true,
        },
      ],
      complete: true,
    },
    capabilities: {
      save_draft: { allowed: true, reasons: [] },
      publish: { allowed: true, reasons: [] },
      revoke: { allowed: true, reasons: [] },
    },
    history: [],
    history_complete: true,
    server_time: stamp,
  };
}
function operation(): T.OperationContext {
  const r = rules();
  return {
    contract: 'S07-RELIEF-ASSESSMENT-2',
    actor: clone(actor),
    intake: {
      id: id(20),
      version: 4,
      stage: 'under_review',
      need: 'SYNTHETIC unchanged resident need',
      original_program: null,
      family_label: 'SYNTHETIC family',
    },
    operation: { id: null, version: 0 },
    applicable_assignment: clone(assignment),
    programs: [{ program: r.program, publication: r.head!.active!, cycle: r.options.cycles[0], items: r.options.items }],
    identity: {
      status: 'current',
      fingerprint: 'SYNTHETIC-identity',
      source_label: 'SYNTHETIC current identity source',
      checked_at: stamp,
      reasons: [],
    },
    coverage: {
      status: 'unknown',
      complete_family_and_centre: false,
      generation: null,
      checked_at: null,
      reasons: [{ code: 'UNKNOWN', detail: 'No reviewed coverage supplied' }],
      entries: [],
    },
    mapping: null,
    evaluation: null,
    capabilities: { map: { allowed: true, reasons: [] }, evaluate: { allowed: true, reasons: [] } },
    manual_decision: null,
    stock_effect: 'none',
    server_time: stamp,
  };
}
function saved(c: T.RuleContext, b: T.SaveRuleDraft): T.RuleOutcome {
  const current = clone(c),
    h = current.head ?? {
      id: id(5),
      version: 0,
      program_key: c.program.key,
      publication_sequence: 0,
      active: null,
      draft: null,
      last_revocation: null,
    };
  current.head = h;
  const old = h.draft;
  h.version++;
  h.draft = {
    id: old?.id ?? id(6),
    version: (old?.version ?? 0) + 1,
    form: clone(b.draft_form),
    form_hash: hash,
    preview: { material: null, material_hash: null, issues: [], not_applicable_fields: [] },
    updated_at: stamp,
  };
  return {
    original: {
      namespace: b.contract,
      client_uuid: b.client_uuid,
      attempt_id: b.attempt_id,
      kind: 'save_draft',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      program_key: c.program.key,
      record_id: h.id,
      before_version: b.expected_record_version,
      record_version: h.version,
      draft_id: h.draft.id,
      draft_version: h.draft.version,
      publication_id: null,
      publication_revision: null,
      material_hash: null,
      recorded_at: stamp,
    },
    current,
  };
}
function mapped(c: T.OperationContext, b: T.MapAssessment): T.MappingOutcome {
  const current = clone(c),
    p = current.programs[0];
  current.operation = { id: id(21), version: b.expected_operation_version + 1 };
  current.mapping = {
    version: (c.mapping?.version ?? 0) + 1,
    program: p.program,
    publication: { id: p.publication.id, revision: p.publication.revision, material_hash: p.publication.material_hash },
    eligibility: rules().options.eligibility[0],
    cycle: p.cycle,
    line: { item: p.items[0], quantity: b.line.quantity },
    identity_fingerprint: b.expected_identity_fingerprint,
    coverage_generation: b.expected_coverage_generation,
    recorded_at: stamp,
    actor: clone(actor),
    assignment_id: assignment.id,
    assignment_version: assignment.version,
  };
  return {
    original: {
      namespace: b.contract,
      client_uuid: b.client_uuid,
      attempt_id: b.attempt_id,
      kind: 'map',
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      intake_id: c.intake.id,
      intake_version: c.intake.version,
      operation_id: id(21),
      before_version: b.expected_operation_version,
      operation_version: current.operation.version,
      mapping_version: current.mapping.version,
      publication_id: p.publication.id,
      publication_revision: p.publication.revision,
      assignment_id: assignment.id,
      assignment_version: assignment.version,
      recorded_at: stamp,
    },
    current,
  };
}
function ruleApi(c = rules()) {
  return {
    programs: vi.fn<ReliefOperationsApi['programs']>(),
    rules: vi.fn<ReliefOperationsApi['rules']>(async () => clone(c)),
    saveRule: vi.fn<ReliefOperationsApi['saveRule']>(),
    publishRule: vi.fn<ReliefOperationsApi['publishRule']>(),
    revokeRule: vi.fn<ReliefOperationsApi['revokeRule']>(),
    ruleOriginal: vi.fn<ReliefOperationsApi['ruleOriginal']>(),
  };
}
function operationApi(c = operation()) {
  return {
    operation: vi.fn<ReliefOperationsApi['operation']>(async () => clone(c)),
    map: vi.fn<ReliefOperationsApi['map']>(),
    evaluate: vi.fn<ReliefOperationsApi['evaluate']>(),
    mappingOriginal: vi.fn<ReliefOperationsApi['mappingOriginal']>(),
  };
}
const selection = {
  program_key: 'generated-program',
  rule_revision: 1,
  cycle_id: id(3),
  item_id: id(4),
  unit: { unit_code: 'kg', precision: 3, item_version: 1 },
  quantity: '1.000',
};
describe('normal relief rule and mapping command boundaries', () => {
  it('R2 (25 Dec 2026): the published allowance still names its item after an edit of the item', () => {
    const c = rules();
    c.options.items[0]!.unit.item_version = 2;
    expect(projectRules(c, 'Sample staff').record?.active?.item_label).toBe('SYNTHETIC rice');
  });
  it('round-trips unfinished Unicode draft tokens exactly and keeps active publication unchanged on save', async () => {
    const c = rules(),
      api = ruleApi(c),
      s = storage(),
      m = new ReliefRuleModel(api, s, 'synthetic-api');
    api.saveRule.mockImplementation(async (_, b) => saved(c, b));
    await m.initialize('sa', c.program.key);
    const form = clone(c.head!.draft!.form);
    Object.assign(form, {
      quantity_raw: ' 1. ',
      reservation_seconds_raw: '0e',
      citizen_quantities_raw: '1.0,\n 2.',
      source_note_raw: '  á\n  ',
    });
    expect(ruleDraftToForm(ruleFormToDraft(form))).toEqual(form);
    expect(await m.save(form, 1, 1)).toBe(true);
    expect(api.saveRule.mock.calls[0][1]).toMatchObject({
      expected_record_version: 1,
      expected_draft_version: 1,
      expected_active_revision: 1,
      draft_form: form,
    });
    expect(m.context()!.head!.draft!.form).toEqual(form);
    expect(m.context()!.head!.active).toEqual(c.head!.active);
    expect(m.pending()).toBeNull();
    expect(s.values.size).toBe(0);
  });
  it('creates the first incomplete draft with zero expectations and no active publication', async () => {
    const c = rules();
    c.head = null;
    const api = ruleApi(c),
      m = new ReliefRuleModel(api, storage(), 'synthetic-api');
    api.saveRule.mockImplementation(async (_, b) => saved(c, b));
    await m.initialize('sa', c.program.key);
    const raw = ruleDraftToForm(blankRuleDraft());
    expect(await m.save(raw, 0, 0)).toBe(true);
    expect(api.saveRule.mock.calls[0][1]).toMatchObject({
      expected_record_version: 0,
      expected_draft_version: 0,
      expected_active_revision: null,
    });
    expect(m.context()!.head!.version).toBe(1);
    expect(m.context()!.head!.draft!.version).toBe(1);
    expect(m.context()!.head!.active).toBeNull();
  });
  it('refuses a save response that silently switches active publication and never redispatches it', async () => {
    const c = rules(),
      api = ruleApi(c),
      m = new ReliefRuleModel(api, storage(), 'synthetic-api');
    api.saveRule.mockImplementation(async (_, b) => {
      const r = saved(c, b);
      r.current.head!.active!.id = id(99);
      return r;
    });
    await m.initialize('sa', c.program.key);
    expect(await m.save(c.head!.draft!.form, 1, 1)).toBe(false);
    expect(m.pending()?.kind).toBe('save_draft');
    expect(await m.save(c.head!.draft!.form, 1, 1)).toBe(false);
    expect(api.saveRule).toHaveBeenCalledTimes(1);
    expect(m.original()).toBeNull();
  });
  it('publishes a reviewed draft over an active rule, then revokes only the active publication without deleting the draft', async () => {
    const c = rules(),
      d = c.head!.draft!;
    d.form.quantity_raw = '0.500';
    d.preview.material!.items[0].quantity_rule.amount = '0.500';
    d.preview.material_hash = 'b'.repeat(64);
    const api = ruleApi(c),
      m = new ReliefRuleModel(api, storage(), 'synthetic-api');
    api.publishRule.mockImplementation(async (_, b) => {
      const current = clone(c),
        h = current.head!;
      h.version++;
      h.publication_sequence++;
      h.active = {
        id: id(11),
        revision: 2,
        material: clone(d.preview.material!),
        material_hash: b.reviewed_material_hash,
        published_at: stamp,
        actor: clone(actor),
      };
      return {
        original: {
          namespace: b.contract,
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          kind: 'publish',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          program_key: c.program.key,
          record_id: h.id,
          before_version: 1,
          record_version: 2,
          draft_id: d.id,
          draft_version: 1,
          publication_id: id(11),
          publication_revision: 2,
          material_hash: b.reviewed_material_hash,
          recorded_at: stamp,
        },
        current,
      };
    });
    api.revokeRule.mockImplementation(async (_, b) => {
      const current = clone(m.context()!),
        h = current.head!,
        active = h.active!;
      h.version++;
      h.active = null;
      h.last_revocation = { publication_id: active.id, revision: active.revision, reason: b.reason, recorded_at: stamp };
      return {
        original: {
          namespace: b.contract,
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          kind: 'revoke',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          program_key: c.program.key,
          record_id: h.id,
          before_version: 2,
          record_version: 3,
          draft_id: null,
          draft_version: null,
          publication_id: active.id,
          publication_revision: active.revision,
          material_hash: null,
          recorded_at: stamp,
        },
        current,
      };
    });
    await m.initialize('sa', c.program.key);
    expect(await m.publish(1, 1, 'b'.repeat(64))).toBe(true);
    expect(api.publishRule.mock.calls[0][1]).toMatchObject({ expected_active_revision: 1, reviewed_form_hash: hash });
    expect(m.context()!.head!.active!.revision).toBe(2);
    expect(await m.revoke('SYNTHETIC revised program', 2)).toBe(true);
    expect(m.context()!.head!.active).toBeNull();
    expect(m.context()!.head!.draft).toEqual(d);
    expect(c.head!.active!.revision).toBe(1);
  });
  it.each([false, true])('clears uncertainty only for a fully matched first rejection proof (matched=%s)', async (matched) => {
    const c = rules(),
      api = ruleApi(c),
      m = new ReliefRuleModel(api, storage(), 'synthetic-api');
    api.saveRule.mockImplementation(async (_, b) => {
      throw new ApiError(409, 'VERSION_CONFLICT', 'Changed', {
        rejection: {
          namespace: b.contract,
          kind: 'save_draft',
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          target: { program_key: matched ? c.program.key : 'another-program' },
          request_hash: await assessmentBodyHash(b),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    await m.initialize('sa', c.program.key);
    expect(await m.save(c.head!.draft!.form, 1, 1)).toBe(false);
    expect(!!m.pending()).toBe(!matched);
    expect(m.conflict()).toBe(matched);
    expect(api.saveRule).toHaveBeenCalledTimes(1);
  });
  it('matrix S S7.11 (25 Dec 2026): moves a program in one step on a server that has it, and only there', async () => {
    const older = rules(),
      oldApi = ruleApi(older),
      plain = new ReliefRuleModel(oldApi, storage(), 'synthetic-api');
    await plain.initialize('sa', older.program.key);
    // An older server leaves draft_pending out: the move is not offered, and nothing is sent.
    expect(plain.canMoveInOneStep()).toBe(false);
    expect(await plain.move(id(12))).toBe(false);
    const c = { ...rules(), draft_pending: null },
      api = { ...ruleApi(c), moveRule: vi.fn<ReliefOperationsApi['moveRule']>() },
      s = storage(),
      m = new ReliefRuleModel(api, s, 'synthetic-api');
    api.moveRule.mockImplementation(async (_, b) => {
      const current = clone(c),
        h = current.head!;
      // Saved and published together: two record versions on, the draft and the published allowance in the new operation.
      h.version += 2;
      h.publication_sequence++;
      h.draft = { ...h.draft!, version: 2, form: { ...h.draft!.form, cycle_id: b.cycle_id } };
      h.active = { ...h.active!, id: id(13), revision: 2, material: { ...h.active!.material, cycle_id: b.cycle_id } };
      return {
        original: {
          namespace: b.contract,
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          kind: 'publish',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          program_key: c.program.key,
          record_id: h.id,
          before_version: 1,
          record_version: 3,
          draft_id: h.draft.id,
          draft_version: 2,
          publication_id: id(13),
          publication_revision: 2,
          material_hash: hash,
          recorded_at: stamp,
        },
        current,
      };
    });
    await m.initialize('sa', c.program.key);
    expect(m.canMoveInOneStep()).toBe(true);
    expect(await m.move(id(12))).toBe(true);
    expect(api.moveRule.mock.calls[0][1]).toMatchObject({
      contract: 'S07-PROGRAM-RULES-2',
      expected_record_version: 1,
      expected_draft_version: 1,
      expected_active_revision: 1,
      cycle_id: id(12),
    });
    expect(api.saveRule).not.toHaveBeenCalled();
    expect(api.publishRule).not.toHaveBeenCalled();
    expect(m.context()!.head!.active!.material.cycle_id).toBe(id(12));
    expect(m.pending()).toBeNull();
    expect([...s.values.keys()]).toEqual([]);
  });

  it('matrix S S7.11: a refused move with the server’s proof clears its marker and says the change waiting, in plain words', async () => {
    const c = { ...rules(), draft_pending: null },
      api = { ...ruleApi(c), moveRule: vi.fn<ReliefOperationsApi['moveRule']>() },
      s = storage(),
      m = new ReliefRuleModel(api, s, 'synthetic-api');
    await m.initialize('sa', c.program.key);
    api.moveRule.mockImplementation(async (_, b) => {
      throw new ApiError(409, 'RELIEF_ALLOWANCE_DRAFT_PENDING', 'x', {
        rejection: {
          namespace: b.contract,
          kind: 'move',
          actor_user_id: actor.user_id,
          acting_person_id: actor.person_id,
          target: { program_key: c.program.key },
          client_uuid: b.client_uuid,
          attempt_id: b.attempt_id,
          request_hash: await assessmentBodyHash(b),
          invocation: 'rejected_no_commit',
          original_uuid: 'not_resolved_by_this_proof',
          first_dispatch_only: true,
        },
      });
    });
    expect(await m.move(id(12))).toBe(false);
    expect(m.pending()).toBeNull();
    expect([...s.values.keys()]).toEqual([]);
    expect(m.error()).toContain('A change to what families get is saved but not published.');
  });

  it('restores an uncertain rule marker after reload and accepts an older original separately from a newer current draft', async () => {
    const c = rules(),
      api = ruleApi(c),
      s = storage(),
      m = new ReliefRuleModel(api, s, 'synthetic-api');
    let committed: T.RuleOutcome | undefined;
    api.saveRule.mockImplementation(async (_, b) => {
      committed = saved(c, b);
      throw new ApiError(502, 'UNCONFIRMED', 'Not confirmed');
    });
    await m.initialize('sa', c.program.key);
    await m.save(c.head!.draft!.form, 1, 1);
    expect([...s.values.values()].join('')).not.toContain('draft_form');
    const later = clone(committed!);
    later.current.head!.version++;
    later.current.head!.draft!.version++;
    later.current.head!.draft!.form.source_note_raw = 'SYNTHETIC later draft';
    api.rules.mockResolvedValue(later.current);
    api.ruleOriginal.mockResolvedValue(later);
    const reloaded = new ReliefRuleModel(api, s, 'synthetic-api');
    await reloaded.initialize('sa', c.program.key);
    await reloaded.recover();
    expect(reloaded.original()!.record_version).toBe(2);
    expect(reloaded.context()!.head!.version).toBe(3);
    expect(reloaded.pending()).toBeNull();
    expect(api.saveRule).toHaveBeenCalledTimes(1);
  });
  it('blocks dispatch when recovery storage cannot be written', async () => {
    const c = rules(),
      api = ruleApi(c),
      s = storage();
    s.setItem = () => {
      throw Error('SYNTHETIC storage denied');
    };
    const m = new ReliefRuleModel(api, s, 'synthetic-api');
    await m.initialize('sa', c.program.key);
    expect(await m.save(c.head!.draft!.form, 1, 1)).toBe(false);
    expect(api.saveRule).not.toHaveBeenCalled();
    expect(m.storageError()).toBe(true);
  });
  it('maps one item under a separate operation version without changing the resident need, choice or stage', async () => {
    const c = operation(),
      api = operationApi(c),
      m = new ReliefOperationModel(api, storage(), 'synthetic-api');
    api.map.mockImplementation(async (_, b) => mapped(c, b));
    await m.initialize('sa', c.intake.id);
    expect(await m.map(selection, 4)).toBe(true);
    expect(m.context()!.intake).toEqual(c.intake);
    expect(m.context()!.operation.version).toBe(1);
    expect(m.context()!.manual_decision).toBeNull();
    expect(m.context()!.stock_effect).toBe('none');
    expect(api.map.mock.calls[0][1]).toMatchObject({
      expected_operation_version: 0,
      expected_publication_id: id(7),
      expected_coverage_generation: null,
      line: { quantity: '1.000' },
    });
  });
  it("maps to an earlier relief operation still open, with that operation's own rule (Ella, 20 Dec 2026)", async () => {
    const c = operation(),
      p = c.programs[0],
      earlierCycle = { ...p.cycle, id: id(30), label: 'SYNTHETIC earlier operation' },
      earlierRule = { ...p.publication, id: id(70), revision: 9, material_hash: 'b'.repeat(64) };
    p.operations = [
      { publication: p.publication, cycle: p.cycle, items: p.items, latest: true, family_last_pack: null },
      { publication: earlierRule, cycle: earlierCycle, items: p.items, latest: false, family_last_pack: null },
    ];
    const api = operationApi(c),
      m = new ReliefOperationModel(api, storage(), 'synthetic-api');
    api.map.mockImplementation(async (_, b) => {
      const out = mapped(c, b);
      out.current.mapping = {
        ...out.current.mapping!,
        cycle: earlierCycle,
        publication: { id: earlierRule.id, revision: 9, material_hash: earlierRule.material_hash },
      };
      out.original = { ...out.original, publication_id: earlierRule.id, publication_revision: 9 };
      return out;
    });
    await m.initialize('sa', c.intake.id);
    // The newest rule's revision with the earlier operation is a mismatch: nothing is sent.
    expect(await m.map({ ...selection, cycle_id: id(30) }, 4)).toBe(false);
    expect(api.map).not.toHaveBeenCalled();
    m.conflict.set(false);
    m.error.set('');
    expect(await m.map({ ...selection, cycle_id: id(30), rule_revision: 9 }, 4)).toBe(true);
    expect(api.map.mock.calls[0][1]).toMatchObject({
      expected_publication_id: id(70),
      expected_rule_revision: 9,
      expected_material_hash: 'b'.repeat(64),
      cycle_id: id(30),
    });
    expect(m.context()!.mapping!.cycle.id).toBe(id(30));
  });
  /** 30 Dec 2026: one that never reached the server stayed unconfirmed for good. */
  it('lets go of a choice, and of an allowance change, that the server doesn’t know once it is read again', async () => {
    const c = operation(),
      api = operationApi(c),
      s = storage(),
      m = new ReliefOperationModel(api, s, 'synthetic-api');
    api.map.mockRejectedValue(new ApiError(0, 'NETWORK', 'Network error'));
    api.mappingOriginal.mockRejectedValue(new ApiError(404, 'MAPPING_COMMAND_UNRESOLVED', 'Unknown'));
    await m.initialize('sa', c.intake.id);
    await m.map(selection, 4);
    api.operation.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await m.recover()).toBe(false);
    expect([!!m.pending(), s.values.size, m.locked()]).toEqual([true, 1, true]);
    expect(await m.recover()).toBe(false);
    expect([m.pending(), s.values.size, m.locked(), m.error()]).toEqual([null, 0, false, 'It was not saved. You can do it again.']);
    const r = rules(),
      ruled = ruleApi(r),
      t = storage(),
      n = new ReliefRuleModel(ruled, t, 'synthetic-api');
    ruled.saveRule.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    ruled.ruleOriginal.mockRejectedValue(new ApiError(404, 'RULE_COMMAND_UNRESOLVED', 'Unknown'));
    await n.initialize('sa', r.program.key);
    expect(await n.save(r.head!.draft!.form, 1, 1)).toBe(false);
    ruled.rules.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await n.recover()).toBe(false);
    expect([n.pending()?.kind, t.values.size, n.locked()]).toEqual(['save_draft', 1, true]);
    expect(await n.recover()).toBe(false);
    expect([n.pending(), t.values.size, n.locked(), n.error()]).toEqual([null, 0, false, 'It was not saved. You can do it again.']);
    ruled.saveRule.mockImplementation(async (_, b) => saved(r, b));
    expect(await n.save(r.head!.draft!.form, 1, 1)).toBe(true);
  });
  it('keeps a mapping pending without an answer and clears private context on recovery denial', async () => {
    const c = operation(),
      api = operationApi(c),
      s = storage(),
      m = new ReliefOperationModel(api, s, 'synthetic-api');
    api.map.mockRejectedValue(new ApiError(502, 'UNCONFIRMED', 'Not confirmed'));
    api.mappingOriginal.mockRejectedValue(new ApiError(0, 'NETWORK', 'Network error'));
    await m.initialize('sa', c.intake.id);
    await m.map(selection, 4);
    await m.recover();
    expect(m.pending()).not.toBeNull();
    expect(m.context()).not.toBeNull();
    api.mappingOriginal.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'Denied'));
    await m.recover();
    expect(m.context()).toBeNull();
    expect(m.pending()).not.toBeNull();
    expect([...s.values.values()].join('')).not.toContain('quantity');
    expect(api.map).toHaveBeenCalledTimes(1);
  });
  it('rejects an outcome for another actor and retains the original marker', async () => {
    const c = operation(),
      api = operationApi(c),
      m = new ReliefOperationModel(api, storage(), 'synthetic-api');
    api.map.mockImplementation(async (_, b) => {
      const r = mapped(c, b);
      r.original.actor_user_id = id(99);
      return r;
    });
    await m.initialize('sa', c.intake.id);
    expect(await m.map(selection, 4)).toBe(false);
    expect(m.original()).toBeNull();
    expect(m.pending()).not.toBeNull();
    expect(m.context()!.operation.version).toBe(0);
  });
  it('rejects eligible or stale evaluation over unknown coverage instead of granting a local approval', async () => {
    const c = operation(),
      api = operationApi(c),
      m = new ReliefOperationModel(api, storage(), 'synthetic-api');
    api.map.mockImplementation(async (_, b) => mapped(c, b));
    await m.initialize('sa', c.intake.id);
    await m.map(selection, 4);
    api.evaluate.mockResolvedValue({
      status: 'eligible',
      intake_id: c.intake.id,
      intake_version: 4,
      operation_version: 1,
      mapping_version: 1,
      publication_id: id(7),
      publication_revision: 1,
      material_hash: hash,
      identity_fingerprint: c.identity.fingerprint,
      coverage_generation: null,
      binding: 'SYNTHETIC-binding',
      reasons: [],
      evaluated_at: stamp,
      valid_until: null,
      manual_approval_recorded: false,
      stock_effect: 'none',
    });
    await m.evaluate();
    expect(m.conflict()).toBe(true);
    expect(m.context()!.evaluation).toBeNull();
    expect(m.context()!.manual_decision).toBeNull();
    expect(api.map).toHaveBeenCalledTimes(1);
  });
});
