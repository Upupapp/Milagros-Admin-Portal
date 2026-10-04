import type { Environment } from './environment.types';

/**
 * `ng serve` (and `ng build --configuration api`): talk to the Milagros backend.
 * `/api/v1` is relative, so the dev server proxies it to the backend (`proxy.conf.json`, default
 * http://127.0.0.1:3000) and the browser never needs CORS. For a backend on another host, put its full
 * address here, for example `http://192.168.1.20:3000/api/v1`, and add this portal's origin to the
 * backend's `CORS_ORIGINS`.
 */
export const environment: Environment = {
  apiBaseUrl: '/api/v1',
  localMode: false,
};
