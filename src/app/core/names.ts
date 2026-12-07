/**
 * The portal's one helper for people's names (standards batch 2, owner, 6 Dec 2026). Every place that builds a
 * person's name from its parts goes through here:
 *
 * - `personName`: lists, cards, subtitles and sentences. "Juan P. Dela Cruz Jr.": the middle name as its initial.
 * - `personNameFull`: the person's own record, the "Name" field of a detail view, certificates. "Juan Pedro Dela Cruz Jr."
 * - `personNameSorted`: lists sorted by surname and one-column exports. "Dela Cruz, Juan Pedro Jr."
 *
 * Missing parts are skipped, with no double spaces and no stray comma. Case is kept as stored ("dela Cruz" stays
 * "dela Cruz"); only the middle initial is a capital letter. Upper case is for printed certificates and the Resident ID
 * card, which do it themselves. A name that is one string with no parts ("Sample Resident 04", "MSWDO Staff 2") is shown
 * as it is: pass it as `name`.
 */

/** A person's name in parts, as the server sends them (snake_case) or as the portal's forms hold them (camelCase). */
export interface NameParts {
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  suffix?: string | null;
  /** The whole name as one string, used when there are no parts. */
  name?: string | null;
}

/** One part, trimmed, inner spaces collapsed, and a stray comma or full stop at either end of a suffix dropped. */
const clean = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
const cleanSuffix = (v: string | null | undefined) => clean(v).replace(/^,\s*/, '').replace(/,$/, '').trim();

function partsOf(p: NameParts) {
  return {
    first: clean(p.first_name ?? p.firstName),
    middle: clean(p.middle_name ?? p.middleName),
    last: clean(p.last_name ?? p.lastName),
    suffix: cleanSuffix(p.suffix),
    whole: clean(p.name),
  };
}

const join = (...xs: string[]) => xs.filter(Boolean).join(' ');

/** "Pedro" → "P.", "P." → "P.", "dela Cruz" → "D.": the first letter of the middle name, as a capital, with a dot. */
export function middleInitial(middle: string | null | undefined): string {
  const m = /\p{L}/u.exec(clean(middle));
  return m ? m[0].toUpperCase() + '.' : '';
}

/** "Juan P. Dela Cruz Jr.": the name people read in lists, cards and sentences. */
export function personName(p: NameParts): string {
  const n = partsOf(p);
  return join(n.first, middleInitial(n.middle), n.last, n.suffix) || n.whole;
}

/** "Juan Pedro Dela Cruz Jr.": the person's own record and the "Name" field of a detail view. */
export function personNameFull(p: NameParts): string {
  const n = partsOf(p);
  return join(n.first, n.middle, n.last, n.suffix) || n.whole;
}

/** "Dela Cruz, Juan Pedro Jr.": lists sorted by surname and one-column exports. */
export function personNameSorted(p: NameParts): string {
  const n = partsOf(p);
  const rest = join(n.first, n.middle, n.suffix);
  if (n.last && rest) return n.last + ', ' + rest;
  return n.last || rest || n.whole;
}
