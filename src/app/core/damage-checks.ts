import { DAMAGE_LABELS, type DamageContent } from './damage-api';
import { fmtDate, manilaDay } from './dates';
import { num } from './money';

/** The server's limit for every count on a damage report. */
export const COUNT_MAX = 10_000_000;
/** The server's pattern for a peso amount: no ₱, no commas, at most 12 digits before the point and 2 after. */
const PESOS = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;

export type CountKey = 'families' | 'people' | 'houses_total' | 'houses_partial';
/** The four counts by the names their boxes show. */
export const COUNT_LABELS: Record<CountKey, string> = {
  families: 'Families affected',
  people: 'People affected',
  houses_total: 'Houses totally damaged',
  houses_partial: 'Houses partly damaged',
};

/** A value the server would refuse, said the way the person can fix it, and the step whose box holds it. */
export interface DamageValueProblem {
  /** The box's name attribute, so the page can mark that box. */
  box: string;
  step: 'place' | 'damage';
  message: string;
}

/**
 * Matrix G J22/J24 (24 Dec 2026): the counts, the date, the amounts and the need quantities are checked here, before
 * anything is sent, in words that name the box ("Families affected: enter a whole number up to 10,000,000."). The page
 * does not move on while one is wrong, so the server's own wording (a pattern, "Data families") never reaches the screen.
 */
export function damageValueProblems(
  d: DamageContent,
  now = Date.now(),
  /** Matrix S S7.5 (25 Dec 2026): the disaster's first day and name, so a date before it is named here. */
  event: { started_on: string; name: string } | null = null,
): DamageValueProblem[] {
  const out: DamageValueProblem[] = [];
  for (const key of Object.keys(COUNT_LABELS) as CountKey[]) {
    const v = d[key];
    if (v === null || v === undefined) continue;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > COUNT_MAX)
      out.push({
        box: key === 'houses_total' ? 'houses-total' : key === 'houses_partial' ? 'houses-partial' : key,
        step: 'place',
        message: COUNT_LABELS[key] + ': enter a whole number up to ' + num(COUNT_MAX) + '.',
      });
  }
  // A minute of leeway for a clock that runs a little fast.
  if (d.observed_at && Date.parse(d.observed_at) > now + 60_000)
    out.push({ box: 'observed', step: 'place', message: 'Date and time can’t be later than now.' });
  // The server compares the day in Philippine time with the disaster's first day, and said only "need fixing" (S7.5).
  else if (d.observed_at && event?.started_on && manilaDay(d.observed_at) < event.started_on)
    out.push({
      box: 'observed',
      step: 'place',
      message: `Date and time is before ${event.name || 'the disaster'} started (${fmtDate(event.started_on)}). Choose a time on or after that day.`,
    });
  d.categories.forEach((c, i) => {
    const v = c.estimate_php?.trim();
    if (!v || PESOS.test(v)) return;
    const label = DAMAGE_LABELS[c.kind] + ' estimate';
    out.push({
      box: 'estimate-' + i,
      step: 'damage',
      message: /^\d{13,}(\.\d*)?$/.test(v)
        ? label + ': enter up to 12 digits before the point.'
        : label + ': pesos only, like 1500 or 1500.50, no ₱ or commas.',
    });
  });
  d.needs.forEach((n, i) => {
    const v = n.quantity?.trim();
    if (!v || PESOS.test(v)) return;
    out.push({ box: 'need-quantity-' + i, step: 'damage', message: 'Need ' + (i + 1) + ' quantity: a number like 25 or 2.5, no commas.' });
  });
  return out;
}

/**
 * Matrix G J23 (24 Dec 2026): counts that can't both be right, said before the report is sent and on the review. They
 * warn and never block: a count may be early, and the person filing it knows the barangay.
 */
export function damageCountWarnings(d: Pick<DamageContent, CountKey>): string[] {
  const out: string[] = [];
  const { families: f, people: p, houses_total: t, houses_partial: h } = d;
  if (typeof f === 'number' && typeof p === 'number' && p < f)
    out.push(
      `People affected (${num(p)}) is fewer than families affected (${num(f)}). Every family has at least one person, so check both counts.`,
    );
  const houses = (t ?? 0) + (h ?? 0);
  if (typeof f === 'number' && (t !== null || h !== null) && houses > f)
    out.push(
      `Houses damaged (${num(houses)}) is more than families affected (${num(f)}). A damaged house usually has a family in it, so check both counts.`,
    );
  return out;
}

/** The server's names for the report's boxes, so a refusal names the box the person sees (describeError's FieldLabels). */
export function damageFieldLabels(d: DamageContent): Record<string, string> {
  return {
    '/data/families': COUNT_LABELS.families,
    '/data/people': COUNT_LABELS.people,
    '/data/houses_total': COUNT_LABELS.houses_total,
    '/data/houses_partial': COUNT_LABELS.houses_partial,
    '/data/observed_at': 'Date and time',
    '/data/method': 'How checked',
    '/data/source': 'Reported by',
    '/data/needs/*/description': 'Need {n}',
    '/data/needs/*/quantity': 'Need {n} quantity',
    '/data/needs/*/owner_person_id': 'Need {n}: who follows up',
    ...Object.fromEntries(
      d.categories.flatMap((c, i) => [
        ['/data/categories/' + i + '/estimate_php', DAMAGE_LABELS[c.kind] + ' estimate'],
        ['/data/categories/' + i + '/description', DAMAGE_LABELS[c.kind] + ': what was damaged'],
        ['/data/categories/' + i + '/source', DAMAGE_LABELS[c.kind] + ': who gave the amount'],
      ]),
    ),
  };
}
