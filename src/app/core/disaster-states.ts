import type { DisasterItem, DisasterState, Hazard } from './disasters-api';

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

/**
 * Matrix S S7.14 (25 Dec 2026): the states and the hazards from one register read, for New operation (a disaster
 * operation's code starts with its hazard). Both empty when the person can't read the register or the read fails.
 */
export async function readDisasterRegister(
  api: { list(signal?: AbortSignal): Promise<{ items: DisasterItem[] }> },
  allowed: boolean,
  signal?: AbortSignal,
): Promise<{ states: DisasterStates; hazards: ReadonlyMap<string, Hazard> }> {
  if (!allowed) return { states: new Map(), hazards: new Map() };
  try {
    const items = (await api.list(signal)).items;
    return {
      states: new Map(items.map((i) => [i.disaster.id, i.disaster.state])),
      hazards: new Map(items.map((i) => [i.disaster.id, i.disaster.hazard])),
    };
  } catch {
    return { states: new Map(), hazards: new Map() };
  }
}

/**
 * A disaster as a list sends it. Live test F4.1, FI-39 (24 Dec 2026): `/staff/command-events` and the report context add
 * `state`, `open` (false once completed) and `ended_on`; an older server sends none of them.
 */
export interface EventStatus {
  id: string;
  state?: DisasterState;
  open?: boolean;
  ended_on?: string | null;
}

/**
 * True when the disaster is over: the list's own `open` or `state` when the server sends them, else the disaster
 * register's state (an id alone is read from the register).
 */
export function isEnded(states: DisasterStates, e: string | EventStatus): boolean {
  if (typeof e !== 'string') {
    if (typeof e.open === 'boolean') return !e.open;
    if (e.state) return e.state === 'completed';
  }
  return states.get(typeof e === 'string' ? e : e.id) === 'completed';
}

/** No register read: the server's own fields alone (a page that doesn't read the disaster register). */
export const NO_STATES: DisasterStates = new Map();

/**
 * Matrix G (24 Dec 2026): disaster pickers put the ones still going on first and the ended ones last, each group in the
 * order given (newest first where the list is), so the first choice is never an ended disaster when an open one exists.
 */
export function openFirst<T extends EventStatus>(events: readonly T[], states: DisasterStates): T[] {
  return events
    .map((e, i) => ({ e, i, ended: isEnded(states, e) ? 1 : 0 }))
    .sort((a, b) => a.ended - b.ended || a.i - b.i)
    .map((x) => x.e);
}

/**
 * Live run L1.2 (25 Dec 2026): the order of a new report's Disaster list: the ones going on now, the newest start first,
 * then the ended ones the same way, whatever order the server sent.
 */
export function currentFirst<T extends EventStatus & { started_on?: string | null }>(events: readonly T[], states: DisasterStates): T[] {
  return openFirst(
    [...events].sort((a, b) => (b.started_on ?? '').localeCompare(a.started_on ?? '')),
    states,
  );
}

/** Whether the list itself says which disasters are over; an older server's doesn't, so the disaster register is read. */
export const saysEnded = (events: readonly EventStatus[]) => events.some((e) => typeof e.open === 'boolean' || !!e.state);

/** A disaster's name in a picker: "Typhoon Carina (ended)" once it is over. */
export const eventChoice = (e: EventStatus & { name: string }, states: DisasterStates) =>
  isEnded(states, e) ? e.name + ' (ended)' : e.name;

/**
 * FI-39 (24 Dec 2026): the one disaster still going on, when the server marks each disaster and exactly one is open; ''
 * otherwise (none or several open, or an older server that doesn't say). Intake starts linked to it.
 */
export function onlyOpen(events: readonly EventStatus[]): string {
  if (!saysEnded(events)) return '';
  const open = events.filter((e) => !isEnded(NO_STATES, e));
  return open.length === 1 ? open[0].id : '';
}
