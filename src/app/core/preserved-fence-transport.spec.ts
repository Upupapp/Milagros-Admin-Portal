import { describe, it, expect, vi } from 'vitest';
import { PreservedFenceTransport } from './preserved-fence-transport';
import { RECOVERY_REFERENCE } from './session-recovery-model';
import { PRESERVED_FENCE_RAW } from './preserved-fence-fixture';
const signal = () => new AbortController().signal;
const session = () => ({
  token_type: 'Bearer',
  token: 'test-ram-only',
  identity_created: false,
  user: { id: RECOVERY_REFERENCE.actor, kind: 'staff', person_id: 'viewer' },
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
describe('fixed preserved fence native transport', () => {
  it('exposes no arbitrary command, context or outcome methods', () => {
    const t = new PreservedFenceTransport();
    expect('context' in t).toBe(false);
    expect('outcome' in t).toBe(false);
    expect('command' in t).toBe(false);
  });
  it('does not send or consume a command without fresh sign-in', async () => {
    const send = vi.fn<typeof fetch>(),
      t = new PreservedFenceTransport(send);
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('FRESH_SESSION');
    expect(send).not.toHaveBeenCalled();
    expect(t.attemptConsumed).toBe(false);
  });
  it('sends unchanged preserved raw bytes once, without cookie or redirect authority', async () => {
    const send = vi.fn<typeof fetch>(async () => Response.json(session()));
    const t = new PreservedFenceTransport(send);
    await t.signInOnce('fixture', signal());
    expect(send).toHaveBeenCalledTimes(1);
    await expect(t.submitPreservedFenceOnce()).resolves.toBe('delivery_observed');
    expect(send.mock.calls[1]).toEqual([
      RECOVERY_REFERENCE.origin + '/staff/synthetic-checkouts/commands',
      expect.objectContaining({
        method: 'POST',
        body: PRESERVED_FENCE_RAW,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        headers: expect.objectContaining({ authorization: 'Bearer test-ram-only' }),
      }),
    ]);
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('ALREADY_USED');
    t.clear();
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('ALREADY_USED');
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('consumes the attempt before an unresolved network call and never retries a lost response', async () => {
    let reject!: (error: Error) => void;
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(session()))
      .mockImplementationOnce(
        () =>
          new Promise((_, no) => {
            reject = no;
          }),
      );
    const t = new PreservedFenceTransport(send);
    await t.signInOnce('fixture', signal());
    const pending = t.submitPreservedFenceOnce();
    expect(t.attemptConsumed).toBe(true);
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('ALREADY_USED');
    reject(new Error('lost'));
    await expect(pending).rejects.toThrow('lost');
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('withholds a late response after local clear and retains the spent latch', async () => {
    let finish!: (reply: Response) => void;
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(session()))
      .mockImplementationOnce(
        () =>
          new Promise((ok) => {
            finish = ok;
          }),
      );
    const t = new PreservedFenceTransport(send);
    await t.signInOnce('fixture', signal());
    const pending = t.submitPreservedFenceOnce();
    t.clear();
    finish(Response.json({}));
    await expect(pending).rejects.toThrow('UNCERTAIN');
    expect(t.signedIn).toBe(false);
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('ALREADY_USED');
  });
  it('does not retry a rejected command or allow a second normal sign-in', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(session()))
      .mockResolvedValueOnce(new Response('', { status: 403 }));
    const t = new PreservedFenceTransport(send);
    await t.signInOnce('fixture', signal());
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('UNCERTAIN');
    await expect(t.submitPreservedFenceOnce()).rejects.toThrow('ALREADY_USED');
    await expect(t.signInOnce('again', signal())).rejects.toThrow('ALREADY_USED');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
