import type { Environment } from './environment.types';

/** One connected local candidate. The local portal server proxies this address to the backend on port 3000 (its default `npm run dev`). */
export const environment: Environment = { apiBaseUrl: '/api/v1', localMode: false, requireApi: true };
