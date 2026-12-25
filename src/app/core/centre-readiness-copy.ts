import type { RBasis, RCounter, RView } from './centre-readiness-api';
import { serverCopy } from './error-copy';
import { num } from './money';

/** Staff copy only. Wire values and authority decisions stay unchanged. */
const states: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted for MDRRMO review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
};
const actions: Record<string, string> = {
  material: 'Material saved',
  submit: 'Submitted for MDRRMO review',
  decision: 'Decision recorded',
  assignment: 'Assignment updated',
};
/**
 * Why readiness can't be confirmed, in staff words (live test D1.19/D1.21, 24 Dec 2026: "opening reconciliation",
 * "source bindings" and "reconcile a new generation" were office words). Field names are the page's own labels.
 */
const reasons: Record<string, string> = {
  EXPLICIT_MDRRMO_APPROVAL_REQUIRED: 'MDRRMO approval required. The MDRRMO approver has to approve this material.',
  READINESS_BASIS_CHANGED:
    'The source or opening details changed. Compare the latest center details, review your kept input and send the current material again.',
  READINESS_MATERIAL_CONFLICT: 'The saved material changed. Compare the latest details before saving again.',
  READINESS_NOT_APPLICABLE: 'Readiness can’t be confirmed yet. Fix these first.',
  READINESS_ASSIGNMENT_REQUIRED: 'You aren’t assigned to this center. Ask an administrator to assign you to it.',
  READINESS_ACTUAL_ACTOR: 'Sign in as yourself to do this. It can’t be done while viewing the portal as someone else.',
  READINESS_PREPARER_CHANGED: 'The person who prepared this no longer has the access to send it. Review it, save it and send it again.',
  READINESS_SUBMISSION_CHANGED: 'What was sent has changed. Read the current submission before deciding.',
  READINESS_RESUBMISSION_REQUIRED: 'Edit and save the material, review the returned draft, then submit it again.',
  READINESS_OPENING_EXISTS:
    'An opening count is already on record, so “Set the first opening count” can’t be used again. In Opening counts, choose “Keep the opening count on record” or “Approve a new, checked opening count”, then save and send it again.',
  READINESS_OPENING_UNKNOWN: 'No opening count is on record yet. In Opening counts, choose “Set the first opening count”.',
  READINESS_RECONCILIATION_REQUIRED:
    'The people on record no longer match the opening count on record. In Opening counts, choose “Approve a new, checked opening count”, then save and send it again.',
  READINESS_EVIDENCE_REFERENCE: 'Tick evidence from the center’s current evidence list.',
  READINESS_DECLARATION_REQUIRED: 'Save and review sourced material before submitting a declaration.',
  READINESS_PRIVATE_REQUIRED: 'You need access to private readiness details. Ask an administrator to check your access.',
  SOURCE_NOT_EFFECTIVE: 'The Applicable from date is still ahead. Check it before submitting.',
  SOURCE_ENDED: 'The Applicable until date has passed. Save current material before sending it again.',
  DUPLICATE_EVIDENCE: 'The same evidence is ticked more than once.',
  EVIDENCE_NOT_CURRENT:
    'Ticked evidence is out of date: it was changed or withdrawn, or the center changed after it was recorded. Check it in the center’s Configuration.',
  EVIDENCE_BINDING_CHANGED: 'The evidence no longer matches the center as it is now. Check it before sending again.',
  EVIDENCE_ENDED: 'The evidence’s period has ended. Tick current evidence.',
  EVIDENCE_NOT_EFFECTIVE: 'The evidence’s start date is still ahead. Check its dates.',
  EVIDENCE_WITHDRAWN: 'The evidence was withdrawn. Tick current evidence before sending again.',
  CENTRE_FACTS_UNKNOWN_OR_NOT_READY: 'The whole center’s person limit is blank, or it isn’t ticked Ready for use.',
  OPENING_NOT_FULLY_RECONCILED:
    'The opening counts don’t add up yet. Review all people and reservations, fix anyone counted twice and fill in the remaining counts.',
  ACTIVE_ROOM_REQUIRED: 'The center needs at least one room in use. Add it in the center’s Configuration.',
  ROOM_SET_CHANGED: 'The center’s rooms changed. Compare the latest details and review every room.',
  CENTRE_OVER_CAPACITY: 'More people are present or expected than the center’s person limit. Check the counts or the limit.',
  ROOM_OVER_CAPACITY: 'More people are present or expected in a room than its person limit. Check that room.',
  ROOM_FACTS_UNKNOWN_OR_NOT_READY:
    'A room’s person limit is blank, it isn’t ticked Ready for use, or its Accessible, Medical or Assisted box isn’t answered. Review every room.',
  ROOM_SUPPORT_REVIEW_REQUIRED:
    'A room may not suit the needs of someone placed there. Check the rooms’ Accessible, Medical and Assisted boxes.',
  PERSON_NEEDS_UNKNOWN: 'A person’s needs are unknown. Update their needs before approval.',
  PERSON_SUPPORT_UNAVAILABLE: 'A room can’t give the help someone placed there needs. Check that room’s boxes or the person’s needs.',
  APPROVED_MATERIAL_CHANGED:
    'Approved material or its source changed. Save, review and submit a new material revision for MDRRMO approval.',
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
  READINESS_ROOM_UNAVAILABLE: 'A room is missing or no longer in use. Check the center’s rooms in Configuration.',
  READINESS_SOURCE_CHANGED: 'The source changed. Compare the latest details, review and send the current material again.',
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
    return 'MDRRMO requested changes. Edit and save the material, review the returned draft, then resubmit for approval.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'submitted') return 'Submitted. Waiting for the MDRRMO decision.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'draft')
    return 'The saved draft is not submitted yet. Review it, then submit it for MDRRMO approval.';
  if (code === 'APPROVED_MATERIAL_CHANGED' && (state === 'draft' || state === 'submitted'))
    return 'The earlier approval no longer applies: newer material was saved.';
  // A refusal this page has no words of its own for (the newer server's READINESS_SELF_DECISION) reads as everywhere else.
  return (
    reasons[code] ??
    serverCopy(code, null) ??
    'Readiness could not be confirmed. Review the source and current center details before you continue.'
  );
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
