import { manilaDay } from './dates';
import { load, save } from './persist';

/**
 * FI-13 (24 Dec 2026): the hand-out desk keeps moving. Two things it keeps for the person at the counter:
 * - the families they handed out to today on this device, so the desk shows a running count for the day (persist.ts,
 *   per staff account; a new Manila day starts again at 0);
 * - the proof they last typed ("Logbook page 12"), for this browser session only, so it is not typed for every family.
 */
const DAY_KEY = 'relief-handout-day';
const PROOF_KEY = 'milagros-admin.relief-handout-proof.';
/** A desk that hands out all day stays well under this; the oldest are dropped past it. */
const MAX_IDS = 2000;

type Day = { day: string; ids: string[] };

function days(): Record<string, Day> {
  const all = load<Record<string, Day> | null>(DAY_KEY, {});
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
}

function idsToday(personId: string, now: number): string[] {
  const v = days()[personId];
  return v && v.day === manilaDay(now) && Array.isArray(v.ids) ? v.ids.filter((id) => typeof id === 'string') : [];
}

/** How many families this staff account handed out to today on this device. */
export function handoutsToday(personId: string, now = Date.now()): number {
  return personId ? idsToday(personId, now).length : 0;
}

/** Counts one family's hand-out for today (once per request) and returns today's count. */
export function countHandout(personId: string, intakeId: string, now = Date.now()): number {
  if (!personId || !intakeId) return handoutsToday(personId, now);
  const ids = idsToday(personId, now);
  if (!ids.includes(intakeId)) ids.push(intakeId);
  save(DAY_KEY, { ...days(), [personId]: { day: manilaDay(now), ids: ids.slice(-MAX_IDS) } });
  return ids.length;
}

/** The proof this person last typed at the desk in this browser session, or ''. */
export function keptProof(personId: string): string {
  if (!personId) return '';
  try {
    return (sessionStorage.getItem(PROOF_KEY + personId) ?? '').slice(0, 2000);
  } catch {
    return '';
  }
}

/** Keeps the proof for the next family in this session; an empty one is forgotten. */
export function keepProof(personId: string, text: string) {
  if (!personId) return;
  try {
    if (text.trim()) sessionStorage.setItem(PROOF_KEY + personId, text.slice(0, 2000));
    else sessionStorage.removeItem(PROOF_KEY + personId);
  } catch {
    // Without storage the proof is typed for each family, as before.
  }
}

const WAREHOUSE_KEY = 'relief-handout-warehouse';
/** `site`: the warehouse the operation's plan named for the family it was used for, or null. */
type Last = { warehouse: string; site: string | null };

function lasts(): Record<string, Last> {
  const all = load<Record<string, Last> | null>(WAREHOUSE_KEY, {});
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
}

/**
 * 28 Dec 2026: the warehouse a hand-out starts from: the one this person last used on this device, or the one the
 * operation's plan names. A plan for another barangay comes first; the same plan gives way to what the person used instead
 * of it, so a desk that takes its packs elsewhere doesn't change it for every family. '' when neither is known.
 */
export function deskWarehouse(personId: string, site: string | null | undefined): string {
  const last = personId ? lasts()[personId] : undefined,
    used = last && typeof last.warehouse === 'string' ? last : null;
  return used && (!site || used.site === site) ? used.warehouse : (site ?? '');
}

/** Keeps the warehouse of a hand-out that was saved, for the next family. */
export function keepWarehouse(personId: string, warehouseId: string, site: string | null | undefined) {
  if (!personId || !warehouseId) return;
  save(WAREHOUSE_KEY, { ...lasts(), [personId]: { warehouse: warehouseId, site: site ?? null } });
}
