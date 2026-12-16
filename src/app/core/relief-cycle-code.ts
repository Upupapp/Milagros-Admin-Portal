/**
 * Owner (17 Dec 2026, "cant be the cycle code be automated like incremental for less work"): a new relief cycle's code
 * and name are filled in from the newest cycle, with its number one higher (FLOOD-2026-12-R5 → FLOOD-2026-12-R6,
 * "December 2026 flood relief, round 5" → "round 6"). Both stay editable. A code is never one the office already has.
 */
export interface CycleLike {
  code: string;
  name: string;
  opens_at: string;
}

/** The text with its last number one higher, keeping leading zeros ("R05" → "R06"); null when it ends in no number. */
export function bump(text: string): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(text.trim());
  if (!m) return null;
  const next = String(Number(m[2]) + 1).padStart(m[2]!.length, '0');
  return m[1] + next + m[3];
}

/** A code that is only a long ID (a generated cycle's) is not one to count on from. */
const idLike = (code: string) => /^[0-9a-f-]{20,}$/i.test(code.trim());
const newest = (cycles: readonly CycleLike[]) =>
  [...cycles].filter((c) => !idLike(c.code)).sort((a, b) => (Date.parse(b.opens_at) || 0) - (Date.parse(a.opens_at) || 0))[0] ?? null;

/** The next code: the newest cycle's code, one higher, skipping any code already used; else CYCLE-YYYY-MM-01. */
export function nextCycleCode(cycles: readonly CycleLike[], now = new Date()): string {
  const used = new Set(cycles.map((c) => c.code.trim().toUpperCase()));
  const manila = new Date(now.getTime() + 8 * 3600 * 1000);
  let code = bump(newest(cycles)?.code ?? '') ?? `CYCLE-${manila.getUTCFullYear()}-${String(manila.getUTCMonth() + 1).padStart(2, '0')}-01`;
  for (let i = 0; used.has(code.toUpperCase()) && i < 500; i++) code = bump(code) ?? code + '-2';
  return code;
}

/** The next name: the newest cycle's name with its last number one higher, or '' when it has no number. */
export function nextCycleName(cycles: readonly CycleLike[]): string {
  return bump(newest(cycles)?.name ?? '') ?? '';
}

/** The text with its last letter one later ("FFP-2026-12-A" → "-B"), or its last number one higher; null for neither. */
export function bumpBatch(text: string): string | null {
  const t = text.trim(),
    letter = /^(.*[^A-Za-z])([A-Ya-y])$/.exec(t);
  if (letter) return letter[1] + String.fromCharCode(letter[2]!.charCodeAt(0) + 1);
  return bump(t);
}

/**
 * Owner (17 Dec 2026, "fill in what can be"): a new batch's code follows the item's newest batch (FFP-2026-12-A →
 * FFP-2026-12-B). An item with no batch yet starts at its initials, the month and A (Family food pack → FFP-2026-12-A).
 * A code already used is skipped.
 */
export function nextBatchCode(existing: readonly string[], itemName: string, now = new Date()): string {
  const used = new Set(existing.map((c) => c.trim().toUpperCase())),
    named = existing.filter((c) => !/^[0-9a-f-]{20,}$/i.test(c.trim())),
    manila = new Date(now.getTime() + 8 * 3600 * 1000),
    initials =
      itemName
        .split(/[^A-Za-z0-9]+/)
        .filter(Boolean)
        .map((w) => w[0]!.toUpperCase())
        .join('')
        .slice(0, 6) || 'BATCH';
  let code =
    (named.length ? bumpBatch(named[named.length - 1]!) : null) ??
    `${initials}-${manila.getUTCFullYear()}-${String(manila.getUTCMonth() + 1).padStart(2, '0')}-A`;
  for (let i = 0; used.has(code.toUpperCase()) && i < 500; i++) code = bumpBatch(code) ?? code + '-2';
  return code;
}
