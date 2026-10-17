import { ApiError } from './api-client';
import type { CheckoutContext, CheckoutOutcome } from './synthetic-checkout-api';
import type { CheckoutRef, CheckoutFenceRef } from './checkout-marker';
import { validateBoundCheckoutOutcome } from './checkout-outcome';
import { RECOVERY_REFERENCE } from './session-recovery-model';

/** Narrow read port: deliberately has no command, sign-in, refresh or storage operation. */
export interface RecoveryReadPort {
  context(signal: AbortSignal): Promise<CheckoutContext>;
  outcome(uuid: string, cohort: string, signal: AbortSignal): Promise<CheckoutOutcome>;
}
export type ReferenceRead =
  | { state: 'NOT_READ' }
  | { state: 'UNKNOWN'; definitiveNoExecution: false }
  | { state: 'VERIFIED'; outcome: CheckoutOutcome };
export type RecoveryReadState = {
  access: CheckoutContext | null;
  root: ReferenceRead;
  fence: ReferenceRead;
  busy: boolean;
  notice: string;
};
const aggregate = 'fa8583d0-8647-4991-8ffb-e82cac57533e';
const references: { root: CheckoutRef; fence: CheckoutFenceRef } = {
  root: { kind: 'checkout', uuid: RECOVERY_REFERENCE.root, aggregate_id: aggregate },
  fence: {
    kind: 'checkout_fence',
    uuid: RECOVERY_REFERENCE.fence,
    aggregate_id: aggregate,
    target_uuid: RECOVERY_REFERENCE.root,
    target_kind: 'checkout',
  },
};
const empty = (notice: string): RecoveryReadState => ({
  access: null,
  root: { state: 'NOT_READ' },
  fence: { state: 'NOT_READ' },
  busy: false,
  notice,
});
/** New read-only controller. Never instantiates the historical checkout command workbench. */
export class SessionRecoveryReader {
  state = empty('Read current access explicitly. No request runs automatically.');
  readonly oldStorage = 'UNAVAILABLE_NOT_CERTIFIED_CLEAN';
  readonly canonicalOfficeHistoryScopeVerified = false;
  readonly materialReady = false;
  private epoch = 0;
  private request: AbortController | null = null;
  constructor(private readonly port: RecoveryReadPort) {}

  clear(reason = 'Private results cleared. Read current access again.') {
    this.epoch++;
    this.request?.abort();
    this.request = null;
    this.state = empty(reason);
  }
  private validateContext(c: CheckoutContext) {
    if (
      !c ||
      c.contract !== 'S06-C-1' ||
      c.mode !== 'synthetic_execution' ||
      c.real_authority !== 'unavailable' ||
      c.physical_operations !== 'unavailable' ||
      c.cohort_id !== RECOVERY_REFERENCE.cohort ||
      c.actor_user_id !== RECOVERY_REFERENCE.actor ||
      c.acting_person_id !== 'viewer' ||
      !Number.isFinite(Date.parse(c.server_time)) ||
      !Array.isArray(c.actions) ||
      !['View', 'View checkout private', 'Recover checkout outcomes'].every((a) =>
        c.actions.includes(a),
      )
    ) {
      throw new Error('CURRENT_PRIVATE_RECOVERY_ACCESS_UNVERIFIED');
    }
  }
  private begin() {
    this.request = new AbortController();
    this.state = { ...this.state, busy: true };
    return { epoch: this.epoch, signal: this.request.signal };
  }
  async readAccess() {
    if (this.state.busy) return;
    this.clear();
    const call = this.begin();
    try {
      const context = await this.port.context(call.signal);
      if (call.epoch !== this.epoch) return;
      this.validateContext(context);
      this.state = {
        ...this.state,
        access: structuredClone(context),
        notice:
          'Current private recovery access read. Family and office history scope is not yet verified.',
      };
    } catch {
      if (call.epoch === this.epoch)
        this.clear('Access unavailable or changed. Private results withheld.');
    } finally {
      if (call.epoch === this.epoch) this.state = { ...this.state, busy: false };
    }
  }
  async readOwn(kind: 'root' | 'fence') {
    if (this.state.busy || !this.state.access) return;
    const call = this.begin();
    try {
      // Recheck current context for each independent lookup; cached grants are not sufficient.
      const context = await this.port.context(call.signal);
      if (call.epoch !== this.epoch) return;
      this.validateContext(context);
      const ref = references[kind];
      let read: ReferenceRead;
      try {
        const outcome = await this.port.outcome(ref.uuid, RECOVERY_REFERENCE.cohort, call.signal);
        if (call.epoch !== this.epoch) return;
        validateBoundCheckoutOutcome(
          outcome,
          context,
          { api: RECOVERY_REFERENCE.origin, cohort: RECOVERY_REFERENCE.cohort },
          ref,
        );
        read = { state: 'VERIFIED', outcome: structuredClone(outcome) };
      } catch (error) {
        if (call.epoch !== this.epoch) return;
        if (!(
          error instanceof ApiError &&
          error.status === 404 &&
          error.code === 'CHECKOUT_OUTCOME_UNKNOWN'
        ))
          throw error;
        read = { state: 'UNKNOWN', definitiveNoExecution: false };
      }
      this.state = {
        ...this.state,
        access: structuredClone(context),
        [kind]: read,
        notice:
          'Own reference read independently. Unknown is unresolved; no old-storage cleanup or recovery permission is established.',
      };
    } catch {
      if (call.epoch === this.epoch)
        this.clear('Outcome or current access could not be verified. Private results cleared.');
    } finally {
      if (call.epoch === this.epoch) this.state = { ...this.state, busy: false };
    }
  }
  get serverGraphReconciled() {
    const { root, fence } = this.state;
    return (
      root.state === 'VERIFIED' &&
      fence.state === 'VERIFIED' &&
      root.outcome.original.state === 'closed_without_execution' &&
      root.outcome.original.definitive_no_execution &&
      fence.outcome.original.state === 'recorded' &&
      fence.outcome.original.result?.kind === 'checkout_fence' &&
      fence.outcome.original.result.target_uuid === RECOVERY_REFERENCE.root &&
      fence.outcome.original.result.target_kind === 'checkout' &&
      fence.outcome.original.result.settlement === 'closed_without_execution'
    );
  }
}
