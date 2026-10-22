import type { Environment } from './environment.types';

/** Explicit historical local/demo and unit-test settings.
 * The default connected build replaces this file with environment.consolidated.ts.
 * This local environment supplies no backend integration or deployment evidence.
 */
export const environment: Environment = {
  apiBaseUrl: null,
  localMode: true,
};
