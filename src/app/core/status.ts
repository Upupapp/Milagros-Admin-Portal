import type { DisasterState } from './disasters-api';
import type { CheckOutcome, RowOutcome } from './imports-api';
import type { VerificationState } from './vulnerability-api';
import { dateTime } from './dates';

/**
 * Standards batch 4 (owner, 6 Dec 2026): the one place that says what each status is called and what colour it is.
 * Every badge, chip, filter, legend, chart, timeline and map pin takes its tone from here; no page keeps its own map.
 *
 * The status WORDS are stored and compared values shared with the app and the backend: never rename, respell or invent
 * one here. The app is the source of each status's colour (`lib/theme/app_status.dart`, StatusStyle); the portal shows
 * the same family with its own tokens only (`.tone-*` in src/styles.css, no new colours):
 *
 * | App colour (app_status.dart)                       | Portal tone |
 * |----------------------------------------------------|-------------|
 * | slate (Draft, Cancelled, Archived)                 | slate       |
 * | sky, blue, indigo, purple, cyan (Submitted …)      | blue (incident phases: sky, purple and indigo, PHASE_TONE) |
 * | amber, orange (Pending Review, Under Review …)     | gold        |
 * | emerald, teal, brand green (Approved, Completed …) | green       |
 * | rose (Rejected)                                    | rose        |
 *
 * Teal (Mark to Release) is nearer the portal's green and cyan (Released) nearer its blue, so they read green and blue.
 * Batch 4 decisions (owner, 8 Dec 2026): in the app Submitted is sky, Processing blue and Under Verification indigo, so the
 * three read apart; Completed is the seal's deeper green beside Approved's emerald; Cancelled is slate like Draft. The
 * portal's five status tones are unchanged by that: each still lands in the same tone.
 */
export type Tone = 'green' | 'blue' | 'gold' | 'rose' | 'slate' | 'sky' | 'purple' | 'indigo';

/** A tone as a solid colour, for chart bars, legend dots and map pins (the pill's own colours are `.tone-*`). */
export const TONE_FILL: Record<Tone, string> = {
  slate: 'var(--slate)',
  blue: 'var(--processing)',
  gold: 'var(--gold-600)',
  green: 'var(--green)',
  rose: 'var(--rose)',
  sky: 'var(--sky)',
  purple: 'var(--purple)',
  indigo: 'var(--indigo)',
};

/**
 * A status as people read it (Kim, 25 Dec 2026): the stored 'Mark to Release' reads "Ready for pickup", the words the app
 * shows residents, for Dokyu and Tulong. Only the display changes: every compared, filtered or sent value stays
 * 'Mark to Release'. It also works inside a sentence that names the status (a history remark, an export cell).
 */
export const READY_FOR_PICKUP = 'Ready for pickup';
export function statusText(status: string | null | undefined): string {
  return (status ?? '').replaceAll('Mark to Release', READY_FOR_PICKUP);
}

/** The app's status labels, in its order (`AppStatus` in app_status.dart), each with the tone of its StatusStyle. */
export const APP_STATUS_TONE: Readonly<Record<string, Tone>> = {
  Draft: 'slate',
  Submitted: 'blue',
  'Pending Review': 'gold',
  'Under Verification': 'blue',
  Assigned: 'blue',
  Processing: 'blue',
  'Waiting Requirements': 'gold',
  Approved: 'green',
  Rejected: 'rose',
  'Mark to Release': 'green',
  Released: 'blue',
  Completed: 'green',
  Cancelled: 'slate',
  Archived: 'slate',
  'Under Review': 'gold',
  Resubmitted: 'blue',
  Verified: 'green',
  Unverified: 'gold',
};

/**
 * Every status word the portal shows, with its tone: the app's labels first, then the portal's own list states. A word
 * has one tone wherever it appears; the few domains where the same word means something else are below (PHASE_TONE …).
 */
const STATUS_TONE: Record<string, Tone> = {
  ...APP_STATUS_TONE,
  // Lists, windows, centres and content.
  Open: 'green',
  'Opening soon': 'gold',
  Closed: 'slate',
  Paused: 'gold',
  Standby: 'gold',
  Full: 'rose',
  Active: 'green',
  Suspended: 'rose',
  // A Resident ID check (Digital ID › QR scan log): a code that is not a Resident ID. Replaced stays slate.
  Invalid: 'rose',
  Published: 'green',
  Live: 'green',
  Shown: 'green',
  Hidden: 'slate',
  'Switched off': 'slate',
  'Turned off': 'slate',
  'In the app': 'green',
  Sample: 'slate',
  Yes: 'green',
  No: 'slate',
  'To be set': 'gold',
  'No staff': 'gold',
  // Payments (the server's words are lower case: paid, pending, failed, expired, refunded).
  Paid: 'green',
  Pending: 'gold',
  Failed: 'rose',
  Expired: 'gold',
  Refunded: 'slate',
  Matched: 'green',
  Unmatched: 'rose',
  Settled: 'green',
  // Notices, broadcasts and deliveries.
  Scheduled: 'blue',
  Sending: 'gold',
  Sent: 'green',
  Delivered: 'green',
  'No device': 'slate',
  Muted: 'slate',
  // Support and access.
  New: 'rose',
  Replied: 'blue',
  Invited: 'gold',
  // Residents, IDs and verification.
  Valid: 'green',
  Revoked: 'rose',
  Blocked: 'rose',
  'Not verified': 'slate',
  'Info requested': 'gold',
  'Entered by staff': 'blue',
  'Possible duplicate': 'gold',
  'Needs validation': 'gold',
  'Needs correction': 'gold',
  Confirmed: 'green',
  // Evacuees.
  Present: 'green',
  'Checked out': 'slate',
  // Disasters.
  Monitoring: 'gold',
  // Imports.
  Finished: 'green',
  'Not finished': 'gold',
  Undone: 'slate',
  // Incident phases in words (PHASE_LABELS), where a page has only the words: the same tones as PHASE_TONE.
  Received: 'blue',
  Validated: 'gold',
  Dispatched: 'blue',
  Responding: 'blue',
  'Closure review': 'blue',
  'Closed before this system': 'slate',
  Acknowledged: 'gold',
};

const own = (table: object, key: string) => Object.hasOwn(table, key);
const FOLDED = new Map(Object.keys(STATUS_TONE).map((k) => [k.toLowerCase(), STATUS_TONE[k]]));
const fold = (s: string) => s.trim().replace(/_/g, ' ').toLowerCase();

/**
 * The tone of a status: its word as stored ("Under Verification"), the server's lower-case word ("paid", "no_device"),
 * or a text that starts with a status word ("Approved · 2 days"). Anything else is slate.
 */
export function toneOf(status: string | number | null | undefined): Tone {
  const s = String(status ?? '');
  const tone = own(STATUS_TONE, s) ? STATUS_TONE[s] : FOLDED.get(fold(s));
  if (tone) return tone;
  const label = statusLabelIn(s);
  return label ? STATUS_TONE[label] : 'slate';
}

/**
 * UI review FE-03: the status word a text starts with ("Under Verification", or "Approved · 2 days" → "Approved"), if
 * it is one of the words above; otherwise null. The longest word wins, and it must end at a word break ("Opening" is not
 * "Open").
 */
export function statusLabelIn(text: string): string | null {
  if (own(STATUS_TONE, text)) return text;
  let best: string | null = null;
  for (const label of Object.keys(STATUS_TONE))
    if (text.startsWith(label) && !/[A-Za-z]/.test(text.charAt(label.length)) && (!best || label.length > best.length)) best = label;
  return best;
}

// ── Incidents (Sakuna) ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Command phase wording: the words Command & response shows (`command-overview.ts`). These are not mobile status labels;
 * final wording is Q-05, so nothing new is introduced here.
 */
export const PHASE_LABELS: Record<string, string> = {
  received: 'Received',
  validated: 'Validated',
  dispatched: 'Dispatched',
  responding: 'Responding',
  closure_review: 'Closure review',
  closed: 'Closed',
  legacy_closed: 'Closed before this system',
};
/**
 * QA (10 Dec 2026): what the resident's app shows for each phase, so staff and resident talk about the same thing.
 * Copied from the app (`commandPhaseStatus` and `commandPhaseStep` in command_report_history.dart, owner wording 18 Nov
 * 2026); the status words are the app's own labels.
 */
export const RESIDENT_PHASE: Record<string, { status: string; step: string }> = {
  received: { status: 'Submitted', step: 'Report received. Staff have not checked it yet.' },
  validated: { status: 'Under Review', step: 'The MDRRMO has checked your report and is reviewing it.' },
  dispatched: { status: 'Assigned', step: 'A response team has been assigned to your report.' },
  responding: { status: 'Processing', step: 'Responders are working on your report.' },
  closure_review: {
    status: 'Under Verification',
    step: 'The response is finished. A second MDRRMO officer checks the proof before your report is closed.',
  },
  closed: { status: 'Completed', step: 'Your report is closed. Thank you for reporting.' },
  legacy_closed: { status: 'Archived', step: 'Closed in an older record and not reviewed.' },
};
/**
 * E2E (11 Dec 2026): what the resident's app says once staff reviewed a report and found it not actionable or a
 * duplicate (the server's `review_outcome`, which is that triage decision while the review stands). While the review
 * stands, the backend's notice wording (`case-notices.ts` COMMAND_REVIEW_OUTCOME_BODY); once closed, the app's own
 * (`commandClosedNotActionable`, `commandClosedDuplicate` in app_en.arb).
 */
export const RESIDENT_REVIEW_OUTCOME: Record<'not_actionable' | 'duplicate', { review: string; closed: string }> = {
  not_actionable: {
    review: 'Staff reviewed your report and found nothing a response team can act on, so no team will be sent.',
    closed: 'Closed. Staff found nothing a response team can act on, so no team was sent.',
  },
  duplicate: {
    review: 'Staff reviewed your report and found it is about an incident already reported. It is followed up with that report.',
    closed:
      'Closed. Staff found it is about an incident already reported, so no separate team was sent. It is followed up with that report.',
  },
};
/** A report staff sent back to Submitted after it had been further along (the app's `commandSentBackStep`). */
const SENT_BACK = 'Your report is back in the MDRRMO queue for another look.';
/** What else decides the line under Submitted, besides the phase and the review outcome. */
export interface ResidentReport {
  /** The phases of the updates the resident has had, in any order: one past `received` means the report was sent back. */
  updates?: readonly string[];
  /** When staff first opened the report (the server's `seen_at`); null when nobody has, left out when the server doesn't say. */
  seenAt?: string | null;
  /** Staff have it open now, so the app says it was seen even when the server doesn't tell the portal when. */
  opened?: boolean;
}
/** The line under Submitted, as the app decides it (`commandSentBackStep`, then `commandSeenStep`, then the phase's own). */
function submittedStep(more: ResidentReport): string {
  if (more.updates?.some((p) => p !== 'received')) return SENT_BACK;
  if (more.seenAt) return `Seen by the MDRRMO on ${dateTime(more.seenAt)}. Staff have not checked it yet.`;
  // An older server gives staff no time (edge check U4, 25 Dec 2026): the same words, without one.
  if (more.seenAt === undefined && more.opened) return 'Seen by the MDRRMO. Staff have not checked it yet.';
  return RESIDENT_PHASE['received'].step;
}
/** While a report closed without a team waits for its closure review (the app's `commandNoResponseStep`). */
const CLOSING_WITHOUT_TEAM = 'Staff reviewed your report and are closing it without sending a response team.';
/**
 * The status and line the resident's app shows for a report at `phase` with this review outcome, as the app decides it
 * (`commandPhaseStatus` and `commandStatusLine` in command_report_history.dart): Under Review with what staff found while
 * the review stands, the no-team line while its closure is checked, and the closed line once closed. A report still
 * Submitted says when staff opened it, or that it was sent back (`more`). Null for an unknown phase.
 */
export function residentView(phase: string, outcome?: string | null, more: ResidentReport = {}): { status: string; step: string } | null {
  const base = RESIDENT_PHASE[phase];
  if (!base) return null;
  const found = outcome === 'not_actionable' || outcome === 'duplicate' ? RESIDENT_REVIEW_OUTCOME[outcome] : null;
  if (!found) return phase === 'received' ? { status: base.status, step: submittedStep(more) } : base;
  if (phase === 'received' || phase === 'validated') return { status: 'Under Review', step: found.review };
  if (phase === 'closure_review') return { status: base.status, step: CLOSING_WITHOUT_TEAM };
  if (phase === 'closed') return { status: base.status, step: found.closed };
  return base;
}
/** Older-app reports keep their own statuses (Incident reports' words). */
export const LEGACY_STATUSES = ['New', 'Acknowledged', 'Closed'] as const;

/**
 * One colour per incident phase, the family the app shows it in (`commandPhaseStatus` in the app's
 * command_report_history.dart): received is Submitted (sky), validated Under Review (gold), dispatched Assigned (purple),
 * responding Processing (blue), closure review Under Verification (indigo), closed Completed (green), closed before this
 * system Archived (slate). An older-app report's New, Acknowledged and Closed read as received, validated and closed.
 * Received was blue like responding until the app gave Submitted its sky (batch 4 decisions, owner, 8 Dec 2026); the
 * portal takes the app's sky for this one phase, as it took purple and indigo, so no two open phases share a pin colour.
 */
export const PHASE_TONE: Readonly<Record<string, Tone>> = {
  received: 'sky',
  validated: 'gold',
  dispatched: 'purple',
  responding: 'blue',
  closure_review: 'indigo',
  closed: 'green',
  legacy_closed: 'slate',
  New: 'sky',
  Acknowledged: 'gold',
  Closed: 'green',
};
/** A phase or older-app status in words ("closure_review" → "Closure review"; "New" as it is). */
export const phaseLabel = (p: string | null | undefined) => (p ? (PHASE_LABELS[p] ?? p) : 'Not recorded');
/** An incident's tone, from its phase or older-app status (or its words, "Closure review"). */
export function phaseTone(p: string | null | undefined): Tone {
  if (!p) return 'slate';
  const code = own(PHASE_TONE, p) ? p : Object.keys(PHASE_LABELS).find((k) => PHASE_LABELS[k] === p);
  return code ? PHASE_TONE[code] : toneOf(p);
}
/** A review that found a received report needs no team: the triage decision in the words the Validate step uses. */
export const REVIEW_OUTCOME_LABELS: Record<'not_actionable' | 'duplicate', string> = {
  not_actionable: 'Not actionable',
  duplicate: 'Duplicate',
};
/** The triage decision that closes a report without sending a team (the server's exception path), or null. */
export function noTeamOutcome(decision: string | null | undefined): 'not_actionable' | 'duplicate' | null {
  return decision === 'not_actionable' || decision === 'duplicate' ? decision : null;
}
/**
 * E2E (11 Dec 2026, round 7): an incident's pill. A received report staff reviewed as not actionable or a duplicate reads
 * as that outcome ("Not actionable"), not "Received" as if nobody had looked at it; slate, as it waits for nothing but its
 * closure. Every other phase reads and colours as its phase.
 */
export function incidentState(phase: string, decision?: string | null): { label: string; tone: Tone } {
  const outcome = noTeamOutcome(decision);
  if (phase === 'received' && outcome) return { label: REVIEW_OUTCOME_LABELS[outcome], tone: 'slate' };
  return { label: phaseLabel(phase), tone: phaseTone(phase) };
}

// ── Other records' states (each word as that list shows it) ─────────────────────────────────────────────────────

/** Dokyu services and Tulong programs: what the catalogue calls each server status (residents see Open or Closed). */
export const SERVICE_STATUS: Record<string, [string, Tone]> = {
  Published: ['Open', 'green'],
  Paused: ['Paused', 'gold'],
  Draft: ['Draft', 'slate'],
  Archived: ['Archived', 'slate'],
};
/** A service's status chip: [words, tone]. A Dokyu service switched off reads "Switched off". */
export const serviceStatus = (status: string, off = false): [string, Tone] =>
  off ? ['Switched off', 'slate'] : (SERVICE_STATUS[status] ?? [status, 'slate']);

/** A request's requirement, on the Requirements tab. A requirement the resident sent is done, so Received is green here. */
export const REQUIREMENT_CHIP: Record<'received' | 'missing' | 'flagged' | 'replaced', { label: string; tone: Tone }> = {
  received: { label: 'Received', tone: 'green' },
  missing: { label: 'Missing', tone: 'slate' },
  flagged: { label: 'Flagged', tone: 'gold' },
  replaced: { label: 'Replaced', tone: 'blue' },
};
/** A requirement with no file: checked by staff, or still to check. A file sent but not ticked yet is To check too. */
export const CHECK_CHIP: Record<'received' | 'missing', { label: string; tone: Tone }> = {
  received: { label: 'Checked', tone: 'green' },
  missing: { label: 'To check', tone: 'slate' },
};

/** Damage & needs assessments. A validated assessment is accepted, so Validated is green here. */
export const DAMAGE_STATUS: Record<'draft' | 'submitted' | 'correction' | 'validated', { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'slate' },
  submitted: { label: 'Submitted', tone: 'blue' },
  correction: { label: 'Needs correction', tone: 'gold' },
  validated: { label: 'Validated', tone: 'green' },
};

/**
 * Disasters: "Active" and "Monitoring" approved by Kim (19 Nov 2026, Sakuna question 2); "Completed" when closed. An
 * active disaster is an alarm, so Active is rose here (an active account or window is green).
 */
export const DISASTER_STATE_LABEL: Record<DisasterState, string> = { active: 'Active', monitoring: 'Monitoring', completed: 'Completed' };
export const DISASTER_STATE_TONE: Record<DisasterState, Tone> = { active: 'rose', monitoring: 'gold', completed: 'green' };

/** Barangay preparedness: an assessment's validation, and a check's state. */
export const PREPAREDNESS_STATE_TONE: Record<string, Tone> = { draft: 'slate', pending: 'gold', validated: 'green' };
export const PREPAREDNESS_CHECK_TONE: Record<string, Tone> = { unknown: 'slate', open: 'gold', complete: 'green' };

/** Household vulnerability: a family's validation. */
export const VULNERABILITY_TONE: Record<VerificationState, Tone> = {
  needs_validation: 'gold',
  confirmed: 'green',
  needs_correction: 'gold',
};

/** Historical imports: what the check found for a row, and what happened to a saved row. */
export const IMPORT_CHECK: Record<CheckOutcome, { label: string; tone: Tone }> = {
  ok: { label: 'OK', tone: 'green' },
  linked: { label: 'Will link', tone: 'blue' },
  possible: { label: 'Choose the resident', tone: 'gold' },
  duplicate: { label: 'Already in the system', tone: 'slate' },
  error: { label: 'Needs fixing', tone: 'rose' },
};
export const IMPORT_ROW: Record<RowOutcome, { label: string; tone: Tone }> = {
  created: { label: 'Added', tone: 'green' },
  linked: { label: 'Linked', tone: 'blue' },
  duplicate: { label: 'Already in the system', tone: 'slate' },
  failed: { label: 'Needs fixing', tone: 'rose' },
  skipped: { label: 'Left out', tone: 'slate' },
};

/** A coordination contact's state on the hotlines board. */
export const CONTACT_STATE: Record<'live' | 'revoked' | 'verified' | 'unverified', { label: string; tone: Tone }> = {
  live: { label: 'Live in the app', tone: 'green' },
  revoked: { label: 'Verification revoked', tone: 'rose' },
  verified: { label: 'Verified, not shown', tone: 'blue' },
  unverified: { label: 'Needs verification', tone: 'gold' },
};

/** A notification delivery's result, in words. */
export const DELIVERY_LABELS: Record<string, string> = {
  sent: 'Sent to a phone',
  failed: 'Failed',
  no_device: 'No phone',
  muted: 'Turned off by resident',
  paused: 'Held (template paused)',
};
