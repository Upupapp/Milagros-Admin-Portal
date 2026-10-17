import { vi } from 'vitest';
import { RefreshSync, SyncMessage } from './refresh-sync';

describe('connected refresh namespaces', () => {
  class Channel {
    static all: Channel[] = [];
    onmessage: ((e: { data: SyncMessage }) => void) | null = null;
    constructor(readonly name: string) { Channel.all.push(this); }
    postMessage(data: SyncMessage) {
      for (const c of Channel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data });
    }
    close() { Channel.all = Channel.all.filter(c => c !== this); }
  }
  const tabs: RefreshSync[] = [];
  beforeEach(() => { localStorage.clear(); Channel.all = []; vi.stubGlobal('BroadcastChannel', Channel); });
  afterEach(() => { tabs.splice(0).forEach(t => t.close()); vi.unstubAllGlobals(); localStorage.clear(); });
  const tab = (namespace?: string) => {
    const t = new RefreshSync({ namespace, stepMs: 1, handoffMs: 5 }); tabs.push(t); return t;
  };
  const rotation = (token: string) => ({ from: 'SAME_REFRESH', token, expiresAt: null, refreshToken: token + '_REFRESH', refreshExpiresAt: null });

  it('separates channels, spent markers and locks even for identical SID/from tokens', async () => {
    const a = tab('https://a.example/api/v1'), b = tab('https://b.example/api/v1');
    const heard = vi.fn(); b.onRotated(heard);
    let release!: () => void;
    const pending = a.rotate('SAME_SID', 'SAME_REFRESH', async () => {
      await new Promise<void>(r => { release = r; }); return rotation('A_ACCESS');
    });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const other = vi.fn(async () => rotation('B_ACCESS'));
    expect((await b.rotate('SAME_SID', 'SAME_REFRESH', other))?.token).toBe('B_ACCESS');
    expect(other).toHaveBeenCalledTimes(1); expect(heard).not.toHaveBeenCalled();
    release(); await pending; expect(heard).not.toHaveBeenCalled();
    expect(new Set(Channel.all.map(c => c.name)).size).toBe(2);
    const records = Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]);
    expect(records).toHaveLength(2);
    expect(records.some(([k]) => k?.includes(encodeURIComponent('https://a.example/api/v1')))).toBe(true);
    expect(JSON.stringify(records)).not.toContain('A_ACCESS');
    expect(JSON.stringify(records)).not.toContain('B_ACCESS');
  });

  it('shares rotation only with the same backend and leaves default channel separate', async () => {
    const a = tab('https://a.example/api/v1'), same = tab('https://a.example/api/v1'), legacy = tab();
    const wrong = vi.fn(); legacy.onRotated(wrong);
    await a.rotate('SAME_SID', 'SAME_REFRESH', async () => rotation('A_ACCESS'));
    const refresh = vi.fn(async () => rotation('UNEXPECTED'));
    expect((await same.rotate('SAME_SID', 'SAME_REFRESH', refresh))?.token).toBe('A_ACCESS');
    expect(refresh).not.toHaveBeenCalled(); expect(wrong).not.toHaveBeenCalled();
    expect(Channel.all.at(-1)?.name).toBe('milagros-admin.refresh.v1');
  });
});
