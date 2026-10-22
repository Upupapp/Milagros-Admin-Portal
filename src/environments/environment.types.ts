/**
 * Build-time settings, set per build in `environment.ts` (default) and `environment.api.ts` (`ng serve`).
 *
 * - `apiBaseUrl`: where the Milagros backend's `/api/v1` lives. `null` means no backend is configured,
 *   so the portal runs on its built-in sample data (local mode).
 * - `localMode`: forces the sample-data mode even when an API is configured (a demo with no server).
 */
export interface Environment {
  apiBaseUrl: string | null;
  localMode: boolean;
  /** Consolidated connected builds must never select the sample data mode. */
  requireApi?: boolean;
}
