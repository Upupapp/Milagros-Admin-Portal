import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  initialRecoveryState,
  recoveryTransition as next,
  canReadReferences,
  canSubmitCapturedFence,
  serverGraphReconciled,
  oldStorageStatus,
  RECOVERY_REFERENCE,
} from '../src/app/core/session-recovery-model.ts';
import { PRESERVED_FENCE_RAW } from '../src/app/core/preserved-fence-fixture.ts';
const act = (s, ...events) =>
  events.reduce(
    (state, event) => next(state, typeof event === 'string' ? { type: event } : event),
    s,
  );
const prepared = (scenario = 'ready') =>
  act(
    initialRecoveryState(scenario),
    'access',
    'environment',
    'fresh',
    'artifact',
    'root',
    'fence',
    { type: 'stage', value: true },
  );
test('initial references are unread and all recovery transport is blocked', () => {
  const s = initialRecoveryState();
  assert.equal(canReadReferences(s), false);
  assert.equal(canSubmitCapturedFence(s), false);
  assert.equal(s.root, 'not_read');
  assert.equal(s.fence, 'not_read');
  assert.equal(s.attempts, 0);
});
test('fresh empty storage does not certify old storage or settle server references', () => {
  const s = act(initialRecoveryState(), 'access', 'environment', 'fresh');
  assert.equal(s.fresh, 'empty');
  assert.equal(serverGraphReconciled(s), false);
  assert.equal(oldStorageStatus(), 'Unavailable — not certified clean');
});
test('both unknown outcomes require current scope, provenance and explicit one-shot stage', () => {
  let s = prepared();
  assert.equal(s.root, 'unknown');
  assert.equal(s.fence, 'unknown');
  assert(canSubmitCapturedFence(s));
  for (const mutation of [
    { stageReviewed: false },
    { artifact: 'not_reviewed' },
    { fresh: 'not_observed' },
    { environmentChecked: false },
    { accessChecked: false },
  ])
    assert.equal(canSubmitCapturedFence({ ...s, ...mutation }), false);
});
test('read-only role can inspect both outcomes but never close the command', () => {
  const s = prepared('read_only');
  assert(canReadReferences(s));
  assert.equal(s.root, 'unknown');
  assert.equal(canSubmitCapturedFence(s), false);
  assert.equal(s.stageReviewed, false);
});
test('private capture inspection waits for verified environment as well as private access', () => {
  let s = act(initialRecoveryState(), 'access', 'artifact');
  assert.equal(s.artifact, 'not_reviewed');
  s = act(s, 'environment', 'artifact');
  assert.equal(s.artifact, 'reviewed');
});
test('denied, missing-private, wrong-actor, origin and integrity cases fail closed', () => {
  for (const scenario of [
    'denied',
    'no_private',
    'wrong_actor',
    'wrong_origin',
    'integrity_error',
  ]) {
    const s = prepared(scenario);
    assert.equal(canReadReferences(s), false, scenario);
    assert.equal(canSubmitCapturedFence(s), false, scenario);
    assert.equal(s.root, 'not_read');
    assert.equal(s.fence, 'not_read');
    assert.equal(s.artifact, 'not_reviewed');
  }
});
test('invalid provenance or other fresh pending references cannot be replaced', () => {
  for (const scenario of ['invalid_artifact', 'other_pending'])
    assert.equal(canSubmitCapturedFence(prepared(scenario)), false, scenario);
});
test('one known outcome, wrong named target, executed root or read error cannot settle this graph', () => {
  for (const scenario of [
    'root_only',
    'fence_only',
    'wrong_target',
    'root_executed',
    'read_error',
  ]) {
    const s = prepared(scenario);
    assert.equal(serverGraphReconciled(s), false, scenario);
    assert.equal(canSubmitCapturedFence(s), false, scenario);
  }
});
test('fixture transport admits once and requires two separate own reads after response', () => {
  let s = next(prepared(), { type: 'start' });
  const epoch = s.epoch;
  assert.equal(s.attempts, 1);
  assert.equal(s.pending, true);
  s = next(s, { type: 'start' });
  assert.equal(s.attempts, 1);
  s = next(s, { type: 'delivery', epoch, lost: false });
  assert.equal(serverGraphReconciled(s), false);
  s = next(s, { type: 'root' });
  assert.equal(serverGraphReconciled(s), false);
  s = next(s, { type: 'fence' });
  assert(serverGraphReconciled(s));
  assert.equal(canSubmitCapturedFence(s), false);
  assert.equal(oldStorageStatus(), 'Unavailable — not certified clean');
});
test('lost response never reopens transport; own reads can independently reconcile', () => {
  let s = next(prepared('lost_response'), { type: 'start' });
  s = next(s, { type: 'delivery', epoch: s.epoch, lost: true });
  assert.equal(s.delivery, 'unknown');
  assert.equal(
    canSubmitCapturedFence({ ...s, root: 'unknown', fence: 'unknown', stageReviewed: true }),
    false,
  );
  s = act(s, 'root', 'fence');
  assert(serverGraphReconciled(s));
  assert.equal(s.attempts, 1);
});
test('access reread clears prior consent and results even when the actor is restored', () => {
  const before = prepared();
  const after = next(before, { type: 'access' });
  assert(after.epoch > before.epoch);
  assert.equal(after.stageReviewed, false);
  assert.equal(after.artifact, 'not_reviewed');
  assert.equal(after.root, 'not_read');
  assert.equal(canSubmitCapturedFence(after), false);
});
test('offline and blur discard private outcomes and ignore late completions without replay', () => {
  for (const event of ['offline', 'blur']) {
    let s = next(prepared(), { type: 'start' });
    const oldEpoch = s.epoch;
    s = next(s, { type: event });
    const stale = next(s, { type: 'delivery', epoch: oldEpoch, lost: false });
    assert.deepEqual(stale, s);
    assert.equal(s.attempts, 1);
    assert.equal(s.pending, false);
    assert.equal(s.delivery, 'unknown');
    assert.equal(s.stageReviewed, false);
    assert.equal(s.artifact, 'not_reviewed');
    assert.equal(s.root, 'not_read');
    assert.equal(canSubmitCapturedFence(s), false);
  }
});
test('fixture reference provenance uses exact preserved fence bytes, never a checkout request', () => {
  const body = JSON.parse(PRESERVED_FENCE_RAW);
  assert.equal(
    createHash('sha256').update(PRESERVED_FENCE_RAW).digest('hex'),
    RECOVERY_REFERENCE.rawSha,
  );
  assert.equal(body.kind, 'checkout_fence');
  assert.equal(body.client_uuid, RECOVERY_REFERENCE.fence);
  assert.equal(body.target_uuid, RECOVERY_REFERENCE.root);
  assert.deepEqual(
    Object.keys(body).sort(),
    ['cohort_id', 'client_uuid', 'aggregate_id', 'kind', 'target_uuid', 'target_kind'].sort(),
  );
});
