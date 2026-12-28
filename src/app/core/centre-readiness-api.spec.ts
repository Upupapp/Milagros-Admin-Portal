import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import {
  CentreReadinessApi,
  RAssign,
  RDecide,
  RSave,
  RSubmit,
  RView,
  approvalCounts,
  approvalEndsNote,
  basisNow,
  factsInForce,
  isReadinessPhysicalExecution,
  keepsApproval,
  sentByThisPerson,
} from './centre-readiness-api';

function setup() {
  const client = { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}) };
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: client }] });
  return { api: TestBed.inject(CentreReadinessApi), client };
}
const key = { client_uuid: 'original-uuid', expected_version: 2 };
const submit: RSubmit = { ...key, expected_material_version: 3, expected_basis_hash: 'b'.repeat(64) };
describe('normal S05 readiness wire contract', () => {
  it('recognizes only the two supported operation availability values', () => {
    expect(isReadinessPhysicalExecution('unavailable')).toBe(true);
    expect(isReadinessPhysicalExecution('arrival_only')).toBe(true);
    for (const value of ['available', 'all_operations', 'test_only', '', null, undefined, true, {}])
      expect(isReadinessPhysicalExecution(value)).toBe(false);
  });
  it('reads current identity, context and center separately with abort signals', async () => {
    const { api, client } = setup(),
      signal = new AbortController().signal;
    client.get.mockResolvedValue({ physical_execution: 'arrival_only' });
    await api.identity(signal);
    await api.context(signal);
    await api.get('centre/one', signal);
    expect(client.get.mock.calls).toEqual([
      ['/staff/me', { signal }],
      ['/staff/centre-readiness/context', { signal }],
      ['/staff/centre-readiness/centre%2Fone', { signal }],
    ]);
    expect(client.post).not.toHaveBeenCalled();
  });
  it('rejects unknown context capability values instead of treating them as admission authority', async () => {
    const { api, client } = setup();
    client.get.mockResolvedValue({ physical_execution: 'all_operations' });
    await expect(api.context()).rejects.toMatchObject({ code: 'READINESS_VIEW_MISMATCH' });
    expect(client.post).not.toHaveBeenCalled();
  });
  it('keeps bounded search and opaque cursors on assigned centers and history', async () => {
    const { api, client } = setup(),
      signal = new AbortController().signal;
    await api.centres('A & B', 'opaque/+cursor', signal);
    await api.history('centre/one', 'older/+cursor', signal);
    await api.centres();
    expect(client.get.mock.calls).toEqual([
      ['/staff/centre-readiness-centres', { query: { limit: 20, query: 'A & B', cursor: 'opaque/+cursor' }, signal }],
      ['/staff/centre-readiness/centre%2Fone/history', { query: { limit: 20, cursor: 'older/+cursor' }, signal }],
      ['/staff/centre-readiness-centres', { query: { limit: 20, query: undefined, cursor: undefined }, signal: undefined }],
    ]);
  });
  it('recovers an original command by GET without replaying or inventing a new command', async () => {
    const { api, client } = setup(),
      signal = new AbortController().signal;
    const result = { original: { client_uuid: 'uuid/one', namespace: 'S05-READINESS-1' }, current: { server_time: 'fresh' } };
    client.get.mockResolvedValue(result);
    expect(await api.receipt('uuid/one', signal)).toBe(result);
    expect(client.get).toHaveBeenCalledWith('/staff/centre-readiness-commands/uuid%2Fone', { signal });
    expect(client.post).not.toHaveBeenCalled();
  });
  it('preserves unknown facts, explicit zero and original UUID/version/basis in material save', async () => {
    const { api, client } = setup();
    const body: RSave = {
      ...submit,
      material: {
        source: 'Sourced assessment',
        source_revision: 'R1',
        evidence: [{ id: 'evidence', version: 4 }],
        effective: '2026-10-17T00:00:00Z',
        expires: null,
        centre_limit: null,
        ready: 'unknown',
        rooms: [{ room_id: 'room', limit: 0, ready: 'no', accessible: 'unknown', medical: 'yes', assisted: 'no' }],
        opening: {
          intent: 'establish',
          source: 'Counted source',
          remaining_present: 0,
          remaining_reserved: null,
          basis_reviewed: false,
          non_overlap: false,
        },
      },
    };
    await api.save('centre/one', body);
    expect(client.post).toHaveBeenCalledExactlyOnceWith('/staff/centre-readiness/centre%2Fone/material', body, {
      retryUnauthorized: false,
    });
    expect(client.post.mock.calls[0][1]).toBe(body);
    expect(body.material.centre_limit).toBeNull();
    expect(body.material.opening.remaining_present).toBe(0);
  });
  it('sends distinct submit, decision and explicit assignment commands with unauthorized retry disabled', async () => {
    const { api, client } = setup();
    const decision: RDecide = { ...submit, submission_id: 'submission', decision: 'changes_requested', reason: 'Recheck source' };
    const assignment: RAssign = { ...key, expected_version: 0, manager: true, mdrrmo: false, mdrrmo_office_id: null };
    await api.submit('centre', submit);
    await api.decide('centre', decision);
    await api.assign('centre', 'staff/one', assignment);
    expect(client.post.mock.calls).toEqual([
      ['/staff/centre-readiness/centre/submit', submit, { retryUnauthorized: false }],
      ['/staff/centre-readiness/centre/decisions', decision, { retryUnauthorized: false }],
      ['/staff/centre-readiness/centre/assignments/staff%2Fone', assignment, { retryUnauthorized: false }],
    ]);
  });
  it('propagates command failure without a second POST, fallback or replacement UUID', async () => {
    const { api, client } = setup();
    const denied = new Error('Unauthorized');
    client.post.mockRejectedValue(denied);
    await expect(api.submit('centre', submit)).rejects.toBe(denied);
    expect(client.post).toHaveBeenCalledTimes(1);
    expect(client.get).not.toHaveBeenCalled();
    expect(client.post.mock.calls[0][1]).toBe(submit);
  });
});

describe('sentByThisPerson (final check D1, 25 Dec 2026)', () => {
  const sent = (person: string | undefined, user: string | undefined) =>
    ({
      actor: { user_id: 'my-account', person_id: 'me', viewing_as: false },
      declaration: { state: 'submitted', submission: { preparer_person_id: person, preparer_user_id: user } },
    }) as unknown as RView;
  it('knows one’s own submission by the staff person or by the account, as the newer server does', () => {
    expect(sentByThisPerson(sent('me', 'my-account'))).toBe(true);
    expect(sentByThisPerson(sent('me', 'other-account'))).toBe(true);
    expect(sentByThisPerson(sent('someone-else', 'my-account'))).toBe(true);
    expect(sentByThisPerson(sent('someone-else', 'other-account'))).toBe(false);
  });
  it('is nobody’s own when nothing was sent, or when the record does not say who looks at it', () => {
    expect(sentByThisPerson(null)).toBe(false);
    expect(sentByThisPerson({ ...sent('me', 'my-account'), declaration: null })).toBe(false);
    expect(sentByThisPerson({ declaration: sent('me', 'my-account').declaration })).toBe(false);
    const unnamed = sent(undefined, undefined);
    expect(sentByThisPerson({ ...unnamed, actor: { ...unnamed.actor, user_id: '', person_id: '' } })).toBe(false);
  });
});

describe('approvalEndsNote (test matrix D2.11, D4.2)', () => {
  const view = (state: string, reasons: string[] = [], present = 0) =>
    ({
      declaration: { state, decision: { kind: state === 'approved' ? 'approved' : 'changes_requested' } },
      applicability: { available: !reasons.length, reasons },
      basis: { counts: { present, present_families: 0, reserved: 0, reserved_families: 0, rooms: [] } },
      counter: null,
    }) as unknown as RView;
  it('warns before a save ends an approval in force, with the people inside', () => {
    expect(approvalEndsNote(view('approved'))).toBe(
      'Saving this change ends its readiness approval: check-in stops until it is approved again.',
    );
    expect(approvalEndsNote(view('approved', ['ARRIVAL_CAPACITY'], 3))).toBe(
      'Saving this change ends its readiness approval: check-in stops until it is approved again. 3 people are inside now.',
    );
    expect(approvalEndsNote(view('approved', [], 1))).toContain(' 1 person is inside now.');
  });
  it('says nothing when there is no approval to end', () => {
    expect(approvalEndsNote(null)).toBe('');
    expect(approvalEndsNote(view('submitted'))).toBe('');
    expect(approvalEndsNote(view('changes_requested'))).toBe('');
    expect(approvalEndsNote(view('approved', ['APPROVED_MATERIAL_CHANGED'], 3))).toBe('');
  });
});

describe('28 Dec 2026: the last approval stays in force while a newer version waits', () => {
  const inForce = {
    approved_at: '2026-12-15T01:00:00.000Z',
    expires: null,
    centre_limit: 80,
    rooms: [{ room_id: 'r1', name: 'Hall', limit: 80, usable: true, accessible: 'yes', medical: 'no', assisted: 'no' }],
  };
  /** A center as a server answers it: today's one sends no `in_force`. */
  const view = (state: string, reasons: string[] = [], over: object = {}) =>
    ({
      declaration: { state, decision: null, material: { centre_limit: 200, rooms: [{ room_id: 'r1', limit: 200, ready: 'yes' }] } },
      applicability: { available: !reasons.length, reasons },
      basis: null,
      counter: null,
      ...over,
    }) as unknown as RView;
  const APPROVE = 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED';
  it('today’s server: only the approved version itself counts', () => {
    expect(keepsApproval(view('approved'))).toBe(false);
    expect(approvalCounts(view('approved'))).toBe(true);
    for (const state of ['draft', 'submitted', 'changes_requested']) expect(approvalCounts(view(state, [APPROVE]))).toBe(false);
    expect(factsInForce(view('approved'))?.centre_limit).toBe(200);
    expect(factsInForce(view('submitted', [APPROVE]))).toBeNull();
  });
  it('a newer server: the approval behind a version that waits counts, with its own numbers', () => {
    for (const state of ['draft', 'submitted', 'changes_requested']) {
      const v = view(state, [], { in_force: inForce });
      expect(approvalCounts(v)).toBe(true);
      expect(factsInForce(v)?.centre_limit).toBe(80);
    }
    // Never approved, or the approval ended by itself: a new one is needed.
    expect(approvalCounts(view('submitted', [APPROVE], { in_force: null }))).toBe(false);
    expect(approvalCounts(view('draft', [APPROVE, 'SOURCE_ENDED'], { in_force: inForce }))).toBe(false);
    // Someone who isn't shown the private details still learns that an approval counts.
    expect(approvalCounts(view('submitted', ['READINESS_PRIVATE_REQUIRED'], { in_force: null }))).toBe(true);
    expect(approvalCounts(view('submitted', ['READINESS_PRIVATE_REQUIRED', APPROVE], { in_force: null }))).toBe(false);
    // Also of an approved version whose setup or date ended it since: that reason is all they are told.
    expect(approvalCounts(view('approved', ['READINESS_PRIVATE_REQUIRED', APPROVE], { in_force: null }))).toBe(false);
  });
  it('a changed profile or setup ends the approval with both servers, also behind a version that waits', () => {
    expect(approvalEndsNote(view('approved'))).toContain('check-in stops');
    expect(approvalEndsNote(view('approved', [], { in_force: inForce }))).toContain('check-in stops');
    expect(approvalEndsNote(view('submitted', [], { in_force: inForce }))).toContain('check-in stops');
    // Nothing is left to end once the approval itself has ended.
    expect(approvalEndsNote(view('submitted', [APPROVE], { in_force: inForce }))).toBe('');
  });
  it('a press uses the count as it is now while the setup and the version are the same; else what was read', async () => {
    const read = (hash: string, over: { source?: string; version?: number } = {}) =>
      ({
        ...view('submitted', [], { in_force: inForce }),
        declaration: { state: 'submitted', version: over.version ?? 3, submission: { id: 's' } },
        basis: { basis_hash: hash, source_hash: over.source ?? 'setup' },
      }) as unknown as RView;
    const get = vi.fn();
    const pressed = async (now: RView, before = read('before')) => {
      get.mockResolvedValue(now);
      return basisNow({ get }, 'c1', before);
    };
    expect(await pressed(read('now'))).toBe('now');
    expect(await pressed(read('now', { source: 'another' }))).toBe('before');
    expect(await pressed(read('now', { version: 4 }))).toBe('before');
    // An older server closes the door meanwhile: nothing is read again.
    get.mockClear();
    const { in_force: _, ...older } = read('before');
    expect(await pressed(read('now'), older)).toBe('before');
    expect(get).not.toHaveBeenCalled();
  });
});
