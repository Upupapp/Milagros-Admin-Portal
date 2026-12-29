import { ReliefCoverageModel } from './relief-coverage-model';
import { ReliefCoverageApi } from './relief-coverage-api';
import { ApiError } from './api-client';
import type { CoverageContextR3, CoverageOutcomeR3 } from './relief-coverage-read-types';
import type { AddCoverageEntryR2 } from './relief-coverage-extension';
import type { CoverageSource } from './relief-coverage-types';
import { mappingPendingKey, reliefBPendingKey } from './relief-b-pending';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  time = '2026-10-18T10:00:00Z',
  actor = { user_id: id(1), person_id: 'reviewer' },
  clone = <V>(v: V): V => structuredClone(v);
const source = (n = 7): CoverageSource => ({
  source_id: id(n),
  source_version: 1,
  label: 'SYNTHETIC register',
  kind: 'reviewed_family_register',
  centre: null,
  interval: { starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z' },
  reference: 'SYNTHETIC register reference',
  status: 'unreviewed',
  provenance_label: 'SYNTHETIC provenance',
  updated_at: time,
});
function context(): CoverageContextR3 {
  return {
    contract: 'S07-RELIEF-COVERAGE-1',
    actor: clone(actor),
    intake_id: id(2),
    intake_stage: 'under_review',
    intake_version: 4,
    operation_version: 1,
    applicable_assignment: { id: id(3), version: 1, scope: { kind: 'tulong_overall' } },
    scope: {
      id: id(4),
      version: 1,
      target: { kind: 'canonical_family', id: id(5), label: 'SYNTHETIC family', identity_fingerprint: 'SYNTHETIC identity' },
      program: { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' },
      cycle: { id: id(6), version: 1, label: 'SYNTHETIC cycle', starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z' },
      item: { id: id(8), version: 1, label: 'SYNTHETIC rice', unit: { unit_code: 'kg', precision: 3, item_version: 1 } },
    },
    generation: 'SYNTHETIC-gen-1',
    source_inventory_hash: 'opaque inventory',
    source_count: 1,
    entry_count: 0,
    status: 'needs_verification',
    gaps: [],
    gaps_complete: true,
    sources: { items: [source()], next_cursor: null, complete_page: true, server_time: time },
    entries: { items: [], next_cursor: null, complete_page: true, server_time: time },
    review: null,
    capabilities: {
      add_entry: { allowed: true, reasons: [] },
      correct_entry: { allowed: true, reasons: [] },
      review: { allowed: true, reasons: [] },
    },
    server_time: time,
  };
}
function fixture(c = context()) {
  const rows = new Map<string, string>(),
    storage = {
      getItem: (k: string) => rows.get(k) ?? null,
      setItem: (k: string, v: string) => {
        rows.set(k, v);
      },
      removeItem: (k: string) => {
        rows.delete(k);
      },
    },
    api = {
      context: vi.fn<ReliefCoverageApi['context']>(async () => clone(c)),
      sources: vi.fn<ReliefCoverageApi['sources']>(),
      entries: vi.fn<ReliefCoverageApi['entries']>(),
      add: vi.fn<ReliefCoverageApi['add']>(),
      correct: vi.fn<ReliefCoverageApi['correct']>(),
      review: vi.fn<ReliefCoverageApi['review']>(),
      original: vi.fn<ReliefCoverageApi['original']>(),
    };
  return { rows, storage, api, m: new ReliefCoverageModel(api, storage, 'synthetic') };
}
function fields(c = context()): Omit<AddCoverageEntryR2, 'contract' | 'client_uuid' | 'attempt_id'> {
  return {
    expected_intake_version: c.intake_version,
    expected_operation_version: c.operation_version,
    scope_id: c.scope.id,
    expected_scope_version: c.scope.version,
    expected_identity_fingerprint: c.scope.target.identity_fingerprint,
    expected_generation: c.generation,
    fact: {
      source: { source_id: id(7), source_version: 1 },
      external_record_key: 'SYNTHETIC-paper-1',
      assistance_key: null,
      reference: 'SYNTHETIC reference',
      quantity: '2.000',
      unit: clone(c.scope.item.unit),
      stage: 'received',
      occurred_at: time,
      effective_at: time,
    },
  };
}
function outcome(c: CoverageContextR3, b: AddCoverageEntryR2): CoverageOutcomeR3 {
  const current = clone(c);
  current.operation_version++;
  current.generation = 'SYNTHETIC-gen-2';
  current.entry_count = 1;
  current.entries.items = [
    {
      id: id(9),
      version: 1,
      scope_id: c.scope.id,
      target: clone(c.scope.target),
      assistance_key: 'server-canonical-key',
      external_record_key: b.fact.external_record_key,
      provenance: { source: clone(b.fact.source), reference: b.fact.reference, effective_at: b.fact.effective_at },
      quantity: b.fact.quantity,
      unit: clone(b.fact.unit),
      stage: b.fact.stage,
      occurred_at: b.fact.occurred_at,
      state: 'current',
      supersedes_id: null,
      correction_reason: null,
      actor: clone(actor),
      recorded_at: time,
    },
  ];
  return {
    original: {
      namespace: b.contract,
      kind: 'add_entry',
      client_uuid: b.client_uuid,
      attempt_id: b.attempt_id,
      actor_user_id: actor.user_id,
      acting_person_id: actor.person_id,
      intake_id: c.intake_id,
      scope_id: c.scope.id,
      scope_version: 1,
      target_entry_id: null,
      before_generation: c.generation,
      generation: current.generation,
      entry_id: id(9),
      entry_version: 1,
      review_id: null,
      review_version: null,
      before_operation_version: 1,
      operation_version: 2,
      recorded_at: time,
    },
    current,
  };
}
describe('coverage evidence and command boundaries', () => {
  it('matrix G G2.9: past relief can be checked again while the family’s appeal waits', async () => {
    const c = { ...context(), intake_stage: 'appeal_under_review' as const },
      { m } = fixture(c);
    await m.initialize(actor.person_id, c.intake_id);
    expect(m.error()).toBe('');
    expect(m.context()?.intake_stage).toBe('appeal_under_review');
    const released = { ...context(), intake_stage: 'released' as const },
      other = fixture(released);
    await other.m.initialize(actor.person_id, released.intake_id);
    // A request past its decision still may not be checked again: the read is refused as unverified.
    expect(other.m.context()).toBeNull();
  });
  it('records an explicit dated fact and preserves the server canonical key without stock authority', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    api.add.mockImplementation(async (_, b) => outcome(c, b));
    await m.initialize(actor.person_id, c.intake_id);
    expect(await m.add(fields(c))).toBe(true);
    expect(m.entries()[0].assistance_key).toBe('server-canonical-key');
    expect(m.pending()).toBeNull();
    expect(rows.size).toBe(0);
    expect(api.add).toHaveBeenCalledTimes(1);
  });
  it('refuses invented keys, missing dates and out-of-source evidence before dispatch', async () => {
    const c = context(),
      { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake_id);
    for (const patch of [
      { assistance_key: 'invented' },
      { effective_at: '' },
      { effective_at: '2028-01-01T00:00:00Z' },
      { source: { source_id: id(99), source_version: 1 } },
    ]) {
      const f = fields(c);
      Object.assign(f.fact, patch);
      expect(await m.add(f)).toBe(false);
    }
    expect(api.add).not.toHaveBeenCalled();
  });
  it('R1: a center’s help that was none of this item is saved as 0, only for its own record and once the server takes it', async () => {
    const help: CoverageSource = {
        ...source(8),
        kind: 'authoritative_system',
        reference: id(10),
        provenance_label: 'S06 assistance recorded at 2026-10-18T10:00:00.000Z; reconcile its returned record reference',
      },
      with0 = (c: CoverageContextR3, record: string) => {
        const f = fields(c);
        return { ...f, fact: { ...f.fact, external_record_key: record, quantity: '0' } };
      },
      withHelp = (detail: string) => {
        const c = context();
        c.sources.items = [source(), help];
        c.source_count = 2;
        c.gaps = [
          {
            id: id(12),
            code: 'ASSISTANCE_RECONCILIATION_REQUIRED',
            detail,
            source_id: id(8),
            interval: null,
            resolution: 'review_source',
          },
        ];
        return c;
      };
    const older = withHelp('Record the evidenced quantity/unit');
    const before = fixture(older);
    await before.m.initialize(actor.person_id, older.intake_id);
    expect(await before.m.add(with0(older, id(10)))).toBe(false);
    expect(before.api.add).not.toHaveBeenCalled();

    const c = withHelp('Record the evidenced quantity/unit, 0 when it was none of this item'),
      { m, api } = fixture(c);
    api.add.mockImplementation(async (_i, b) => outcome(c, b));
    await m.initialize(actor.person_id, c.intake_id);
    expect(await m.add(with0(c, 'SYNTHETIC-paper-1'))).toBe(false);
    expect(api.add).not.toHaveBeenCalled();
    expect(await m.add(with0(c, id(10)))).toBe(true);
    expect(api.add.mock.calls[0][1].fact.quantity).toBe('0');
    // What was saved reads back as saved: a 0 is no broken record.
    expect(m.entries().map((e) => e.quantity)).toEqual(['0']);
  });
  it('does not dispatch a new fact against a read-only authoritative system source', async () => {
    const c = context();
    c.sources.items[0].kind = 'authoritative_system';
    const { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake_id);
    expect(await m.add(fields(c))).toBe(false);
    expect(api.add).not.toHaveBeenCalled();
    expect(m.pending()).toBeNull();
  });
  it('cannot assert no records over a concrete authoritative source reference even with no typed entries', async () => {
    const c = context();
    c.sources.items[0].kind = 'authoritative_system';
    c.sources.items[0].reference = id(99);
    const { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake_id);
    expect(
      await m.review({
        ...fields(c),
        expected_source_inventory_hash: c.source_inventory_hash,
        reviewed_sources: [{ source_id: id(7), source_version: 1 }],
        result: 'confirmed_no_records',
        reference: 'SYNTHETIC review',
      }),
    ).toBe(false);
    expect(api.review).not.toHaveBeenCalled();
  });
  it('requires every advertised source page before review and rejects a repeated cursor', async () => {
    const c = context();
    c.source_count = 2;
    c.sources.next_cursor = 'scope-generation-cursor';
    const { m, api } = fixture(c);
    await m.initialize(actor.person_id, c.intake_id);
    const review = {
      ...fields(c),
      expected_source_inventory_hash: c.source_inventory_hash,
      reviewed_sources: [{ source_id: id(7), source_version: 1 }],
      result: 'confirmed_no_records' as const,
      reference: 'SYNTHETIC reviewed',
    };
    expect(await m.review(review)).toBe(false);
    api.sources.mockResolvedValue({ items: [source(10)], next_cursor: 'scope-generation-cursor', complete_page: true, server_time: time });
    await m.nextSources();
    expect(api.sources).toHaveBeenCalledWith(c.intake_id, 'scope-generation-cursor', expect.any(AbortSignal));
    expect(m.conflict()).toBe(true);
    expect(m.sourcesComplete()).toBe(false);
    expect(api.review).not.toHaveBeenCalled();
  });
  it('loads the next scoped page and never treats identity gaps as an empty register', async () => {
    const c = context();
    c.source_count = 2;
    c.sources.next_cursor = 'scope-generation-cursor';
    c.gaps = [
      {
        id: 'identity',
        code: 'IDENTITY',
        detail: 'SYNTHETIC identity gap',
        source_id: null,
        interval: null,
        resolution: 'correct_identity',
      },
    ];
    const { m, api } = fixture(c);
    api.sources.mockResolvedValue({ items: [source(10)], next_cursor: null, complete_page: true, server_time: time });
    await m.initialize(actor.person_id, c.intake_id);
    await m.nextSources();
    expect(m.sourcesComplete()).toBe(true);
    const f = fields(c);
    expect(
      await m.review({
        ...f,
        expected_source_inventory_hash: c.source_inventory_hash,
        reviewed_sources: m.sources().map((s) => ({ source_id: s.source_id, source_version: s.source_version })),
        result: 'confirmed_no_records',
        reference: 'SYNTHETIC reviewed',
      }),
    ).toBe(false);
    expect(api.review).not.toHaveBeenCalled();
  });
  it('26 Dec 2026: reads further while another request’s save waits to be checked, not while its own does', async () => {
    const c = context();
    c.source_count = 2;
    c.sources.next_cursor = 'scope-generation-cursor';
    const { m, api } = fixture(c);
    api.sources.mockResolvedValue({ items: [source(10)], next_cursor: null, complete_page: true, server_time: time });
    await m.initialize(actor.person_id, c.intake_id);
    m.pending.set({ intake_id: c.intake_id } as never);
    await m.nextSources();
    expect(api.sources).not.toHaveBeenCalled();
    m.pending.set({ intake_id: id(99) } as never);
    await m.nextSources();
    expect(m.sources()).toHaveLength(2);
    expect(m.sourcesComplete()).toBe(true);
  });
  it('recovers an old original against a later read-only stage without replay', async () => {
    const c = context(),
      { m, api } = fixture(c);
    let saved: CoverageOutcomeR3;
    api.add.mockImplementation(async (_, b) => {
      saved = outcome(c, b);
      throw new ApiError(502, 'UNCONFIRMED', 'Unconfirmed');
    });
    await m.initialize(actor.person_id, c.intake_id);
    expect(await m.add(fields(c))).toBe(false);
    saved!.current.intake_stage = 'released';
    saved!.current.intake_version = 7;
    saved!.current.operation_version = 8;
    for (const cap of Object.values(saved!.current.capabilities)) cap.allowed = false;
    api.original.mockResolvedValue(saved!);
    await m.recover();
    expect(m.pending()).toBeNull();
    expect(m.context()?.intake_stage).toBe('released');
    expect(m.original()?.operation_version).toBe(2);
    expect(api.add).toHaveBeenCalledTimes(1);
  });
  /** Changed on 30 Dec 2026: one that never reached the server stayed unconfirmed for good, and locked every next request. */
  it('lets go of a save the server doesn’t know once the lists are read again; no answer or a failed read keeps it', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    api.add.mockRejectedValueOnce(new ApiError(502, 'UNCONFIRMED', 'Unconfirmed'));
    await m.initialize(actor.person_id, c.intake_id);
    await m.add(fields(c));
    api.original.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await m.recover()).toBe(false);
    expect([m.pending()?.kind, rows.size, m.locked()]).toEqual(['add_entry', 1, true]);
    api.original.mockRejectedValue(new ApiError(404, 'COVERAGE_COMMAND_UNRESOLVED', 'Unresolved'));
    api.context.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    expect(await m.recover()).toBe(false);
    expect([m.pending()?.kind, rows.size, m.locked()]).toEqual(['add_entry', 1, true]);
    expect(m.error()).not.toContain('not saved');
    expect(await m.recover()).toBe(false);
    expect([m.pending(), rows.size, m.locked()]).toEqual([null, 0, false]);
    expect(m.error()).toBe('It was not saved. You can do it again.');
    // Done again, it is a request of its own.
    api.add.mockImplementation(async (_, b) => outcome(c, b));
    expect(await m.add(fields(c))).toBe(true);
    expect(api.add.mock.calls[1][1].client_uuid).not.toBe(api.add.mock.calls[0][1].client_uuid);
  });
  it('clears private history on403 and keeps the mark', async () => {
    const c = context(),
      { m, api, rows } = fixture(c);
    api.add.mockRejectedValue(new ApiError(502, 'UNCONFIRMED', 'Unconfirmed'));
    await m.initialize(actor.person_id, c.intake_id);
    await m.add(fields(c));
    api.original.mockRejectedValue(new ApiError(403, 'DENIED', 'Denied'));
    await m.recover();
    expect(m.pending()).not.toBeNull();
    expect(m.sources()).toEqual([]);
    expect(m.context()).toBeNull();
    expect([...rows.values()].join('')).not.toContain('SYNTHETIC reference');
  });
  it('blocks a coverage write while a decision for this intake is unconfirmed', async () => {
    const c = context(),
      { m, api, storage } = fixture(c);
    storage.setItem(
      reliefBPendingKey('decision', 'synthetic', actor),
      JSON.stringify({
        namespace: 'S07-RELIEF-DECISION-1',
        environment: 'synthetic',
        actor,
        kind: 'approve',
        intake_id: c.intake_id,
        uuid: id(80),
        attempt_id: id(81),
      }),
    );
    await m.initialize(actor.person_id, c.intake_id);
    expect(await m.add(fields(c))).toBe(false);
    expect(m.blockingDecision()?.uuid).toBe(id(80));
    expect(api.add).not.toHaveBeenCalled();
  });
  it('blocks coverage while an earlier mapping for this intake is unconfirmed', async () => {
    const c = context(),
      { m, api, storage } = fixture(c);
    storage.setItem(
      mappingPendingKey('synthetic', actor),
      JSON.stringify({
        namespace: 'S07-RELIEF-ASSESSMENT-2',
        environment: 'synthetic',
        actor,
        kind: 'map',
        intake_id: c.intake_id,
        uuid: id(80),
        attempt_id: id(81),
      }),
    );
    await m.initialize(actor.person_id, c.intake_id);
    expect(await m.add(fields(c))).toBe(false);
    expect(m.blockingMapping()?.uuid).toBe(id(80));
    expect(api.add).not.toHaveBeenCalled();
  });
  it('does not unlock a command for a mismatched first-dispatch proof', async () => {
    const c = context(),
      { m, api } = fixture(c);
    api.add.mockRejectedValue(
      new ApiError(409, 'STALE', 'Stale', {
        rejection: {
          namespace: c.contract,
          kind: 'add_entry',
          request_hash: 'wrong',
          invocation: 'rejected_no_commit',
          first_dispatch_only: true,
        },
      }),
    );
    await m.initialize(actor.person_id, c.intake_id);
    await m.add(fields(c));
    expect(m.pending()).not.toBeNull();
    expect(await m.add(fields(c))).toBe(false);
    expect(api.add).toHaveBeenCalledTimes(1);
  });
});
