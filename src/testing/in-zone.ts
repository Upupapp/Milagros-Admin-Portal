/** The test runner's process environment (the browser zone of a jsdom test is Node's `TZ`). */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

/**
 * Runs a test with the clock in another time zone (as a browser outside Manila would be), then puts it back. A test
 * that relies on it should first check that the zone took effect, e.g. that local noon is not 04:00 UTC.
 */
export async function inZone(zone: string, run: () => Promise<void> | void): Promise<void> {
  const before = env['TZ'];
  env['TZ'] = zone;
  try {
    await run();
  } finally {
    if (before === undefined) delete env['TZ'];
    else env['TZ'] = before;
  }
}
