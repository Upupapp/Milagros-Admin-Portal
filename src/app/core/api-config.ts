import { InjectionToken } from '@angular/core';
import { environment } from '../../environments/environment';
import type { Environment } from '../../environments/environment.types';

/** How the portal gets its data and access: from the backend (`api`) or from the built-in samples (`local`). */
export interface ApiConfig {
  mode: 'api' | 'local';
  /** The backend's `/api/v1` address, without a trailing slash. `null` in local mode. */
  baseUrl: string | null;
}

/** Local mode when forced by the flag, or when no API address is configured; otherwise the API. */
export function resolveApiConfig(env: Environment): ApiConfig {
  const base = env.apiBaseUrl?.trim().replace(/\/+$/, '') || null;
  if (env.requireApi && (!base || env.localMode)) throw new Error('An API connection is required for this build.');
  if (env.localMode || !base) return { mode: 'local', baseUrl: null };
  return { mode: 'api', baseUrl: base };
}

export const API_CONFIG = new InjectionToken<ApiConfig>('API_CONFIG', {
  providedIn: 'root',
  factory: () => resolveApiConfig(environment),
});
