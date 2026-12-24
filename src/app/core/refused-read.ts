import { ApiError, describeError } from './api-client';

/**
 * Live run H2.TGT.2 (25 Dec 2026): one way to word a read that didn't come back. The server refusing it (403) is about
 * the person's access: "Not in your access", and never "Try again", which would ask for the same answer. Anything else
 * may pass, so it can be tried again.
 */
export const NOT_IN_ACCESS = 'Not in your access';

/** The server refused this read because of the person's access. */
export const isRefused = (e: unknown): boolean => e instanceof ApiError && e.status === 403;

/** For a part of a page with its own states: refused by access, or failed for now. */
export const failedState = (e: unknown): { state: 'denied' | 'failed' } => ({ state: isRefused(e) ? 'denied' : 'failed' });

/** One line for a read that didn't come back: "Not in your access.", or what went wrong. */
export const readProblem = (e: unknown, failed = describeError(e)): string => (isRefused(e) ? NOT_IN_ACCESS + '.' : failed);
