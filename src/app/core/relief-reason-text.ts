/**
 * Plain sentences for the reason codes the relief chain pages receive (request, program match, coverage, decision,
 * stock and hand-out, QR lookup). The pages read the code, never the server's message: each sentence says what is
 * missing and who can fix it. Codes come from the backend's relief-rules, relief-coverage, relief-intake,
 * relief-physical and relief-qr modules (capability reasons, coverage gaps and error codes).
 */
import { dateTime } from './dates';

const ASK_ADMIN = 'Ask the Super Admin.';
const SYSTEM = 'Contact the system administrator.';
const RELOAD = 'Reload the page and check again.';
const UNCONFIRMED = 'Your last action has no confirmed result yet. Check it before trying again.';

const TEXT: Record<string, string> = {
  // Who may act
  RULE_ACTION_REQUIRED: `You need the relief Approve permission and a review assignment for this program. ${ASK_ADMIN}`,
  RULE_ASSIGNMENT_REQUIRED: `You need an assignment to this program. ${ASK_ADMIN}`,
  RULE_OFFICE_OUT_OF_SCOPE: `You need an assignment to this program's office. ${ASK_ADMIN}`,
  INTAKE_PERMISSION_REQUIRED: `You need the relief permission and a review assignment for this program. ${ASK_ADMIN}`,
  INTAKE_ASSIGNMENT_REQUIRED: `You need a review assignment for this program, or for all of Tulong. ${ASK_ADMIN}`,
  INTAKE_START_UNAVAILABLE: `Only a new request can be started, and you need the relief Approve permission. ${ASK_ADMIN}`,
  INTAKE_ACTUAL_ACTOR_REQUIRED: 'Sign in with your own staff account. You cannot do this while viewing as someone else.',
  PHYSICAL_ACTUAL_ACTOR: 'Sign in with your own staff account. You cannot do this while viewing as someone else.',
  NO_ACCESS: `Your staff profile is not set up. ${ASK_ADMIN}`,
  STAFF_ONLY: 'Sign in with a staff account.',
  CITIZEN_ONLY: 'Only the resident can do this, from the app.',
  ACCOUNT_BLOCKED: "This resident's account is blocked.",
  TOKEN_REVOKED: 'Your session has ended. Sign in again.',
  RELIEF_NOTE_PERMISSION: `You need the View relief notes permission to add a staff note. ${ASK_ADMIN}`,
  COVERAGE_AUTHORITY_UNAVAILABLE: `Relief history cannot be recorded yet because the permissions are not set up. ${ASK_ADMIN}`,
  COVERAGE_CLAIM_OFFICE_SCOPE: `You need access to the office that gave the earlier relief. ${ASK_ADMIN}`,
  COVERAGE_EVAC_OFFICE_SCOPE: `You need access to the evacuation center's office. ${ASK_ADMIN}`,
  COVERAGE_FACT_OFFICE_SCOPE: `You need access to the office that recorded the related relief. ${ASK_ADMIN}`,
  COVERAGE_HISTORICAL_OFFICE_SCOPE: `You need access to the office of the earlier relief record. ${ASK_ADMIN}`,
  PHYSICAL_ASSIGNMENT_REQUIRED: `You need an assignment to this program. ${ASK_ADMIN}`,
  PHYSICAL_PROGRAMME_ACCESS: `You need access to this program. ${ASK_ADMIN}`,
  PHYSICAL_OFFICE_SCOPE: `You need access to this program's office. ${ASK_ADMIN}`,
  PHYSICAL_CURRENT_OFFICE_SCOPE: `You need access to this program's office. ${ASK_ADMIN}`,
  PHYSICAL_ORIGINAL_OFFICE: `You need access to the office that approved this relief. ${ASK_ADMIN}`,
  PHYSICAL_HISTORICAL_SCOPE: `You need access to the office and warehouse of the earlier records. ${ASK_ADMIN}`,
  PHYSICAL_HISTORICAL_ASSIGNMENT: `You need an assignment to this program to see its history. ${ASK_ADMIN}`,
  PHYSICAL_HISTORICAL_WAREHOUSE_OFFICE: `You need access to the warehouse's office. ${ASK_ADMIN}`,
  PHYSICAL_WAREHOUSE_SCOPE: `You need access to this warehouse and its office. ${ASK_ADMIN}`,
  RELIEF_QR_SCOPE: `You need an assignment to this program. ${ASK_ADMIN}`,
  MISSING_ACTION: `You need a relief permission for this step. ${ASK_ADMIN}`,

  // Program rules (staff read them as the program's allowance, 19 Dec 2026)
  RULE_PUBLISH_UNAVAILABLE: 'Save the allowance and check it before publishing.',
  RULE_DRAFT_REQUIRED: 'Save a complete draft of the allowance before publishing.',
  RULE_CONFIGURATION_INCOMPLETE: 'Some allowance settings are missing. Fill in every setting, then save.',
  RULE_CONFIGURATION_REQUIRED: 'An allowance setting is missing or no longer valid. Fix it, then save.',
  RULE_NOT_ACTIVE: 'This program has no published allowance to withdraw.',
  RULE_PUBLICATION_REQUIRED: "This program has no published allowance yet. Ask the staff assigned to the program's allowance.",
  RULE_PROGRAM_UNAVAILABLE: 'This program is not published or is no longer active.',
  RULE_OFFICE_SOURCE_UNAVAILABLE: `This program's office is not in the office list. ${ASK_ADMIN}`,
  RULE_SOURCE_UNAVAILABLE: `The program's details cannot be read right now. Try again later, or ${SYSTEM.toLowerCase()}`,
  RULE_HISTORY_INCOMPLETE: `The allowance's history cannot be confirmed right now. ${SYSTEM}`,
  RULE_VERSION_CONFLICT: `The allowance changed since you opened it. ${RELOAD}`,
  RULE_COMMAND_UNRESOLVED: UNCONFIRMED,

  // The request
  INTAKE_FAMILY_UNAVAILABLE: 'The family record needs to be corrected first. Ask the barangay.',
  EVAC_IDENTITY_INCONSISTENT: "The family's records do not match. Ask the barangay to correct the family record.",
  INTAKE_FAMILY_CHANGED: 'The family on this request changed. Reload the request and check it again.',
  INTAKE_HISTORY_INCOMPLETE: `This request's history cannot be confirmed right now. Reload the page. If this stays, ${SYSTEM.toLowerCase()}`,
  INTAKE_NOT_DRAFT: 'Only a draft can be edited or sent.',
  INTAKE_NOT_REQUESTED: 'The review of this request has already started.',
  INTAKE_PROGRAM_UNAVAILABLE: 'This program is not open. Choose another program, or describe the need without one.',
  INTAKE_CATALOGUE_CHOICE_UNAVAILABLE: 'This program has no relief items to choose yet. Describe the need without an item.',
  INTAKE_CATALOGUE_INCOMPLETE: "The program's details cannot be read right now. Try again later.",
  INTAKE_DECISION_LINEAGE_UNAVAILABLE: 'The decision on this request cannot be confirmed right now. Try again shortly.',
  INTAKE_COMMAND_UNRESOLVED: UNCONFIRMED,
  ASSESSMENT_COMMAND_UNRESOLVED: UNCONFIRMED,
  ASSIGNMENT_COMMAND_UNRESOLVED: UNCONFIRMED,
  ASSIGNMENT_PROGRAM_UNAVAILABLE: 'Choose a published program.',
  ASSIGNMENT_TARGET_DISABLED: 'This staff account is disabled and cannot be assigned.',
  ASSIGNMENT_VERSION_CONFLICT: `This assignment changed. ${RELOAD}`,
  TRACKING_REVISION_UNAVAILABLE: 'The request status cannot be shown right now. Try again shortly.',
  NOT_FOUND: 'This record cannot be found, or you cannot open it.',

  // Matching the request to a program
  ASSESSMENT_STAGE_REQUIRED: 'Start the review of this request first.',
  MAPPING_OR_PUBLICATION_CHANGED: 'Choose a published program, relief operation and item for this request first.',
  // 26 Dec 2026: named by a newer server, where the general line above left staff looking for what changed.
  RELIEF_PROGRAM_ARCHIVED:
    'This program was archived, so nothing can be approved from it. Turn the request down with a reason, or choose another program on the What to give step.',
  RELIEF_PROGRAM_PAUSED:
    'This program is paused, so nothing can be approved from it until it is resumed. Ask whoever paused it, in Tulong, Programs.',
  MAPPING_QUANTITY_RULE: "The quantity does not follow this program's allowance. Check the allowed amount.",
  MAPPING_REFERENCE_REQUIRED: "Choose the relief operation and item from this program's list.",
  MAPPING_HISTORY_INCONSISTENT: `This request's program history cannot be confirmed. ${SYSTEM}`,
  MAPPING_COMMAND_UNRESOLVED: UNCONFIRMED,
  IDENTITY_VERIFICATION_REQUIRED: "The resident's identity is not verified yet. Verify their account before going on.",
  SHARED_COVERAGE_UNAVAILABLE: 'First check whether this family already received relief in this relief operation.',
  RELIEF_SOURCE_NOT_CURRENT:
    'The item or the relief operation is past its “Check again by” day, so nothing was saved. Ask whoever manages the relief catalogue to check it again, then reload the page.',
  IDEMPOTENCY_CONFLICT: 'This action was already sent once. Reload the page and start again.',
  VERSION_CONFLICT: `This record changed since you opened it. ${RELOAD}`,

  // Has the family already received relief?
  COVERAGE_REVIEW_REQUIRED: 'Past relief is not checked yet. Look through the lists on the Past relief step, then save what you found.',
  COVERAGE_WRITE_UNAVAILABLE: 'You can record this only while the request is under review and every relief list can be read.',
  COVERAGE_STAGE_REQUIRED: 'You can record this only while the request is under review.',
  COVERAGE_MAPPING_REQUIRED: 'Choose a program and item for this request before checking past relief.',
  COVERAGE_ALREADY_ALLOCATED: 'This family already got what the program gives in this relief operation.',
  // Relief plan 4.12 (18 Dec 2026): the allowance.
  RELIEF_NOT_YET_ELIGIBLE: 'This family can’t get its next pack yet. Put the request on the waiting list.',
  RELIEF_PENDING_PACK: 'This family has a pack waiting to be collected. Hand that one out first.',
  RELIEF_OPERATION_CAP_REACHED: 'This family has had all the packs this relief operation allows.',
  RELIEF_OPERATION_CLOSED: 'This relief operation has ended. Choose the operation now running.',
  ASSISTANCE_RECONCILIATION_REQUIRED: 'Some relief already given is not on a relief list yet. Add it to the family or center list first.',
  COVERAGE_ASSISTANCE_UNRECONCILED: 'Match every earlier relief record to a relief list first, then try again.',
  COVERAGE_RECORDS_EXIST: 'Relief records were found for this family, so choose "Matched the records".',
  COVERAGE_ASSISTANCE_KEY: 'Choose an earlier relief record from the list shown, for the same program.',
  COVERAGE_CORRECTION_REQUIRED: 'Choose whether to replace or remove the record.',
  COVERAGE_CORRECTION_TARGET: 'A correction must stay on the same relief record.',
  COVERAGE_DUPLICATE_CANDIDATE: 'This relief looks already recorded. Correct the existing record instead of adding a new one.',
  COVERAGE_DUPLICATE_UNRESOLVED: 'Two records of the same relief show different quantities. Correct one of them first.',
  COVERAGE_EXISTING_CLAIM: 'The system already counts this relief. Do not add it again by hand.',
  COVERAGE_FACT_SOURCE_CHANGED: "This record's relief list changed. Correct or remove the record.",
  COVERAGE_FACT_SOURCE_REQUIRED: 'Choose a family or evacuation center relief list. System records cannot be changed here.',
  COVERAGE_SOURCE_UNAVAILABLE: 'This relief list is not available. Choose another list.',
  COVERAGE_UNIT_CHANGED: 'Earlier relief was recorded in a different unit. Correct or remove that record.',
  CLAIM_UNIT_CHANGED: 'Earlier relief for this family uses a different unit. Correct those records first.',
  COVERAGE_EVIDENCE_INTERVAL: "The dates must fall within the relief list's dates and the relief operation, and cannot be in the future.",
  COVERAGE_OPERATIONAL_OCCURRENCE: 'Use the exact date and time the relief was given.',
  COVERAGE_ENTRY_CHANGED: `This record changed. ${RELOAD}`,
  COVERAGE_CHANGED: `This family's relief records changed. ${RELOAD}`,
  COVERAGE_CURSOR_CHANGED: 'The list changed. Reload the page to see the latest records.',
  COVERAGE_COMMAND_UNRESOLVED: UNCONFIRMED,
  IDENTITY_ALIAS_AMBIGUOUS: 'A family member is linked to more than one account. Ask the barangay to correct the family record.',
  LEGACY_RELIEF_ALLOCATION_UNAVAILABLE:
    'This relief list has older records that are not matched yet. Match them before recording the check.',
  CLAIM_SOURCE_UNAVAILABLE: `An earlier relief record has no approval on file. ${SYSTEM}`,
  CENTRE_HISTORY_UNAVAILABLE: `An evacuation center's relief records cannot be read. ${SYSTEM}`,
  EVACUATION_HISTORY_INCOMPLETE: `This family's evacuation records are incomplete. ${SYSTEM}`,
  MEMBERSHIP_HISTORY_UNAVAILABLE: `This family's evacuation membership records are incomplete. ${SYSTEM}`,
  NORMAL_COVERAGE_AUTHORITY_UNAVAILABLE: `Family and evacuation center relief records are not connected yet. ${SYSTEM}`,

  // Decision
  MANUAL_DECISION_UNAVAILABLE:
    'You can approve once the checks above are done: a program chosen, past relief checked and the family eligible.',
  DECISION_STAGE_REQUIRED: 'A request gets one decision, while it is under review.',
  DECISION_CONFIGURATION_CHANGED: 'The program or its allowance changed. Choose a current program for this request first.',
  DECISION_LINE_CHANGED: 'Approve exactly the item and quantity chosen for this request.',
  DECISION_BINDING_CHANGED: `The eligibility result changed. ${RELOAD}`,
  DECISION_CHANGED: `This request changed. ${RELOAD}`,
  DECISION_COMMAND_UNRESOLVED: UNCONFIRMED,
  APPLICANT_AGE_VERIFICATION_REQUIRED: "This program has an age rule. Verify the applicant's date of birth first.",
  PROGRAMME_INELIGIBLE: "This family does not meet the program's eligibility rules.",
  PROGRAMME_APPLICATION_EXISTS: 'This resident already has an open or received application for this program.',
  PROGRAMME_WINDOW_CLOSED: 'Applications for this program are closed right now.',
  PROGRAMME_RECIPIENT_LIMIT: "This family reached the program's limit on how often relief can be given.",

  // Stock and hand-out
  APPROVED_SOURCE_CHANGED:
    'The program was paused or archived, its allowance was stopped, its item or the family changed after approval, or the item is past its “Check again by” day. The approval must be checked again.',
  APPROVED_PROGRAM_ARCHIVED:
    'This program was archived, so nothing can be handed out from it. Cancel the approved relief with a reason the family can read, or have the program restored first, in Tulong, Programs.',
  APPROVED_PROGRAM_PAUSED:
    'This program is paused, so nothing can be handed out from it until it is resumed. The approval stays. Ask whoever paused it, in Tulong, Programs.',
  PHYSICAL_RESERVE_UNAVAILABLE: 'Hold stock only for a current approval, from a batch you choose.',
  PHYSICAL_CANCEL_UNAVAILABLE: 'Relief can be cancelled only before it is released.',
  PHYSICAL_EXPIRE_UNAVAILABLE: 'Only a hold that has passed its end time can be freed.',
  PHYSICAL_RELEASE_UNAVAILABLE:
    'Release needs held stock whose hold has not ended. The program may need a different staff member to release it.',
  PHYSICAL_DELIVER_UNAVAILABLE: 'Record the delivery after the release, for the full quantity.',
  PHYSICAL_RECEIVE_UNAVAILABLE:
    'Receipt needs a verified family member and, if the program asks, a recorded delivery and a different staff member.',
  PHYSICAL_RESOLVE_VARIANCE_UNAVAILABLE: 'There is no open follow-up on damaged or missing items for this request.',
  PHYSICAL_ACTION_UNAVAILABLE: 'This step is not available for this request right now.',
  PHYSICAL_APPROVAL_REQUIRED: 'This request is not approved yet. Approve it first.',
  PHYSICAL_OPERATION_UNAVAILABLE: 'This request has no approved relief to hand out.',
  PHYSICAL_QUANTITY: 'Use the full approved quantity and unit.',
  PHYSICAL_RECEIPT_CONSERVATION: 'Usable, damaged and missing must add up to the quantity released.',
  PHYSICAL_RECIPIENT_MISMATCH: 'Choose a family member who may receive this relief.',
  PHYSICAL_OCCURRENCE: 'Enter when it really happened: not in the future, and after the step before it.',
  PHYSICAL_STOCK_AUTHORITY: 'This batch cannot be used for this item. Choose another batch.',
  PHYSICAL_STOCK_INSUFFICIENT: 'There is not enough stock in this batch. Choose another batch.',
  PHYSICAL_STOCK_SCOPE: 'The stock must match the approved item and program.',
  PHYSICAL_STOCK_UNAVAILABLE: 'Choose an available batch you can use.',
  PHYSICAL_CANONICAL_OWNER: 'The family on this request changed. Reload the request and check it again.',
  PHYSICAL_CHANGED: `The records changed. ${RELOAD}`,
  PHYSICAL_CURSOR_CHANGED: 'The list changed. Reload the page to see the latest records.',
  PHYSICAL_COMMAND_UNRESOLVED: UNCONFIRMED,
  PHYSICAL_APPROVAL_LINEAGE: `The approval history cannot be confirmed, so this is paused. ${SYSTEM}`,
  PHYSICAL_CLAIM_LINEAGE: `The approved relief cannot be found. ${SYSTEM}`,
  PHYSICAL_HISTORY_UNAVAILABLE: `The full release history is not available. ${SYSTEM}`,
  PHYSICAL_STATE_UNAVAILABLE: `The release history is incomplete. ${SYSTEM}`,
  STOCK_INSUFFICIENT: 'There is not enough stock in this batch.',
  LOT_EXPIRED: 'This batch has expired.',
  EXPIRY_UNKNOWN: 'This batch has no expiry date recorded.',
  OPENING_UNKNOWN: "This batch's starting count is not recorded.",
  UNIT_CHANGED: 'This batch uses a different unit.',
  WAREHOUSE_REFERENCE_CHANGED:
    "This warehouse's record is out of date or closed. Ask whoever manages the relief catalogue to update it, then press Refresh stock.",

  // QR lookup
  RELIEF_QR_INVALID: 'This is not a relief QR. Scan it, or type the whole code under it.',
  RELIEF_QR_NOT_AVAILABLE: 'No relief request was found for this code.',
  RELIEF_QR_NOT_GENERATED: 'The family has not made a relief QR yet.',
  RELIEF_QR_REVOKED: 'This relief QR was replaced. Ask the family to open their latest relief QR.',
  RELIEF_QR_STALE: 'This relief QR is out of date. Ask the family to open their latest relief QR.',
  RELIEF_QR_VERSION_CONFLICT: 'The request changed. Check the code again.',
  RELIEF_QR_PROGRAM_CYCLE_MISMATCH:
    'This family’s request is for another program. Choose its program above, or open the request under Requests and hand out from its last step.',
  RELIEF_QR_MAPPING_REQUIRED: 'This request has no program yet.',
  RELIEF_QR_APPROVAL_REQUIRED: 'This request is not approved yet.',
  RELIEF_QR_REQUEST_CANCELLED: 'This request was cancelled.',
  RELIEF_QR_ALREADY_RELEASED: 'This relief was already released.',
  RELIEF_QR_ALREADY_RECEIVED: 'This family already received this relief.',
  RELIEF_QR_ACCOUNT_VERIFICATION_REQUIRED: "The resident's account is not verified yet.",
  RELIEF_QR_RECIPIENT_UNRESOLVED: "The person receiving cannot be matched to the family. Check the person's identity.",
  RELIEF_QR_STAFF_VERIFICATION_REQUIRED: "Check the person's identity face to face before going on.",
  RELIEF_QR_SOURCE_UNAVAILABLE: "The request's details cannot be read right now. Try again shortly.",
};

/** Shown for a code this list does not know yet: never the server's own message. */
export const REASON_FALLBACK = `This step is not available yet. Reload the page. If this stays, ${SYSTEM.toLowerCase()}`;

/**
 * One plain sentence for a reason code. `permission` names the portal permission a step needs (for example
 * "Release relief"), so a missing-permission reason can say which one.
 */
/**
 * Live test G2.8 (24 Dec 2026): an appeal (or a decline) of a relief operation that has ended. The server still takes a
 * decline, or Keep the decline; approving needs a new request in an operation that is open.
 */
export const ENDED_OPERATION_LINE =
  'This relief operation has ended: you can keep the decline; approving needs a new request in an open operation.';
/**
 * The family's next pack date comes only once the chosen relief operation has closed (26 Dec 2026): an appeal can't be approved
 * "from that day" then, because its operation has ended and approving needs a new request.
 */
export function closesBeforeNextPack(
  decision:
    { mapping?: { cycle?: { closes_at?: string } } | null; allowance?: { next_pack_date?: string | null } | null } | null | undefined,
): boolean {
  const next = Date.parse((decision?.allowance?.next_pack_date ?? '') + 'T00:00:00+08:00'),
    closes = Date.parse(decision?.mapping?.cycle?.closes_at ?? '');
  return Number.isFinite(next) && Number.isFinite(closes) && next >= closes;
}
/**
 * Whether the request's relief operation has ended, from the server: the decision read's `operation.ended`, else the
 * request's `appeal.operation_ended`; null when the server says neither (an older server).
 */
export function reliefOperationEnded(
  decision: { operation?: { ended?: boolean } } | null | undefined,
  intake?: { appeal?: { operation_ended?: boolean } | null } | null,
): boolean | null {
  const said = decision?.operation?.ended ?? intake?.appeal?.operation_ended;
  return typeof said === 'boolean' ? said : null;
}
/**
 * 26 Dec 2026: the request's relief program was archived or paused meanwhile, as a newer server says ('' when it doesn't):
 * among the reasons of the eligibility check, or of an approval that waits for its hand-out.
 */
export function programStopped(reasons: readonly { code: string }[] | null | undefined): '' | 'archived' | 'paused' {
  const has = (end: string) => (reasons ?? []).some((r) => r.code === 'RELIEF_PROGRAM_' + end || r.code === 'APPROVED_PROGRAM_' + end);
  return has('ARCHIVED') ? 'archived' : has('PAUSED') ? 'paused' : '';
}
/**
 * 26 Dec 2026: why What to give (step 2) has to be chosen again before an open request can be approved, from the decision
 * read: its relief operation ended, its program was archived, or the family's record, the program or its item changed since
 * ('' while the choice stands). A paused program is none of these: it may come back. `early`: nothing changed, but the
 * chosen operation opens on a later day, and nothing can be decided for it before. `stuck`: it was chosen minutes ago, for
 * the family's record as it still is, and doesn't hold: asking for it once more would go round in circles (a paused program
 * on a server that doesn't say so).
 */
export function giveLapsed(
  decision:
    | {
        mapping?: { cycle?: { opens_at?: string }; recorded_at?: string; identity_fingerprint?: string } | null;
        identity?: { fingerprint?: string | null };
        operation?: { ended?: boolean };
        evaluation?: { reasons: readonly { code: string }[] } | null;
        server_time?: string;
      }
    | null
    | undefined,
): '' | 'ended' | 'archived' | 'changed' | 'early' | 'stuck' {
  const reasons = decision?.evaluation?.reasons;
  if (!decision?.mapping || !reasons) return '';
  if (reliefOperationEnded(decision) === true) return 'ended';
  const stopped = programStopped(reasons);
  if (stopped) return stopped === 'archived' ? stopped : '';
  if (!reasons.some((r) => r.code === 'MAPPING_OR_PUBLICATION_CHANGED')) return '';
  const now = Date.parse(decision.server_time ?? '');
  if (Date.parse(decision.mapping.cycle?.opens_at ?? '') > now) return 'early';
  const family = decision.identity?.fingerprint,
    minutesAgo = now - Date.parse(decision.mapping.recorded_at ?? '') < 10 * 60_000;
  return minutesAgo && !!family && family === decision.mapping.identity_fingerprint ? 'stuck' : 'changed';
}
/**
 * 26 Dec 2026: What to give was saved after its relief operation had ended, which is done only to decline a leftover request
 * (one closed by hand before its last day isn't told apart).
 */
export const savedToDecline = (mapping?: { recorded_at?: string; cycle?: { closes_at?: string } } | null) =>
  Date.parse(mapping?.recorded_at ?? '') >= Date.parse(mapping?.cycle?.closes_at ?? '');
/** When a relief operation opens: its day, with the hour unless that is midnight ("26 Dec 2026, 6:00 PM"). */
export const openingTime = (at: string) => dateTime(at).replace(/, 12:00 AM$/, '');
export function reasonText(code: string, permission?: string): string {
  if (code === 'MISSING_ACTION' && permission) return `You need the ${permission} permission for this step. ${ASK_ADMIN}`;
  return Object.hasOwn(TEXT, code) ? TEXT[code] : REASON_FALLBACK;
}

/** The plain sentences for a list of reasons, each sentence once, in order. */
/** A reason whose detail lists known reason codes (comma-separated) reads as those codes; anything else reads as its own code. */
export function reasonDetailTexts(reason: { code: string; detail?: string | null }): string[] {
  const known = (reason.detail ?? '')
    .split(',')
    .map((c) => c.trim())
    .filter((c) => Object.hasOwn(TEXT, c));
  return known.length ? [...new Set(known.map((c) => TEXT[c]))] : [reasonText(reason.code)];
}
export function reasonTexts(reasons: readonly { code: string }[]): string[] {
  return [...new Set(reasons.map((r) => reasonText(r.code)))];
}
