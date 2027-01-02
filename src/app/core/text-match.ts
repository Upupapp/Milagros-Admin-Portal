/**
 * Word search shared by the Sakuna staff guide and Help & FAQ (owner, 18 Dec 2026): a word typed matches the start of a
 * word in the text, so "id" finds "ID" but not "provide"; with several words, every one must be there.
 *
 * A list's own search box uses `textHas` instead: any part of a title, a code or an address matches, typed as it stands
 * there. A person is looked for with `nameHas`: every word typed, in any order.
 */

/** Lower-case words of a text, accents dropped, for search. */
export const searchWords = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Whether a list's search box finds a text (edge matrix K2, 25 Dec 2026): "nino" finds "Niño", capitals don't matter, a
 * space typed before, after or twice doesn't hide a row, and any part of a word or a reference number will do. An empty
 * box finds everything. A search of only signs ("—") is looked for as typed.
 */
export const textHas = (text: string | null | undefined, query: string) => {
  const typed = query.trim();
  if (!typed) return true;
  const q = searchWords(typed);
  return q ? searchWords(text ?? '').includes(q) : (text ?? '').includes(typed);
};

/** The words typed in a search box. */
export const queryWords = (query: string) => searchWords(query).split(' ').filter(Boolean);

/**
 * Whether a search box finds a person (2 Jan 2027, the same rule as the server's): every word typed is in the name, in any
 * order, so "Keith Rosero", "Rosero Keith" and "Rosero, Keith" all find Keith Santiago Rosero. Give it the name alone,
 * never text with a code or an address in it: one short word would be found in there by chance.
 */
export const nameHas = (name: string | null | undefined, query: string) => {
  if (textHas(name, query)) return true;
  const words = queryWords(query),
    hay = searchWords(name ?? '');
  return words.length > 0 && words.every((w) => hay.includes(w));
};

/** Whether every word typed starts a word of the text. */
export const holdsAll = (text: string, q: string[]) => {
  const hay = ' ' + searchWords(text) + ' ';
  return q.every((w) => hay.includes(' ' + w));
};

/** Whether any word typed starts a word of the text. */
export const holdsAny = (text: string, q: string[]) => {
  const hay = ' ' + searchWords(text) + ' ';
  return q.some((w) => hay.includes(' ' + w));
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A line cut to about `max` characters around the first word typed, with … where it was cut. */
export function lineAround(line: string, q: string[], max = 150): string {
  const at = Math.max(0, line.search(new RegExp('(?<![\\p{L}\\p{N}])(?:' + q.map(escapeRe).join('|') + ')', 'iu')));
  const from = at > 60 ? line.lastIndexOf(' ', at - 60) + 1 : 0;
  const cut = line.slice(from, from + max);
  const end = from + max < line.length ? cut.slice(0, cut.lastIndexOf(' ')) + ' …' : cut;
  return (from > 0 ? '… ' : '') + end.trim();
}

/** A text split into plain and marked parts: every word that starts with a word typed is marked. */
export function markWords(text: string, query: string): { t: string; m: boolean }[] {
  const q = queryWords(query);
  if (!q.length) return [{ t: text, m: false }];
  const re = new RegExp('(?<![\\p{L}\\p{N}])(?:' + q.map(escapeRe).join('|') + ')[\\p{L}\\p{N}]*', 'giu');
  const out: { t: string; m: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index), m: false });
    out.push({ t: m[0], m: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last), m: false });
  return out;
}
