import { ApiError } from './api-client';

/**
 * No clear answer came back (desk checks X2 to X4, 25 Dec 2026): the signal dropped, it timed out or the server failed
 * part way, so the record may already be made. The page then keeps the reference and the very same details and sends them
 * again: the server makes the record once. Any other answer is a definite no, and the next try is a new request.
 */
export const noAnswer = (e: unknown): boolean =>
  !(e instanceof ApiError) || e.status === 0 || e.status === 408 || e.status >= 500 || !e.code;
