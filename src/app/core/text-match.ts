/**
 * Word search shared by the Sakuna staff guide and Help & FAQ (owner, 18 Dec 2026): a word typed matches the start of a
 * word in the text, so "id" finds "ID" but not "provide"; with several words, every one must be there.
 */

/** Lower-case words of a text, accents dropped, for search. */
export const searchWords = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The words typed in a search box. */
export const queryWords = (query: string) => searchWords(query).split(' ').filter(Boolean);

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
