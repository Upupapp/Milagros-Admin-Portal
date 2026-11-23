import { isStaleBuildError, reloadForNewBuild } from './stale-build';

class Mem {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe('stale build after a deploy', () => {
  it('recognises a page file that could not be loaded, in each browser', () => {
    expect(isStaleBuildError(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js'))).toBe(true);
    expect(isStaleBuildError(new TypeError('error loading dynamically imported module: https://x/chunk-AB12.js'))).toBe(true);
    expect(isStaleBuildError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleBuildError({ name: 'ChunkLoadError', message: 'Loading chunk 12 failed.' })).toBe(true);
  });

  it('leaves other navigation errors alone', () => {
    expect(isStaleBuildError(new Error('Cannot match any routes. URL Segment: x'))).toBe(false);
    expect(isStaleBuildError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isStaleBuildError(null)).toBe(false);
  });

  it('reloads the requested address once, and not again for a minute (no loop during an outage)', () => {
    const storage = new Mem();
    const went: string[] = [];
    let t = 1_000_000;
    const deps = { storage, now: () => t, assign: (u: string) => went.push(u) };
    expect(reloadForNewBuild('/tulong/applications', deps)).toBe(true);
    expect(reloadForNewBuild('/tulong/applications', deps)).toBe(false);
    expect(reloadForNewBuild('/dokyu/requests', deps)).toBe(true);
    t += 61_000;
    expect(reloadForNewBuild('/tulong/applications', deps)).toBe(true);
    expect(went).toEqual(['/tulong/applications', '/dokyu/requests', '/tulong/applications']);
  });

  it('still reloads when storage is blocked', () => {
    const went: string[] = [];
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(reloadForNewBuild('/x', { storage: blocked, assign: (u) => went.push(u) })).toBe(true);
    expect(went).toEqual(['/x']);
  });
});
