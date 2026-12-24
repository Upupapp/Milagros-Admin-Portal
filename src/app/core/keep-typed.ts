const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Someone else saved the record while this person was typing (desk check I2, 25 Dec 2026). Puts both together, box by
 * box: a box this person changed keeps what they typed, every other box takes what is saved now. `base` is the record as
 * it was when they started. Nothing is saved: the person checks it and presses Save again.
 */
export function keepTyped<T extends object>(base: T, typed: T, saved: T): T {
  const from = base as unknown as Record<string, unknown>,
    mine = typed as unknown as Record<string, unknown>,
    out = structuredClone(saved) as unknown as Record<string, unknown>;
  for (const key of Object.keys(mine)) if (!same(from[key], mine[key])) out[key] = structuredClone(mine[key]);
  return out as unknown as T;
}

/** Every box of `typed` holds what is saved: nothing would be lost by showing the saved record. */
export function sameBoxes<T extends object>(typed: T, saved: T): boolean {
  const mine = typed as unknown as Record<string, unknown>,
    now = saved as unknown as Record<string, unknown>;
  return Object.keys(mine).every((key) => same(mine[key], now[key]));
}
