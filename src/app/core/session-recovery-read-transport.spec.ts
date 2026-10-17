import { describe, it, expect, vi } from 'vitest';
import {
  SessionRecoveryReadTransport,
  RECOVERY_READ_BINDING,
} from './session-recovery-read-transport';
import { RECOVERY_REFERENCE } from './session-recovery-model';
const signal = () => new AbortController().signal;
const session = () => ({
  token_type: 'Bearer',
  token: 'synthetic-memory-only-token',
  identity_created: false,
  user: { id: RECOVERY_REFERENCE.actor, kind: 'staff', person_id: 'viewer' },
  expires_at: new Date(Date.now() + 60000).toISOString(),
  refresh_token: 'must-not-be-used',
});
describe('bounded recovery read transport', () => {
  it('calls the default native fetch with its global receiver', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockImplementation(function (this: unknown) {
      expect(this).toBe(globalThis);
      return Promise.resolve(Response.json(session()));
    });
    try {
      const transport = new SessionRecoveryReadTransport();
      await transport.signIn('fixture', signal());
      expect(send).toHaveBeenCalledTimes(1);
      expect(transport.signedIn).toBe(true);
    } finally {
      send.mockRestore();
    }
  });
  it('sends exactly one normal sign-in, no credentials cookies/storage/refresh, and then explicit context', async () => {
    const send = vi.fn<typeof fetch>(async () => Response.json(session())),
      t = new SessionRecoveryReadTransport(send);
    expect(send).not.toHaveBeenCalled();
    await t.signIn('fixture-password', signal());
    expect(send.mock.calls[0]).toEqual([
      RECOVERY_REFERENCE.origin + '/auth/sign-in',
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-request-id': RECOVERY_READ_BINDING },
      }),
    ]);
    await expect(t.signIn('again', signal())).rejects.toThrow('ALREADY_USED');
    await t.context(signal());
    expect(send.mock.calls).toHaveLength(2);
    expect(send.mock.calls[1][1]).toEqual(
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        headers: {
          authorization: 'Bearer synthetic-memory-only-token',
          'x-request-id': RECOVERY_READ_BINDING,
        },
      }),
    );
  });
  it('rejects an arbitrary UUID or cohort before transport', async () => {
    const send = vi.fn(async () => Response.json(session())),
      t = new SessionRecoveryReadTransport(send);
    await t.signIn('fixture', signal());
    await expect(t.outcome('arbitrary', RECOVERY_REFERENCE.cohort, signal())).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(t.signedIn).toBe(false);
  });
  it('invalidates a late successful sign-in after context loss without allowing another attempt', async () => {
    let finish!: (r: Response) => void;
    const send = vi.fn(
        () =>
          new Promise<Response>((r) => {
            finish = r;
          }),
      ),
      t = new SessionRecoveryReadTransport(send),
      pending = t.signIn('fixture', signal());
    t.clear();
    finish(Response.json(session()));
    await expect(pending).rejects.toThrow('STALE_AUTH');
    expect(t.signedIn).toBe(false);
    expect(t.authAttempted).toBe(true);
  });
  it('clears the RAM credential on access denial with no automatic retry', async () => {
    const send = vi
        .fn()
        .mockResolvedValueOnce(Response.json(session()))
        .mockResolvedValueOnce(
          Response.json({ error: { code: 'NO_ACCESS', message: 'Denied' } }, { status: 403 }),
        ),
      t = new SessionRecoveryReadTransport(send);
    await t.signIn('fixture', signal());
    await expect(t.context(signal())).rejects.toThrow();
    expect(t.signedIn).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('retains the valid session for an independently unresolved own 404', async () => {
    const send = vi
        .fn()
        .mockResolvedValueOnce(Response.json(session()))
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: 'CHECKOUT_OUTCOME_UNKNOWN', message: 'Unknown' } },
            { status: 404 },
          ),
        ),
      t = new SessionRecoveryReadTransport(send);
    await t.signIn('fixture', signal());
    await expect(
      t.outcome(RECOVERY_REFERENCE.fence, RECOVERY_REFERENCE.cohort, signal()),
    ).rejects.toThrow();
    expect(t.signedIn).toBe(true);
  });
});
