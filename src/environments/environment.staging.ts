import type { Environment } from './environment.types';

/** Explicit staging target; no local sample fallback. Endpoint readiness is a separate gate. */
export const environment: Environment = {
  apiBaseUrl: 'https://milagros-api.staging.lguids.com.ph/api/v1',
  localMode: false,
  requireApi: true,
};
