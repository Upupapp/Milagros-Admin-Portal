import { ApiError, toApiError } from './api-client';
import type { CheckoutContext, CheckoutOutcome } from './synthetic-checkout-api';
import type { RecoveryReadPort } from './session-recovery-reader';
import { RECOVERY_REFERENCE } from './session-recovery-model';

export const RECOVERY_READ_BINDING = 's06-c2r-integration-read-v1-0471a2e';
/** One normal sign-in, then only context and the two exact own references. Credentials stay in RAM. */
export class SessionRecoveryReadTransport implements RecoveryReadPort {
  protected token: string | null = null;
  private expires = 0;
  private attempted = false;
  protected epoch = 0;
  constructor(
    protected readonly send: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {}
  clear() {
    this.epoch++;
    this.token = null;
    this.expires = 0;
  }
  get signedIn() {
    return !!this.token && Date.now() < this.expires;
  }
  get authAttempted() {
    return this.attempted;
  }
  async signIn(password: string, signal: AbortSignal) {
    if (this.attempted) throw new Error('NORMAL_AUTH_ATTEMPT_ALREADY_USED');
    this.attempted = true;
    if (!password || password.length > 128) throw new Error('PASSWORD_REQUIRED');
    const epoch = this.epoch;
    const reply = await this.send(RECOVERY_REFERENCE.origin + '/auth/sign-in', {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/json', 'x-request-id': RECOVERY_READ_BINDING },
      body: JSON.stringify({
        method: 'password',
        identifier: 'viewer@milagros-admin.test',
        password,
      }),
    });
    if (!reply.ok) throw await toApiError(reply);
    const value = await reply.json();
    if (signal.aborted || epoch !== this.epoch) throw new Error('STALE_AUTH_RESPONSE');
    if (
      value?.token_type !== 'Bearer' ||
      typeof value.token !== 'string' ||
      !value.token ||
      value.identity_created !== false ||
      value.user?.id !== RECOVERY_REFERENCE.actor ||
      value.user.kind !== 'staff' ||
      value.user.person_id !== 'viewer' ||
      !Number.isFinite(Date.parse(value.expires_at)) ||
      Date.parse(value.expires_at) <= Date.now()
    ) {
      throw new Error('FRESH_ORDINARY_SESSION_UNVERIFIED');
    }
    this.token = value.token;
    this.expires = Math.min(Date.parse(value.expires_at), Date.now() + 600000);
    // No refresh token/session is retained, refreshed, revoked, serialized or copied to storage.
  }
  private async get<T>(path: string, signal: AbortSignal): Promise<T> {
    if (!this.signedIn) {
      this.clear();
      throw new Error('FRESH_SESSION_REQUIRED');
    }
    const epoch = this.epoch;
    const response = await this.send(RECOVERY_REFERENCE.origin + path, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: { authorization: 'Bearer ' + this.token, 'x-request-id': RECOVERY_READ_BINDING },
    });
    if (signal.aborted || epoch !== this.epoch) throw new Error('STALE_READ_RESPONSE');
    if (!response.ok) {
      const error = await toApiError(response);
      if (!(error.status === 404 && error.code === 'CHECKOUT_OUTCOME_UNKNOWN')) this.clear();
      throw error;
    }
    const result = await response.json();
    if (signal.aborted || epoch !== this.epoch) throw new Error('STALE_READ_RESPONSE');
    return result;
  }
  context(signal: AbortSignal) {
    return this.get<CheckoutContext>('/staff/synthetic-checkouts/context', signal);
  }
  outcome(uuid: string, cohort: string, signal: AbortSignal) {
    if (
      (uuid !== RECOVERY_REFERENCE.root && uuid !== RECOVERY_REFERENCE.fence) ||
      cohort !== RECOVERY_REFERENCE.cohort
    ) {
      this.clear();
      return Promise.reject(
        new ApiError(0, 'REFERENCE_NOT_RELEASED', 'Only the two reviewed references may be read'),
      );
    }
    return this.get<CheckoutOutcome>(
      '/staff/synthetic-checkouts/commands/' + uuid + '?cohort_id=' + cohort,
      signal,
    );
  }
}
