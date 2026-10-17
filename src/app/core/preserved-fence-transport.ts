import {
  SessionRecoveryReadTransport,
  RECOVERY_READ_BINDING,
} from './session-recovery-read-transport';
import { RECOVERY_REFERENCE } from './session-recovery-model';
import { PRESERVED_FENCE_RAW } from './preserved-fence-fixture';

/** Explicit native intent only. The reviewed finite owner and server enforce authorization.
 * No caller-supplied UUID, body, URL, stage grant or outcome can arm this transport.
 * The dedicated command screen calls it only for explicit intent; finite owner/server gates
 * remain responsible for current execution authorization.
 */
class NativeFenceSession extends SessionRecoveryReadTransport {
  private commandAttempted = false;
  get attemptConsumed() {
    return this.commandAttempted;
  }
  async submitPreservedFence(signal: AbortSignal): Promise<'delivery_observed'> {
    if (this.commandAttempted) throw new Error('PRESERVED_FENCE_ATTEMPT_ALREADY_USED');
    if (!this.signedIn || signal.aborted) throw new Error('FRESH_SESSION_REQUIRED');
    this.commandAttempted = true;
    const epoch = this.epoch;
    const response = await this.send(
      RECOVERY_REFERENCE.origin + '/staff/synthetic-checkouts/commands',
      {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        headers: {
          authorization: 'Bearer ' + this.token,
          'content-type': 'application/json',
          'x-request-id': RECOVERY_READ_BINDING,
        },
        body: PRESERVED_FENCE_RAW,
      },
    );
    // Even a received 200 does not settle either named original; read both independently.
    if (signal.aborted || epoch !== this.epoch || !response.ok)
      throw new Error('PRESERVED_FENCE_DELIVERY_UNCERTAIN');
    return 'delivery_observed';
  }
}

/** Product-facing API intentionally exposes neither general GETs nor arbitrary command input. */
export class PreservedFenceTransport {
  private readonly session: NativeFenceSession;
  private commandAbort: AbortController | null = null;
  constructor(send?: typeof fetch) {
    this.session = new NativeFenceSession(send);
  }
  get signedIn() {
    return this.session.signedIn;
  }
  get attemptConsumed() {
    return this.session.attemptConsumed;
  }
  signInOnce(password: string, signal: AbortSignal) {
    return this.session.signIn(password, signal);
  }
  submitPreservedFenceOnce() {
    const request = new AbortController();
    // Retain the first controller; duplicate calls cannot detach the in-flight request.
    if (!this.commandAbort) this.commandAbort = request;
    return this.session.submitPreservedFence(this.commandAbort.signal);
  }
  clear() {
    this.commandAbort?.abort();
    this.session.clear();
  }
}
