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
