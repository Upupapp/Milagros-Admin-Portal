import type { DamageContent } from './damage-api';

/**
 * Matrix G N26 (24 Dec 2026): what was typed on a saved damage report and not saved yet stays through a reload of the
 * tab, then goes once it is saved, sent or replaced. Kept in this tab's session only (never the browser's lasting
 * storage), under the person and the report, and only for the saved version it was typed on.
 */
const PREFIX = 'milagros-admin.damage-draft.';
interface Kept {
  version: number;
  data: DamageContent;
}
const key = (person: string, id: string) => PREFIX + person + '.' + id;

export function keepDamageDraft(person: string, id: string, version: number, data: DamageContent) {
  try {
    sessionStorage.setItem(key(person, id), JSON.stringify({ version, data } satisfies Kept));
  } catch {
    // Without session storage the typing lasts until the page is left, as before.
  }
}

/** The typing kept for this saved version, or null (none, or typed on another version, which is then dropped). */
export function keptDamageDraft(person: string, id: string, version: number): DamageContent | null {
  try {
    const raw = sessionStorage.getItem(key(person, id));
    if (!raw) return null;
    const kept = JSON.parse(raw) as Kept;
    if (kept.version === version && kept.data && Array.isArray(kept.data.categories) && Array.isArray(kept.data.needs)) return kept.data;
    sessionStorage.removeItem(key(person, id));
  } catch {
    /* nothing kept */
  }
  return null;
}

export function dropDamageDraft(person: string, id: string) {
  try {
    sessionStorage.removeItem(key(person, id));
  } catch {
    /* nothing kept */
  }
}
