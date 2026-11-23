/** Reference only. Private submitted fields and executable retries stay in memory. */
export interface CommandPendingReference {
  action: string;
  target: string | null;
  client_uuid: string;
  started_at: string;
}

export function commandPendingKey(environment: string, account: string, acting: string) {
  return 'milagros.command.pending.v1:' + encodeURIComponent(JSON.stringify([environment, account, acting]));
}

export function readCommandPending(key: string): CommandPendingReference | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (
    !value ||
    typeof value.action !== 'string' ||
    !(value.target === null || typeof value.target === 'string') ||
    typeof value.client_uuid !== 'string' ||
    typeof value.started_at !== 'string'
  ) {
    throw new Error('Invalid pending command reference');
  }
  return { action: value.action, target: value.target, client_uuid: value.client_uuid, started_at: value.started_at };
}
