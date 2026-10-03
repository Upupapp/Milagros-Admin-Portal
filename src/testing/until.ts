/**
 * Waits until something is true, checking every few milliseconds, instead of waiting a fixed time.
 * A fixed wait passes on a quiet machine and fails on a busy one; this waits only as long as it takes.
 * Used by the specs only.
 */
export async function until(ready: () => boolean, tick: () => void = () => {}, limit = 20000): Promise<void> {
  const start = Date.now();
  for (;;) {
    tick();
    if (ready()) return;
    if (Date.now() - start > limit) throw new Error('until(): the condition was still false after ' + limit + ' ms');
    await new Promise((r) => setTimeout(r, 15));
  }
}
