import { defineConfig } from 'vitest/config';

// The long flow specs take about 3 s each on a quiet machine. Vitest's default limit is 5 s, so a busy
// machine (another build, a second gate) pushed them over and failed a push whose code was fine.
// 60 s is well past any real run and still stops a test that truly hangs.
export default defineConfig({
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
});
