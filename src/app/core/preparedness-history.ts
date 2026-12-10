import { plainKey } from './plain-words';

/**
 * A barangay preparedness history event's reason, in words staff read (Audit history A, owner, 10 Dec 2026). The server
 * writes `edit:<changed fields>:reopened:<planning areas>` for a save (both lists may be empty), and `publish` or
 * `withdraw` for publication. A field or area the lists below do not know reads as its words in sentence case; any
 * other reason is shown as it is.
 */
export interface HistoryReason {
  kind: 'evidence' | 'saved' | 'publish' | 'withdraw' | 'other';
  title: string;
  detail: string;
  /** The changed fields, by name. */
  fields: string[];
  /** The planning areas the change reopened. */
  reopened: string[];
}

export const HISTORY_FIELD_LABELS: Record<string, string> = {
  hazard: 'Hazard',
  risk: 'Risk category',
  source: 'Evidence source',
  assessed_on: 'Assessed on',
  method: 'Method',
  expires_on: 'Review expiry',
  exposed_households: 'Exposed households',
  vulnerable_groups: 'Vulnerable groups',
  household_refs: 'Household references',
  assets: 'Assets',
  assets_source: 'Asset source',
  capacity: 'Capacity',
  capacity_source: 'Capacity source',
  gaps: 'Gaps',
};

/** The five planning areas. "Centers" as the portal spells it everywhere else (QA, 10 Dec 2026). */
export const HISTORY_AREA_LABELS: Record<string, string> = {
  assistance: 'Assistance',
  response: 'Response',
  centres: 'Centers',
  relief: 'Relief',
  communication: 'Communication',
};

const list = (s: string | undefined, labels: Record<string, string>) =>
  (s ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => labels[k] ?? plainKey(k));

export function readHistoryReason(reason: string | null | undefined): HistoryReason {
  const raw = (reason ?? '').trim();
  const key = raw.toLowerCase();
  if (key === 'publish')
    return { kind: 'publish', title: 'Published', detail: 'The current version became visible.', fields: [], reopened: [] };
  if (key === 'withdraw')
    return { kind: 'withdraw', title: 'Publication withdrawn', detail: 'The assessment is no longer visible.', fields: [], reopened: [] };
  const edit = /^edit:([^:]*)(?::reopened:([^:]*))?$/i.exec(raw);
  if (edit) {
    const fields = list(edit[1], HISTORY_FIELD_LABELS),
      reopened = list(edit[2], HISTORY_AREA_LABELS);
    const detail = reopened.length ? 'Reopened planning checks: ' + reopened.join(', ') + '.' : 'No planning checks reopened.';
    if (!fields.length) return { kind: 'saved', title: 'Saved, no evidence changed', detail, fields, reopened };
    const title = 'Evidence edited · ' + fields.length + (fields.length === 1 ? ' field' : ' fields');
    return { kind: 'evidence', title, detail, fields, reopened };
  }
  return { kind: 'other', title: raw ? plainKey(raw) : 'Change recorded', detail: '', fields: [], reopened: [] };
}
