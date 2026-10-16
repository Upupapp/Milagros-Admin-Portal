/** Local browser-route guard, not a backend lease or authorization service.
 * A reviewed finite stage must separately establish actual session/actor/baseline.
 * Default CLOSED; one object can consume at most one exact command, never rearm.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
const kinds = [
  'checkout_draft_create',
  'checkout_draft_edit',
  'checkout_observe',
  'checkout',
  'checkout_fence',
];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export class CheckoutStageGuard {
  #scope;
  #closed = false;
  #used = false;
  constructor(scope = { mode: 'closed' }) {
    if (scope.mode !== 'closed') {
      if (
        !['capture', 'forward'].includes(scope.mode) ||
        scope.origin !== 'http://127.0.0.1:4250' ||
        scope.api !== 'http://127.0.0.1:3018/api/v1' ||
        scope.protocol !== 'S06-C-1' ||
        !scope.webRevision?.match(/^[a-f0-9]{40}$/) ||
        !scope.backendRevision?.match(/^[a-f0-9]{40}$/) ||
        !scope.baseline?.match(/^[a-f0-9]{64}$/) ||
        !scope.schema?.match(/^[a-f0-9]{64}$/) ||
        !uuid.test(scope.actor) ||
        !scope.person ||
        !uuid.test(scope.cohort) ||
        !uuid.test(scope.aggregate) ||
        !scope.stage ||
        !kinds.includes(scope.body?.kind) ||
        scope.body.cohort_id !== scope.cohort ||
        scope.body.aggregate_id !== scope.aggregate ||
        Object.hasOwn(scope.body, 'client_uuid') ||
        !Number.isSafeInteger(scope.expires) ||
        scope.expires <= Date.now() ||
        scope.expires > Date.now() + 60000
      )
        throw Error('INVALID_FINITE_STAGE_DESCRIPTOR');
      if (
        scope.mode === 'forward' &&
        (!uuid.test(scope.uuid) || !scope.rawSHA?.match(/^[a-f0-9]{64}$/))
      )
        throw Error('EXACT_CAPTURED_UUID_AND_RAW_HASH_REQUIRED');
    }
    this.#scope = structuredClone(scope);
  }
  close() {
    this.#closed = true;
  }
  decide({ method, url, raw }) {
    const s = this.#scope,
      deny = (reason) => {
        this.#closed = true;
        return { action: 'DENY', reason };
      };
    if (this.#closed || this.#used || s.mode === 'closed') return deny('STAGE_CLOSED');
    if (Date.now() >= s.expires) {
      this.#closed = true;
      return deny('STAGE_EXPIRED');
    }
    if (
      method !== 'POST' ||
      new URL(url).origin !== s.origin ||
      new URL(url).pathname !== '/api/v1/staff/synthetic-checkouts/commands' ||
      new URL(url).search
    )
      return deny('OUTSIDE_EXACT_COMMAND_PATH');
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return deny('INVALID_JSON');
    }
    if (!uuid.test(body?.client_uuid)) return deny('NATIVE_V4_UUID_REQUIRED');
    const actual = structuredClone(body);
    delete actual.client_uuid;
    if (!isDeepStrictEqual(actual, s.body)) return deny('FROZEN_BODY_MISMATCH');
    const sha = createHash('sha256').update(raw).digest('hex');
    if (s.mode === 'forward' && (body.client_uuid !== s.uuid || sha !== s.rawSHA))
      return deny('EXACT_CAPTURED_REQUEST_MISMATCH');
    this.#used = true;
    this.#closed = true;
    return {
      action: s.mode === 'capture' ? 'CAPTURE_ABORT' : 'FORWARD_EXACT_ONCE',
      uuid: body.client_uuid,
      sha256: sha,
    };
  }
}
