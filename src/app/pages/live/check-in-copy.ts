import { approvalCounts, factsInForce, keepsApproval, type RView } from '../../core/centre-readiness-api';
import { centreStop, shutReasons } from '../../core/centre-readiness-copy';
import { plural } from '../../core/overview';

/** The center's own page says it with the same words. */
export const OPENS_WITH_APPROVAL = 'Check-in opens once its readiness is approved.';
/** On the card of a center whose places aren't read here, or aren't known: choosing it shows them. */
export const OPEN_FOR_PLACES = 'Open it to see its places.';
/**
 * 28 Dec 2026: what a center's card says before any family is looked up: whether it takes people in now, and the places free.
 * A center that isn't approved has no free places, whatever limit was sent for it. To someone who isn't shown the private details
 * an older server doesn't say that an approval has ended, so nothing is promised there.
 */
export interface Desk {
  open: boolean;
  free: number | null;
  text: string;
}
export function deskOf(v: RView): Desk {
  const shut = (text: string): Desk => ({ open: false, free: null, text });
  if (!approvalCounts(v)) return shut(OPENS_WITH_APPROVAL);
  if (centreStop(v)) return shut('Check-in is stopped for now.');
  if (!v.applicability.available && shutReasons(v).length) return shut('Check-in opens once its readiness is approved again.');
  const limit = factsInForce(v)?.centre_limit,
    c = v.basis?.counts ?? v.counter?.counts,
    free = limit === null || limit === undefined || !c ? null : Math.max(0, limit - c.present - c.reserved);
  if (!keepsApproval(v) && v.applicability.reasons.includes('READINESS_PRIVATE_REQUIRED'))
    return { open: true, free: null, text: OPEN_FOR_PLACES };
  return {
    open: true,
    free,
    text: free === null ? 'Check-in is open.' : free ? plural(free, 'place', 'places') + ' free' : 'Full: no place is free.',
  };
}
/**
 * Why a center or a room can't take these people now, and what to do, by the server's reason. The center codes come from
 * the server's readiness check of each center (normal-arrival/authority.ts and centre-readiness/basis.ts).
 */
const REASONS: Record<string, string> = {
  ARRIVAL_APPROVAL_REQUIRED: 'Not open for check-in yet: the MDRRMO has not approved its readiness.',
  ARRIVAL_SOURCE_CHANGED:
    'Its readiness approval has lapsed: the center or its head count changed after it was approved. The MDRRMO has to approve it again.',
  // Edge check R13: the portal's own key, from the readiness record's SOURCE_ENDED.
  ARRIVAL_SOURCE_ENDED: 'Its readiness approval has ended: the date it applied until has passed. The MDRRMO has to approve it again.',
  // EC-4 (25 Dec 2026): the server also answers this when a need of someone inside isn't recorded or their room can't give it.
  ARRIVAL_UNAVAILABLE:
    'Not ready for check-in: a room or limit is not ready, more people are inside than a limit, or someone inside needs help their room can’t give.',
  ARRIVAL_COUNTER_RECONCILIATION:
    "Its head count doesn't match the people recorded there. An authorized person has to match the counts first.",
  ARRIVAL_CAPACITY: 'Full: these people would pass the person limit.',
  ARRIVAL_NEEDS_UNKNOWN: 'Someone’s medical, mobility or assisted needs are not recorded yet.',
  ARRIVAL_ROOM_UNAVAILABLE: 'Not open: it is not marked ready or has no person limit.',
  ARRIVAL_SUPPORT: 'It can’t give the help these people need.',
  EVAC_ALREADY_ACTIVE: 'A selected person is already recorded at a center or in transit.',
  EVAC_MEMBER_IDENTITY_CHANGED: 'A member’s record changed. Search for the family again.',
  EVAC_CENTRE_AUTHORITY_UNAVAILABLE: "Check-ins can't be recorded at this center from here.",
  READINESS_CONFIGURATION_REQUIRED: 'Not set up for check-in: the center has no rooms yet.',
  READINESS_SYNTHETIC_SOURCE: "A test center: real check-ins can't be recorded here.",
  READINESS_INDEX_INCOMPLETE: "Its counts aren't checked yet, so its free places are unknown.",
  READINESS_INDEX_INCONSISTENT: "Its room placements don't match its records. They have to be matched first.",
  READINESS_PROJECTION_MISMATCH: "Its room placements don't match its records. They have to be matched first.",
  READINESS_OVERLAP: 'Some people there are both present and reserved, so its free places are unknown.',
  READINESS_IDENTITY_CHANGED: 'A family recorded there changed, so its counts need checking.',
  READINESS_ROOM_UNAVAILABLE: 'Its count names a room that is closed or missing.',
  READINESS_SOURCE_CHANGED: 'Its setup changed and must be saved again on the center page.',
};
/** Reasons the check-in page deals with itself, so they never block a room there. */
const ASKED_HERE = ['ARRIVAL_NEEDS_UNKNOWN', 'ARRIVAL_OPTIONS_REQUIRED'];
export function blockingReasons(reasons: readonly string[]): string[] {
  return reasons.filter((r) => !ASKED_HERE.includes(r));
}
export function checkInReason(code: string): string {
  return (
    REASONS[code] ??
    (/^[A-Z][A-Z0-9_]+$/.test(code)
      ? "This center can't take these people right now. Choose another center, or ask the MDRRMO to check its readiness."
      : code)
  );
}
/** Reasons about a center itself: its approval, its count or its setup, never the people ticked. */
const CENTRE_TROUBLE = ['ARRIVAL_APPROVAL_REQUIRED', 'ARRIVAL_SOURCE_CHANGED', 'ARRIVAL_UNAVAILABLE', 'ARRIVAL_COUNTER_RECONCILIATION'];
export function centreTrouble(code: string): boolean {
  return CENTRE_TROUBLE.includes(code) || code.startsWith('READINESS_');
}
/** Of those, the ones the server still records a check-out under: it needs the center's count, not its approval. */
const CAN_LEAVE = ['ARRIVAL_APPROVAL_REQUIRED', 'ARRIVAL_SOURCE_CHANGED', 'ARRIVAL_UNAVAILABLE', 'READINESS_SOURCE_CHANGED'];
export function canLeave(code: string): boolean {
  return CAN_LEAVE.includes(code);
}
/**
 * FA-2 (25 Dec 2026): the server checks every center where a relative is, so while one of those is not in order every center
 * refuses the rest of the family. `people` are the relatives recorded there and `centre` its name, both empty when unknown.
 */
export function heldElsewhereText(people: readonly string[], centre: string, code: string): string {
  const one = people.length === 1,
    known = people.length > 0 && !!centre;
  return (
    'The rest of this family can’t be checked in at any center yet. ' +
    (known
      ? nameOf(people) + (one ? ' is' : ' are') + ' recorded at ' + centre + ', and that center'
      : 'Others of this family are at, or on the way to, another center, and ' + (centre || 'that center')) +
    ' has to be put right first. ' +
    checkInReason(code) +
    (known && canLeave(code)
      ? ' If ' +
        (one ? people[0] + ' is' : 'they are') +
        ' no longer there, check ' +
        (one ? people[0] : 'them') +
        ' out there first, then check the others in here.'
      : '')
  );
}
/** The three support needs a check-in asks about. */
export type NeedKind = 'medical' | 'mobility' | 'assisted';
/**
 * FI-6 (24 Dec 2026): which needs a room can't give, from its approved facts as `roomSupportText` words them
 * ("Medical support", "Accessible", "Assisted-evacuation support"); a fact not recorded counts as missing, as the server
 * counts it (normal-arrival/authority.ts refuses unless the fact is yes).
 */
const FACTS = [
  ['medical', 'Medical support', 'No medical support'],
  ['mobility', 'Accessible', 'Not accessible'],
  ['assisted', 'Assisted-evacuation support', 'No assisted-evacuation support'],
] as const;
export function roomLacks(summary: string): NeedKind[] {
  const facts = summary.split(' · ');
  return FACTS.filter(([, yes]) => !facts.includes(yes)).map(([kind]) => kind);
}
/** Review (25 Dec 2026): the needs a room's facts neither give nor refuse ("Access not recorded"); they count as lacking. */
export function roomUnrecorded(summary: string): NeedKind[] {
  const facts = summary.split(' · ');
  return FACTS.filter(([, yes, no]) => !facts.includes(yes) && !facts.includes(no)).map(([kind]) => kind);
}
const GAP: Record<NeedKind, string> = {
  medical: 'no medical support for ',
  mobility: 'not accessible for ',
  assisted: 'no assisted-evacuation support for ',
};
const UNRECORDED: Record<NeedKind, string> = {
  medical: 'medical support not recorded',
  mobility: 'access not recorded',
  assisted: 'assisted-evacuation support not recorded',
};
/**
 * "no medical support for Juan, not accessible for Ana": what a room lacks for the people ticked, by name. A fact not
 * recorded says so ("access not recorded (Ana needs it)"), never that the room refuses it.
 */
export function supportGap(
  lacks: readonly NeedKind[],
  people: readonly { name: string; needs: readonly NeedKind[] }[],
  unrecorded: readonly NeedKind[] = [],
): string {
  return lacks
    .map((k) => ({ k, who: people.filter((p) => p.needs.includes(k)).map((p) => p.name) }))
    .filter((x) => x.who.length)
    .map((x) =>
      unrecorded.includes(x.k)
        ? UNRECORDED[x.k] + ' (' + nameOf(x.who) + (x.who.length === 1 ? ' needs' : ' need') + ' it)'
        : GAP[x.k] + nameOf(x.who),
    )
    .join(', ');
}
function nameOf(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}
/** A name split where the typed letters match, ignoring case and accents, as the server's search does. */
export function matchParts(text: string, query: string): { text: string; hit: boolean }[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const needle = fold(query.trim());
  if (!needle) return [{ text, hit: false }];
  // Folding can change a character's length, so each folded character remembers the one it came from.
  const chars = [...text],
    from: number[] = [];
  let folded = '';
  chars.forEach((c, i) => {
    for (const f of fold(c)) {
      folded += f;
      from.push(i);
    }
  });
  const at = folded.indexOf(needle);
  if (at < 0) return [{ text, hit: false }];
  const start = from[at],
    end = from[at + needle.length - 1] + 1;
  return [
    { text: chars.slice(0, start).join(''), hit: false },
    { text: chars.slice(start, end).join(''), hit: true },
    { text: chars.slice(end).join(''), hit: false },
  ].filter((p) => p.text);
}
