import { PHASE_LABELS } from './incident-register-api';

/**
 * QA9-02: server keys in plain words wherever a page shows one (option labels, reasons, checks). A key the list does not
 * know reads as its words in sentence case ("needs_information" → "Needs information"); anything that is not a key is
 * shown as it is. Values sent back to the server stay the keys.
 */
const WORDS: Record<string, string> = {
  ...PHASE_LABELS,
  walk_in: 'Walk-in',
  readiness_missing_or_expired: 'Readiness missing or expired',
  roster_checked: 'Roster checked',
  equipment_checked: 'Equipment checked',
  comms_checked: 'Communications checked',
  name_birthdate_barangay: 'Same name, birth date and barangay',
  municipality_public: 'Municipality public',
  kg: 'kg',
};
const KEY = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

export function plainKey(k: string | null | undefined): string {
  if (k === null || k === undefined || k === '') return '';
  if (WORDS[k]) return WORDS[k];
  if (!KEY.test(k)) return k;
  const w = k.replace(/_/g, ' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** An ISO timestamp as a Manila date and time ("11 Nov 2026, 4:09 PM"); anything else is shown as it is. */
export function manilaDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(iso) || !Number.isFinite(t)) return iso;
  return new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(t));
}
