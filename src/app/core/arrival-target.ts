/** Exact new isolated readiness pair. This identity is NOT the web proxy's origin. */
export const ARRIVAL_TARGET: Readonly<{ api: string; cohort: string; commandsReleased: boolean }> =
  Object.freeze({
    api: 'http://127.0.0.1:3017/api/v1',
    cohort: '357fb5ea-0159-49e8-9815-daac0a35f5ce',
    commandsReleased: false,
  });
