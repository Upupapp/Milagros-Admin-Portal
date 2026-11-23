import { until } from '../../testing/until';
import { RefreshSync, Rotation, RotationMessage, fingerprint } from './refresh-sync';
import { browser } from '../../testing/fake-tabs';

/** A server whose refresh tokens are single use, like the backend. */
function server() {
  let n = 0;
  const spent = new Set<string>();
  let calls = 0;
  let reused = false;
  return {
    get calls() {
      return calls;
    },
    get reused() {
      return reused;
    },
    refresh:
      (from: string, delay = 30) =>
      async (): Promise<Rotation | null> => {
        calls++;
        await new Promise((r) => setTimeout(r, delay));
        if (spent.has(from)) {
          reused = true;
          return null;
        }
        spent.add(from);
        n++;
        return { from, token: 'at-' + n, expiresAt: null, refreshToken: 'rt-' + n, refreshExpiresAt: null };
      },
  };
}

describe('RefreshSync (token refresh across tabs)', () => {
  it('lets only one of two tabs with the same refresh token rotate it; the other takes the new tokens', async () => {
    const b = browser();
    const api = server();
    const a = b.tab();
    const c = b.tab();
    const [ra, rc] = await Promise.all([a.rotate('s1', 'rt-0', api.refresh('rt-0')), c.rotate('s1', 'rt-0', api.refresh('rt-0'))]);
    expect(api.calls).toBe(1);
    expect(api.reused).toBe(false);
    expect(rc).toMatchObject({ token: ra?.token, refreshToken: ra?.refreshToken });
    expect(ra?.refreshToken).toBe('rt-1');
  });

  it('tells idle tabs about a rotation, so they never send the spent token', async () => {
    const b = browser();
    const api = server();
    const a = b.tab();
    const idle = b.tab();
    const heard: RotationMessage[] = [];
    idle.onRotated((m) => heard.push(m));
    await a.rotate('s1', 'rt-0', api.refresh('rt-0'));
    await until(() => heard.length > 0);
    expect(heard).toEqual([expect.objectContaining({ sid: 's1', from: 'rt-0', token: 'at-1', refreshToken: 'rt-1' })]);
    // Later the idle tab still holds rt-0 (say it missed adopting it): it gets the handed-over result, no call.
    expect(await idle.rotate('s1', 'rt-0', api.refresh('rt-0'))).toEqual(expect.objectContaining({ refreshToken: 'rt-1' }));
    expect(api.calls).toBe(1);
  });

  it('keeps tokens out of localStorage: only the lock and a fingerprint marker', async () => {
    const b = browser();
    const a = b.tab();
    await a.rotate('s1', 'rt-secret-0', server().refresh('rt-secret-0'));
    const all = [...b.data.entries()].map(([k, v]) => k + v).join(' ');
    expect(all).not.toContain('rt-secret-0');
    expect(all).not.toContain('at-1');
    expect(all).not.toContain('rt-1');
    expect(all).toContain(fingerprint('rt-secret-0'));
    expect([...b.data.keys()].some((k) => k.includes('refresh-lock'))).toBe(false); // released
  });

  it('a tab that was still loading when the rotation went out asks for it and gets it', async () => {
    const b = browser();
    const api = server();
    const a = b.tab();
    await a.rotate('s1', 'rt-0', api.refresh('rt-0'));
    await a.rotate('s1', 'rt-1', api.refresh('rt-1')); // and again later
    const late = b.tab(); // opened after both messages went out, still holding rt-0
    const r = await late.rotate('s1', 'rt-0', api.refresh('rt-0'));
    expect(r).toEqual(expect.objectContaining({ refreshToken: 'rt-2', token: 'at-2' })); // jumps to the newest
    expect(api.calls).toBe(2);
    expect(api.reused).toBe(false);
  });

  it('does not reuse a token another tab spent when the hand-over never arrives: gives up instead', async () => {
    const b = browser();
    const api = server();
    const a = b.tab();
    const deaf = b.tab({ bus: false }); // no channel, so it never hears
    await a.rotate('s1', 'rt-0', api.refresh('rt-0'));
    expect(await deaf.rotate('s1', 'rt-0', api.refresh('rt-0'))).toBeNull();
    expect(api.calls).toBe(1);
    expect(api.reused).toBe(false); // the server never saw rt-0 twice, so the other tab stays signed in
  });

  it('keeps sessions apart: tabs with different session ids refresh on their own', async () => {
    const b = browser();
    const api = server();
    const [r1, r2] = await Promise.all([b.tab().rotate('s1', 'x-0', api.refresh('x-0')), b.tab().rotate('s2', 'y-0', api.refresh('y-0'))]);
    expect(api.calls).toBe(2);
    expect(r1?.refreshToken).not.toBe(r2?.refreshToken);
  });

  it('takes over a lock left by a closed tab once it expires', async () => {
    const b = browser();
    b.data.set('milagros-admin.refresh-lock.v1:s1', JSON.stringify({ tab: 'gone', until: Date.now() + 100 }));
    const api = server();
    const r = await b.tab().rotate('s1', 'rt-0', api.refresh('rt-0'));
    expect(r?.refreshToken).toBe('rt-1');
    expect(api.calls).toBe(1);
  });

  it('works alone when there is no localStorage or channel', async () => {
    const api = server();
    const t = new RefreshSync({ storage: null, bus: null });
    expect((await t.rotate('s1', 'rt-0', api.refresh('rt-0')))?.refreshToken).toBe('rt-1');
    expect(await t.rotate('s1', 'rt-0', api.refresh('rt-0'))).toEqual(expect.objectContaining({ refreshToken: 'rt-1' })); // remembered
    expect(api.calls).toBe(1);
  });

  it('reports a failed refresh as null and shares nothing', async () => {
    const b = browser();
    const heard: RotationMessage[] = [];
    b.tab().onRotated((m) => heard.push(m));
    expect(await b.tab().rotate('s1', 'rt-0', async () => null)).toBeNull();
    // Messages arrive in the order they were sent: once a later rotation is heard, the failed one has said all it will.
    await b.tab().rotate('s2', 'x-0', server().refresh('x-0'));
    await until(() => heard.length > 0);
    expect(heard).toEqual([expect.objectContaining({ sid: 's2' })]);
  });
});
