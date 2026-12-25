/** Reference only. Private submitted fields and executable retries stay in memory. */
export interface CommandPendingReference {
  action: string;
  target: string | null;
  client_uuid: string;
  started_at: string;
  /** The incident number the action was about ("IR-2026-0004"), so the card can say it in words. Not private. */
  ref?: string;
}

/** UI review FE-02: each command kind in staff words, for the pending card and its toasts. */
export const COMMAND_ACTION_WORDS: Record<string, string> = {
  create: 'new report',
  edit: 'edit',
  disaster: 'disaster link',
  verify: 'validation',
  dispatch: 'dispatch',
  cancel: 'dispatch cancellation',
  response: 'response update',
  handoff: 'handover',
  closure: 'closure proposal',
  review: 'closure review',
  adopt: 'older-app report adoption',
  acknowledge: 'confirmation of the handover',
  arrive: 'arrival record',
  receive: 'receiving record',
  admission: 'admission review',
  'resource-create': 'new resource',
  'resource-edit': 'change to a team or asset',
  readiness: 'readiness check',
};

/** "closure review of IR-2026-0004", or "last action" for a kind this page does not know. */
export function commandActionWords(reference: Pick<CommandPendingReference, 'action' | 'ref'>): string {
  const words = COMMAND_ACTION_WORDS[reference.action] ?? 'last action';
  return reference.ref ? words + ' of ' + reference.ref : words;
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
  const reference: CommandPendingReference = {
    action: value.action,
    target: value.target,
    client_uuid: value.client_uuid,
    started_at: value.started_at,
  };
  if (typeof value.ref === 'string' && value.ref) reference.ref = value.ref;
  return reference;
}
