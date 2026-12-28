/**
 * Flow 3 (16 Dec 2026): stock and relief amounts come from the server with fixed decimals ("47.000", "1.250"). Staff
 * read them as plain numbers: "47", "1.25". Only trailing zeros after the point are dropped; the value never changes.
 */
export function plainQty(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /^-?\d+\.\d+$/.test(text) ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

/** Units counted in whole things; only these take a plural. Measures (kg, g, L, ml…) and unknown units never do. */
const COUNT_NOUNS = new Set([
  'pack',
  'sack',
  'bottle',
  'box',
  'piece',
  'can',
  'kit',
  'bag',
  'pouch',
  'tray',
  'set',
  'bundle',
  'carton',
  'packet',
  'sachet',
  'roll',
  'pair',
]);

/** The plural ending of a counted noun: "boxes", "pouches", "packs". */
const ending = (noun: string) => (noun === 'box' || noun === 'pouch' ? 'es' : 's');
/** Every counted noun by its plural, for the units an office wrote in the plural ("packs"). */
const PLURALS = new Map([...COUNT_NOUNS].map((noun) => [noun + ending(noun), noun]));

/**
 * Review run 3 (19 Dec 2026): a unit as people read it beside an amount: "1 pack", "0 packs", "100 packs", "2.5 kg".
 * Only a common count noun (the last word of the unit) changes, and only when the amount is known. A unit an office wrote
 * in the plural loses its ending beside 1 (28 Dec 2026: every relief page said "1 packs").
 * Display only: what is sent to the server keeps the unit code as it is.
 */
export function unitFor(amount: string | number | null | undefined, unit: string | null | undefined): string {
  const text = unit ?? '',
    parts = /^(.*?)([A-Za-z]+)$/.exec(text);
  if (!parts || amount === null || amount === undefined || String(amount).trim() === '') return text;
  const word = parts[2]!,
    lower = word.toLowerCase(),
    n = Number(amount);
  if (!Number.isFinite(n)) return text;
  if (Math.abs(n) === 1) {
    const one = PLURALS.get(lower);
    return one ? parts[1] + word.slice(0, one.length) : text;
  }
  if (!COUNT_NOUNS.has(lower)) return text;
  const end = ending(lower);
  return parts[1] + word + (word === word.toUpperCase() ? end.toUpperCase() : end);
}

/**
 * An amount inside a sentence the server wrote ("Each family gets 1 packs of ..."), with the unit in the singular beside
 * 1 (28 Dec 2026). A server that already writes "1 pack" is left as it is.
 */
export function plainAllowance(text: string): string {
  return text.replace(
    /\b(gets (?:up to )?)(\d+(?:\.\d+)?) ([A-Za-z][A-Za-z ]*?)(?= of )/,
    (_, before: string, amount: string, unit: string) => before + qtyUnit(amount, unit),
  );
}

/**
 * Matrix G G3.2 (24 Dec 2026): a unit's code as people read it on its own, in a pick-list: "test_unit" reads
 * "test unit", "pack" stays "pack". Display only.
 */
export function unitName(unit: string | null | undefined): string {
  return (unit ?? '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** An amount and its unit for people: "100 packs", "1 pack", "2.5 kg" (see {@link plainQty} and {@link unitFor}). */
export function qtyUnit(amount: string | number | null | undefined, unit: string | null | undefined): string {
  const q = plainQty(amount);
  return q ? `${q} ${unitFor(amount, unit)}`.trim() : (unit ?? '');
}
