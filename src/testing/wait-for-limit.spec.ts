import { describe, expect, it, vi } from 'vitest';

describe('vi.waitFor in the specs (wait-for-limit.setup.ts)', () => {
  it('waits past Vitest’s own 1 s limit, so a busy machine does not fail a spec whose code is fine', async () => {
    const start = performance.now();
    await vi.waitFor(() => expect(performance.now() - start).toBeGreaterThan(1500));
  });

  it('keeps a limit a spec sets itself', async () => {
    await expect(vi.waitFor(() => expect(false).toBe(true), { timeout: 100 })).rejects.toThrow();
  });
});
