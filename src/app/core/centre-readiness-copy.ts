import {
  approvalCounts,
  factsInForce,
  sentByThisPerson,
  type RBasis,
  type RCounter,
  type RFact,
  type RPerson,
  type RReceipt,
  type RView,
} from './centre-readiness-api';
import { serverCopy } from './error-copy';
import { num } from './money';

/** The corner message after readiness was decided, the same on its own page and on the center's page. */
export const READINESS_TOLD = {
  approved: 'Readiness approved.',
  changes: 'Changes asked. The center’s manager corrects the readiness and sends it again.',
} as const;
/**
 * The corner message after readiness was saved, sent or decided, by what the center says now (30 Dec 2026). A save whose
 * answer got lost is looked up later, when a colleague may have gone on with it; and an approver who sends it can't decide it.
 */
export function readinessTold(kind: RReceipt['kind'], current: RView, decisionId: string | null = null): string {
  const d = current.declaration;
  switch (kind) {
    case 'material':
      return d?.state === 'draft' ? 'Readiness draft saved. It isn’t sent for approval yet.' : 'Readiness details saved.';
    case 'submit':
      if (d?.state !== 'submitted') return 'Readiness was sent for approval.';
      return current.capabilities.approve && sentByThisPerson(current)
        ? 'Readiness sent for approval. You sent this, so another approver decides it. ' + ONLY_APPROVER_NOTE
        : 'Readiness sent for approval. The center’s approver decides it next. If none is chosen yet, the Super Admin chooses one.';
    case 'decision':
      if (!d?.decision || (decisionId && d.decision.id !== decisionId)) return 'Your decision on the readiness is saved.';
      return READINESS_TOLD[d.decision.kind === 'approved' ? 'approved' : 'changes'];
    default:
      return 'Saved.';
  }
}
/** Staff copy only. Wire values and authority decisions stay unchanged. */
const states: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted for MDRRMO review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
};
const actions: Record<string, string> = {
  material: 'Readiness details saved',
  submit: 'Submitted for MDRRMO review',
  decision: 'Decision recorded',
  assignment: 'Assignment updated',
};
/**
 * Why readiness can't be confirmed, in staff words (live test D1.19/D1.21, 24 Dec 2026: "opening reconciliation",
 * "source bindings" and "reconcile a new generation" were office words). Field names are the page's own labels.
 */
const reasons: Record<string, string> = {
  EXPLICIT_MDRRMO_APPROVAL_REQUIRED: 'MDRRMO approval required. The center’s MDRRMO approver has to approve it.',
  READINESS_BASIS_CHANGED:
    'The center changed since you opened this: someone was checked in or out, a need was saved or its setup changed. Compare the latest center details and check them, then try again.',
  READINESS_MATERIAL_CONFLICT: 'Someone saved newer details. Compare the latest center details before saving again.',
  READINESS_NOT_APPLICABLE: 'Readiness can’t be confirmed yet. Fix these first.',
  READINESS_ASSIGNMENT_REQUIRED: 'You aren’t assigned to this center. Ask an administrator to assign you to it.',
  READINESS_ACTUAL_ACTOR: 'Sign in as yourself to do this. It can’t be done while viewing the portal as someone else.',
  READINESS_PREPARER_CHANGED: 'The person who prepared this no longer has the access to send it. Review it, save it and send it again.',
  READINESS_SUBMISSION_CHANGED: 'What was sent has changed. Read the current submission before deciding.',
  READINESS_RESUBMISSION_REQUIRED: 'Save it again, check it, then send it.',
  READINESS_OPENING_EXISTS:
    'An opening count is already on record, so “Set the first opening count” can’t be used again. In Opening counts, choose “Keep the opening count on record” or “Approve a new, checked opening count”, then save and send it again.',
  READINESS_OPENING_UNKNOWN: 'No opening count is on record yet. In Opening counts, choose “Set the first opening count”.',
  READINESS_RECONCILIATION_REQUIRED:
    'The people on record no longer match the opening count on record. In Opening counts, choose “Approve a new, checked opening count”, then save and send it again.',
  READINESS_EVIDENCE_REFERENCE: 'Tick evidence from the center’s current evidence list.',
  READINESS_DECLARATION_REQUIRED: 'Save the readiness details and check them before you send them for approval.',
  READINESS_PRIVATE_REQUIRED: 'You need access to private readiness details. Ask an administrator to check your access.',
  SOURCE_NOT_EFFECTIVE: 'The Applies from date is still ahead. Check it before you send it.',
  SOURCE_ENDED: 'The Applies until date has passed. Save current details before sending it again.',
  DUPLICATE_EVIDENCE: 'The same evidence is ticked more than once.',
  EVIDENCE_NOT_CURRENT:
    'Ticked evidence is out of date: it was changed or withdrawn, or the center changed after it was recorded. Check it in Setup on the center’s page.',
  EVIDENCE_BINDING_CHANGED: 'The evidence no longer matches the center as it is now. Check it before sending again.',
  EVIDENCE_ENDED: 'The evidence’s period has ended. Tick current evidence.',
  EVIDENCE_NOT_EFFECTIVE: 'The evidence’s start date is still ahead. Check its dates.',
  READINESS_ROOM_NOT_ACCESSIBLE:
    'A room that isn’t accessible can’t be ready for people who need help to evacuate. Untick it, or correct the room in Setup.',
  EVIDENCE_WITHDRAWN: 'The evidence was withdrawn. Tick current evidence before sending again.',
  CENTRE_FACTS_UNKNOWN_OR_NOT_READY: 'The whole center’s person limit is blank, or it isn’t ticked Ready for use.',
  OPENING_NOT_FULLY_RECONCILED:
    'The opening counts don’t add up yet. Review all people and reservations, fix anyone counted twice and fill in the remaining counts.',
  ACTIVE_ROOM_REQUIRED: 'The center needs at least one room in use. Add it in Setup on the center’s page.',
  ROOM_SET_CHANGED: 'The center’s rooms changed. Compare the latest details and review every room.',
  CENTRE_OVER_CAPACITY: 'More people are present or expected than the center’s person limit. Check the counts or the limit.',
  ROOM_OVER_CAPACITY: 'More people are present or expected in a room than its person limit. Check that room.',
  ROOM_FACTS_UNKNOWN_OR_NOT_READY:
    'A room’s person limit is blank, it isn’t ticked Ready for use, or its Accessible, Medical or Assisted box isn’t answered. Review every room.',
  ROOM_SUPPORT_REVIEW_REQUIRED:
    'A room may not suit the needs of someone placed there. Check the rooms’ Accessible, Medical and Assisted boxes.',
  PERSON_NEEDS_UNKNOWN: 'A person’s needs are unknown. Update their needs before approval.',
  PERSON_SUPPORT_UNAVAILABLE: 'A room can’t give the help someone placed there needs. Check that room’s boxes or the person’s needs.',
  APPROVED_MATERIAL_CHANGED: 'The center’s details changed after it was approved. Check them, save them and send them for approval again.',
  OPENING_GENERATION_CHANGED:
    'The opening count changed after the approval. Review the current opening count and send it for approval again.',
  CANONICAL_COUNTER_RECONCILIATION_REQUIRED:
    'The people or reservations do not match the opening count. Match the records and review the opening again.',
  READINESS_CONFIGURATION_REQUIRED: 'The center’s setup has to be done before readiness can be declared.',
  READINESS_IDENTITY_CHANGED: 'The family records changed. Check the current people before reviewing the opening.',
  READINESS_INDEX_INCOMPLETE:
    'The opening records are incomplete. Ask an administrator to match them. Missing counts are not treated as zero.',
  READINESS_INDEX_INCONSISTENT: 'The opening records disagree. Match the records before you continue.',
  READINESS_LOCAL_LIMIT: 'There are too many records to check here. Narrow the search; incomplete counts can’t be used.',
  READINESS_MANAGED_REQUIRED: 'This center needs a managed profile before readiness can be declared.',
  READINESS_MEMBER_SCOPE: 'Your access doesn’t cover every family at this center. Ask an administrator to check your access.',
  READINESS_OVERLAP: 'Some people are both present and reserved. Fix the duplicates before approval.',
  READINESS_PROJECTION_MISMATCH: 'Member room placements disagree. Match the records before approval.',
  READINESS_ROOM_UNAVAILABLE: 'A room is missing or no longer in use. Check the rooms in Setup on the center’s page.',
  READINESS_SOURCE_CHANGED:
    'The center’s profile changed after its Setup was made. Open its Setup, press Link to the new profile, save each piece of evidence again, then send it for approval.',
  READINESS_SYNTHETIC_SOURCE: 'This source can’t be used for readiness. Use the center’s own records.',
};
/**
 * For the approver who sent the center themselves (final check, 25 Dec 2026): the way on that works. Choosing another
 * approver then does not: it ends the sender's own part, and the server takes only a center that is sent again.
 */
export const ONLY_APPROVER_NOTE =
  'If you are its only approver, ask the center’s manager to save it and send it in Center readiness. Then you can approve it.';
export function readinessStateLabel(value?: string | null): string {
  return value ? (states[value] ?? 'Status unavailable') : 'No declaration';
}
export function readinessActionLabel(value: string): string {
  return actions[value] ?? 'History entry';
}
/**
 * A reason read against the declaration's state, so it says what comes next from where it stands (E2E 10 Dec 2026:
 * after submitting, the page still asked to save and submit a new revision). Saving material keeps the earlier
 * decision on record, so the server still reports APPROVED_MATERIAL_CHANGED for a new draft or submission.
 */
export function readinessReasonLabel(code: string, state?: string): string {
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'changes_requested')
    return 'The MDRRMO asked for changes. Make them, save the draft, then send it for approval again.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'submitted') return 'Submitted. Waiting for the MDRRMO decision.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'draft')
    return 'The saved draft hasn’t been sent yet. Check it, then send it for approval.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'approved')
    return 'The approval no longer applies. The center has to be approved again.';
  if (code === 'APPROVED_MATERIAL_CHANGED' && (state === 'draft' || state === 'submitted'))
    return 'The earlier approval no longer applies: newer details were saved.';
  // A refusal this page has no words of its own for (the newer server's READINESS_SELF_DECISION) reads as everywhere else.
  return (
    reasons[code] ??
    serverCopy(code, null) ??
    'Readiness could not be confirmed. Review the source and current center details before you continue.'
  );
}

type Seen = Partial<Pick<RView, 'declaration' | 'applicability' | 'basis' | 'in_force'>> | null | undefined;
/** Why the server takes no one in at a center. That this person isn't shown its private details is no such reason. */
export function shutReasons(v: Seen): string[] {
  return (v?.applicability?.reasons ?? []).filter((r) => r !== 'READINESS_PRIVATE_REQUIRED');
}
/**
 * EC-4 (25 Dec 2026): what stops check-in at a center whose approval still holds: help someone inside can't get in their
 * room, needs that aren't recorded, or more people than a limit. The server looks at them again on every arrival
 * (`blockers` in centre-readiness/basis.ts), so check-in opens by itself once they are solved. The portal said that the
 * approval had lapsed and that the MDRRMO had to give it again.
 */
export type CentreStop = 'support' | 'unknown' | 'limit';
const STOPS: Record<string, CentreStop | undefined> = {
  PERSON_SUPPORT_UNAVAILABLE: 'support',
  ROOM_SUPPORT_REVIEW_REQUIRED: 'support',
  PERSON_NEEDS_UNKNOWN: 'unknown',
  CENTRE_OVER_CAPACITY: 'limit',
  ROOM_OVER_CAPACITY: 'limit',
};
/** The same in one line, for a card or a list. */
export const CENTRE_STOPS: Record<CentreStop, string> = {
  support: 'Someone inside needs help their room can’t give.',
  unknown: 'Someone inside has needs that aren’t recorded.',
  limit: 'More people are inside than a limit allows.',
};
/** '' when nothing stops check-in, when no approval counts, or when any other reason ends the approval as well. */
export function centreStop(v: Seen): '' | CentreStop {
  const why = shutReasons(v).map((r) => STOPS[r]);
  if (!approvalCounts(v) || !why.length || why.includes(undefined)) return '';
  return why.includes('support') ? 'support' : why.includes('unknown') ? 'unknown' : 'limit';
}
/** What a center and its rooms can take: as it was approved, or as it is about to be sent. */
export interface CentreFacts {
  centre_limit: number | null;
  rooms: readonly { room_id: string; limit: number | null; accessible: RFact; medical: RFact; assisted: RFact }[];
}
/** People in one room, or on their way to it, who need help it doesn't give, or whose needs aren't all recorded. */
export interface UnmetNeed {
  room: string;
  need: 'medical' | 'mobility' | 'assisted' | 'unknown';
  names: string[];
}
/** Who that is, by room, worked out as the server does. */
export function unmetNeeds(basis: RBasis | null | undefined, facts: CentreFacts | null | undefined): UnmetNeed[] {
  const out: UnmetNeed[] = [];
  for (const room of basis?.rooms ?? []) {
    const gives = facts?.rooms?.find((f) => f.room_id === room.room_id);
    if (!gives) continue;
    const there = [...basis!.present, ...(basis!.reservations ?? [])].filter((p) => p.room_id === room.room_id);
    const found: [UnmetNeed['need'], RPerson[]][] = [
      ['medical', there.filter((p) => p.medical === 'required' && gives.medical === 'no')],
      ['mobility', there.filter((p) => p.mobility === 'required' && gives.accessible === 'no')],
      ['assisted', there.filter((p) => p.assisted === 'required' && gives.assisted === 'no')],
      ['unknown', there.filter((p) => [p.medical, p.mobility, p.assisted].includes('unknown'))],
    ];
    for (const [need, who] of found) if (who.length) out.push({ room: room.name, need, names: who.map((p) => p.label) });
  }
  return out;
}
/** The rooms, and the center itself, with more people inside or on their way than their limit. */
export function overLimits(basis: RBasis | null | undefined, facts: CentreFacts | null | undefined): string[] {
  if (!basis || !facts) return [];
  const rooms = basis.rooms.map((r) => {
    const c = basis.counts.rooms.find((x) => x.room_id === r.room_id);
    return {
      name: r.name,
      people: (c?.present ?? 0) + (c?.reserved ?? 0),
      limit: facts.rooms.find((x) => x.room_id === r.room_id)?.limit ?? null,
    };
  });
  const centre = { name: 'The center', people: basis.counts.present + basis.counts.reserved, limit: facts.centre_limit };
  return [...rooms, centre]
    .filter((x) => x.limit !== null && x.people > x.limit)
    .map((x) => {
      const people = num(x.people) + (x.people === 1 ? ' person' : ' people');
      return x.name + ' has ' + people + ' inside or on their way, more than its limit of ' + num(x.limit!) + '.';
    });
}
/** "Rosa Manalo", "Rosa Manalo and Ana Cruz", "Rosa Manalo, Ana Cruz and 3 more". */
function someOf(names: readonly string[]): string {
  if (names.length < 3) return names.join(' and ');
  return names[0] + ', ' + names[1] + ' and ' + (names.length - 2) + ' more';
}
const HELP = { medical: 'medical support', mobility: 'an accessible room', assisted: 'assisted-evacuation support', unknown: 'help' };
/** "Rosa Manalo needs medical support", "Rosa Manalo and Ana Cruz need an accessible room". */
function needsHelp(u: UnmetNeed): string {
  return someOf(u.names) + (u.names.length === 1 ? ' needs ' : ' need ') + HELP[u.need];
}
function needsNotRecorded(the: 'the' | 'The', unmet: readonly UnmetNeed[]): string {
  const names = [...new Set(unmet.filter((u) => u.need === 'unknown').flatMap((u) => u.names))];
  return the + ' medical, walking or help needs of ' + (someOf(names) || 'someone inside') + ' are not recorded.';
}
/** Who inside needs a room that can help, or has needs to record, and what to do about it, named from the codes in `why`. */
function needsLines(v: Seen, why: readonly string[]): string[] {
  const unmet = unmetNeeds(v?.basis, factsInForce(v)),
    say: string[] = [];
  if (why.some((r) => STOPS[r] === 'support')) {
    // Someone from an office this person can't see is never named (ROOM_SUPPORT_REVIEW_REQUIRED).
    const list = why.includes('PERSON_SUPPORT_UNAVAILABLE') ? unmet.filter((u) => u.need !== 'unknown') : [],
      named = list.slice(0, 2).map((u) => needsHelp(u) + ', which ' + u.room + (u.need === 'mobility' ? ' isn’t' : ' doesn’t have')),
      who = new Set(list.flatMap((u) => u.names)).size > 1 ? 'them' : 'that person';
    if (list.length > 2) named.push('others need help too');
    say.push(
      (named.join('; ') || 'someone inside needs help their room can’t give') +
        '. Move ' +
        who +
        ' to a center that can help, or check them out and in again to a room here that can.',
    );
  }
  if (why.includes('PERSON_NEEDS_UNKNOWN')) say.push(needsNotRecorded('the', unmet) + ' Record them in Household vulnerability.');
  return say;
}
/**
 * S6 (decided 26 Dec 2026): one person's need no longer closes the door for every next family. The center stays open, and
 * whoever looks at it is told whom to move; '' when nobody needs it, or from an older server.
 */
export function centreAttentionText(v: Seen): string {
  if (!approvalCounts(v)) return '';
  const say = needsLines(v, v?.applicability?.attention ?? []);
  if (!say.length) return '';
  return (v?.applicability?.available ? 'Check-in stays open, but ' : 'Someone inside needs attention: ') + say.join(' Also: ');
}
/** What stops check-in at an approved center, who it is about and what opens it again; '' when nothing does. */
export function centreStopText(v: Seen): string {
  if (!centreStop(v)) return '';
  const why = shutReasons(v),
    facts = factsInForce(v),
    say = needsLines(v, why);
  if (why.some((r) => STOPS[r] === 'limit')) {
    const over = overLimits(v?.basis, facts).join(' ') || 'more people are inside than a limit allows.';
    say.push(over + ' Move some of them to another center.');
  }
  return 'Check-in is stopped for now: ' + say.join(' Also: ') + ' Check-in then opens by itself.';
}
/**
 * EC-4: what the server would refuse a center for, seen before it is sent: sending saves a draft first, which ends the
 * approval the center has. `facts` is what is about to be sent. What people inside need is a refusal only from an older server
 * (S6, 26 Dec 2026): with `needsStop` false it isn't listed here but in `sendNotes`.
 */
export function sendProblems(basis: RBasis | null | undefined, facts: CentreFacts, needsStop = true): string[] {
  return [
    ...(needsStop ? sendNotes(basis, facts) : []),
    ...overLimits(basis, facts).map((x) => x + ' Move some of them, or correct the limit in Setup.'),
  ];
}
/** Who inside needs help their room isn't ticked for, or has needs to record, as it is about to be sent. */
export function sendNotes(basis: RBasis | null | undefined, facts: CentreFacts): string[] {
  const unmet = unmetNeeds(basis, facts),
    // 28 Dec 2026: a room that isn't accessible can't be ticked for people who need help, so nobody is told to tick it.
    steps = new Set(
      (basis?.rooms ?? []).filter((r) => facts.rooms.find((f) => f.room_id === r.room_id)?.accessible === 'no').map((r) => r.name),
    );
  const lines = unmet
    .filter((u) => u.need !== 'unknown')
    .map((u) => {
      const first = ', or move ' + (u.names.length === 1 ? 'that person' : 'them') + ' first.';
      return u.need === 'mobility' || (u.need === 'assisted' && steps.has(u.room))
        ? needsHelp(u) +
            ', but Setup says ' +
            u.room +
            (u.need === 'mobility' ? ' isn’t one' : ' isn’t accessible') +
            '. Correct that in Setup if it is' +
            first
        : needsHelp(u) + ', but ' + u.room + ' isn’t ticked for it. Tick it if the room is ready for that' + first;
    });
  if (unmet.some((u) => u.need === 'unknown'))
    lines.push(needsNotRecorded('The', unmet) + ' Record them in Household vulnerability first.');
  return lines;
}

/** How a readiness declaration treats the opening count (the server's `opening.intent`). */
export type OpeningIntent = 'establish' | 'preserve' | 'reconcile';
/** The opening plans as the page names them (live test D3.0, 24 Dec 2026: "Preserve … matching counters" was office wording). */
export const OPENING_PLANS: Record<OpeningIntent, string> = {
  establish: 'Set the first opening count',
  preserve: 'Keep the opening count on record',
  reconcile: 'Approve a new, checked opening count',
};
const same = (a: unknown, b: unknown): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    Object.keys({ ...a, ...b }).every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])));
/** Whether an opening count is on record for the center (the server keeps one per center once it is first approved). */
export function hasOpening(d: Pick<RView, 'counter' | 'basis'>): boolean {
  return !!d.counter || (d.basis?.opening_generation ?? 0) > 0;
}
/** Whether the opening count on record still matches who is placed where now (the server's own check, counterMatches). */
export function openingCountMatches(counter: RCounter, basis: RBasis): boolean {
  if (!same(counter.counts, basis.counts)) return false;
  return counter.placement_hash ? counter.placement_hash === basis.placement_hash : counter.population_hash === basis.population_hash;
}
/** The opening plan the MDRRMO can approve for the center as it is now. */
export function openingPlanFor(d: Pick<RView, 'counter' | 'basis'>): OpeningIntent {
  if (!hasOpening(d)) return 'establish';
  return d.counter && d.basis && openingCountMatches(d.counter, d.basis) ? 'preserve' : 'reconcile';
}
/**
 * Why a plan can't be approved, or '' (live test D3.0, 24 Dec 2026: "Set the first opening count" was copied from the
 * first approval, went through Save and Submit, and only the MDRRMO's Approve was refused).
 */
export function openingPlanProblem(intent: OpeningIntent | undefined, d: Pick<RView, 'counter' | 'basis'>): string {
  if (!intent) return '';
  if (intent === 'establish' && hasOpening(d)) {
    const plan = openingPlanFor(d);
    return (
      'An opening count is already on record, so “Set the first opening count” can’t be used again. In Opening plan, choose “' +
      OPENING_PLANS[plan] +
      (plan === 'reconcile' ? '”: the people on record no longer match it.' : '”.')
    );
  }
  if (intent !== 'establish' && !hasOpening(d))
    return 'No opening count is on record yet. In Opening plan, choose “Set the first opening count”.';
  return '';
}
/** The line under Opening plan: what is on record, and which plan fits it. */
export function openingPlanNote(d: Pick<RView, 'counter' | 'basis'>): string {
  if (!hasOpening(d)) return 'No opening count is on record yet, so this sets the first one.';
  const n = d.counter?.counts.present ?? 0,
    on = d.counter ? ' (' + num(n) + (n === 1 ? ' person' : ' people') + ' present)' : '';
  const fit =
    openingPlanFor(d) === 'preserve'
      ? ' The people on record match it, so you can keep it.'
      : ' The people on record no longer match it, so approve a new, checked count.';
  return 'An opening count is already on record' + on + ', so the first one can’t be set again.' + fit;
}
