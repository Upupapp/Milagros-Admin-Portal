import { manilaDay } from './dates';

/**
 * Standards batch 4 (owner, 6 Dec 2026): our reference numbers read PREFIX-YYYY-#### everywhere, sample data included
 * ("DOK-2026-0014", "MM-RES-2026-0001"). The prefixes are the backend's (`src/modules/reference/sequences.ts`): DOK, TUL,
 * IR, PAY, PR, DP, IMP, DUP and MM-RES. Requests filed before 24 Nov 2026 keep their DR- and AR- numbers, and a record
 * is always found by its whole number, so nothing here reads the prefix to decide what a record is.
 */
export const REFERENCE_SHAPE = /^[A-Z]+(?:-[A-Z]+)?-\d{4}-\d{4,}$/;

/**
 * The next number of `prefix` in this Manila year after the ones already used ("DOK-2026-1195" after "DOK-2026-1194"),
 * for a record the sample-data build files itself (a walk-in request, a counter payment). A number is never reused.
 */
export function nextReference(prefix: string, used: Iterable<string>, now: number | Date = Date.now()): string {
  const year = manilaDay(now).slice(0, 4);
  const head = prefix + '-' + year + '-';
  let last = 0;
  for (const ref of used)
    if (ref.startsWith(head) && /^\d+$/.test(ref.slice(head.length))) last = Math.max(last, Number(ref.slice(head.length)));
  return head + String(last + 1).padStart(4, '0');
}
