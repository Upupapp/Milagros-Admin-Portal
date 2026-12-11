import { dateTime } from './dates';
import { plainKey } from './plain-words';

/**
 * Any saved record (a profile, a plan, a contact, a history snapshot, someone's unsaved input) as rows of plain
 * words for staff, instead of raw JSON (E2E 11 Dec 2026: "a normal person wouldn't understand that").
 *
 * - Keys become words ("receiving_centre" → "Receiving center"); key-like values do too ("needs_validation").
 * - Ids, versions, hashes and fingerprints are left out: they mean nothing to a person.
 * - Times read as dates ("11 Dec 2026, 8:14 PM"); true/false read Yes/No; empty reads "Not recorded".
 * - Lists of records are numbered by what names them (name, title, label…), otherwise "Item 1", "Item 2".
 */
export interface PlainRow {
  label: string;
  /** Empty for a heading row whose details follow at depth + 1. */
  value: string;
  depth: number;
}

const HIDDEN =
  /^(id|uuid|version|etag|hash|sha256|fingerprint|client_uuid|dependency_revision|token_version|schema_version)$|(_id|_ids|_uuid|_uuids|_hash|_sha256|_fingerprint|_version|_token)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A code: one lower-case word or words joined by underscores ("active", "needs_validation"). */
const KEYLIKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
/** An action code such as "coordination.edit" or "centre_profile.share_public". */
const DOTTED = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const NAMES = ['name', 'title', 'label', 'display_name', 'kind', 'action', 'type'];
const LABELS: Record<string, string> = {
  created_at: 'Created',
  updated_at: 'Last updated',
  recorded_at: 'Recorded',
  checked_at: 'Checked',
  expires_at: 'Expires',
  pwd: 'Person with disability',
  sms_text: 'Text message',
  push_text: 'App notification',
  body: 'Message text',
};
const MAX_DEPTH = 5;

/** The portal spells it the American way (QA, 10 Dec 2026). */
function american(w: string): string {
  return w.replace(/\bcentre/g, 'center').replace(/\bCentre/g, 'Center');
}
function label(key: string): string {
  return LABELS[key] ?? american(plainKey(key));
}

/** A single value in words, or null when it is an id and should not be shown at all. */
export function plainValue(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return 'Not recorded';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString('en-PH') : 'Not recorded';
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return 'Not recorded';
  if (UUID.test(s)) return null;
  if (ISO.test(s) || DAY.test(s)) return dateTime(s) || s;
  if (KEYLIKE.test(s) && s.length <= 60) return american(plainKey(s));
  if (DOTTED.test(s) && s.length <= 80) return american(plainKey(s.replace(/\./g, '_')));
  return s;
}

/** What names a record in a list, and the key it came from (left out of its rows so it isn't said twice). */
function nameOf(o: Record<string, unknown>, i: number): [string, string] {
  for (const k of NAMES) {
    const v = o[k];
    if (typeof v === 'string' && v.trim() && !UUID.test(v)) return [plainValue(v) ?? `Item ${i + 1}`, k];
  }
  return [`Item ${i + 1}`, ''];
}

function walk(value: unknown, key: string, depth: number, out: PlainRow[]) {
  if (key && HIDDEN.test(key)) return;
  if (Array.isArray(value)) {
    if (!value.length) {
      if (key) out.push({ label: label(key), value: 'None', depth });
      return;
    }
    if (value.every((v) => v === null || typeof v !== 'object')) {
      const words = value.map(plainValue).filter((w): w is string => w !== null);
      if (words.length) out.push({ label: key ? label(key) : 'Items', value: words.join(', '), depth });
      return;
    }
    const at = key ? (out.push({ label: label(key), value: '', depth }), depth + 1) : depth;
    value.forEach((item, i) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const [name, from] = nameOf(item as Record<string, unknown>, i);
        const rest = Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([k]) => k !== from));
        if (!Object.keys(rest).some((k) => !HIDDEN.test(k))) {
          if (from) out.push({ label: `Item ${i + 1}`, value: name, depth: at }); // only a name: say it on one line
          return;
        }
        out.push({ label: name, value: '', depth: at });
        if (at + 1 <= MAX_DEPTH) walk(rest, '', at + 1, out);
      } else {
        const w = plainValue(item);
        if (w !== null) out.push({ label: `Item ${i + 1}`, value: w, depth: at });
      }
    });
    return;
  }
  if (value && typeof value === 'object') {
    const all = Object.entries(value as Record<string, unknown>);
    const entries = all.filter(([k]) => !HIDDEN.test(k));
    if (all.length && !entries.length) return; // only ids: nothing for a person to read
    const at = key ? (out.push({ label: label(key), value: entries.length ? '' : 'Not recorded', depth }), depth + 1) : depth;
    if (at > MAX_DEPTH) return;
    for (const [k, v] of entries) walk(v, k, at, out);
    return;
  }
  const w = plainValue(value);
  if (w !== null) out.push({ label: key ? label(key) : 'Value', value: w, depth });
}

/** The rows for a record. A heading with nothing shown under it (all ids) is dropped. */
export function plainRows(value: unknown): PlainRow[] {
  let rows: PlainRow[] = [];
  walk(value, '', 0, rows);
  for (let n = -1; n !== rows.length;) {
    n = rows.length;
    rows = rows.filter((r, i) => r.value !== '' || (rows[i + 1]?.depth ?? -1) > r.depth);
  }
  return rows;
}
