import type { DisasterItem, DisasterState } from './disasters-api';

/** Each recorded disaster's state by its id (a damage event's id is its disaster's id). */
export type DisasterStates = ReadonlyMap<string, DisasterState>;

/**
 * Reads the disasters' states for a picker. Empty when the person can't read the disaster register or the read fails:
 * the picker then lists the disasters as before, unmarked, rather than calling every one of them ended.
 */
export async function readDisasterStates(
  api: { list(signal?: AbortSignal): Promise<{ items: DisasterItem[] }> },
  allowed: boolean,
  signal?: AbortSignal,
): Promise<DisasterStates> {
  if (!allowed) return new Map();
  try {
    return new Map((await api.list(signal)).items.map((i) => [i.disaster.id, i.disaster.state]));
  } catch {
    return new Map();
  }
}

/** True when the register says the disaster is over. */
export const isEnded = (states: DisasterStates, id: string) => states.get(id) === 'completed';

/**
 * Matrix G (24 Dec 2026): disaster pickers put the ones still going on first and the ended ones last, each group in the
 * order given (newest first where the list is), so the first choice is never an ended disaster when an open one exists.
 */
export function openFirst<T extends { id: string }>(events: readonly T[], states: DisasterStates): T[] {
  return events
    .map((e, i) => ({ e, i, ended: isEnded(states, e.id) ? 1 : 0 }))
    .sort((a, b) => a.ended - b.ended || a.i - b.i)
    .map((x) => x.e);
}

/** A disaster's name in a picker: "Typhoon Carina (ended)" once it is over. */
export const eventChoice = (e: { id: string; name: string }, states: DisasterStates) =>
  isEnded(states, e.id) ? e.name + ' (ended)' : e.name;
