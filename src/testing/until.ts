/**
 * Waits until something is true, checking every few milliseconds, instead of waiting a fixed time.
 * A fixed wait passes on a quiet machine and fails on a busy one; this waits only as long as it takes.
 * Used by the specs only. It measures its limit with `performance.now()`, so a spec that pins `Date` still times out.
 */
export async function until(ready: () => boolean, tick: () => void = () => {}, limit = 20000): Promise<void> {
  const start = performance.now();
  for (;;) {
    tick();
    if (ready()) return;
    if (performance.now() - start > limit) throw new Error('until(): the condition was still false after ' + limit + ' ms');
    await new Promise((r) => setTimeout(r, 15));
  }
}
