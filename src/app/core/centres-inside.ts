import { barangaysText } from './barangays';
import { num } from './money';
import { CentreAnalytics, usable } from './sakuna-analytics-api';

/**
 * E1 and EC-1 (25 Dec 2026): who is inside the evacuation centers, for a disaster's Evacuation tab, the Mayor's sheet,
 * "Mark as completed?" and Reports. The server's count (`managed`) holds only the centers that can take families now and
 * names the others in `excluded`, so when a center's approval ended its 60 people left the town's total without a word,
 * and the Mayor's sheet could say that no one is in a center. They are added here, from the server's own count of that
 * center when it sends one, else from its check-ins (`roster`). The check-ins hold only the families of the reader's own
 * evacuation offices (every office's for the Super Admin alone), and some readers are given none, so `notes` says what
 * the number covers, and a center nobody counted is never 0.
 */

/** Why a center is not in the server's count: its approval isn't in force, its people aren't this reader's to see, or it failed. */
type LeftOut = 'approval' | 'access' | 'unread';

export interface CentreInside {
  id: string;
  name: string;
  /** The people inside; null when they aren't counted for this reader. */
  present: number | null;
  /** The places approved; null where none are approved now. */
  capacity: number | null;
  /** '' for a center in the server's count. */
  out: '' | LeftOut;
}

export interface CentresInside {
  /** Everyone inside, as far as this reader is told; null when there is no count. */
  people: number | null;
  families: number | null;
  open: number | null;
  /** The approved centers alone: their places, the places left, and the people in them. */
  places: number | null;
  left: number | null;
  placed: number | null;
  /** Fullest first; a center whose people aren't counted comes last. */
  centres: CentreInside[];
  /** The centers whose people aren't counted. */
  uncounted: string[];
  /** People are, or may be, in a center outside the approved ones: the places above are not every center's. */
  mixed: boolean;
  /** More people than `people` may be inside. */
  floor: boolean;
  /** Everyone inside any center is in `people`. */
  complete: boolean;
  /** What the count covers and leaves out: for the person on the page, and for a printed sheet that others read. */
  notes: string[];
  printNotes: string[];
}

/** A center the server left out; a later server also sends how many people are inside. */
type Excluded = NonNullable<CentreAnalytics['managed']['data']>['excluded'][number] & {
  present?: number | null;
  present_families?: number | null;
};
/** Practice centers: no real people, never named. */
const TEST = new Set(['SYNTHETIC_SOURCE', 'READINESS_SYNTHETIC_SOURCE']);
/** The server's reasons for people this reader may not see (403), and for a count that failed. Any other is about the approval. */
const ACCESS = new Set(['NO_ACCESS', 'MISSING_ACTION', 'OUT_OF_SCOPE', 'READINESS_MEMBER_SCOPE']);
const UNREAD = new Set(['READINESS_SOURCE_UNAVAILABLE', 'CAPACITY_COUNTER_INCONSISTENT', 'READINESS_LOCAL_LIMIT']);
const whyOf = (reasons: string[]): LeftOut =>
  reasons.some((r) => ACCESS.has(r)) ? 'access' : reasons.some((r) => UNREAD.has(r)) ? 'unread' : 'approval';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** "A, B and C"; more than `most` read "A, B, C and 2 more". */
export const listed = (names: string[], most = 3) =>
  names.length > most
    ? names.slice(0, most).join(', ') + ' and ' + num(names.length - most) + ' more'
    : names.length < 2
      ? names.join('')
      : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];

const CANT = ' can’t take new families now';
/** What stands under "Places" or "Capacity" in a table: the approved places, or why there are none to show. */
export const placesOf = (c: CentreInside): string =>
  c.capacity !== null ? num(c.capacity) : c.out === 'approval' ? 'Can’t take new families now' : c.out ? 'Not shown' : 'Not set';

/**
 * `everyOffice`: the reader is given every evacuation office's check-ins (the Super Admin). `area`: the one barangay asked
 * for; the check-ins are then only that barangay's families, wherever the center is.
 */
export function centresInside(r: CentreAnalytics | null | undefined, o: { everyOffice: boolean; area?: string }): CentresInside | null {
  const m = usable(r?.managed),
    here = usable(r?.roster);
  if (!m && !here) return null;
  const whole = !!here && o.everyOffice && !o.area,
    at = new Map((here?.by_centre ?? []).map((c) => [c.centre_id, c])),
    approved = (m?.by_centre ?? []).map((c): CentreInside => ({
      id: c.centre_id,
      name: c.name,
      present: c.present,
      capacity: c.capacity,
      out: '',
    })),
    named = new Set(approved.map((c) => c.id)),
    rest: (CentreInside & { families: number; exact: boolean })[] = [];
  const add = (id: string, name: string, out: LeftOut, sent?: Excluded) => {
    const counted = sent?.present ?? null,
      checkedIn = at.get(id),
      // A center whose setup is not finished has no rooms to check anyone in to.
      noRooms = !!sent?.reasons.includes('READINESS_CONFIGURATION_REQUIRED');
    named.add(id);
    rest.push({
      id,
      name,
      present: counted ?? checkedIn?.present_people ?? (whole || noRooms ? 0 : null),
      families: (counted === null ? checkedIn?.present_families : sent?.present_families) ?? 0,
      capacity: null,
      out,
      exact: whole || counted !== null,
    });
  };
  for (const c of (m?.excluded ?? []) as Excluded[]) {
    if (c.reasons.some((x) => TEST.has(x))) named.add(c.centre_id);
    else add(c.centre_id, c.label, whyOf(c.reasons), c);
  }
  // Checked in at a center the server's count doesn't name at all. Someone limited to their assigned centers is told so instead.
  if (whole || !m)
    for (const c of here?.by_centre ?? [])
      if (!named.has(c.centre_id)) add(c.centre_id, c.name || 'Name not recorded', m ? 'approval' : 'unread');

  const inside = rest.filter((c) => (c.present ?? 0) > 0),
    uncounted = rest.filter((c) => c.present === null),
    placed = m?.present_people ?? null,
    known = (placed ?? 0) + sum(inside.map((c) => c.present ?? 0));
  // 0 beside a center nobody counted would read as an empty town; no approved center is not "0 people" either.
  const people = !m
    ? (here?.present_people ?? null)
    : (placed === null && !inside.length && !whole) || (!known && uncounted.length)
      ? null
      : known;
  const families =
    people === null || (m && placed !== null && (m.present_families ?? null) === null)
      ? null
      : m
        ? (m.present_families ?? 0) + sum(inside.map((c) => c.families))
        : (r?.families_sheltered ?? sum(inside.map((c) => c.families)));
  const assigned = m?.basis === 'assigned',
    floor = m ? uncounted.length > 0 || inside.some((c) => !c.exact) : !whole;

  const say = (print: boolean): string[] => {
    const you = print ? 'the person who printed this page' : 'you',
      own =
        (o.everyOffice ? 'families' : print ? 'families of the office that printed this page' : 'families of your evacuation offices') +
        (o.area ? ' from ' + barangaysText([o.area]) : ''),
      access = print ? 'the access of ' + you : 'your access';
    const includes = (approval: boolean) => {
      const them = m ? inside.filter((c) => (c.out === 'approval') === approval) : [],
        n = sum(them.map((c) => c.present ?? 0)),
        one = them.length === 1;
      return them.length
        ? 'Includes ' +
            (them.every((c) => c.exact) ? '' : 'at least ') +
            num(n) +
            (n === 1 ? ' person in ' : ' people in ') +
            (one
              ? them[0].name + (approval ? ', which' + CANT : '')
              : num(them.length) +
                ' centers' +
                (approval ? ' that' + CANT : '') +
                ': ' +
                listed(them.map((c) => c.name + ' (' + num(c.present ?? 0) + ')'))) +
            (one ? '. Its places are not counted.' : '. Their places are not counted.')
        : '';
    };
    const missing = (out: LeftOut, one: string, many: string) => {
      const them = uncounted.filter((c) => c.out === out);
      return !them.length
        ? ''
        : them.length === 1
          ? them[0].name + one + ' and is not counted here, so more people may be inside.'
          : num(them.length) +
            ' centers that' +
            many +
            ' are not counted here, so more people may be inside: ' +
            listed(them.map((c) => c.name)) +
            '.';
    };
    return [
      assigned ? 'Only the centers assigned to ' + you + ' are counted.' : '',
      !m && !whole ? 'Only ' + own + ' are counted, so more people may be inside.' : '',
      includes(true),
      includes(false),
      m && inside.some((c) => !c.exact) ? 'Only ' + own + ' are counted there.' : '',
      missing('approval', CANT, CANT),
      missing('access', ' is not in ' + access, ' are not in ' + access),
      missing('unread', ' could not be read', ' could not be read'),
    ].filter(Boolean);
  };

  return {
    people,
    families,
    open: m?.reported_open_centres ?? null,
    places: m?.approved_capacity_people ?? null,
    left: m?.capacity_residual_people ?? null,
    placed,
    centres: [...approved, ...rest].sort(
      (a, b) => (b.present ?? -1) - (a.present ?? -1) || Number(!!a.out) - Number(!!b.out) || a.name.localeCompare(b.name),
    ),
    uncounted: uncounted.map((c) => c.name),
    mixed: !!m && (inside.length > 0 || uncounted.length > 0),
    floor,
    complete: !floor && !assigned,
    notes: say(false),
    printNotes: say(true),
  };
}
