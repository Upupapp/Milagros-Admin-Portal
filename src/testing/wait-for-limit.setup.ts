import { vi } from 'vitest';

/**
 * `vi.waitFor` gives up after 1 s unless a spec says otherwise. That passes on a quiet machine and fails on a busy
 * one (the pre-push run, with a build or a browser open), so a push whose code was fine failed on whichever spec
 * was slowest that time. Here it gets the same 20 s limit as `until()`; a spec that sets its own limit keeps it.
 * Loaded before every spec through `setupFiles` in angular.json.
 */
const waitFor = vi.waitFor;
const LIMIT = 20000;
vi.waitFor = ((callback, options) =>
  waitFor(
    callback,
    options === undefined ? { timeout: LIMIT } : typeof options === 'number' ? options : { timeout: LIMIT, ...options },
  )) as typeof vi.waitFor;
