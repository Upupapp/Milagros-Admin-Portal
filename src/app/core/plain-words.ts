import { PHASE_LABELS } from './status';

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
  name_birthdate_barangay: 'Same name, date of birth and barangay',
  municipality_public: 'Municipality public',
  kg: 'kg',
  // QA (10 Dec 2026): the portal spells it the American way everywhere else.
  centres: 'Centers',
  centre: 'Center',
  centre_readiness: 'Center readiness',
};
const KEY = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

export function plainKey(k: string | null | undefined): string {
  if (k === null || k === undefined || k === '') return '';
  if (WORDS[k]) return WORDS[k];
  if (!KEY.test(k)) return k;
  const w = k.replace(/_/g, ' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
}
