import { defineConfig } from 'vitest/config';

// The long flow specs take about 3 s each on a quiet machine. Vitest's default limit is 5 s, so a busy
// machine (another build, a second gate) pushed them over and failed a push whose code was fine.
// 60 s is well past any real run and still stops a test that truly hangs.
// The spec files share one module registry per worker (the Angular builder runs Vitest without isolation), so a
// global one spec stubs (`vi.stubGlobal`: fetch, XMLHttpRequest, BroadcastChannel) is put back before every test,
// whether or not that spec remembered to.
export default defineConfig({
  test: { testTimeout: 60_000, hookTimeout: 60_000, unstubGlobals: true },
});
