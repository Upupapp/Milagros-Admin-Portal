import type { Environment } from './environment.types';

/**
 * The default settings: the production build and the unit tests. No API address, so local mode, and the
 * live Netlify demo keeps working unchanged until a backend is hosted. `ng serve` swaps in
 * `environment.api.ts` (angular.json, configuration `api`).
 */
export const environment: Environment = {
  apiBaseUrl: null,
  localMode: false,
};
