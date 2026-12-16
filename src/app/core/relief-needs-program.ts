import { ApiError } from './api-client';

/**
 * Flow 3 (16 Dec 2026): Past relief and the decision are checked against the program chosen in step 2. Before a
 * program is chosen the server answers with COVERAGE_MAPPING_REQUIRED (older servers: MAPPING_REQUIRED); the page then
 * says so plainly and links back to step 2 instead of showing the server's wording and a Try again button.
 */
export const NEEDS_PROGRAM =
  'Choose a program for this request first. Past relief and the decision are checked against the program you choose.';
export function needsProgram(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'COVERAGE_MAPPING_REQUIRED' || error.code === 'MAPPING_REQUIRED');
}
