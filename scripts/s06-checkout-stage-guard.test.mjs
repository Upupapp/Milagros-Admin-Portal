import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CheckoutStageGuard } from './s06-checkout-stage-guard.mjs';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  url = 'http://127.0.0.1:4250/api/v1/staff/synthetic-checkouts/commands',
  body = {
    cohort_id: id(1),
    aggregate_id: id(2),
    kind: 'checkout_fence',
    target_uuid: id(3),
    target_kind: 'checkout_draft_create',
  },
  native = { ...body, client_uuid: id(4) },
  raw = JSON.stringify(native),
  sha = createHash('sha256').update(raw).digest('hex');
const scope = () => ({
  mode: 'capture',
  origin: 'http://127.0.0.1:4250',
  api: 'http://127.0.0.1:3018/api/v1',
  protocol: 'S06-C-1',
  webRevision: 'a'.repeat(40),
  backendRevision: 'b'.repeat(40),
  baseline: 'c'.repeat(64),
  schema: 'd'.repeat(64),
  actor: id(5),
  person: 'ordinary',
  cohort: id(1),
  aggregate: id(2),
  stage: 'offline-guard-test',
  body,
  expires: Date.now() + 1000,
});
const request = () => ({ method: 'POST', url, raw });
test('default closed consumes no command', () => {
  assert.equal(new CheckoutStageGuard().decide(request()).action, 'DENY');
});
test('an unexpected request irreversibly closes this owner before any later matching request', () => {
  const guard = new CheckoutStageGuard(scope());
  assert.equal(
    guard.decide({ ...request(), raw: JSON.stringify({ ...native, aggregate_id: id(99) }) }).action,
    'DENY',
  );
  assert.equal(guard.decide(request()).reason, 'STAGE_CLOSED');
});
test('native capture aborts, never forwards, and cannot consume twice', () => {
  const g = new CheckoutStageGuard(scope());
  assert.equal(g.decide(request()).action, 'CAPTURE_ABORT');
  assert.equal(g.decide(request()).action, 'DENY');
});
test('forward requires exact previously captured UUID and raw hash and only once', () => {
  const g = new CheckoutStageGuard({
    ...scope(),
    mode: 'forward',
    uuid: native.client_uuid,
    rawSHA: sha,
  });
  assert.equal(g.decide(request()).action, 'FORWARD_EXACT_ONCE');
  assert.equal(g.decide(request()).action, 'DENY');
});
test('equivalent JSON with changed raw bytes cannot replace captured request', () => {
  const g = new CheckoutStageGuard({
    ...scope(),
    mode: 'forward',
    uuid: native.client_uuid,
    rawSHA: sha,
  });
  assert.equal(g.decide({ ...request(), raw: ' ' + raw }).action, 'DENY');
});
test('wrong cohort/aggregate/kind/extra keys are rejected', () => {
  for (const patch of [
    { cohort_id: id(9) },
    { aggregate_id: id(9) },
    { kind: 'arrive' },
    { extra: 'not permitted' },
  ]) {
    const g = new CheckoutStageGuard(scope());
    assert.equal(
      g.decide({ ...request(), raw: JSON.stringify({ ...native, ...patch }) }).action,
      'DENY',
    );
  }
});
test('wrong method/path and nonnative UUID rejected', () => {
  for (const patch of [
    { method: 'GET' },
    { url: 'http://127.0.0.1:4250/api/v1/other' },
    { raw: JSON.stringify({ ...native, client_uuid: 'fake' }) },
  ])
    assert.equal(new CheckoutStageGuard(scope()).decide({ ...request(), ...patch }).action, 'DENY');
});
test('explicit close is irreversible and cannot rearm', () => {
  const g = new CheckoutStageGuard(scope());
  g.close();
  assert.equal(g.decide(request()).action, 'DENY');
  assert.equal(g.decide(request()).action, 'DENY');
});
test('foreign origin or query cannot masquerade as the reviewed command path', () => {
  for (const url of [
    'http://127.0.0.1:3017/api/v1/staff/synthetic-checkouts/commands',
    'http://127.0.0.1:4250/api/v1/staff/synthetic-checkouts/commands?extra=1',
  ])
    assert.equal(new CheckoutStageGuard(scope()).decide({ ...request(), url }).action, 'DENY');
});
test('expired or unbounded descriptor cannot start', () => {
  assert.throws(() => new CheckoutStageGuard({ ...scope(), expires: Date.now() - 1 }));
  assert.throws(() => new CheckoutStageGuard({ ...scope(), expires: Date.now() + 61000 }));
});
test('deadline is rechecked for each request', async () => {
  const g = new CheckoutStageGuard({ ...scope(), expires: Date.now() + 10 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(g.decide(request()).reason, 'STAGE_EXPIRED');
});
