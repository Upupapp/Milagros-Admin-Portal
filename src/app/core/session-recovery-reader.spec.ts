import { describe, it, expect, vi } from 'vitest';
import { ApiError } from './api-client';
import { SessionRecoveryReader, RecoveryReadPort } from './session-recovery-reader';
import { RECOVERY_REFERENCE } from './session-recovery-model';
import type { CheckoutContext } from './synthetic-checkout-api';
const context = (): CheckoutContext => ({
  contract: 'S06-C-1',
  mode: 'synthetic_execution',
  real_authority: 'unavailable',
  physical_operations: 'unavailable',
  cohort_id: RECOVERY_REFERENCE.cohort,
  actor_user_id: RECOVERY_REFERENCE.actor,
  acting_person_id: 'viewer',
  server_time: new Date().toISOString(),
  actions: ['View', 'View checkout private', 'Recover checkout outcomes'],
});
const unknown = () => Promise.reject(new ApiError(404, 'CHECKOUT_OUTCOME_UNKNOWN', 'Unknown'));
const port = (): RecoveryReadPort => ({
  context: vi.fn(async () => context()),
  outcome: vi.fn(unknown),
});
describe('isolated session recovery reader', () => {
  it('performs no automatic read and withholds references until access is verified', async () => {
    const p = port(),
      r = new SessionRecoveryReader(p);
    await r.readOwn('root');
    expect(p.context).not.toHaveBeenCalled();
    expect(p.outcome).not.toHaveBeenCalled();
    expect(r.materialReady).toBe(false);
  });
  it('reads root and fence independently and never treats two Unknowns as nonexecution or canonical scope', async () => {
    const p = port(),
      r = new SessionRecoveryReader(p);
    await r.readAccess();
    await r.readOwn('root');
    expect(r.state.root.state).toBe('UNKNOWN');
    expect(r.state.fence.state).toBe('NOT_READ');
    await r.readOwn('fence');
    expect(p.context).toHaveBeenCalledTimes(3);
    expect(p.outcome).toHaveBeenNthCalledWith(
      1,
      RECOVERY_REFERENCE.root,
      RECOVERY_REFERENCE.cohort,
      expect.any(AbortSignal),
    );
    expect(p.outcome).toHaveBeenNthCalledWith(
      2,
      RECOVERY_REFERENCE.fence,
      RECOVERY_REFERENCE.cohort,
      expect.any(AbortSignal),
    );
    expect(r.serverGraphReconciled).toBe(false);
    expect(r.canonicalOfficeHistoryScopeVerified).toBe(false);
    expect(r.oldStorage).toBe('UNAVAILABLE_NOT_CERTIFIED_CLEAN');
  });
  it('does not require Close permission for reads', async () => {
    const r = new SessionRecoveryReader(port());
    await r.readAccess();
    expect(r.state.access).not.toBeNull();
    expect(r.materialReady).toBe(false);
  });
  it('rejects lost current scope before entering outcome transport and clears private results', async () => {
    const p = port(),
      r = new SessionRecoveryReader(p);
    await r.readAccess();
    p.context = vi.fn(async () => ({ ...context(), actions: ['View'] }));
    await r.readOwn('root');
    expect(p.outcome).not.toHaveBeenCalled();
    expect(r.state.access).toBeNull();
  });
  it('does not classify generic or foreign 404 as own Unknown', async () => {
    const p = port(),
      r = new SessionRecoveryReader(p);
    p.outcome = vi.fn(async () => {
      throw new ApiError(404, 'NOT_FOUND', 'Missing');
    });
    await r.readAccess();
    await r.readOwn('fence');
    expect(r.state.fence.state).toBe('NOT_READ');
    expect(r.state.access).toBeNull();
  });
  it('ignores an access response completed after context loss', async () => {
    const p = port();
    let finish!: (c: CheckoutContext) => void;
    p.context = vi.fn(
      () =>
        new Promise<CheckoutContext>((resolve) => {
          finish = resolve;
        }),
    );
    const r = new SessionRecoveryReader(p),
      pending = r.readAccess();
    r.clear();
    finish(context());
    await pending;
    expect(r.state.access).toBeNull();
    expect(r.state.busy).toBe(false);
  });
  it('rejects a malformed outcome instead of rendering a server-success claim', async () => {
    const p = port();
    p.outcome = vi.fn(async () => ({}) as never);
    const r = new SessionRecoveryReader(p);
    await r.readAccess();
    await r.readOwn('root');
    expect(r.state.access).toBeNull();
    expect(r.serverGraphReconciled).toBe(false);
  });
});
