import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import { DisasterStates, NO_STATES, currentFirst, eventChoice, onlyOpen, readDisasterStates, saysEnded } from '../../core/disaster-states';
import { CommandOverviewPanel } from './command-overview';
import { AUTO_REFRESH, AutoRefresh, LiveUpdates } from './live-refresh';
import { arrivalSoundOn, countedTitle, helpCall, playChime, queueGroup, queueOrder, saveArrivalSound } from './arrival-alert';
import { Title } from '@angular/platform-browser';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { map } from 'rxjs';
import { AccessService, type Person, can, canOpenSub, canReadIncidentChat } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CommandPendingReference, commandActionWords, commandPendingKey, readCommandPending } from '../../core/command-pending';
import { ApiError, FieldLabels, describeError, isStaleWrite, noSuchRecord } from '../../core/api-client';
import { keepTyped } from '../../core/keep-typed';
import {
  CommandSeverity,
  CommandApi,
  CommandAssignment,
  CommandBundle,
  CommandCase,
  CommandClosure,
  CommandContext,
  CommandEvidence,
  CommandFields,
  CommandEvent,
  CommandHandoff,
  CommandHistory,
  CommandKey,
  CommandNeed,
  CommandOverview,
  CommandPhase,
  CommandReadiness,
  CommandResource,
  CommandResourceBundle,
  CommandResourceFields,
  CommandTriage,
  CommandUploaded,
  emptyCommandFields,
  emptyCommandTriage,
  proofLimit,
} from '../../core/command-api';
import { IncidentRegisterApi, RegisterItem, statusLabel, typeLabel } from '../../core/incident-register-api';
import { DisastersApi, canReadDisasters as readsDisasters } from '../../core/disasters-api';
import { AdminPermissionsApi } from '../../core/admin-permissions-api';
import { OfficeAccessApi, domainSpec, hasFunction, officeAccessGate, readsOfficeLists } from '../../core/office-access-api';
import { PersonChoice, PersonPick, staffIdWords } from '../person-pick';
import { plainKey } from '../../core/plain-words';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { CommandFieldsEditor } from './command-fields';
import { CommandOriginal } from './command-original';
import { AdmissionDraft, CommandAdmissionPanel, admissionTyped, emptyAdmissionDraft } from './command-admission';
import {
  ASSIGNMENT_REASONS,
  AdmissionCommand,
  AdmissionReviewState,
  CLOSURE_STAGE_REASONS,
  reviewReasonWords,
} from '../../core/command-admission-api';
import { OFFICE_ACCESS_PATH } from './office-access';
import { OfficeAssignmentHint } from './office-hint';
import { TypedKeep, typedWork } from '../../core/typed-work';
import { PageParts } from '../page-parts';
import {
  CommandFieldsSummary,
  filesCount,
  howLong,
  outcomeWord,
  queuePeople,
  queueWaiting,
  sinceDispatch,
  urgencyWord,
} from './command-fields';
import { revealAlert, revealPart, revealRefusals } from '../reveal-alert';
import { tabByKey } from '../../core/nav';
import { ChipRow, Icon } from '../../core/ui';
import { IncidentPanel, IncidentPanelView, incidentSeverity } from '../board/incident-panel';
import { IncidentProgress } from '../step-progress';
import { RequestChat } from '../request-chat';
import { statusTone } from '../../core/incident-register-api';
import { NotHere } from '../not-here';
import { BannerFigure, PageFrame } from '../page-frame';
import { ScopeNote } from '../scope-note';
import { BackLink } from '../back-link';
import { DupSubject, PossibleDuplicates } from './possible-duplicates';
import { BOARD_STYLES, BoardTab, BoardTabs, waited } from '../board/board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from '../board/sakuna-chips';
import { CASE_PHASES, OPS_BOARD_STYLES, phaseAt, phaseBar, severityTone } from '../board/ops-board';
import { dateTime, dayLabel, dayTime, fmtDate, manilaDay, ManilaPipe, shownFrom, timeOfDay } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { PHASE_LABELS, RESIDENT_PHASE, incidentState, noTeamOutcome, residentView } from '../../core/status';
import { InfoTip } from '../info-tip';
import { DispatchDrafts, KeptTeam } from '../../core/dispatch-draft';
import { CommandSavedNotes } from '../../core/command-saved-note';
import { fileSize, fileType } from '../../core/files-api';
import { plural } from '../../core/overview';
import { textHas } from '../../core/text-match';
import { ServerClock } from '../../core/server-clock';
import { WhoCanNote } from './who-can';
import { WhoDoes } from '../who-does';
import { RowOpen } from '../row-open';
const CR = '/sakuna/command-and-response';
/** When a closure can be proposed (the server's RESPONSE_REQUIRED rule, cases.ts closure). */
const RESPONSE_REQUIRED_TEXT =
  'Closure can be proposed once the response has started, or for a received report reviewed as a duplicate or not actionable.';
/**
 * UI review FE-02: a reply that says for certain the command was not done. Any 4xx with an error code counts (400, 403,
 * 404, 409, 422 …); a network failure (status 0), a timeout (408) or a 5xx does not, since the command may have run.
 */
/** 403 codes that say who may take an action, not that the person lost access to the incident. */
const ACTOR_RULES = [
  'INDEPENDENT_CLOSURE_REVIEW_REQUIRED',
  'INDEPENDENT_ADMISSION_REVIEW_REQUIRED',
  'ACTUAL_MDRRMO_REVIEWER_REQUIRED',
  'ACTUAL_RECEIVER_REQUIRED',
  'ADMISSION_ACTUAL_RECORDER_REQUIRED',
];
/** The server's refusals of the person chosen to follow a closure up. */
const FOLLOWER_REFUSED = ['FOLLOWUP_OWNER_OUT_OF_SCOPE', 'INVALID_RESPONDER'];
/** An unconfirmed action older than this is checked with the server when the page loads (QA flow 05). */
export const PENDING_STALE_MS = 15 * 60_000;
/** CMD-7: how long before a duplicate the report it repeats is looked for in the register. */
const DUP_LOOK_BACK_MS = 90 * 24 * 3_600_000;

export function definiteRefusal(e: unknown): boolean {
  return e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && !!e.code;
}
/** FE-06: the incident's own screens, in order (the chips above a selected incident). Chat: the report's chat with its resident (23 Nov 2026). */
const CASE_VIEWS = ['incident', 'validate', 'dispatch', 'response', 'closure', 'closure-review', 'chat'];
type ResponseDraft = Omit<Parameters<CommandApi['response']>[1], keyof CommandKey>;
type ClosureDraft = Omit<CommandClosure, 'response_revision' | 'proposed_by_user_id' | 'proposed_at' | 'arrival_places'> & {
  /** One line per place, while it is typed; none: one center's check-in is confirmed instead. */
  arrival_places?: { place: string; people: number | null }[];
};
type ResourceHistory = Awaited<ReturnType<CommandApi['resourceHistory']>>['items'][number];
/** Pages of history read at once (50 events each on an incident, 25 on a team). */
const HISTORY_PAGES = 8;
type Receiving = Awaited<ReturnType<CommandApi['receiving']>>['items'][number];
/** A new report or team that a check found saved: its number or name, and the record (null: not this person's to open). */
interface FoundSaved {
  name: string;
  record: CommandBundle | CommandResource | null;
}
interface UploadJob {
  id: string;
  file: File;
  stage: 'assessment' | 'response' | 'closure';
  state: 'pending' | 'uploaded' | 'failed';
  message: string;
}
/**
 * The server's four review boxes, in the words after "I checked" (Final-QA L-3). 28 Dec 2026: four ticks in a row were
 * ticked without reading, so one tick names all four; the server still gets each answer.
 */
export const TRIAGE_CHECKS = [
  ['location_reviewed', 'the place'],
  ['source_checked', 'who reported it'],
  ['needs_reviewed', 'what is needed'],
  ['duplicates_checked', 'that it isn’t reported already'],
] as const;
/** Each view's visible form labels by the server's `details[].path`, so a 400 names the field the person sees. */
const INTAKE_LABELS: FieldLabels = {
  '/office_id': 'Office handling it',
  '/barangay_id': 'Barangay',
  '/reporter': 'Who reported it',
  '/data/title': 'Short title',
  '/data/description': 'What did they say?',
  '/data/people': 'People',
  '/data/households': 'Households',
  '/data/location/description': 'Place or landmark',
  '/data/location/lat': 'Latitude',
  '/data/location/lng': 'Longitude',
  '/data/location/observed_at': 'Seen at',
};
const DISPATCH_LABELS: FieldLabels = {
  '/resources': 'Choose teams',
  '/resources/*/quantity': 'How many to send (team {n})',
  '/suitability_attested': 'I checked the team, how many are sent, the team lead and the instructions',
  '/lead_person_id': 'Team lead',
  '/instructions': 'Instructions',
  '/proposed_destination': 'Going to',
};
const COMMAND_FIELD_LABELS: Record<string, FieldLabels> = {
  // QA (10 Dec 2026): staff intake names its fields too, so a refused save says which box to fill.
  intake: INTAKE_LABELS,
  incident: { ...INTAKE_LABELS, '/reason': 'Why are you correcting it?' },
  validate: {
    '/triage/decision': 'Decision',
    '/triage/severity': 'Severity',
    '/triage/source': 'Who confirmed it',
    '/triage/notes': 'Note for staff',
    '/triage/duplicate_of': 'Duplicate of incident',
    '/triage/requirements': 'Needs',
    '/triage/requirements/*/capability': 'Required capability {n}',
    '/triage/requirements/*/quantity': 'Required quantity {n}',
    '/triage/requirements/*/unit': 'Required unit {n}',
    ...Object.fromEntries(TRIAGE_CHECKS.map(([key, words]) => ['/triage/' + key, 'I checked ' + words])),
    // Check and send does the team's part from the same page.
    ...DISPATCH_LABELS,
  },
  dispatch: { ...DISPATCH_LABELS, '/reason': 'Why cancel it' },
  response: {
    '/action': 'What’s happening?',
    '/occurred_at': 'When did it happen?',
    '/people': 'Number of people',
    '/notes': 'Note',
    '/public_message': 'Message the resident sees',
    '/destination_office_id': 'Receiving office',
    '/receiver_person_id': 'Receiving staff ID',
    '/summary': 'What they need to know',
    '/reference': 'Coordination reference',
    '/acknowledgement': 'Note for your confirmation',
  },
  closure: {
    '/closure/outcome': 'Proposed outcome',
    '/closure/summary': 'What was done',
    '/closure/people': 'People helped',
    '/closure/exception': 'Why some proof is missing',
    '/closure/no_handoff_reason': 'Why not',
    '/closure/followup_owner_person_id': 'Who follows it up',
    '/closure/followup': 'What still needs to be done',
    '/public_message': 'Closing message for the resident',
  },
  'closure-review': {
    '/decision': 'Decision',
    '/reason': 'Reason',
    '/public_message': 'Message to the resident',
  },
  // Test matrix E1.4, E1.9, E1.11 (24 Dec 2026): the team page's boxes by the words on the page, not "Notes" or
  // "Barangay ids". A new resource is sent flat, a change under data, a check under readiness.
  'resource-edit': {
    ...Object.fromEntries(
      Object.entries({
        '/name': 'Name',
        '/office_id': 'Office',
        '/barangay_ids': 'Barangays it serves',
        '/lead_person_id': 'Team lead',
        '/member_person_ids': 'Members',
        '/quantity': 'How many',
        '/capabilities': 'What it can do',
        '/notes': 'About this team',
      }).flatMap(([path, label]) => [
        [path, label],
        ['/data' + path, label],
      ]),
    ),
    '/readiness/source': 'Who confirmed it',
    '/readiness/state': 'Is it ready?',
    // Edge check J7 (25 Dec 2026): 25 hours, or Good until left empty, named a box that isn't on the page.
    '/readiness/checked_at': 'Checked at',
    '/readiness/expires_at': 'Good until',
  },
};
/**
 * E2E (10 Dec 2026): a need's or a resource's unit, singular or plural ("1 unit", "1 person", "4 persons"). Teams count
 * in persons, vehicles and equipment in units; the server only counts a need from resources in the same unit.
 */
const UNIT_WORDS: Record<string, [string, string]> = { persons: ['person', 'persons'], units: ['unit', 'units'] };
export function unitWord(n: number, unit: string): string {
  const w = UNIT_WORDS[unit];
  if (w) return n === 1 ? w[0] : w[1];
  return n === 1 ? unit.replace(/s$/, '') : unit;
}
export function unitCount(n: number, unit: string): string {
  return n + ' ' + unitWord(n, unit);
}
/** The need a validated report starts with, by its type (staff can change it). */
const NEED_FOR_TYPE: Record<string, CommandNeed['capability']> = {
  sos: 'rescue',
  rescue: 'rescue',
  flood: 'rescue',
  landslide: 'rescue',
  fire: 'fire',
  medical: 'medical',
  road: 'assessment',
  other: 'general',
};
const INJURED = /injur|hurt|wound|bleed|blood|unconscious|fractur|broken (arm|leg|bone)|sugat|dugo|nabali/,
  TRAPPED = /trapped|pinned|stuck|stranded|can'?t get out|naipit|na-?trap/,
  TO_HOSPITAL = /hospital|ambulance|ospital|bring (him|her|them) to|needs? a ride/,
  ON_FIRE = /fire|burn|smoke|sunog/;
/**
 * Test matrix S2.39 (25 Dec 2026): "I confirmed it on the call" turned a road accident with an injured driver into
 * "assessment, 1 person": no medical help, no transport. The needs a phoned-in report starts with now come from its type
 * and what the caller said (injured, trapped, to the hospital, fire); the officer ticks or unticks them before saving.
 */
export function suggestedNeeds(
  a: Partial<Pick<CommandFields, 'type' | 'title' | 'description' | 'people'>> | null | undefined,
): CommandNeed['capability'][] {
  const text = ((a?.title ?? '') + ' ' + (a?.description ?? '')).toLowerCase(),
    out = new Set<CommandNeed['capability']>();
  // A road accident with people in it needs someone to treat them and take them to hospital; without, a look at the road.
  if (a?.type === 'road')
    for (const c of (a.people ?? 0) > 0 || INJURED.test(text) ? (['medical', 'transport'] as const) : (['assessment'] as const)) out.add(c);
  else out.add(NEED_FOR_TYPE[a?.type ?? ''] ?? 'general');
  if (INJURED.test(text)) out.add('medical');
  if (TRAPPED.test(text)) out.add('rescue');
  if (TO_HOSPITAL.test(text)) out.add('transport');
  if (ON_FIRE.test(text)) out.add('fire');
  if (out.size > 1) out.delete('general');
  return [...out];
}
/**
 * Review (25 Dec 2026): a suggested need started as "transport, 2 persons", while teams record vehicles in units ("units
 * (vehicles or equipment)"); the server counts a need only from the same unit, so no team's vehicle ever met it and
 * Dispatch looked for teams elsewhere. Transport and fire start as one unit (a vehicle, a fire truck); rescue, medical,
 * assessment and general help as one person for each person involved.
 */
const IN_UNITS: readonly CommandNeed['capability'][] = ['transport', 'fire'];
export function suggestedNeed(capability: CommandNeed['capability'], people = 1): CommandNeed {
  return IN_UNITS.includes(capability)
    ? { capability, quantity: 1, unit: 'units' }
    : { capability, quantity: Math.max(1, people), unit: 'persons' };
}
/**
 * 28 Dec 2026: what a team is told, started from the report (what, where, how many people, the caller's own words), so nobody
 * types it a second time. The officer reads it before sending, and can change it.
 */
export function suggestedInstructions(
  a: Partial<Pick<CommandFields, 'title' | 'description' | 'people' | 'location'>> | null | undefined,
): string {
  const part = (v: string | undefined) => (v ?? '').trim().replace(/[.\s]+$/, ''),
    title = part(a?.title),
    place = part(a?.location?.description),
    said = (a?.description ?? '').trim();
  return [
    title && title + '.',
    place && 'Place: ' + place + '.',
    a?.people && 'People: ' + a.people + '.',
    said && part(said) !== title && 'They said: “' + said + '”',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 2000);
}
/** A list of needs as one text, to tell whether two lists ask for the same. */
const needsKey = (list: CommandNeed[]) => list.map((n) => [n.capability, n.quantity, n.unit].join(':')).join(';');
/** One line of an incident's timeline (Timeline A, 16 Dec 2026). */
export interface TimelineEvent {
  id: string;
  at: string;
  title: string;
  detail: string;
  files: CommandEvidence[];
}
/** The kinds of team update the Response form offers, in its words. */
const TEAM_UPDATES = [
  ['update', 'Update'],
  ['en_route', 'En route'],
  ['arrived', 'Arrived'],
  ['assistance_started', 'Helping'],
  ['evacuees_transported', 'Evacuees transported'],
  ['escalation', 'Escalate'],
] as const;
/** E2E (10 Dec 2026): what an incident action saved, and what comes next, for the note in the card where it was done. */
export function savedText(
  kind: string,
  i: Pick<CommandCase, 'ref' | 'phase' | 'triage'> & Partial<Pick<CommandCase, 'last_response'>>,
  before: string,
): string {
  const ref = 'Incident report ' + i.ref,
    moved = ref + ' moved to ' + (PHASE_LABELS[i.phase] ?? i.phase) + '.';
  switch (kind) {
    case 'verify':
      switch (i.triage?.decision) {
        case 'validate':
          return i.phase === before ? 'Validation of ' + i.ref + ' saved.' : moved + ' Dispatch a team next.';
        case 'not_actionable':
          return ref + ' saved as not actionable. Closure can be proposed next.';
        case 'duplicate':
          return ref + ' saved as a duplicate. Closure can be proposed next.';
        case 'needs_information':
          return ref + ' saved as needing more information. Ask the resident here what is missing; check the report again once they reply.';
        default:
          return ref + ' saved.';
      }
    // E2E (11 Dec 2026): a dispatch and a response update say what was done, on the screen the person lands on.
    // CMD-3 (25 Dec 2026): the family reads that a team is coming, but nothing tells the team, so it asks for a call.
    case 'dispatch':
      return (
        ref +
        ' dispatched. The portal doesn’t message the team: call or radio the team lead now. Post its updates under “Team on the way and on site”.'
      );
    // CMD-6 (25 Dec 2026): it names the kind that was posted, as the form chooses the usual next one beforehand.
    case 'response': {
      const kind = i.last_response?.action,
        named = TEAM_UPDATES.find((a) => a[0] !== 'update' && a[0] === kind)?.[1];
      return (
        (named ? '“' + named + '” posted for ' + i.ref + '.' : 'Update for ' + i.ref + ' posted.') +
        (i.phase === before ? '' : ' It moved to ' + (PHASE_LABELS[i.phase] ?? i.phase) + '.') +
        // CMD-4: the queue marks it, and only a call makes sure that someone looks now.
        (kind === 'escalation' ? ' It is at the top of the incident queue now. Call the command desk too.' : '')
      );
    }
    case 'closure':
      return 'Closure of ' + i.ref + ' proposed. Someone else approves it next: press View at “Approve the closure” to see who.';
    // Test matrix E2.34 (24 Dec 2026): a handover said only "saved"; it names what happens next.
    case 'handoff':
      return 'Handover of ' + i.ref + ' sent. It waits for the receiving person to confirm it in their Receiving inbox.';
    case 'review':
      // E2E round 7 (11 Dec 2026): reopening a closed incident is its own action, named as such.
      if (['closed', 'legacy_closed'].includes(before) && i.phase === 'received')
        return ref + ' reopened. It is back to Received, to be validated again.';
      return i.phase === 'closed' ? 'Closure approved. ' + ref + ' is closed.' : i.phase === before ? ref + ' saved.' : moved;
    default:
      return i.phase === before ? ref + ' saved.' : moved;
  }
}
/**
 * E2E (11 Dec 2026): the server's virus scan state in words, for an uploaded file (`scan_status`) and for the file
 * limits (`malware_scan`). "skipped" means no virus scanner is set up on this server, so files are not scanned
 * (backend `collections.ts`, `files/service.ts`); nothing is ever called clean that was not scanned.
 */
export function virusScanText(status: string | null | undefined): string {
  switch (status) {
    case 'skipped':
      return 'Not scanned for viruses: no virus scanner is set up on this server.';
    case 'clean':
      return 'Scanned for viruses: none found.';
    case 'pending':
      return 'The virus scan has not finished yet.';
    case 'infected':
      return 'The virus scan found a problem in this file. Remove it.';
    default:
      return status ? 'Virus scan: ' + plainKey(status).toLowerCase() + '.' : 'Virus scan: not reported.';
  }
}
/** A photo or video type's short name, by the part of its MIME type after the slash. */
const MEDIA_NAMES: Record<string, string> = {
  jpeg: 'JPEG',
  png: 'PNG',
  webp: 'WebP',
  heic: 'HEIC',
  gif: 'GIF',
  mp4: 'MP4',
  quicktime: 'MOV',
};
/** E2E (11 Dec 2026): an allowed file type in words ("JPEG photo", "MP4 video", "PDF"), never the MIME type. */
export function fileTypeWords(mime: string): string {
  const m = mime.toLowerCase();
  const name = MEDIA_NAMES[m.split('/')[1] ?? ''];
  if (name && m.startsWith('image/')) return name + ' photo';
  if (name && m.startsWith('video/')) return name + ' video';
  return fileType(m);
}
const responseDraft = (): ResponseDraft => ({
  action: 'update',
  occurred_at: '',
  notes: '',
  people: null,
  evidence_ids: [],
  public_message: '',
});
const NO_HANDOFF_REASON = 'No other office took in people from this incident.';
/** The team page's line about chosen people the office does not have; changing the office clears it. */
const PEOPLE_ERROR = 'Some people you chose';
/** A handover was asked for: only these states say so (a record without a receiving status has none). */
const handedOver = (i: { receiving_status?: string | null }) =>
  i.receiving_status === 'pending' || i.receiving_status === 'acknowledged' || i.receiving_status === 'review_needed';
/** "A", "A and B", "A, B and C". */
export const listWords = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
const closureDraft = (): ClosureDraft => ({
  outcome: 'resolved',
  summary: '',
  people: null,
  evidence_ids: [],
  exception: '',
  handoff_required: false,
  // Flow 2 review (16 Dec 2026): the default answer is "No other office takes in people", so its reason is written for
  // staff; they can change it.
  no_handoff_reason: NO_HANDOFF_REASON,
  followup_owner_person_id: null,
  followup: '',
});
const resourceDraft = (): CommandResourceFields => ({
  name: '',
  kind: 'team',
  office_id: '',
  barangay_ids: [],
  lead_person_id: '',
  member_person_ids: [],
  quantity: 1,
  capabilities: [],
  notes: '',
});
/** Rows per queue page (CommandApi.list asks for 25). */
const QUEUE_PAGE = 25;
/** The most a page can hold: for the closed reports, and for a long queue read phase by phase. */
const LONG_PAGE = 50;
/** The phases a report is open in, in order. */
const OPEN_PHASES: CommandPhase[] = ['received', 'validated', 'dispatched', 'responding', 'closure_review'];
/** FI-17: one team in the shift check: ticked to be checked, and its three ticks. */
export interface ShiftTick {
  on: boolean;
  roster_checked: boolean;
  equipment_checked: boolean;
  comms_checked: boolean;
}
/** The quick check of a team that has no current one, done where it is sent from: who says so, and that it is ready. */
export interface QuickCheck {
  source: string;
  ready: boolean;
}
/** Check and send: what one press sends, as it was when it was pressed, and how far it got. */
interface SendPlan {
  incident: string;
  ref: string;
  /** The report is checked and saved: from here on only the team's part is left. */
  checked: boolean;
  /** `check`: who confirmed the team, while its readiness check still has to be saved. */
  teams: { id: string; name: string; quantity: number; version: number; updated_at: string; check: string | null }[];
  lead: string;
  instructions: string;
  destination: string;
}
/** The kind of the note Send a team opens with when the report was saved and its team was not sent. */
const NOT_SENT = 'not-sent';
/** Why a team's readiness check no longer counts, as the server names it, in words. */
const STALE_WHY: Record<string, string> = {
  readiness_dependency_changed: 'Its people or barangays changed since its last check.',
  readiness_checks_missing: 'Its last check wasn’t complete.',
  canonical_readiness_dependency_unavailable: 'Someone on it can’t be sent any more. Open the team and correct its people first.',
};
/** At most this many pages of a barangay's teams are read for the check page. */
const TEAM_PAGES = 8;
/** The teams that fit, shown before "Show more teams". */
const FIT_SHOWN = 4;
const SHIFT_TICK: ShiftTick = { on: false, roster_checked: false, equipment_checked: false, comms_checked: false };
const readinessDraft = (): CommandReadiness => ({
  state: 'unavailable',
  source: '',
  checked_at: '',
  expires_at: '',
  roster_checked: false,
  equipment_checked: false,
  comms_checked: false,
});
/**
 * A new readiness check: checked a moment ago (five seconds back, to the second, so never later than the server's clock),
 * valid for 24 hours. E2E round 7 (11 Dec 2026): it expires at the 24-hour limit itself, so the expiry and the bar's
 * "24 h limit" name the same time (they were a minute apart).
 */
export const freshReadinessTimes = (now = Date.now(), changedAt?: string) => {
  let checked = Math.floor((now - 5_000) / 1000) * 1000;
  // QA (10 Dec 2026): a check can't come before the resource's last change (the server refuses it), so a team
  // that was just edited starts its check a second after that change.
  const changed = changedAt ? Date.parse(changedAt) : NaN;
  if (Number.isFinite(changed) && checked <= changed) checked = Math.ceil((changed + 1) / 1000) * 1000;
  return { checked_at: new Date(checked).toISOString(), expires_at: new Date(checked + 24 * 3_600_000).toISOString() };
};
/** A resource's saved check as a draft. QA (10 Dec 2026): a new check starts at now and runs 24 hours, not at the old
 *  check's expired times. E2E round 7 (11 Dec 2026): a current check keeps its ticks as saved; an expired one's ticks
 *  belong to that old check, so a new check starts with none. */
const savedReadiness = (r: CommandResource, now: number): CommandReadiness => {
  const saved = r.readiness
    ? (Object.fromEntries(
        Object.keys(readinessDraft()).map((k) => [k, r.readiness![k as keyof CommandReadiness]]),
      ) as unknown as CommandReadiness)
    : readinessDraft();
  if (!saved.expires_at || Date.parse(saved.expires_at) <= now)
    Object.assign(saved, freshReadinessTimes(now, r.updated_at), {
      roster_checked: false,
      equipment_checked: false,
      comms_checked: false,
    });
  return saved;
};
const resourceFields = (r: CommandResource): CommandResourceFields => ({
  name: r.name,
  kind: r.kind,
  office_id: r.office_id,
  barangay_ids: [...r.barangay_ids],
  lead_person_id: r.lead_person_id,
  member_person_ids: [...r.member_person_ids],
  quantity: r.quantity,
  capabilities: structuredClone(r.capabilities),
  notes: r.notes,
});
@Component({
  selector: 'app-live-command',
  imports: [
    WhoDoes,
    DidNote,
    NotHere,
    WhoCanNote,
    PersonPick,
    RowOpen,
    PlainRecord,
    ManilaPipe,
    FormsModule,
    RouterLink,
    NgTemplateOutlet,
    PageParts,
    CommandFieldsSummary,
    CommandFieldsEditor,
    CommandOriginal,
    CommandAdmissionPanel,
    CommandOverviewPanel,
    LiveUpdates,
    OfficeAssignmentHint,
    PageFrame,
    ScopeNote,
    BoardTabs,
    BackLink,
    ChipRow,
    Icon,
    RequestChat,
    InfoTip,
    IncidentPanel,
    IncidentProgress,
    PossibleDuplicates,
  ],
  templateUrl: './command-live.html',
  styleUrls: ['../vulnerability.css', '../command.css', './command-live.css'],
  styles: [BOARD_STYLES + SAKUNA_BOARD_STYLES + OPS_BOARD_STYLES],
})
export class LiveCommandPage {
  /** QA9-02: server keys in plain words. */
  readonly w = plainKey;
  /** The word the resident's app shows for a phase, beside the staff word in the phase filter, as in the incident register. */
  readonly appWord = (phase: string): string | null => RESIDENT_PHASE[phase]?.status ?? null;
  readonly u = urgencyWord;
  readonly when = dateTime;
  /** Says "differs" only when the reported urgency and staff triage really differ, in plain words (audit 12 Nov). */
  triageNote(i: { intake: { reported_urgency: string }; triage?: { severity?: string | null } | null; receiving_status: string }) {
    const r = i.intake.reported_urgency,
      t = i.triage?.severity;
    const a = !t
      ? `Reported urgency ${urgencyWord(r)}; staff triage not reviewed yet.`
      : t.toLowerCase() === r.toLowerCase()
        ? `Reported urgency and staff triage agree: ${urgencyWord(r)}.`
        : `Reported urgency ${urgencyWord(r)} differs from staff triage ${this.w(t)}.`;
    return `${a} Office coordination: ${this.w(i.receiving_status)}.`;
  }
  readonly api = inject(CommandApi);
  private readonly registerApi = inject(IncidentRegisterApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly context = signal<CommandContext | null>(null);
  readonly events = signal<CommandEvent[]>([]);
  /**
   * Live test F4.1, FI-39 (24 Dec 2026): the disaster pickers list the disasters still going on first and mark the ended
   * ones, from the server's own `open` and `state`. Live run L1.2 (25 Dec 2026): newest first, and for a new report an
   * older server's list, which doesn't say, is marked from the disaster register.
   */
  readonly eventOptions = computed(() =>
    currentFirst(this.events(), this.eventStates()).map((e) => ({ ...e, label: eventChoice(e, this.eventStates()) })),
  );
  private readonly eventStates = signal<DisasterStates>(NO_STATES);
  private readonly disastersApi = inject(DisastersApi);
  /** The list is there at once; the ended ones move down and are marked when the register answers. */
  private async readEventStates(epoch: number) {
    if (!this.events().length || saysEnded(this.events())) return;
    const states = await readDisasterStates(this.disastersApi, this.canReadDisasters(), this.controller?.signal);
    if (epoch === this.epoch) this.eventStates.set(states);
  }
  readonly eventCursor = signal<string | null>(null);
  readonly eventId = signal<string | null>(null);
  readonly officeId = signal('');
  readonly barangayId = signal('');
  readonly reporter = signal('');
  readonly intakeSource = signal<'hotline' | 'walk_in' | 'responder' | 'barangay' | 'other'>('hotline');
  readonly cases = signal<CommandCase[]>([]);
  readonly caseCursor = signal<string | null>(null);
  readonly phase = signal<CommandPhase | ''>('');
  readonly search = signal('');
  readonly overview = signal<CommandOverview | null>(null);
  readonly bundle = signal<CommandBundle | null>(null);
  readonly fields = signal(emptyCommandFields());
  readonly editReason = signal('');
  readonly triage = signal(emptyCommandTriage());
  readonly history = signal<CommandHistory[]>([]);
  readonly historyCursor = signal<string | null>(null);
  readonly assignments = signal<CommandAssignment[]>([]);
  readonly assignmentCursor = signal<string | null>(null);
  readonly resources = signal<CommandResourceBundle[]>([]);
  readonly resourceCursor = signal<string | null>(null);
  readonly selectedResources = signal<{ resource_id: string; expected_version: number; quantity: number }[]>([]);
  readonly dispatchLead = signal('');
  readonly dispatchInstructions = signal('');
  readonly destination = signal('');
  readonly suitability = signal(false);
  readonly cancelReason = signal('');
  readonly response = signal(responseDraft());
  readonly handoff = signal<Awaited<ReturnType<CommandApi['getHandoff']>> | null>(null);
  readonly handoffDraft = signal({ destination_office_id: '', receiver_person_id: '', summary: '', reference: '' });
  readonly receiving = signal<Receiving[]>([]);
  readonly receivingCursor = signal<string | null>(null);
  readonly acknowledgement = signal('');
  readonly closure = signal(closureDraft());
  readonly publicMessage = signal('');
  /** E2E (10 Dec 2026): no decision until the reviewer chooses one, so a closure is never returned by accident. */
  readonly reviewDecision = signal<'' | 'approve' | 'return'>('');
  readonly reviewReason = signal('');
  readonly reviewAttested = signal(false);
  readonly inspected = signal<string[]>([]);
  readonly originalFailures = signal<string[]>([]);
  readonly metadataCache = signal<Record<string, CommandEvidence | CommandUploaded>>({});
  readonly uploads = signal<UploadJob[]>([]);
  readonly resource = signal<CommandResource | null>(null);
  readonly resourceStatus = signal<CommandResourceBundle | null>(null);
  readonly resourceFields = signal(resourceDraft());
  readonly readiness = signal(readinessDraft());
  readonly resourceHistory = signal<ResourceHistory[]>([]);
  readonly resourceHistoryCursor = signal<string | null>(null);
  readonly people = signal<Record<string, string>>({});
  readonly latest = signal<CommandBundle | null>(null);
  readonly latestResource = signal<CommandResourceBundle | null>(null);
  readonly relation = signal<Awaited<ReturnType<CommandApi['relation']>> | null>(null);
  readonly busy = signal(true);
  readonly writing = signal(false);
  readonly uploading = signal(false);
  readonly conflict = signal(false);
  readonly requiresReload = signal(false);
  readonly resourceConflict = signal(false);
  readonly resourceRequiresReload = signal(false);
  readonly error = signal('');
  /** N10: the address leads to no report (or response team): `app-not-here` in place of the page, with the way back. */
  readonly missing = signal(false);
  /** The report or team in the address is not in this person's access: only someone else can change that (25 Dec 2026). */
  readonly notMine = signal(false);
  readonly notice = signal('');
  /**
   * E2E (10 Dec 2026): the last action's result, shown in the card where it was done (a toast alone was missed: a
   * closure proposal left only "Closure can be proposed once…" on the form). Cleared when the next action starts.
   */
  readonly saved = signal<{ view: string; text: string; kind?: string } | null>(null);
  /** E2E (11 Dec 2026): the last action's note, carried to the incident's next screen when the page opens it. */
  private readonly savedNotes = inject(CommandSavedNotes);
  /** Person lookups on the resource page that have not answered yet ("Find lead", "Find team member"). */
  readonly finding = signal<string[]>([]);
  /** A lookup that found no one, by staff ID, said beside its field instead of at the top of the page. */
  readonly notFound = signal<Record<string, string>>({});
  /** Whether the report's photos and files are listed under it on the incident screen. */
  readonly showFiles = signal(this.route.snapshot.queryParamMap?.get('files') === '1');
  private readonly drafts = inject(DispatchDrafts);
  /** Selections from a kept dispatch draft, applied once the team list has loaded. */
  private restoreSelection: KeptTeam[] | null = null;
  /** The incident whose Dispatch screen opened this resource page ("Check readiness"), so it can lead back there. */
  readonly fromIncident: string | null = this.route.snapshot.queryParamMap?.get('from') ?? null;
  /** History, teams sent, handover and (on Dispatch) the team list are still loading after the incident opened. */
  readonly supportingLoading = signal(false);
  /** The team list of the incident's barangay is being read (its first page). */
  readonly resourcesLoading = signal(false);
  /**
   * E2E round 9 (11 Dec 2026): Dispatch says it is loading until the incident and the teams of its own barangay are in;
   * it never shows the first barangay on the list, or "no teams serve this barangay", while they load.
   */
  readonly teamsLoading = computed(() => !this.bundle() || this.supportingLoading() || this.resourcesLoading());
  readonly supportingError = signal('');
  /** The timeline's own read failed: a failed read of the teams or the handover is not the timeline's (30 Dec 2026). */
  readonly historyLost = signal(false);
  private epoch = 0;
  private listSequence = 0;
  private resourceSequence = 0;
  private controller: AbortController | null = null;
  private keys = new Map<string, { payload: string; uuid: string }>();
  private models = viewChildren(NgModel);
  /** FE-06 board: the Sakuna tab, the group's chips (the shell hides its own row on a board) and the chip this view is under. */
  readonly tab = tabByKey('sakuna')!;
  readonly caseView = CASE_VIEWS.includes(this.view);
  /**
   * Sakuna review (23 Dec 2026): a step the incident has passed shows what was done, read only, not a blank form.
   * Validate is done once the report left Received; Dispatch and Response once the incident is in closure or closed.
   */
  /** Send another team was pressed on a report whose teams are already out. */
  readonly moreTeams = signal(false);
  readonly stepDone = computed<'validate' | 'dispatch' | 'response' | null>(() => {
    const b = this.bundle();
    if (!b) return null;
    const p = b.incident.phase,
      ending = p === 'closure_review' || p === 'closed' || p === 'legacy_closed';
    if (this.view === 'validate' && p !== 'received') return 'validate';
    // Live run (23 Dec 2026): once a team is out, Send a team read Done above an empty team form. It now reads as
    // done too, with Post an update and Send another team; the form opens only when another team is wanted.
    if (this.view === 'dispatch' && (ending || ((p === 'dispatched' || p === 'responding') && !this.moreTeams()))) return 'dispatch';
    if (this.view === 'response' && ending) return 'response';
    return null;
  });
  readonly decisionWords: Record<string, string> = {
    validate: 'Real request: validated',
    needs_information: 'Needs more information',
    duplicate: 'Duplicate of another report',
    not_actionable: 'Not something to act on',
  };
  readonly chips = computed(() => groupChips('incident-reports', this.access.current()));
  readonly chipPath = this.caseView
    ? '/sakuna/incident-reports'
    : this.view === 'queue'
      ? CR + '/queue'
      : ['resources', 'resource-edit'].includes(this.view)
        ? CR + '/resources'
        : this.view === 'intake'
          ? CR + '/intake'
          : CR;
  caseTabs(id: string): BoardTab[] {
    return CASE_VIEWS.filter((v) => v !== 'chat' || canReadIncidentChat(this.access.current())).map((v) => ({
      label: this.titles[v],
      link: CR + '/' + v + '/' + id,
      value: v,
    }));
  }
  /** Banner figures: the overview's totals on the overview and the queue, the case's phase and urgency on its screens. */
  readonly figures = computed<BannerFigure[]>(() => {
    const b = this.bundle();
    if (this.caseView && b)
      return [
        { label: 'Phase', value: this.stateOf(b.incident).label },
        {
          label: b.incident.intake_source === 'citizen' ? 'Resident says' : 'Reported as',
          value: urgencyWord(b.incident.intake.reported_urgency),
        },
        {
          label: 'Staff rating',
          value: this.w(b.incident.triage?.severity) || 'Not reviewed',
          tone: b.incident.triage ? 'info' : 'warning',
        },
      ];
    const o = this.overview();
    if (!o || !['command', 'queue'].includes(this.view)) return [];
    const current = o.command_counts_complete === true && Number.isSafeInteger(o.active_incidents);
    return [
      current
        ? { label: 'Active incidents', value: String(o.active_incidents) }
        : { label: 'Active incidents', value: 'Not reported yet', missing: true },
      { label: 'Waiting to be validated', value: String(o.phases?.['received'] ?? 0), tone: 'warning' },
      { label: 'Responding', value: String(o.phases?.['responding'] ?? 0), tone: 'info' },
      { label: 'Waiting for approval', value: String(o.phases?.['closure_review'] ?? 0) },
    ];
  });
  readonly casePhases = CASE_PHASES;
  /** Redesign (8 Dec 2026): the incident's own name and reference head its screens. */
  readonly frameTitle = computed(() => {
    const b = this.bundle();
    if (this.caseView && b) return b.incident.assessment.title || b.incident.intake.title || b.incident.ref;
    // E2E (10 Dec 2026): a resource's page is named after the resource ("Check readiness" did not say which team).
    if (this.view === 'resource-edit' && this.resource()?.name) return this.resource()!.name;
    return this.titles[this.view];
  });
  /** Owner (17 Dec 2026): the type's pill only when the title does not already start with the type ("Flooding · …"). */
  typeTagShown(): boolean {
    const b = this.bundle();
    if (!b) return false;
    const type = this.typeLabel(b.incident.assessment.type).toLowerCase(),
      title = (this.frameTitle() ?? '').toLowerCase();
    return !!type && !title.startsWith(type.split(' / ')[0]);
  }
  readonly frameDesc = computed(() => {
    const b = this.bundle();
    if (!this.caseView || !b) return this.desc;
    // One row (designer, 15 Dec 2026): the barangay only when the title doesn't already name it, and the source only for
    // a report staff entered. Owner (17 Dec 2026, "put this in one row only"): no date here; step 1 says when it came in.
    const i = b.incident,
      title = this.frameTitle() ?? '';
    return [
      i.ref,
      ...(i.barangay && !title.includes(i.barangay) ? ['Brgy. ' + i.barangay] : []),
      ...(i.intake_source === 'citizen' ? [] : [this.intakeSourceLabel(i.intake_source)]),
    ].join(' · ');
  });
  /** The banner's next-step button: the screen the incident's phase calls for, when the person holds that action. */
  readonly nextLabels: Record<string, string> = {
    validate: 'Validate report',
    dispatch: 'Dispatch a team',
    response: 'Post an update',
    closure: 'Propose closure',
    'closure-review': 'Review the closure',
  };
  /**
   * E2E (10 Dec 2026): a received report triaged as a duplicate or not actionable goes on to closure, so the button says
   * Propose closure (it still said Validate report); with Verify only, it offers to change the decision.
   */
  caseNext(phase: string, decision?: string | null): string | null {
    const s =
      phase === 'received' && ['duplicate', 'not_actionable'].includes(decision ?? '') && this.permission('Respond')
        ? 'closure'
        : phase === 'received' && this.permission('Verify')
          ? 'validate'
          : phase === 'validated' && this.permission('Dispatch')
            ? 'dispatch'
            : phase === 'dispatched' && this.permission('Respond')
              ? 'response'
              : phase === 'responding' && this.permission('Respond')
                ? 'closure'
                : phase === 'closure_review' && this.permission('Close')
                  ? 'closure-review'
                  : null;
    return s && s !== this.view ? s : null;
  }
  /** The next-step button's words: a report that already has a triage decision is not validated for the first time. */
  nextLabel(step: string, decision?: string | null): string {
    return step === 'validate' && decision ? 'Change the decision' : (this.nextLabels[step] ?? '');
  }
  /**
   * Each stage tab against the incident's phase: done, the current one, or still to come. E2E round 7 (11 Dec 2026): a
   * report reviewed as not actionable or a duplicate goes to closure without a team, so Dispatch and Response are skipped,
   * never ticked as done. E2E round 9 (11 Dec 2026): Validate is done there: the review that decided it was recorded on it.
   */
  stageState(stage: string, phase: string, decision?: string | null): string {
    const order = ['incident', 'validate', 'dispatch', 'response', 'closure', 'closure-review'];
    const at: Record<string, number> = { received: 1, validated: 2, dispatched: 3, responding: 3, closure_review: 5, closed: 6 };
    const noTeam = !!noTeamOutcome(decision) && ['received', 'closure_review', 'closed'].includes(phase);
    if (noTeam && ['dispatch', 'response'].includes(stage)) return 'skipped';
    if (noTeam && stage === 'validate') return 'done';
    const i = order.indexOf(stage),
      n = noTeam && phase === 'received' ? 4 : at[phase];
    if (i < 0 || n === undefined) return '';
    // Flow 2 review (16 Dec 2026): while the team responds, Closure can already be proposed (the header offers it), so
    // the step reads as open, not "still to come".
    if (stage === 'closure' && phase === 'responding') return 'open';
    return i < n ? 'done' : i === n ? 'now' : 'later';
  }
  /**
   * Flow 2 review (16 Dec 2026): under each step, what the resident's app shows once that step is done, in the app's own
   * status words (RESIDENT_PHASE), so staff and the resident name the same moment.
   */
  readonly stepApp: Record<string, string> = {
    incident: RESIDENT_PHASE['received']?.status ?? '',
    validate: RESIDENT_PHASE['validated']?.status ?? '',
    dispatch: RESIDENT_PHASE['dispatched']?.status ?? '',
    response: RESIDENT_PHASE['responding']?.status ?? '',
    closure: RESIDENT_PHASE['closure_review']?.status ?? '',
    'closure-review': RESIDENT_PHASE['closed']?.status ?? '',
  };
  /**
   * Flow 2 review (16 Dec 2026, "make it very easy to understand"): one plain line under the steps. On the step the
   * incident is at, what to do here and what the resident's app shows next; on a step that is done or not open yet, the
   * step to go to, with a button.
   */
  stepGuide(): { text: string; go?: { label: string; view: string } } | null {
    const b = this.bundle();
    if (!b || this.timeline() || this.correcting() || !CASE_VIEWS.includes(this.view) || this.view === 'chat') return null;
    const i = b.incident,
      d = i.triage?.decision,
      order = CASE_VIEWS.filter((v) => v !== 'chat'),
      now = order.find((v) => this.stageState(v, i.phase, d) === 'now') ?? null,
      here = this.stageState(this.view, i.phase, d),
      // The header's next-step button already goes there, so the line names the step and adds no second button.
      header = this.caseNext(i.phase, d),
      go = (v: string | null) => (v && v !== this.view && v !== header ? { label: 'Go to ' + this.titles[v], view: v } : undefined),
      then = (phase: string) => ' The resident’s app then shows ' + (RESIDENT_PHASE[phase]?.status ?? '') + '.';
    if (i.phase === 'closed' || i.phase === 'legacy_closed')
      return { text: 'Done. This incident is closed. The resident’s app shows ' + (this.residentSees(i)?.status ?? '') + '.' };
    if (this.view === 'incident')
      return {
        text: 'This is what the resident sent. It can’t be changed.' + (now ? ' Next: ' + this.titles[now] + '.' : ''),
        go: go(now),
      };
    if (here === 'later') return { text: 'Not yet. Finish ' + (now ? this.titles[now] : 'the step before') + ' first.', go: go(now) };
    if (here === 'done' || here === 'skipped')
      return { text: 'This step is done.' + (now ? ' Next: ' + this.titles[now] + '.' : ''), go: go(now) };
    switch (this.view) {
      case 'validate':
        return this.permission('Dispatch')
          ? { text: 'Check that the report is real, tick the team that goes, then press “Check and send the team”.' + then('dispatched') }
          : { text: 'Check that the report is real, say how serious it is and what’s needed, then save.' + then('validated') };
      case 'dispatch':
        return {
          text:
            'Pick a ready team (check its readiness here first if needed), choose the team lead, write the instructions, then send.' +
            then('dispatched'),
        };
      case 'response':
        return i.phase === 'responding'
          ? { text: 'Keep posting what the team does. When the work is done, go to “Close the incident”.', go: go('closure') }
          : { text: 'Post En route when the team leaves, then Arrived when it gets there.' + then('responding') };
      case 'closure':
        return this.noTeam()
          ? { text: 'No team was sent. Say why, then send it for approval.' + then('closure_review') }
          : {
              text:
                'Say how it ended, how many people were helped and add a photo as proof, then send it for approval.' +
                then('closure_review'),
            };
      case 'closure-review':
        return this.permission('Close')
          ? {
              text:
                'A second MDRRMO officer approves, never the person who proposed the closure. Open the proof, then approve or send it back.' +
                then('closed'),
            }
          : { text: 'Waiting for a second MDRRMO officer to approve the closure.' };
    }
    return null;
  }
  /** Redesign A (owner's pick, 16 Dec 2026): each step's name in the incident's list of steps, as a thing to do. */
  readonly stepTitles: Record<string, string> = {
    incident: 'Report received',
    validate: 'Check the report',
    dispatch: 'Send a team',
    response: 'Team on the way and on site',
    closure: 'Close the incident',
    'closure-review': 'Approve the closure',
  };
  /** Redesign A: one plain line under each step: what was done, what to do now, or when it opens. */
  stepLine(stage: string): string {
    const i = this.bundle()?.incident;
    if (!i) return '';
    const d = i.triage?.decision,
      ss = this.stageState(stage, i.phase, d),
      order = ['incident', 'validate', 'dispatch', 'response', 'closure', 'closure-review'],
      before = order[order.indexOf(stage) - 1];
    if (ss === 'skipped') return 'Skipped: no team was sent.';
    if (ss === 'later') return before ? 'Opens after “' + this.stepTitles[before] + '”.' : '';
    const done = ss === 'done',
      word = this.noTeamWord(d);
    switch (stage) {
      case 'incident':
        return this.reportGist() + ' · received ' + this.time(i.created_at);
      case 'validate':
        return done
          ? word
            ? 'Reviewed: ' + word + '. It closes without a team.'
            : 'Checked. Staff rating: ' + (this.w(i.triage?.severity) || 'not set') + '.'
          : d === 'needs_information'
            ? 'Waiting for the resident to add more information. Check the report again once they reply.'
            : 'Is the report real? Say how serious it is and what is needed.';
      case 'dispatch':
        return done ? 'A team was sent.' : 'Choose a ready team, its lead and the instructions, then send it.';
      case 'response':
        return done
          ? 'The team responded.'
          : i.phase === 'responding'
            ? this.teamStands(i)
            : 'Post En route when the team leaves, then Arrived when it gets there.';
      case 'closure':
        return done
          ? 'Closure sent for approval.'
          : this.sentBack()
            ? `Sent back by the reviewer: “${this.sentBack()!.reason}”. Your earlier answers are filled in below; change what was asked, then send it for approval again.`
            : ss === 'open'
              ? 'When the work is done, say how it ended and add proof.'
              : word
                ? 'Say why no team was sent, then send it for approval.'
                : 'Say how it ended and add proof, then send it for approval.';
      case 'closure-review':
        return done
          ? 'Closed. The resident’s app shows ' + (this.residentSees(i)?.status ?? 'Completed') + '.'
          : this.approverIsSomeoneElse()
            ? (this.closureByMe() && !this.access.viewingAs?.() ? 'It waits for approval' : 'Someone else approves it') +
              (this.view === 'closure-review' ? ': see who below.' : ': press View to see who.') +
              (this.reviewerNeeded()?.sendBack ? ' You can still send it back.' : '')
            : 'Open the proof, then approve or send it back.';
    }
    return '';
  }
  /** CMD-6 (25 Dec 2026): where the team is, from what was posted since it was sent; it read "on site" after En route already. */
  private teamStands(i: CommandCase): string {
    const posted = sinceDispatch(i),
      then = 'Post what it does; when the work is done, go to Close the incident below.';
    // What the team asks for is in the note under "So far", in the same card.
    if (this.helpOf(i)) return 'Post an Update once help is arranged.';
    if (['arrived', 'assistance_started', 'evacuees_transported'].some((k) => posted.includes(k))) return 'The team is on site. ' + then;
    return posted.includes('en_route') ? 'The team is on its way. Post Arrived when it gets there.' : 'The team is out. ' + then;
  }
  /** E2E round 7: the incident's pill, the review outcome ("Not actionable") while a report waits to close without a team. */
  stateOf(i: Pick<CommandCase, 'phase' | 'triage'>) {
    return incidentState(i.phase, i.triage?.decision);
  }
  /** The report was reviewed as not actionable or a duplicate: it is closed without sending a team. */
  noTeam() {
    return !!noTeamOutcome(this.bundle()?.incident.triage?.decision);
  }
  /** E2E round 9 (11 Dec 2026): what the review decided, in words ("not actionable", "duplicate"), or '' for a report sent a team. */
  noTeamWord(decision?: string | null) {
    const d = noTeamOutcome(decision);
    return d === 'duplicate' ? 'duplicate' : d === 'not_actionable' ? 'not actionable' : '';
  }
  /** The Validate tab of a report closed without a team says what its review decided ("Reviewed: not actionable"). */
  stageNote(stage: string, phase: string, decision?: string | null) {
    const word = this.noTeamWord(decision);
    return word && stage === 'validate' && ['received', 'closure_review', 'closed'].includes(phase) ? 'Reviewed: ' + word : '';
  }
  /**
   * CMD-7 (25 Dec 2026): the report this one was recorded to repeat, so whoever approves can look at it. Only a link: reading
   * a received report marks it as seen for its resident.
   */
  readonly duplicateOf = computed(() => {
    const t = this.bundle()?.incident.triage;
    return t?.decision === 'duplicate' ? t.duplicate_of : null;
  });
  /** Its row in the incident register, once found there. */
  private readonly duplicateRow = signal<RegisterItem | null>(null);
  /** Its number and status ("IR-2026-0012", "Responding"); null while they are not known, and the words do without them. */
  readonly duplicate = computed(() => {
    const row = this.duplicateRow();
    return row && row.id === this.duplicateOf() ? { ref: row.ref, status: statusLabel(row) } : null;
  });
  /** Looks for it in the register's list, by barangay and dates, as the server keeps only its id. The report itself is never read. */
  private async findDuplicate() {
    const i = this.bundle()?.incident,
      id = this.duplicateOf(),
      epoch = this.epoch;
    if (!i || !id) return;
    // It was in before this one was reviewed. It is most often from the same barangay, but a number can be typed from another.
    const dates = { from: manilaDay(Date.parse(i.created_at) - DUP_LOOK_BACK_MS), to: manilaDay(i.triage?.recorded_at) };
    try {
      for (const filters of [{ ...dates, barangay_id: i.barangay_id }, dates]) {
        const page = await this.registerApi.list(filters, null, 100, this.controller?.signal);
        if (epoch !== this.epoch || id !== this.duplicateOf()) return;
        const row = page.items.find((r) => r.kind === 'command' && r.id === id);
        if (row) {
          this.duplicateRow.set(row);
          return;
        }
      }
    } catch {
      // Only a help: the link is there without it.
    }
  }
  /**
   * A closure's outcome in words. E2E round 9 (11 Dec 2026): a report reviewed as not actionable or a duplicate is closed
   * without a response, whatever outcome its form carried ("Resolved" by default), so it says that.
   */
  closureOutcome(outcome: string) {
    const word = this.noTeamWord(this.bundle()?.incident.triage?.decision);
    if (!word) return outcomeWord(outcome);
    return (this.closedCase() ? 'Closed without a response: ' : 'To close without a response: ') + word;
  }
  readonly decisions = [
    ['validate', 'Validate'],
    ['needs_information', 'Needs more info'],
    ['duplicate', 'Duplicate'],
    ['not_actionable', 'Not actionable'],
  ] as const;
  readonly severities: CommandSeverity[] = ['unknown', 'low', 'moderate', 'high', 'critical'];
  /** Owner (16 Dec 2026): the Severity row offers the four levels only; none is picked until staff choose one. */
  readonly severityChoices: CommandSeverity[] = ['low', 'moderate', 'high', 'critical'];
  readonly responseActions = TEAM_UPDATES;
  /**
   * CMD-1 (25 Dec 2026): a center confirms one "Evacuees transported" update per report, for one family and exactly its
   * number. A second trip could never be confirmed, so the report could not be closed and its team could not go anywhere
   * else. Once a report has one, the choice is gone and further trips are written as an Update.
   */
  readonly responseChoices = computed(() => this.responseActions.filter(([key]) => key !== 'evacuees_transported' || !this.hasTrip()));
  /** The report already has its one "Evacuees transported" update. */
  hasTrip() {
    return !!this.bundle()?.incident.evacuees_transported;
  }
  /** What was typed keeps its words; the choice this report no longer has becomes an Update. */
  private postable(r: ResponseDraft): ResponseDraft {
    return r.action === 'evacuees_transported' && this.hasTrip() ? { ...r, action: 'update' } : r;
  }
  readonly urgency = urgencyWord;
  readonly unitCount = unitCount;
  /** E2E (10 Dec 2026): file limits read "50 MB", not "52428800 total bytes". */
  readonly size = fileSize;
  /** "JPEG photo, PNG photo, MP4 video, PDF" for the allowed file types (E2E 11 Dec 2026: "video/mp4" was shown as it is). */
  typesText(mimes: string[]) {
    return [...new Set(mimes.map(fileTypeWords))].join(', ');
  }
  /** "1 office", "3 barangays" (E2E 11 Dec 2026: it said "1 offices"). */
  readonly plural = plural;
  readonly virusScan = virusScanText;
  /**
   * E2E (10 Dec 2026): a resource's readiness in words. A team released from an incident has its check cleared by the
   * server on purpose (it is checked again before it goes out), so it reads "check readiness again", not "missing".
   */
  readinessWord(r: CommandResourceBundle): string {
    if (r.reason === 'readiness_missing_or_expired') {
      const c = r.resource.readiness;
      return c && Date.parse(c.expires_at) <= this.serverClock.near()
        ? 'The readiness check expired ' + this.time(c.expires_at) + '. Check readiness again before the next dispatch.'
        : 'Check readiness again before the next dispatch.';
    }
    return r.reason ? (STALE_WHY[r.reason] ?? this.w(r.reason)) : r.readiness_current ? 'Ready' : 'Not checked';
  }
  /**
   * Why a team can't go now, or what its last check said when that ran out, for its card; '' for a team that can go. A team
   * recorded as being repaired read only "Can't go now", and once that check ran out only "Needs a quick check".
   */
  teamWhy(r: CommandResourceBundle): string {
    const c = r.resource.readiness,
      off = c?.state === 'maintenance' ? 'being repaired' : c?.state === 'unavailable' ? 'not available' : '',
      said = c && off ? `${off}: ${this.time(c.checked_at)}${c.source ? ', confirmed by ' + c.source : ''}` : '';
    if (r.readiness_current) {
      if (this.freeNow(r) >= 1) return '';
      return off ? `Recorded as ${said}. Once it is ready, check it again on its own page.` : 'All of it is out now.';
    }
    if (!c) return 'It has no check since it was added, changed or came back.';
    const why =
      Date.parse(c.expires_at) <= this.serverClock.near() ? 'Its check ran out ' + this.time(c.expires_at) + '.' : this.readinessWord(r);
    return why + (off ? ` It was recorded as ${said}. Ask before you send it.` : '');
  }
  /** E2E (10 Dec 2026): "allocated:<id>" and "released:<id>" in words; the incident's reference when the server sends it. */
  resourceHistoryWord(h: ResourceHistory): string {
    const [kind] = h.action.split(':');
    const to = h.incident_ref ? 'incident ' + h.incident_ref : 'an incident';
    switch (kind) {
      case 'allocated':
        return 'Sent to ' + to;
      case 'released':
        return 'Back from ' + to + ' · readiness to be checked again';
      case 'create':
        return 'Added';
      case 'save':
        return 'Details changed';
      case 'check':
        return 'Readiness checked';
      default:
        return this.w(kind);
    }
  }
  /** Keeps the Dispatch screen's draft while the person checks a team's readiness (E2E 10 Dec 2026). */
  keepDispatchDraft() {
    if (!this.bundle()) return;
    this.holdDispatch();
    // Kept for the way back, so leaving for the team's page asks nothing.
    this.typed.settled();
  }
  /** What is entered for the team, for the Dispatch step to open with. `filled`: only what the page itself filled in. */
  private holdDispatch(filled = false) {
    const i = this.bundle()?.incident;
    if (i)
      this.drafts.keep({
        person: this.access.current().id,
        incident: i.id,
        ref: i.ref,
        resources: this.chosenTeams(),
        lead: this.dispatchLead(),
        instructions: this.dispatchInstructions(),
        destination: this.destination(),
        ...(filled ? { filled } : {}),
      });
  }
  /** "Back to dispatch IR-2026-0004" on a resource opened from an incident's Dispatch screen. */
  backToDispatch(): string {
    const ref = this.fromIncident ? this.drafts.peek(this.access.current().id, this.fromIncident)?.ref : undefined;
    return 'Back to dispatch' + (ref ? ' ' + ref : '');
  }
  /** "Now" (the default) leaves the time to the save; "Pick a time" shows the time field. */
  readonly responseNow = signal(true);
  useResponseNow(now: boolean) {
    this.responseNow.set(now);
    if (now) this.setResponse('occurred_at', '');
  }
  /** What the validated report needs, in words, for the dispatch screen. */
  needsText(): string {
    return this.needsNow()
      .map((n) => `${this.w(n.capability).toLowerCase()}, ${unitCount(n.quantity, n.unit)}`)
      .join('; ');
  }
  /** The needs a team is weighed by: as they stand on the form while the report is being checked, as they were saved after it. */
  private needsNow(): CommandNeed[] {
    return this.sendsHere() ? this.triage().requirements : (this.bundle()?.incident.triage?.requirements ?? []);
  }
  /**
   * QA flow 05 (10 Dec 2026): a team that is out on an incident says so on the dispatch list, by the incident's number,
   * instead of a readiness reason (readiness can't be checked again while it is out). Older replies without
   * `allocated_to` only show that some of it is reserved, so it says "On another incident" without the number.
   */
  busyElsewhere(r: CommandResourceBundle): string | null {
    const here = this.bundle()?.incident.id;
    if (r.allocated_to) {
      if (!r.allocated_to.length || r.available_quantity > 0) return null;
      const others = r.allocated_to.filter((a) => a.incident_id !== here);
      if (!others.length) return 'Already sent to this incident';
      const refs = others.map((a) => a.reference).filter((x): x is string => !!x);
      return refs.length === others.length ? 'On another incident: ' + refs.join(', ') : 'On another incident';
    }
    if (r.resource.reserved_quantity < 1 || r.available_quantity > 0) return null;
    const sentHere = this.assignments().some(
      (a) => a.incident_id === here && a.state === 'active' && a.resources.some((s) => s.resource_id === r.resource.id),
    );
    return sentHere ? 'Already sent to this incident' : 'On another incident';
  }
  /**
   * Look check P2 (25 Dec 2026): on the Teams list a team that was out read "Ready to send" in green. Where it is, by the
   * incident's number; '' while it can be sent. A team can also be held back by one of its people who is out with another.
   */
  outOn(r: CommandResourceBundle): string {
    if (!this.busyElsewhere(r)) return '';
    const at = r.allocated_to ?? [],
      refs = at.map((a) => a.reference).filter(Boolean);
    return (at.length && !at.some((a) => a.unit_reserved) ? 'Its people are out on ' : 'Out on ') + (refs.join(', ') || 'an incident');
  }
  /** What the last check said. "Available" under "Needs a check" read as the opposite, once that check had run out. */
  checkedAs(r: CommandResourceBundle): string {
    const state = r.resource.readiness?.state;
    if (!state) return 'Not checked';
    return state === 'available' && !r.readiness_current ? 'Last check no longer counts' : this.w(state);
  }
  /** What is left to do for a team. One that comes back from an incident needs a new check; the server asks for it. */
  teamToDo(r: CommandResourceBundle): string {
    if (this.outOn(r)) return r.resource.reserved_quantity ? 'Check it when it is back' : 'Wait until its people are back';
    return r.reason ? this.readinessWord(r) : 'Nothing';
  }
  /** QA flow 05: a capability refusal names what is still missing, by capability, quantity and unit. */
  private shortfallText(e: ApiError): string | null {
    const d = (e.details ?? {}) as {
      capability?: unknown;
      unit?: unknown;
      shortfalls?: { capability: string; unit: string; needed: number; selected: number }[];
    };
    let short: { capability: string; unit: string; needed?: number; selected?: number }[] = [];
    if (Array.isArray(d.shortfalls) && d.shortfalls.length) short = d.shortfalls;
    else if (typeof d.capability === 'string' && typeof d.unit === 'string') {
      const need = this.bundle()?.incident.triage?.requirements.find((n) => n.capability === d.capability && n.unit === d.unit);
      short = [{ capability: d.capability, unit: d.unit, needed: need?.quantity }];
    }
    if (!short.length) return null;
    const parts = short.map((s) => this.shortfallPart(s.capability, s.unit, s.needed, s.selected));
    return (
      "The teams you chose don't cover what this incident needs. Not covered: " +
      parts.join('; ') +
      '. ' +
      (this.unitMismatch(short) || 'Add a team, or change the needs.')
    );
  }
  /** "rescue (needs 1 unit, chosen 0)": one need that falls short, in words. */
  shortfallPart(capability: string, unit: string, needed?: number, selected?: number) {
    return (
      this.w(capability).toLowerCase() +
      ' (' +
      (needed === undefined
        ? unitWord(2, unit)
        : 'needs ' + unitCount(needed, unit) + (selected === undefined ? '' : ', chosen ' + selected)) +
      ')'
    );
  }
  /**
   * E2E (10 Dec 2026, flow 05): a need entered in units while the chosen teams count that capability in persons is
   * never covered (the server counts the same capability in the same unit only). Says so, instead of only "chosen 0".
   */
  unitMismatch(short: { capability: string; unit: string }[]): string {
    for (const s of short) {
      const other = this.selectedResources()
        .map((x) => this.resources().find((r) => r.resource.id === x.resource_id)?.resource)
        .flatMap((r) => r?.capabilities ?? [])
        .find((c) => c.capability === s.capability && c.unit !== s.unit);
      if (other)
        return (
          `This need counts ${this.w(s.capability).toLowerCase()} in ${unitWord(2, s.unit)}, but the teams you chose give it in ` +
          `${unitWord(2, other.unit)}; only the same unit counts. Change the need's unit on Validate, or choose a resource that gives it in ${unitWord(2, s.unit)}.`
        );
    }
    return '';
  }
  dispatchLabel(): string {
    const n = this.selectedResources().length;
    // Flow 2 review (16 Dec 2026): plain words for what the button does.
    return n > 1 ? `Send ${n} teams` : 'Send the team';
  }
  initials(name: string): string {
    return (name || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('');
  }
  /**
   * Redesign 2 (designer, 8 Dec 2026, boards RD2-05 to RD2-13b): an incident's screens show one stage at a time under a
   * plain header. Timeline swaps the stage for the evidence and history; Correct details swaps the report for its form;
   * Response has three panels (post, hand over, inbox). Nothing is taken away: each is one press from the stage.
   */
  readonly timeline = signal(false);
  readonly correcting = signal(false);
  readonly showReport = signal(false);
  /** FI-16 (24 Dec 2026): the closure's "Open the handover" lands on the Hand over panel (?panel=handover). */
  readonly respTab = signal<'post' | 'handover' | 'inbox'>(
    (['handover', 'inbox'] as const).find((p) => p === this.route.snapshot.queryParamMap?.get('panel')) ?? 'post',
  );
  readonly respTabs = [
    ['post', 'Post an update', 'rotate'],
    ['handover', 'Hand over', 'send'],
    ['inbox', 'Receiving inbox', 'mail'],
  ] as const;
  /** Stages in order, without Chat (it sits at the right of the row, with Timeline). */
  stageTabs(id: string): BoardTab[] {
    return this.caseTabs(id).filter((t) => t.value !== 'chat');
  }
  chatTab(id: string): BoardTab | undefined {
    return this.caseTabs(id).find((t) => t.value === 'chat');
  }
  toggleTimeline() {
    this.timeline.update((v) => !v);
    if (this.timeline()) void this.loadHistory();
  }
  /**
   * CMD-5 (25 Dec 2026): what someone with new facts can do now. While a team is out, the only advice was to cancel its
   * dispatch, for a place that a call and an Update pass on. Nothing is offered while a closure waits for approval.
   */
  correctWay(): 'correct' | 'post' | 'reopen' | '' {
    if (this.casePhase('received', 'validated')) return 'correct';
    if (this.casePhase('dispatched', 'responding')) return 'post';
    return this.closedCase() && this.permission('Close') ? 'reopen' : '';
  }
  /** Opened from "Post an update" (?action=update): Update is chosen, not the usual next one, which tells the resident more. */
  private readonly askedUpdate = this.route.snapshot.queryParamMap?.get('action') === 'update';
  startCorrecting() {
    this.correcting.set(true);
    this.host.nativeElement.querySelector('main')?.scrollTo?.({ top: 0 });
  }
  /** One line under "Is this a real request?": for how many and how urgent. Inc-A (owner, 10 Dec 2026): the type and place
   *  are already in the header and the side panel, so they are not said again. */
  reportGist(): string {
    const i = this.bundle()?.incident;
    if (!i) return '';
    const a = i.assessment;
    const who = a.people === null || a.people === undefined ? 'People not given' : `${a.people} ${a.people === 1 ? 'person' : 'people'}`;
    return `${who} · resident says ${urgencyWord(i.intake.reported_urgency)}`;
  }
  /** The Command overview's line under its title: live, when it was read, and how many barangays have incidents. */
  overviewLine(o: CommandOverview): string {
    const parts = ['Live'];
    if (o.checked_at) parts[0] += ' · checked ' + this.time(o.checked_at);
    const n = o.affected_barangays;
    if (o.command_counts_complete === true && typeof n === 'number' && Number.isSafeInteger(n))
      parts.push(`${n} ${n === 1 ? 'barangay' : 'barangays'} with active incidents`);
    return parts.join(' · ');
  }
  /** "So far" on the Response screen: the latest saved steps, oldest first, then the next one. */
  readonly soFar = computed(() =>
    [...this.history()]
      .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))
      .slice(-5)
      .map((h) => ({ id: h.id, label: this.historyWord(h.action), when: dayTime(h.occurred_at) })),
  );
  /** Flow 2 review (16 Dec 2026): the update a team usually posts next: En route, then Arrived, then any update. */
  nextResponseAction(): ResponseDraft['action'] {
    const done = new Set(this.history().map((h) => h.action));
    // 28 Dec 2026: a team that is there already isn't on its way any more, also when En route was never posted.
    if (['arrived', 'assistance_started', 'evacuees_transported'].some((k) => done.has('response:' + k))) return 'update';
    return done.has('response:en_route') ? 'arrived' : 'en_route';
  }
  /** The usual next update is chosen for the person while the form is untouched. */
  private suggestResponse() {
    const r = this.response(),
      phase = this.bundle()?.incident.phase;
    // I2: an update already being written keeps the choice made in it.
    if (this.formTouched || this.typed.dirty()) return;
    if (r.notes || r.public_message || r.evidence_ids.length || r.people !== null || r.occurred_at) return;
    if (phase !== 'dispatched' && phase !== 'responding') return;
    this.response.update((d) => ({ ...d, action: this.askedUpdate ? 'update' : this.nextResponseAction() }));
  }
  /** The example in "Message the resident sees", for the update chosen. */
  messageExample(): string {
    const a = this.response().action;
    return a === 'en_route'
      ? 'For example: Rescuers are on the way.'
      : a === 'arrived'
        ? 'For example: Responders have arrived.'
        : 'For example: A team is on the way.';
  }
  /** CMD-6 (25 Dec 2026): the button names what it posts, as the usual next update is chosen beforehand. */
  postLabel(): string {
    const a = this.response().action;
    return a === 'update' ? 'Post update' : 'Post: ' + this.historyWord('response:' + a);
  }
  /**
   * CMD-6: what En route and Arrived tell the resident by themselves, in the server's words. It is sent for a report made in
   * the app, the first time since the team was sent, and can't be taken back. '' when this update sends nothing.
   */
  residentHears(): string {
    const i = this.bundle()?.incident,
      a = this.response().action;
    if (!i?.owner_user_id || (a !== 'en_route' && a !== 'arrived') || sinceDispatch(i).includes(a)) return '';
    return a === 'arrived' ? 'Responders have arrived at the reported location.' : 'Responders are on the way.';
  }
  /** A saved step in the words the stage row uses ("response:en_route" reads "En route"). */
  /**
   * Timeline A (owner's pick, 16 Dec 2026): the incident's history as one list, newest first, each event on one line in
   * plain words, with the photos and files on the event that added them. Replaces the raw copy of every field under each
   * entry and the separate assignment records; a team's release comes from its assignment.
   */
  readonly timelineEvents = computed(() => {
    const b = this.bundle();
    if (!b) return [] as TimelineEvent[];
    const files = new Map(b.evidence.map((e) => [e.id, e]));
    const used = new Set<string>();
    const take = (ids: readonly string[] | undefined) =>
      (ids ?? []).filter((id) => files.has(id) && !used.has(id) && !!used.add(id)).map((id) => files.get(id)!);
    const teams = (a: CommandAssignment) =>
      a.resources
        .map((r) => r.snapshot?.name)
        .filter(Boolean)
        .join(', ');
    const near = (at: string) => this.assignments().find((a) => Math.abs(Date.parse(a.created_at) - Date.parse(at)) < 5 * 60 * 1000);
    const events: TimelineEvent[] = [...this.history()]
      .sort((x, y) => x.occurred_at.localeCompare(y.occurred_at))
      .map((h) => {
        const i = h.snapshot,
          t = i?.triage;
        let title = this.historyWord(h.action),
          detail = '',
          ev: CommandEvidence[] = [];
        switch (h.action) {
          case 'create':
            title = 'Report received';
            detail =
              i?.intake_source === 'citizen'
                ? 'From the resident’s app'
                : 'Recorded by staff · ' + this.intakeSourceLabel(i?.intake_source).replace(/^Staff · /, '');
            ev = take(i?.intake?.evidence_ids);
            break;
          case 'edit':
            title = 'Report corrected';
            ev = take(i?.assessment?.evidence_ids);
            break;
          case 'verify':
            title =
              t?.decision === 'needs_information'
                ? 'Report checked: needs more information'
                : t?.decision === 'duplicate'
                  ? 'Report checked: a duplicate'
                  : t?.decision === 'not_actionable'
                    ? 'Report checked: not actionable'
                    : 'Report checked';
            detail = t?.severity && t.severity !== 'unknown' ? 'Rated ' + this.w(t.severity) : '';
            break;
          case 'dispatch': {
            const a = near(h.occurred_at);
            title = 'Team sent';
            // N1 (25 Dec 2026): the reason for sending a team outside its usual barangays was kept and shown nowhere.
            detail = [a ? teams(a) : '', h.source?.startsWith('Sent outside') ? h.source : ''].filter(Boolean).join(' · ');
            break;
          }
          case 'cancel':
            title = 'Team called back';
            break;
          case 'closure':
            title = 'Closure proposed';
            detail = i?.closure ? outcomeWord(i.closure.outcome) : '';
            ev = take(i?.closure?.evidence_ids);
            break;
          case 'review':
            // A sent-back closure keeps the review; a reopened incident starts over without one.
            title = i?.phase === 'closed' ? 'Closure approved' : i?.phase === 'received' && !i?.triage ? 'Reopened' : 'Closure sent back';
            detail = i?.phase === 'closed' ? '' : h.source;
            break;
          case 'disaster':
            title = 'Disaster link changed';
            detail = this.disasterName(i?.event_id ?? null);
            break;
          default:
            if (h.action.startsWith('response:')) {
              title = 'Team update: ' + this.historyWord(h.action);
              const r = i?.last_response;
              detail = [r?.people != null ? r.people + (r.people === 1 ? ' person' : ' people') : '', r?.notes ?? '']
                .filter(Boolean)
                .join(' · ');
              ev = take(i?.response_evidence_ids);
            }
        }
        return { id: h.id, at: h.occurred_at, title, detail, files: ev };
      });
    for (const a of this.assignments())
      if (a.state === 'released' && a.released_at)
        events.push({
          id: 'released-' + a.id,
          at: a.released_at,
          title: 'Team released',
          detail: [teams(a), a.release_reason ?? ''].filter(Boolean).join(' · '),
          files: [],
        });
    // A file no event names (an older record) stays with the report itself.
    const rest = b.evidence.filter((e) => !used.has(e.id));
    const first = events.find((e) => e.title === 'Report received');
    if (rest.length)
      first
        ? first.files.push(...rest)
        : events.push({ id: 'files', at: b.incident.created_at, title: 'Photos and files', detail: '', files: rest });
    return events.sort((x, y) => y.at.localeCompare(x.at));
  });
  historyWord(action: string): string {
    const words: Record<string, string> = {
      create: 'Received',
      edit: 'Report corrected',
      verify: 'Validated',
      dispatch: 'Dispatched',
      cancel: 'Dispatch cancelled',
      closure: 'Closure proposed',
      review: 'Closure reviewed',
      disaster: 'Disaster link changed',
      handoff_requested: 'Hand over requested',
      handoff_acknowledged: 'Hand over confirmed',
      'admission.confirm': 'Center admission confirmed',
    };
    if (action.startsWith('response:')) {
      const key = action.slice('response:'.length);
      return this.responseActions.find((a) => a[0] === key)?.[1] ?? this.w(key);
    }
    return words[action] ?? this.w(action);
  }
  /** − and + beside a number field: never below the minimum (or the maximum when there is one). */
  step(value: number | null | undefined, delta: number, min: number, max = Infinity): number {
    const v = typeof value === 'number' && Number.isFinite(value) ? value : min - (delta > 0 ? 1 : 0);
    return Math.min(max, Math.max(min, v + delta));
  }
  /** "checked today", "checked yesterday" or the date, for a team's readiness pill. */
  checkedWhen(at: string | null | undefined): string {
    if (!at) return 'checked';
    const d = dayLabel(at);
    return 'checked ' + (d === 'Today' || d === 'Yesterday' ? d.toLowerCase() : d);
  }
  stepPeople(delta: number) {
    const now = this.response().people;
    if (delta < 0 && (now === null || now === undefined || now <= 0)) return this.setResponse('people', null);
    this.setResponse('people', now === null || now === undefined ? 1 : this.step(now, delta, 0));
  }
  /** The Command overview's "Receiving inbox" button brings the inbox into view. */
  showInbox() {
    this.host.nativeElement.querySelector('#inbox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  readonly at = phaseAt;
  readonly sevTone = severityTone;
  /** DR-17 (24 Dec 2026): people and households on each queue row, from the report as assessed. */
  peopleOf(c: CommandCase) {
    return queuePeople(c.assessment);
  }
  /** DR-17: how long a report has waited for staff; read again with each live check, so it moves without a reload. */
  waitingOf(c: CommandCase) {
    return queueWaiting(c, this.rowClock());
  }
  private rowClock() {
    const checked = this.liveCheckedAt();
    // By the server's clock: on a computer two days fast, a report of this morning "waited 2 days" (26 Dec 2026).
    return this.serverClock.near(Math.max(Date.now(), checked ? Date.parse(checked) : 0));
  }
  /**
   * CMD-4 (25 Dec 2026): what a team that asks for more help needs, and how long ago it asked, until its next update. The
   * note is cut at `most` letters (2,000 fit in it).
   */
  helpOf(c: CommandCase, most = 200): { ago: string; note: string } | null {
    const h = helpCall(c);
    if (!h) return null;
    return {
      ago: howLong(Math.max(0, Math.floor((this.rowClock() - Date.parse(h.at)) / 60_000))) + ' ago',
      note: h.note.length > most ? h.note.slice(0, most).trimEnd() + '…' : h.note,
    };
  }
  bar(phase: string) {
    return phaseBar(phaseAt(phase));
  }
  phaseTone(phase: string) {
    return statusTone({ kind: 'command', phase, legacy_status: null });
  }
  /** The queue's selected row (the first until one is picked); a row that left the list falls back to the first. */
  readonly pickedId = signal('');
  readonly picked = computed(() => this.filteredCases().find((c) => c.id === this.pickedId()) ?? this.filteredCases()[0] ?? null);
  /** The shared incident panel for the picked incident (Incident reports builds the same one). */
  readonly panel = computed<IncidentPanelView | null>(() => {
    const c = this.picked();
    if (!c) return null;
    const a = c.assessment,
      n = a.evidence_ids?.length ?? 0,
      sev = incidentSeverity(c.triage?.severity, a.reported_urgency),
      next = this.nextStep(c),
      state = this.stateOf(c);
    return {
      ref: c.ref,
      status: { label: state.label, tone: state.tone },
      tags: [...(sev ? [sev] : []), ...(this.arrivalIds().has(c.id) ? [{ label: 'New since you looked', tone: 'gold' }] : [])],
      title: a.title || 'Untitled',
      line: ['Brgy. ' + c.barangay, fmtDate(c.created_at), waited(c.created_at, this.serverClock.near()) + ' ago'].join(' · '),
      phase: c.phase,
      decision: c.triage?.decision ?? null,
      app: this.residentSees(c)?.status ?? null,
      said: a.description?.trim() || null,
      facts: [
        { label: 'Reporter', value: c.reporter || 'Not recorded' },
        { label: 'Type', value: this.typeLabel(a.type) },
        { label: 'Source', value: this.intakeSourceLabel(c.intake_source) },
        n
          ? {
              label: 'Evidence',
              value: n + (n === 1 ? ' file' : ' files') + ' · View',
              link: this.link('incident', c.id),
              query: { files: 1 },
            }
          : { label: 'Evidence', value: 'None' },
      ],
      location: a.location?.description
        ? { text: a.location.description, unverified: a.location.mode === 'manual' || a.location.mode === 'device_approximate' }
        : null,
      primary: next ? { label: this.nextLabel(next, c.triage?.decision), link: this.link(next, c.id) } : null,
      open: { label: 'Open report', link: this.link('incident', c.id), sr: c.ref },
    };
  });
  readonly pickedResourceId = signal('');
  readonly pickedResource = computed(
    () => this.resources().find((r) => r.resource.id === this.pickedResourceId()) ?? this.resources()[0] ?? null,
  );
  /** The queue panel's next step: the case's own screen for its phase, when the person holds that step's action. */
  nextStep(c: CommandCase): string | null {
    const p = c.phase;
    if (p === 'received' && ['duplicate', 'not_actionable'].includes(c.triage?.decision ?? '') && this.permission('Respond'))
      return 'closure';
    if (p === 'received' && this.permission('Verify')) return 'validate';
    if (p === 'validated' && this.permission('Dispatch')) return 'dispatch';
    if ((p === 'dispatched' || p === 'responding') && this.permission('Respond')) return 'response';
    if (p === 'closure_review' && this.permission('Close')) return 'closure-review';
    return null;
  }
  /** A phase chip's count from the overview's totals; none while an event narrows the list or before the totals arrive. */
  phaseCount(p: string): number | null {
    const o = this.overview();
    if (!o?.phases || this.eventId()) return null;
    return p ? (o.phases[p] ?? 0) : Object.values(o.phases).reduce((a, n) => a + (n || 0), 0);
  }
  setPhase(p: CommandPhase | '') {
    this.phase.set(p);
    this.caseCursor.set(null);
    void this.loadCases();
  }
  /** The queue's phase chips and banner use the overview's totals; a failed read only leaves the counts out. */
  private async phaseTotals() {
    const epoch = this.epoch;
    try {
      const o = await this.api.overview(this.controller?.signal);
      if (epoch === this.epoch && o && typeof o === 'object' && o.phases && typeof o.phases === 'object') this.overview.set(o);
    } catch {
      /* the queue itself is unaffected */
    }
  }
  readonly admissionReview = signal<AdmissionReviewState | null>(null);
  readonly admissionAttested = signal(false);
  /**
   * QA flow 05 (10 Dec 2026): every unconfirmed action this browser holds, newest first, one per record. An action only
   * locks its own record (`pendingHere`), so one lost closure review no longer stops every other incident.
   */
  readonly pendingAll = signal<CommandPendingReference[]>([]);
  /** Where each reference is stored, by its client_uuid (older pages kept a single one under the bare key). */
  private pendingKeys = new Map<string, string>();
  /** The record a reference locks: its target, or '' for a new report or new resource, which have none yet. */
  private pendingScope(p: Pick<CommandPendingReference, 'target'>) {
    return p.target ?? '';
  }
  /** The record this page is on: the open incident or resource, or '' on intake and new-resource screens. */
  private readonly hereScope = computed(() => this.bundle()?.incident.id ?? this.resource()?.id ?? this.id() ?? '');
  /** The unconfirmed action on this page's record, which locks its forms; null when this record is free. */
  readonly pendingHere = computed(() => this.pendingAll().find((p) => this.pendingScope(p) === this.hereScope()) ?? null);
  /** The one the recovery card shows: this record's first, otherwise the newest one elsewhere. */
  readonly pending = computed(() => this.pendingHere() ?? this.pendingAll()[0] ?? null);
  readonly pendingStorageError = signal(false);
  readonly retryAvailable = signal(false);
  private config = inject(API_CONFIG);
  private retryTask: (() => Promise<void>) | null = null;
  /** The client_uuid the in-memory retry would resend, so Try again never resends a different record's action. */
  private readonly retryFor = signal<string | null>(null);
  /** What the page does once the action it sent is saved, kept while the answer is missing: a check that finds it goes on the same way. */
  private sent: { uuid: string; apply: (r: unknown) => void | Promise<void> } | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private pendingKey() {
    return commandPendingKey(
      this.config.baseUrl ?? 'local',
      this.access.signedIn?.()?.id || this.access.current().id,
      this.access.current().id,
    );
  }
  private readPending() {
    const base = this.pendingKey(),
      keys = new Map<string, string>();
    try {
      const all: CommandPendingReference[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key === null || (key !== base && !key.startsWith(base + '|'))) continue;
        const p = readCommandPending(key);
        if (!p) continue;
        all.push(p);
        keys.set(p.client_uuid, key);
      }
      this.pendingKeys = keys;
      this.pendingAll.set(all.sort((a, b) => b.started_at.localeCompare(a.started_at)));
      this.pendingStorageError.set(false);
    } catch {
      this.pendingKeys = new Map();
      this.pendingAll.set([]);
      this.pendingStorageError.set(true);
    }
  }
  private dropPending(client_uuid: string) {
    const key = this.pendingKeys.get(client_uuid);
    if (!key || readCommandPending(key)?.client_uuid !== client_uuid) throw new Error('Pending reference changed');
    localStorage.removeItem(key);
    this.readPending();
    this.notSavedYet.set(false);
    if (this.retryFor() === null || this.retryFor() === client_uuid) {
      this.retryTask = null;
      this.retryFor.set(null);
      this.retryAvailable.set(false);
      this.sent = null;
    }
  }
  /** Takes an answered reference off its card; one that another tab has settled already is fine. False when the browser stores nothing. */
  private settlePending(client_uuid: string): boolean {
    this.readPending();
    this.notSavedYet.set(false);
    try {
      if (this.pendingAll().some((p) => p.client_uuid === client_uuid)) this.dropPending(client_uuid);
    } catch {
      this.pendingStorageError.set(true);
    }
    return !this.pendingStorageError();
  }
  /** One frozen command; retries deliberately use the exact submitted body and key. */
  private async command<T>(
    action: string,
    target: string | null,
    client_uuid: string,
    task: () => Promise<T>,
    apply: (result: T) => void | Promise<void>,
    conflict?: (e: unknown) => void,
  ) {
    this.readPending();
    if (this.pendingAll().some((p) => this.pendingScope(p) === (target ?? '')) || this.pendingStorageError()) {
      this.error.set('Your last action is still unconfirmed, so nothing new was sent. Check it at the top of this page first.');
      return;
    }
    // UI review FE-02: the incident number goes with the reference, so the card can name the action in words.
    const ref = target
      ? this.bundle()?.incident.id === target
        ? this.bundle()?.incident.ref
        : this.cases().find((c) => c.id === target)?.ref
      : undefined;
    const reference: CommandPendingReference = {
        action,
        target,
        client_uuid,
        started_at: new Date().toISOString(),
        ...(ref ? { ref } : {}),
      },
      base = this.pendingKey(),
      storageKey = base + '|' + encodeURIComponent(target ?? ''),
      epoch = this.epoch;
    try {
      localStorage.setItem(storageKey, JSON.stringify(reference));
      if (readCommandPending(storageKey)?.client_uuid !== client_uuid) throw new Error('Reference not retained');
    } catch {
      this.pendingStorageError.set(true);
      this.error.set(
        'This browser doesn’t let the portal store anything, so nothing was sent. What you typed is still here. Allow this site to store data, then try again.',
      );
      return;
    }
    this.readPending();
    this.notSavedYet.set(false);
    let uncertain = false;
    const run = async () => {
      if (epoch !== this.epoch || base !== this.pendingKey() || this.writing() || this.busy()) return;
      try {
        if (readCommandPending(storageKey)?.client_uuid !== client_uuid) throw new Error('Pending reference changed');
      } catch {
        this.pendingStorageError.set(true);
        this.retryTask = null;
        this.retryAvailable.set(false);
        return;
      }
      this.writing.set(true);
      this.retryAvailable.set(false);
      this.error.set('');
      // A new action replaces the last one's note, here and on the incident's other screens.
      this.saved.set(null);
      this.savedNotes.clear();
      let result: T;
      try {
        result = await task();
        const value = result as unknown as {
          incident?: { id?: string; version?: number };
          id?: string;
          version?: number;
          incident_version?: number;
        };
        const valid =
          action === 'acknowledge'
            ? Number.isInteger(value?.incident_version)
            : ['resource-create', 'resource-edit', 'readiness'].includes(action)
              ? typeof value?.id === 'string' && Number.isInteger(value.version)
              : typeof value?.incident?.id === 'string' && Number.isInteger(value.incident.version);
        if (!valid) throw new Error('Command result unavailable');
      } catch (e) {
        if (epoch !== this.epoch) return;
        // Only a first, definite refusal releases this reference: any 4xx reply that carries an error code (UI review
        // FE-02: 403 included, e.g. a closure that needs a different reviewer). A network failure, a timeout or a 5xx keeps it.
        // After an unknown outcome, a later error cannot establish non-commit.
        const rejected = definiteRefusal(e);
        if (!uncertain && rejected) {
          try {
            this.dropPending(client_uuid);
          } catch {
            this.pendingStorageError.set(true);
          }
          this.handle(e);
          if (isStaleWrite(e)) conflict?.(e);
        } else {
          uncertain = true;
          this.retryTask = run;
          this.retryFor.set(client_uuid);
          this.retryAvailable.set(true);
          this.handle(e);
        }
        this.reveal();
        if (epoch === this.epoch) this.writing.set(false);
        return;
      }
      if (epoch !== this.epoch) return;
      try {
        this.dropPending(client_uuid);
      } catch {
        this.pendingStorageError.set(true);
        this.retryTask = null;
        this.retryAvailable.set(false);
        this.error.set('It was saved, but this browser could not clear its note of it. Reload the page before you do anything else here.');
      }
      try {
        await apply(result);
      } catch (e) {
        this.handle(e);
      } finally {
        if (epoch === this.epoch) this.writing.set(false);
      }
    };
    this.retryTask = run;
    this.retryFor.set(client_uuid);
    this.sent = { uuid: client_uuid, apply: (r) => apply(r as T) };
    // QA (10 Dec 2026): the "could not confirm" card waits until the first send has an answer; while it is on its way
    // the page says Saving…, and a slow save is not shown as a lost one.
    this.firstSend.set(true);
    try {
      await run();
    } finally {
      this.firstSend.set(false);
    }
  }
  /** True while an action's first send waits for its answer. */
  readonly firstSend = signal(false);
  /** UI review FE-02: the pending card says the action in words, never the raw kind. */
  readonly pendingWords = commandActionWords;
  readonly checking = signal(false);
  /**
   * UI review FE-02 / backend BE-01: asks the server whether the unconfirmed action was saved, by its reference. Saved:
   * the reference is cleared and the page reloads, or a new report opens (`openSaved`). Not saved yet: it stays, with Try
   * again (same reference) and Discard. A failed check keeps it.
   */
  async checkPending() {
    const p = this.pending();
    if (!p || this.checking() || this.writing() || this.busy()) return;
    const epoch = this.epoch;
    this.checking.set(true);
    this.error.set('');
    let reply: Awaited<ReturnType<CommandApi['commandResult']>>;
    try {
      reply = await this.api.commandResult(p.client_uuid);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.checking.set(false);
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
      else this.error.set("Couldn't check whether it was saved. " + describeError(e));
      this.reveal();
      return;
    }
    if (epoch !== this.epoch) return;
    if (reply?.found === true && p.target === null && reply.result_id) {
      await this.openSaved(p, reply.result_id);
      return;
    }
    this.checking.set(false);
    if (reply?.found !== true && reply?.found !== false) {
      this.error.set("Couldn't check whether it was saved. Try again in a moment.");
      this.reveal();
      return;
    }
    // BE-01: "not found" can also mean the server is still working on it, so the reference stays until the person
    // either sends the same action again (same client_uuid, which the server runs at most once) or discards it.
    if (!reply.found) {
      this.notSavedYet.set(true);
      return;
    }
    const here = this.pendingHere()?.client_uuid === p.client_uuid;
    if (!this.settlePending(p.client_uuid)) return;
    this.toasts.success('Your ' + commandActionWords(p) + ' was saved.');
    // Reading the page again would empty its form: not when the action was another record's and something is typed here.
    if (here || !this.typed.dirty()) await this.load();
    this.planAnswered('The connection was lost on the way.');
  }
  /**
   * R2 (25 Dec 2026): the new report (or team) whose answer got lost was saved, so the page goes on as if the answer had
   * come: that report opens, or it is named with a way to it where the person is busy with something else. It said only
   * "was saved", and the same SOS was added a second time. Until it can be read the card stays and nothing new is sent.
   */
  private async openSaved(p: CommandPendingReference, id: string) {
    const epoch = this.epoch;
    let found: FoundSaved;
    try {
      found = await this.savedRecord(p, id);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.checking.set(false);
      if (e instanceof ApiError && e.status === 401) this.handle(e);
      else
        this.error.set('Your ' + commandActionWords(p) + ' was saved, so don’t add it again. It can’t be opened yet. ' + describeError(e));
      this.reveal();
      return;
    }
    if (epoch !== this.epoch) return;
    this.checking.set(false);
    const sent = this.sent?.uuid === p.client_uuid ? this.sent : null;
    if (!this.settlePending(p.client_uuid)) return;
    if (!found.record) {
      if (sent) this.newIntake();
      this.tellSaved(p, found.name, null);
    } else if (sent) {
      try {
        await sent.apply(found.record);
      } catch (e) {
        this.handle(e);
      }
      await this.validateSaved();
    } else if (this.intakeBlank() && 'incident' in found.record) this.reportSaved(found.record);
    else {
      this.tellSaved(p, found.name, id);
      if (!this.typed.dirty()) await this.load();
    }
  }
  /** The add-a-report form with nothing written on it, as after a reload. One with another report typed on it (a second tab) stays. */
  private intakeBlank(): boolean {
    const f = this.fields();
    return this.view === 'intake' && !this.bundle() && !f.title?.trim() && !f.description?.trim() && !this.reporter().trim();
  }
  /** What a new report's or team's reference turned out to be. Throws while it can't be read. */
  private async savedRecord(p: CommandPendingReference, id: string): Promise<FoundSaved> {
    try {
      if (p.action === 'resource-create') {
        const { resource } = await this.api.getResource(id, this.controller?.signal);
        return { name: resource.name, record: resource };
      }
      const b = await this.api.get(id, this.controller?.signal);
      return { name: 'Report ' + b.incident.ref, record: b };
    } catch (e) {
      if (e instanceof ApiError && [403, 404].includes(e.status)) return { name: '', record: null };
      throw e;
    }
  }
  /** Says a new report or team was saved, by its number or name, with a way to it; the page keeps the words after the toast. */
  private tellSaved(p: CommandPendingReference, name: string, id: string | null) {
    const text =
        (name || 'Your ' + commandActionWords(p)) +
        ', sent ' +
        this.time(p.started_at) +
        ', was saved.' +
        (id ? '' : ' It can’t be opened with your access.'),
      view = p.action === 'resource-create' ? 'resource-edit' : 'incident';
    this.toasts.success(
      text,
      id ? { label: 'Open it', run: () => void this.router.navigate(this.link(view, id)).catch(() => {}) } : undefined,
    );
    this.notice.set(text);
  }
  /** The server had no record of the action when asked (UI review FE-02 / BE-01). */
  readonly notSavedYet = signal(false);
  /** Clears an unconfirmed action the server said it has not saved, so other actions open again. */
  discardPending() {
    const p = this.pending();
    if (!p || this.writing() || this.checking() || !this.settlePending(p.client_uuid)) return;
    // The report's own boxes open again, with what was written meanwhile under what they said.
    if (p.action === 'create' && this.meanwhile().trim()) {
      this.fields.update((f) => ({ ...f, description: this.withMeanwhile(f.description) }));
      this.meanwhile.set('');
    }
    this.toasts.info('Your ' + commandActionWords(p) + ' was discarded. You can do it again.');
    this.planAnswered();
  }
  /** Try again resends only the action still in memory, and only from its own card. */
  canRetry(p: CommandPendingReference) {
    return this.retryAvailable() && this.retryFor() === p.client_uuid;
  }
  /** What the card's action holds back, named by its record (QA flow 05: other records stay open). */
  pendingHold(p: CommandPendingReference) {
    if (p.ref) return 'Actions on ' + p.ref + ' wait until you check; other incidents stay open.';
    if (p.target === null) return 'You can’t add another ' + (p.action === 'resource-create' ? 'one' : 'report') + ' until you check.';
    return 'Actions on that record wait until you check; other records stay open.';
  }
  /**
   * RG4h (25 Dec 2026): the caller is still on the line while a new report waits for its answer. Its boxes stay locked, so
   * nothing typed there ends up in a second report; what else they say is written here, and opens with the report once it
   * is saved (or goes back on the form when it was not).
   */
  readonly meanwhile = signal('');
  writesOn(p: CommandPendingReference) {
    return p.action === 'create' && this.view === 'intake' && (this.sent?.uuid === p.client_uuid || this.intakeBlank());
  }
  private withMeanwhile(description: string) {
    return [(description ?? '').trim(), this.meanwhile().trim()].filter(Boolean).join('\n');
  }
  private readonly typedKeep = inject(TypedKeep);
  private sweeping = false;
  /**
   * QA flow 05 (10 Dec 2026): on page load, asks the server about actions an earlier visit left unconfirmed for more than
   * 15 minutes. Saved ones are cleared. One the server still has no record of that long after was not saved and will not
   * be, so it is cleared too and can be done again. A failed or unclear check keeps it on its card.
   */
  private async sweepPending() {
    if (this.sweeping) return;
    this.readPending();
    const epoch = this.epoch,
      old = this.pendingAll().filter((p) => Date.now() - Date.parse(p.started_at) > PENDING_STALE_MS);
    if (!old.length) return;
    this.sweeping = true;
    try {
      for (const p of old) {
        let found: boolean,
          made = null as ({ id: string } & FoundSaved) | null;
        try {
          const reply = await this.api.commandResult(p.client_uuid);
          if (reply?.found !== true && reply?.found !== false) continue;
          found = reply.found;
          // R2: a new report or team is told by its number, with a way to it; not read yet, it stays on its card.
          if (reply.found && p.target === null && reply.result_id)
            made = { id: reply.result_id, ...(await this.savedRecord(p, reply.result_id)) };
        } catch {
          continue;
        }
        if (epoch !== this.epoch) return;
        if (this.retryFor() === p.client_uuid) continue;
        try {
          this.readPending();
          this.dropPending(p.client_uuid);
        } catch {
          continue;
        }
        if (made) this.tellSaved(p, made.name, made.record ? made.id : null);
        else if (found) this.toasts.success('Your ' + commandActionWords(p) + ' was saved.');
        else
          this.toasts.info(
            'Your ' +
              commandActionWords(p) +
              ', sent ' +
              this.time(p.started_at) +
              ', was not saved, so it was cleared. You can do it again.',
          );
      }
    } finally {
      this.sweeping = false;
    }
  }
  async retryPending() {
    const p = this.pending();
    if (!p || !this.canRetry(p) || !this.retryTask || this.busy() || this.writing() || this.checking() || !this.canView()) return;
    this.notSavedYet.set(false);
    await this.retryTask();
    await this.validateSaved();
    await this.sendPlanned();
  }
  readonly actor = computed(() =>
    JSON.stringify([
      this.access.signedIn?.()?.id,
      this.access.current().id,
      this.access.current().scope,
      this.access.current().superAdmin,
      this.access.current().tabs,
    ]),
  );
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'command-and-response') &&
      can(this.access.current(), 'sakuna', 'Command & response', 'View'),
  );
  /**
   * QA (10 Dec 2026): an SOS or a critical incident that still waits for validation or a team comes first, so a new one
   * is not left at the end of the list. FI-5 (24 Dec 2026): a caller's "Critical" counts before anyone rates it, and
   * inside each group the one waiting longest comes first (arrival-alert.ts).
   */
  readonly filteredCases = computed(() => {
    const listed = new Set(this.cases().map((c) => c.id));
    return [...this.cases(), ...this.closedCases().filter((c) => !listed.has(c.id))]
      .filter((c) => textHas(`${c.ref} ${c.assessment.title} ${c.barangay}`, this.search()))
      .sort(queueOrder);
  });
  /**
   * CMD-2 (25 Dec 2026): after about 250 reports, most of them closed, a new SOS was past the end of what the queue read:
   * not listed, not heard. With no phase chosen the queue now holds open reports only. The closed ones are read on their
   * own, once their line is opened or a search is typed; an older server still sends them in the list itself.
   */
  private readonly closedCases = signal<CommandCase[]>([]);
  readonly closedRead = signal<'' | 'reading' | 'read' | 'many' | 'failed'>('');
  /** The latest read of the closed reports; an older one in flight is dropped. */
  private closedSeq = 0;
  /** No closed report is in the list itself. */
  readonly closedApart = computed(() => !this.phase() && !this.cases().some((c) => queueGroup(c) === 4));
  /** S2.33: the closed reports come last, under their own line, so the open work above them reads as the list. */
  readonly firstClosedId = computed(() => this.filteredCases().find((c) => queueGroup(c) === 4)?.id ?? null);
  readonly closedShown = computed(() => this.filteredCases().filter((c) => queueGroup(c) === 4).length);
  /**
   * Live run H1.6 (25 Dec 2026): the queue was over two screens, most of it finished. Every open report is always listed;
   * the closed ones are folded under their line, ten at a time. A search, or a list of closed reports only, shows them.
   */
  readonly closedFold = computed(() => (this.closedApart() || this.closedShown() < this.filteredCases().length) && !this.search().trim());
  private readonly closedMore = signal(0);
  readonly closedOpen = computed(() => Math.min(this.closedShown(), (this.closedFold() ? 0 : 10) + this.closedMore()));
  readonly queueRows = computed(() => {
    const rows = this.filteredCases();
    return rows.slice(0, rows.length - this.closedShown() + this.closedOpen());
  });
  showClosed(on: boolean) {
    this.closedMore.set(on ? this.closedMore() + 10 : 0);
  }
  /**
   * The number on the closed line; null while it isn't known (only the first part of a long list is in, a disaster is
   * chosen, or a search has not looked in them yet).
   */
  readonly closedCount = computed<number | null>(() => {
    if (this.firstPart()) return null;
    if (!this.closedApart() || this.closedRead() === 'read') return this.closedShown();
    const all = this.phaseCount('closed');
    return all && this.search().trim() ? null : all;
  });
  /** What the closed line offers: Show and Hide, how the read stands, or Incident reports when there are too many to read here. */
  readonly closedOffer = computed<'' | 'fold' | 'reading' | 'failed' | 'many'>(() => {
    const read = this.closedRead();
    if (!this.closedApart() || read === 'read') return this.closedFold() && this.closedShown() ? 'fold' : '';
    if (read === 'many' || (this.phaseCount('closed') ?? 0) > AUTO_REFRESH.maxPages * LONG_PAGE) return 'many';
    return read || (this.closedFold() ? 'fold' : '');
  });
  /** The closed line ends the list: the reports under it are folded, not read yet, or there are none. */
  readonly closedLineLast = computed(() => {
    if (this.unread()) return false;
    if (this.closedApart() && this.closedRead() !== 'read') return this.closedCount() !== 0;
    return !this.closedOpen() && (this.closedShown() > 0 || (this.closedApart() && this.closedMore() > 0));
  });
  /** The opened closed line, or a search, needs the closed reports and they are not read yet. */
  private readonly closedWanted = computed(
    () =>
      !!this.context() &&
      !this.busy() &&
      !this.firstPart() &&
      this.closedApart() &&
      !this.closedRead() &&
      this.closedOffer() !== 'many' &&
      this.closedCount() !== 0 &&
      (this.closedMore() > 0 || !!this.search().trim()),
  );
  /** Reads the closed reports. `quiet` keeps the ones on screen meanwhile. */
  async readClosed(quiet = false) {
    const epoch = this.epoch,
      seq = ++this.closedSeq,
      live = () => epoch === this.epoch && seq === this.closedSeq;
    if (!quiet) this.closedRead.set('reading');
    try {
      const w = await this.walk(undefined, live, 'closed', LONG_PAGE);
      if (!w) return;
      this.closedCases.set(w.complete ? w.rows : []);
      this.closedRead.set(w.complete ? 'read' : 'many');
    } catch (e) {
      if (!live()) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
      else if (!quiet) this.closedRead.set('failed');
    }
  }
  private forgetClosed() {
    this.closedSeq++;
    this.closedCases.set([]);
    this.closedRead.set('');
  }
  /** The queue's first page is still on its way. */
  private readonly unread = computed(() => this.busy() && !this.cases().length);
  /** The queue's own last read failed, and what the page said about it; both go with the next good read. */
  private readonly casesLost = signal(false);
  private casesSaid = '';
  /** The queue could not be read: it is not "0 open", and not "No open reports" (30 Dec 2026). */
  readonly queueFailed = computed(() => !this.busy() && this.casesLost() && !this.cases().length);
  private casesGood() {
    this.casesLost.set(false);
    if (this.casesSaid && this.error() === this.casesSaid) this.error.set('');
    this.casesSaid = '';
  }
  /** The queue's heading; no number is said while only the first part of a long list is in. */
  readonly queueNumbers = computed(() => {
    if (this.firstPart() || this.unread()) return 'Reading the list…';
    if (this.queueFailed()) return 'Could not be read';
    const closed = this.closedCount();
    return this.filteredCases().length - this.closedShown() + ' open' + (closed ? ' · ' + closed + ' closed' : '');
  });
  /** What an empty queue says; beside the closed line, a search says only that no open report matches. */
  readonly queueEmpty = computed(() => {
    const found = this.search().trim();
    if (found && this.closedLineLast()) return 'No open report matches.';
    return (found || this.phase() ? 'No matching incidents' : 'No open reports') + ' in the offices and barangays you can see.';
  });
  /** UI review FE-06: times as the rest of the portal writes them ("3 Dec 2026, 4:15 PM"), without the time zone. */
  readonly time = dateTime;
  /** Sakuna v2 §2: the reported intake as a readable summary; the exact stored intake stays one click away. */
  readonly typeLabel = typeLabel;
  /** The "Start one on the Disasters page" link shows only to someone who can open that page. */
  readonly canReadDisasters = computed(() => readsDisasters(this.access.current()));
  /** Sakuna v2 (contract v1.1): a resident reporter's name and mobile, read only on request and refused while the LGU decides (Q-17). */
  readonly reporterContact = signal<{ id: string; name: string; mobile: string | null } | null>(null);
  readonly reporterNote = signal('');
  readonly reporterBusy = signal(false);
  /** Sakuna step 6: the disaster chosen in the report's Disaster section (kept apart from the queue and edit choice), and the note after saving it. */
  readonly linkTo = signal<string | null>(null);
  readonly disasterNote = signal('');
  /** A disaster's name from the loaded list; one not in the list is still said to be linked, never shown by its id. */
  disasterName(id: string | null) {
    if (!id) return 'Not linked to a disaster';
    return this.events().find((e) => e.id === id)?.name ?? 'Linked to a disaster not in your list';
  }
  knownDisaster(id: string | null) {
    return !!id && this.events().some((e) => e.id === id);
  }
  canRespondCase() {
    return can(this.access.current(), 'sakuna', 'Command & response', 'Respond');
  }
  async loadReporter(id: string) {
    this.reporterBusy.set(true);
    this.reporterNote.set('');
    this.reporterContact.set(null);
    try {
      const r = await this.api.reporter(id);
      this.reporterContact.set({ id, name: r.name, mobile: r.mobile });
    } catch (e) {
      this.reporterNote.set(
        e instanceof ApiError && e.code === 'POLICY_PENDING'
          ? 'Reporter contact is not available. The LGU has not yet decided who may see it.'
          : e instanceof ApiError && e.code === 'NO_RESIDENT_REPORTER'
            ? 'This report has no resident account to contact.'
            : describeError(e),
      );
    } finally {
      this.reporterBusy.set(false);
    }
  }
  intakeSourceLabel(s: string | null | undefined) {
    const staff: Record<string, string> = {
      hotline: 'Staff · hotline',
      walk_in: 'Staff · walk-in',
      responder: 'Staff · responder',
      barangay: 'Staff · barangay',
      other: 'Staff · other',
    };
    if (!s) return 'Not recorded';
    return s === 'citizen' ? 'Resident (app)' : s.startsWith('legacy') ? 'Older app report, adopted' : (staff[s] ?? s);
  }
  locationModeLabel(m: string) {
    return (
      (
        {
          manual: 'manually reported, unconfirmed',
          device_approximate: 'approximate device location, as reported',
          denied: 'device location refused',
          unavailable: 'device location unavailable',
        } as Record<string, string>
      )[m] ?? m
    );
  }
  readonly localTime = reliefLocalTime;
  /**
   * E2E round 9 (11 Dec 2026): a readiness time in its field to the minute (step 60, no seconds); the browser draws the
   * field in its own format ("12/11/2026 01:46 PM"), so the same time is said beside it in words, as the window below
   * says it ("11 Dec, 1:46 PM"). A time left untouched keeps its seconds; one typed is to the minute.
   */
  minuteInput(iso: string) {
    return reliefLocalTime(iso).slice(0, 16);
  }
  readonly inWords = (iso: string) => (Number.isFinite(Date.parse(iso)) ? dayTime(iso) : '');
  readonly json = (v: unknown) => JSON.stringify(v, null, 2);
  readonly phases: CommandPhase[] = ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed', 'legacy_closed'];
  /** The queue's Phase filter: the six phases; Milagros has no reports closed before this system (owner, 16 Dec 2026). */
  readonly queuePhases: CommandPhase[] = ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'];
  readonly capabilities: CommandNeed['capability'][] = [
    'rescue',
    'medical',
    'transport',
    'fire',
    'assessment',
    'communications',
    'general',
  ];
  readonly views = [
    ['command', 'Command overview'],
    ['queue', 'Incident queue'],
    ['intake', 'Add a report'],
    ['resources', 'Teams & assets'],
    ['resource-edit', 'New resource'],
  ];
  readonly titles: Record<string, string> = {
    command: 'Command overview',
    queue: 'Incident & SOS queue',
    intake: 'Add a report',
    incident: 'Report',
    validate: 'Validate',
    dispatch: 'Dispatch',
    resources: 'Response teams & assets',
    'resource-edit': 'Resource roster & readiness',
    response: 'Response',
    closure: 'Closure',
    // Flow 2 review (16 Dec 2026): the last step is the second officer's approval, so it is named that.
    'closure-review': 'Approval',
    chat: 'Chat',
  };
  /** QA (1 Dec 2026): the resource screens say what they hold, not the incident screens' "One record per incident". */
  readonly desc =
    this.view === 'resources'
      ? 'Your offices’ response teams, vehicles and equipment.'
      : this.view === 'resource-edit'
        ? 'One team or asset and its readiness.'
        : this.view === 'command'
          ? // UI review FE-06 (3 Dec 2026): the Command overview says what it holds.
            'Incidents, teams, centers, stock and advisories.'
          : this.view === 'intake'
            ? // Sakuna review (23 Dec 2026): the form says what it is for, not the list's line.
              'Record a call, a radio message or a walk-in as an incident report.'
            : this.view === 'queue'
              ? 'Every incident report, from the first call to the closing approval.'
              : 'One record per incident, with its original evidence.';
  /**
   * QA (1 Dec 2026): the step each screen opens on, by the start of its heading: the screen's own task, never the first
   * part drawn (the incident screen opened on the folded staff assessment). A resource with no current readiness check
   * opens on "Check the resource", since it cannot be dispatched until it is checked.
   */
  readonly openStep = computed(() => {
    switch (this.view) {
      case 'incident':
        // QA (10 Dec 2026): a report staff took (hotline, walk-in) is not called the resident's.
        return this.bundle()?.incident.intake_source === 'citizen' || !this.bundle() ? 'What the resident reported' : 'What was reported';
      case 'validate':
        return 'Is this a real request?';
      case 'dispatch':
        return 'Choose teams';
      case 'response':
        return 'Post an update';
      case 'closure':
        return 'Propose closure';
      case 'closure-review':
        return this.bundle()?.incident.evacuees_transported ? 'MDRRMO closure review' : 'Closure review';
      case 'resource-edit':
        // E2E (11 Dec 2026): after a save the page stays on the step where it was done, so its "…saved." note is seen
        // (saving a readiness check made the check current, and the page jumped back to step 1 without the note).
        if (this.saved()?.view === 'resource-check') return 'Check the resource';
        if (this.saved()?.view === 'resource-edit') return 'Details and readiness';
        return this.resource() && this.resourceStatus() && !this.resourceStatus()!.readiness_current
          ? 'Check the resource'
          : 'Details and readiness';
      default:
        return '';
    }
  });
  readonly relevantOriginals = computed(() => {
    const b = this.bundle();
    if (!b) return [];
    const ids = b.incident.closure?.evidence_ids.length ? b.incident.closure.evidence_ids : b.incident.response_evidence_ids;
    return b.evidence.filter((e) => ids.includes(e.id));
  });
  /**
   * E2E (10 Dec 2026): every photo and file kept on the incident, for the closure review, the closure's proof first.
   * The proof (the closure's files, else the response's) must be opened before approving, as the server requires; the
   * resident's report photos and the staff's files are listed too, so the reviewer can open what the tick box speaks of.
   */
  readonly closureFiles = computed(() => {
    const b = this.bundle();
    if (!b) return [];
    const i = b.incident,
      proof = new Set(this.relevantOriginals().map((e) => e.id));
    const from = (id: string) =>
      proof.has(id)
        ? i.closure?.evidence_ids.includes(id)
          ? 'Closure proof'
          : 'Response proof'
        : i.intake.evidence_ids.includes(id)
          ? i.intake_source === 'citizen'
            ? 'From the resident’s report'
            : 'From the report'
          : 'From the staff’s files';
    return [...b.evidence]
      .sort((x, y) => Number(proof.has(y.id)) - Number(proof.has(x.id)))
      .map((file) => ({ file, required: proof.has(file.id), from: from(file.id) }));
  });
  readonly closureProof = computed(() => this.closureFiles().filter((f) => f.required));
  /** How many of the incident's files the reviewer opened, of all of them and of the proof. */
  readonly closureChecked = computed(() => {
    const opened = this.closureFiles().filter((f) => this.inspected().includes(f.file.id));
    return { all: opened.length, proof: opened.filter((f) => f.required).length };
  });
  /** E2E (10 Dec 2026): the photos and files the report came with, so the incident screen can open them, not only count them. */
  readonly reportFiles = computed(() => {
    const b = this.bundle();
    return b ? b.evidence.filter((e) => b.incident.intake.evidence_ids.includes(e.id)) : [];
  });
  /** The staff assessment's photos and files, for the full report on Validate. */
  readonly assessmentFiles = computed(() => {
    const b = this.bundle();
    return b ? b.evidence.filter((e) => b.incident.assessment.evidence_ids.includes(e.id)) : [];
  });
  /** "1 photo or file", "3 photos or files". */
  readonly filesWord = filesCount;
  readonly evidenceReady = computed(() => {
    const b = this.bundle();
    if (!b) return false;
    if (b.incident.closure?.exception.trim()) return true;
    return (
      this.relevantOriginals().length > 0 &&
      this.relevantOriginals().every(
        (e) => e.available && e.representation === 'original' && this.inspected().includes(e.id) && !this.originalFailures().includes(e.id),
      )
    );
  });
  // P1-PRE-05 (IG-40): the queue and the overview re-read themselves quietly (interval and backoff in AUTO_REFRESH).
  // Nothing is cleared first, filters, search and drafts stay, and new incidents are marked until Mark as seen.
  /** Queue case ids the person has looked at (the loaded list and the rest of the queue then, or Mark as seen). */
  private seenCases = new Set<string>();
  /** Cases that arrived since the person looked, oldest first. Past the loaded pages they get their own block. */
  readonly arrivals = signal<CommandCase[]>([]);
  readonly arrivalIds = computed(() => new Set(this.arrivals().map((c) => c.id)));
  /** FI-5: sorted as the queue is, urgent first. */
  readonly arrivalsBeyond = computed(() => {
    const loaded = new Set(this.cases().map((c) => c.id));
    return this.arrivals()
      .filter((c) => !loaded.has(c.id))
      .sort(queueOrder);
  });
  /** Overview phase counts when the person looked; a rise in their sum is new incidents (cases are never deleted). */
  readonly seenPhases = signal<Record<string, number> | null>(null);
  readonly newOnOverview = computed(() => {
    const o = this.overview(),
      s = this.seenPhases();
    if (!o || !s) return 0;
    const sum = (p: Record<string, number>) => Object.values(p).reduce((a, n) => a + (n || 0), 0);
    return Math.max(0, sum(o.phases) - sum(s));
  });
  readonly freshCount = computed(() =>
    this.view === 'queue' ? this.arrivals().length : this.view === 'command' ? this.newOnOverview() : 0,
  );
  readonly freshText = computed(() => {
    const n = this.freshCount();
    return n ? (n === 1 ? '1 new incident since you looked' : n + ' new incidents since you looked') : '';
  });
  /** FI-5: a short sound when a new incident arrives; the switch beside the list turns it off, kept across a reload. */
  readonly sound = signal(arrivalSoundOn());
  setSound(on: boolean) {
    this.sound.set(on);
    saveArrivalSound(on);
  }
  /** The sound itself (replaced in tests). */
  chime: () => void = playChime;
  private lastFresh = 0;
  private readonly tabTitle = inject(Title);
  /** FI-5: the new count goes in front of the tab title, "(2) …", and a rise plays the sound unless it is off. */
  private arrivalAlert(n: number) {
    if (n > this.lastFresh && this.sound()) this.chime();
    this.lastFresh = n;
    const now = this.tabTitle.getTitle(),
      next = countedTitle(now, n);
    if (next !== now) this.tabTitle.setTitle(next);
  }
  /** Calls for more help this page has met, by report and time, so each rings once. */
  private heardHelp = new Set<string>();
  private noteHelp(c: CommandCase): boolean {
    const h = helpCall(c),
      key = c.id + (h?.at ?? '');
    if (!h || this.heardHelp.has(key)) return false;
    this.heardHelp.add(key);
    return true;
  }
  /**
   * CMD-4 (25 Dec 2026): a team's call for more help rings when a refresh finds it, and is no new incident. A look (without
   * `known`) only takes note of the ones on the list. A report that came in with this same refresh rang already: `known` are
   * the new ones from before it.
   */
  private hearHelp(known?: ReadonlySet<string>) {
    const asking = this.cases().filter((c) => this.noteHelp(c));
    if (known && this.sound() && asking.some((c) => known.has(c.id) || !this.arrivalIds().has(c.id))) this.chime();
  }
  readonly liveCheckedAt = signal<string | null>(null);
  readonly liveFailing = signal(false);
  /**
   * The cursor that reads the queue's last page (`undefined`: the first page is the last); null while unknown. A list read
   * phase by phase has its new reports at the end of `received`.
   */
  private tail: { cursor: string | undefined; phase?: CommandPhase } | null = null;
  /** The queue is longer than AUTO_REFRESH.maxPages pages, so it is not watched. */
  readonly tailTooLong = signal(false);
  /** Only the first part of a longer queue is in; the rest is being read, or is read again with the next refresh. */
  readonly firstPart = signal(false);
  /**
   * CMD-2: with no phase chosen the list did not end within AUTO_REFRESH.maxPages pages (an older server counts the closed
   * reports in it, oldest first), so its open reports are read one phase at a time.
   */
  private byPhase = false;
  private phased() {
    return this.byPhase && !this.phase();
  }
  /** Reports missing from the last read phase by phase. */
  private missedOnce = new Set<string>();
  /** When the person last looked at a fresh list, less a minute for a clock that is off. */
  private lookedAt = 0;
  /** Rows in the queue (current filters) at the last complete read; null while unknown. */
  private queueSize: number | null = null;
  /** Refresh cycles since the last full re-read of a longer queue. */
  private queueCycle = 0;
  /** The queue read in flight (the look's baseline or a refresh); only one runs at a time. */
  private queueRead: object | null = null;
  /** R1 (25 Dec 2026): the two pages that sound the alert also look while another tab is in front; an incident's pages pause. */
  private readonly refresher = new AutoRefresh(() => this.poll(), AUTO_REFRESH, this.view === 'queue' || this.view === 'command');
  markSeen() {
    for (const c of this.arrivals()) this.seenCases.add(c.id);
    this.arrivals.set([]);
    const o = this.overview();
    if (o) this.seenPhases.set({ ...o.phases });
  }
  /** One quiet re-read for the view on screen; skipped while the page is loading or sending a command, or just read. */
  async poll(): Promise<boolean> {
    if (!this.canView() || this.busy() || this.writing() || this.uploading() || !this.context()) return true;
    const last = this.liveCheckedAt();
    if (last && Date.now() - Date.parse(last) < AUTO_REFRESH.minGapMs) return true;
    if (this.view === 'command') return this.pollOverview();
    if (this.view === 'queue') return this.pollQueue();
    if (this.watchesCase) return this.pollCase();
    return true;
  }
  /** FI-7 (24 Dec 2026): an incident's pages (not its chat) also re-read themselves, so two desks see the same step. */
  private get watchesCase() {
    return this.caseView && this.view !== 'chat';
  }
  /** FI-7: what someone else changed while this page had unsaved input; Show the latest loads it. */
  readonly caseMoved = signal('');
  /** Something was typed, ticked or chosen on the incident since it was last loaded; a quiet re-read never replaces it. */
  private formTouched = false;
  @HostListener('input')
  @HostListener('change')
  touchedForm() {
    if (this.caseView) this.formTouched = true;
  }
  /**
   * FI-7: re-reads the incident. Unchanged: nothing happens. Changed and nothing typed: the page shows it, with a note.
   * Changed while something is typed: the typing stays, and a note offers to compare the two (I2, 25 Dec 2026).
   */
  private async pollCase() {
    const b = this.bundle(),
      id = b?.incident.id;
    if (!b || !id || this.pendingHere() || this.pendingStorageError() || this.conflict() || this.requiresReload()) return true;
    const epoch = this.epoch;
    try {
      const fresh = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch || this.bundle() !== b || this.busy() || this.writing() || this.uploading()) return true;
      if (fresh.incident.version === b.incident.version) return this.liveOk();
      const when = timeOfDay(fresh.incident.updated_at);
      if (this.formTouched || this.typed.dirty()) {
        this.caseMoved.set(`Someone changed this incident at ${when}. What you typed is kept here. Compare the two before you save.`);
        return this.liveOk();
      }
      this.applyCase(fresh);
      this.notice.set(`Updated at ${when}: someone changed this incident, and the page now shows it.`);
      void this.supporting();
      return this.liveOk();
    } catch (e) {
      return this.liveFailed(e, epoch);
    }
  }
  private liveOk() {
    this.liveFailing.set(false);
    this.liveCheckedAt.set(new Date().toISOString());
    return true;
  }
  /** Lost access clears the page as any read does; other failures keep what is shown and back off. */
  private liveFailed(e: unknown, epoch: number) {
    if (epoch !== this.epoch || (e as Error)?.name === 'AbortError') return true;
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.handle(e);
      return true;
    }
    this.liveFailing.set(true);
    return false;
  }
  private async pollOverview() {
    const epoch = this.epoch;
    try {
      const o = await this.api.overview(this.controller?.signal);
      if (epoch !== this.epoch || this.busy()) return true;
      this.overview.set(o);
      return this.liveOk();
    } catch (e) {
      return this.liveFailed(e, epoch);
    }
  }
  /** What a page of the queue is asked with. With no phase chosen: open reports only (an older server sends all of them). */
  private queueQuery(cursor: string | undefined, phase: CommandPhase | '' = this.phase()) {
    return {
      phase: phase || undefined,
      open_only: phase ? undefined : ('true' as const),
      event_id: this.eventId() || undefined,
      cursor,
    };
  }
  /** Reads the queue (current filters) from `cursor` to its end, at most AUTO_REFRESH.maxPages pages; null when overtaken. */
  private async walk(
    cursor: string | undefined,
    live: () => boolean,
    phase: CommandPhase | '' = this.phase(),
    limit?: number,
  ): Promise<{ rows: CommandCase[]; last: string | undefined; complete: boolean } | null> {
    const rows: CommandCase[] = [];
    let at = cursor;
    for (let page = 0; page < AUTO_REFRESH.maxPages; page++) {
      const r = await this.api.list({ ...this.queueQuery(at, phase), limit }, this.controller?.signal);
      if (!live()) return null;
      rows.push(...r.items);
      if (!r.next_cursor) return { rows, last: at, complete: true };
      at = r.next_cursor;
    }
    return { rows, last: at, complete: false };
  }
  /** The open reports one phase at a time (`byPhase`), each phase as `walk` reads it; `last` ends the received ones. */
  private async walkPhases(live: () => boolean) {
    const found = new Map<string, CommandCase>();
    let last: string | undefined,
      complete = true;
    for (const phase of OPEN_PHASES) {
      const w = await this.walk(undefined, live, phase, LONG_PAGE);
      if (!w) return null;
      // A report that moved on between two reads is in both: its later phase counts.
      for (const c of w.rows) found.set(c.id, c);
      if (phase === 'received') last = w.last;
      if (!w.complete) complete = false;
    }
    return { rows: [...found.values()], last, complete };
  }
  /**
   * After a look that did not reach the end: the rest of the queue then is not new; find where it ends. Supersedes any
   * refresh in flight. Test matrix S2.33 (25 Dec 2026): the server sends the oldest first, 25 at a time, so on a long
   * queue the first page is old (often closed) reports and an open one sits past it. The rest read here joins the list,
   * which the page sorts open work first, instead of waiting behind "Load more incidents".
   */
  private async baseline() {
    const epoch = this.epoch,
      seq = this.listSequence,
      from = this.caseCursor();
    if (!from) return;
    const token = {},
      live = () => epoch === this.epoch && seq === this.listSequence;
    this.queueRead = token;
    try {
      const phased = this.phased(),
        w = phased ? null : await this.walk(from, live);
      if (!phased && !w) return;
      if (w && (w.complete || this.phase())) {
        for (const c of w.rows) this.seenCases.add(c.id);
        const loaded = new Set(this.cases().map((c) => c.id));
        this.cases.update((list) => [...list, ...w.rows.filter((c) => !loaded.has(c.id))]);
        this.caseCursor.set(w.complete ? null : (w.last ?? null));
        this.tail = w.complete ? { cursor: w.last } : null;
        this.tailTooLong.set(!w.complete);
        this.queueSize = w.complete ? this.cases().length : null;
      } else {
        this.byPhase = true;
        const open = await this.walkPhases(live);
        if (!open) return;
        for (const c of open.rows) this.seenCases.add(c.id);
        this.cases.set(open.rows);
        this.caseCursor.set(null);
        this.tail = open.complete ? { cursor: open.last, phase: 'received' } : null;
        this.tailTooLong.set(!open.complete);
        this.queueSize = open.complete ? open.rows.length : null;
      }
      this.firstPart.set(false);
      this.hearHelp();
    } catch (e) {
      if (!live()) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
      else this.liveFailing.set(true);
    } finally {
      if (this.queueRead === token) this.queueRead = null;
    }
  }
  /**
   * The queue is oldest first by when a case was received, so a brand-new incident comes at its end, but a case that
   * moves back into a filtered phase (returned for information, edited, dispatch cancelled, reopened) keeps its place
   * mid-list. So a short queue (AUTO_REFRESH.fullReadPages pages) is re-read whole every cycle; a longer one has its
   * last page read every cycle and is re-read whole every AUTO_REFRESH.fullReadEvery cycles. One read at a time.
   * CMD-2 (25 Dec 2026): a phase's list loaded to its end by hand, past what one full read reaches, keeps its last page
   * read, so a new report still shows; with no phase chosen such a list is read phase by phase.
   */
  private async pollQueue() {
    if (this.queueRead || this.tailTooLong()) return true;
    const token = {};
    this.queueRead = token;
    const epoch = this.epoch,
      seq = this.listSequence,
      live = () => epoch === this.epoch && seq === this.listSequence && !this.busy(),
      before = this.queueKey(),
      known = this.arrivalIds();
    try {
      const small = this.queueSize !== null && this.queueSize <= AUTO_REFRESH.fullReadPages * QUEUE_PAGE,
        tailOnly = !!this.phase() && (this.queueSize ?? 0) > AUTO_REFRESH.maxPages * QUEUE_PAGE;
      this.queueCycle++;
      if (!this.tail || small || (this.queueCycle >= AUTO_REFRESH.fullReadEvery && !tailOnly)) {
        let w = this.phased() ? await this.walkPhases(live) : await this.walk(undefined, live);
        if (w && !w.complete && !this.phase() && !this.byPhase) {
          this.byPhase = true;
          w = await this.walkPhases(live);
        }
        if (!w) return true;
        this.queueCycle = 0;
        if (!w.complete) {
          this.tail = null;
          this.queueSize = null;
          this.tailTooLong.set(true);
          this.firstPart.set(false);
          return this.liveOk();
        }
        // Read to its end, so all of it is on screen. When the look's own read of the rest had failed, this one finishes
        // the look: a report, or a call for more help, from before it is not new, one from after it is.
        if (this.phased() || this.firstPart()) this.caseCursor.set(null);
        if (this.firstPart())
          for (const c of w.rows) {
            if (!(Date.parse(c.created_at) > this.lookedAt)) this.seenCases.add(c.id);
            if (!(Date.parse(c.updated_at) > this.lookedAt)) this.noteHelp(c);
          }
        this.firstPart.set(false);
        this.tail = { cursor: w.last, phase: this.phased() ? 'received' : undefined };
        this.queueSize = w.rows.length;
        this.applyFullRead(w.rows);
      } else {
        const tail = this.tail,
          w = await this.walk(tail.cursor, live, tail.phase);
        if (!w) return true;
        this.tail = w.complete ? { ...tail, cursor: w.last } : null;
        this.applyTailRead(w.rows);
      }
      this.hearHelp(known);
      if (this.queueKey() !== before) this.queueChanged();
      return this.liveOk();
    } catch (e) {
      return this.liveFailed(e, epoch);
    } finally {
      if (this.queueRead === token) this.queueRead = null;
    }
  }
  private queueKey() {
    return this.cases()
      .map((c) => c.id + c.phase)
      .join();
  }
  /** A re-read changed the queue: the totals in the banner and the Phase box, and the closed reports once read, follow. */
  private queueChanged() {
    void this.phaseTotals();
    if (this.closedRead() === 'read') void this.readClosed(true);
  }
  /**
   * The whole queue, freshly read. A case that left the list and is in it again counts as new. The loaded part keeps
   * the server's order and current rows (phase changes show; cases that left the filter go), up to the last loaded case
   * still in the list, or all of it when the list was loaded to the end; new cases past that show in their own block.
   */
  private applyFullRead(rows: CommandCase[]) {
    this.casesGood();
    if (this.phased()) {
      // Sent back a step between two of its reads, a report is in neither: it stays until it is missing twice in a row.
      const found = new Set(rows.map((c) => c.id)),
        missed = this.cases().filter((c) => !found.has(c.id) && !this.missedOnce.has(c.id) && queueGroup(c) !== 4);
      this.missedOnce = new Set(missed.map((c) => c.id));
      rows = [...rows, ...missed];
    }
    const present = new Set(rows.map((c) => c.id));
    for (const id of [...this.seenCases]) if (!present.has(id)) this.seenCases.delete(id);
    this.arrivals.set(rows.filter((c) => !this.seenCases.has(c.id)));
    if (!this.caseCursor()) {
      this.cases.set(rows);
      return;
    }
    const loaded = new Set(this.cases().map((c) => c.id));
    let end = -1;
    rows.forEach((c, i) => {
      if (loaded.has(c.id)) end = i;
    });
    this.cases.set(rows.slice(0, end + 1));
  }
  /** The last page(s) only: rows on screen are updated in place; new ones join the list when it is loaded to the end. */
  private applyTailRead(rows: CommandCase[]) {
    const byId = new Map(rows.map((c) => [c.id, c])),
      known = this.arrivalIds(),
      fresh = rows.filter((c) => !this.seenCases.has(c.id) && !known.has(c.id));
    const toEnd = !this.caseCursor();
    this.cases.update((list) => {
      const ids = new Set(list.map((c) => c.id)),
        next = list.map((c) => byId.get(c.id) ?? c);
      if (toEnd) for (const c of rows) if (!ids.has(c.id)) next.push(c);
      return next;
    });
    this.arrivals.update((a) => [...a.map((c) => byId.get(c.id) ?? c), ...fresh]);
    if (toEnd && this.queueSize !== null) this.queueSize = this.cases().length;
  }
  constructor() {
    // 25 Dec 2026: with the incident in one column its forms sit well below the message, so every refusal of a pressed
    // button is brought into view (some were, some were not). One shown beside its own boxes stays there.
    revealRefusals(() => {
      const said = this.error();
      return untracked(() => this.errorShownInline()) ? '' : said;
    });
    // S2.39: Dispatch looks for teams in the other barangays once no team here can go or none covers a need.
    effect(() => {
      const key = this.otherTeamsWanted();
      if (key) untracked(() => void this.findOtherTeams(key));
    });
    // 28 Dec 2026: the teams stand on Check the report itself, once it reads as a real request.
    effect(() => {
      if (this.bundle() && this.sendsHere() && !this.resourcesAt() && !this.teamsUnread()) untracked(() => void this.readTeamsHere());
    });
    // Who follows up a closure that could not be completed: the names are read once that outcome is chosen.
    effect(() => {
      const key = this.followersFor(),
        state = this.followersState();
      if (key && (!state || key !== this.followersKey)) untracked(() => void this.loadFollowers());
    });
    effect(() => {
      const id = this.followerToName();
      if (id) untracked(() => void this.nameFollower(id));
    });
    // CMD-7: the number and status of the report this one repeats, each time the incident is loaded or saved.
    if (['validate', 'closure', 'closure-review'].includes(this.view))
      effect(() => {
        if (this.bundle() && this.duplicateOf()) untracked(() => void this.findDuplicate());
      });
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        // E2E (11 Dec 2026): the last action's note stays on the incident's screen the person lands on (Validate opens
        // Dispatch, Dispatch opens Response); another incident, or a screen that is not an incident's, drops it.
        // Test matrix E1.10 (24 Dec 2026): a resource just added opens its own page with its "added" note.
        const noted = this.caseView || (this.view === 'resource-edit' && !!this.id());
        const note = noted ? this.savedNotes.on(this.actor(), this.id(), this.view) : null;
        if (!noted) this.savedNotes.clear();
        if (note) this.saved.set({ view: this.view, kind: note.kind, text: note.text });
        if (this.canView()) {
          void this.load();
          void this.sweepPending();
        } else this.busy.set(false);
      });
    });
    // E2E round 7 (11 Dec 2026): Dispatch showed its error under the old "moved to Validated" note. A new error replaces
    // the last action's note, here and on the incident's other screens.
    effect(() => {
      if (this.error())
        untracked(() => {
          this.saved.set(null);
          this.savedNotes.clear();
        });
    });
    if (this.view === 'queue')
      effect(() => {
        if (this.closedWanted()) untracked(() => void this.readClosed());
      });
    if (this.view === 'queue' || this.view === 'command' || this.watchesCase) {
      const focus = () => this.refresher.nudge();
      window.addEventListener('focus', focus);
      this.refresher.start();
      inject(DestroyRef).onDestroy(() => {
        this.refresher.stop();
        window.removeEventListener('focus', focus);
      });
    }
    if (this.view === 'queue' || this.view === 'command') {
      effect(() => {
        const n = this.freshCount();
        untracked(() => this.arrivalAlert(n));
      });
      inject(DestroyRef).onDestroy(() => this.tabTitle.setTitle(countedTitle(this.tabTitle.getTitle(), 0)));
    }
    inject(DestroyRef).onDestroy(() => {
      this.retryTask = null;
      this.retryAvailable.set(false);
      this.epoch++;
      this.controller?.abort();
    });
  }
  permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Command & response', action);
  }
  casePhase(...phases: CommandPhase[]) {
    return !!this.bundle() && phases.includes(this.bundle()!.incident.phase);
  }
  editEligible() {
    return this.bundle() ? this.casePhase('received', 'validated') : this.view === 'intake';
  }
  triageEligible() {
    return this.casePhase('received', 'validated') && !!this.triage().decision;
  }
  /** Flow 2 review (16 Dec 2026): "No" to another office taking in people comes with its reason written again if empty. */
  answerHandoff(value: boolean) {
    this.setClosure('handoff_required', value);
    // Its reason goes with the answer: earlier answers that arrive later don't blank it (`refillReturned`).
    if (!value) this.setClosure('no_handoff_reason', this.closure().no_handoff_reason.trim() || NO_HANDOFF_REASON);
  }
  /** Flow 2 review (16 Dec 2026): the closure decision's two answers, in words that say what they do. */
  readonly reviewOptions = [
    ['approve', 'Approve and close'],
    ['return', 'Send it back'],
  ] as const;
  /**
   * The review's send button. Test matrix E2.47 (24 Dec 2026): it said "Approve and close" like the decision chip above
   * it, two buttons with the same words; it now says what pressing it does. While saving it says so (E2.46).
   */
  reviewLabel(): string {
    if (this.writing()) return 'Saving…';
    const d = this.reviewDecision();
    return d === 'approve' ? 'Close the incident now' : d === 'return' ? 'Send it back now' : 'Choose a decision first';
  }
  /** Flow 2 review (16 Dec 2026): the Validate button names what saving does, for the decision chosen. */
  verifyLabel(): string {
    switch (this.triage().decision) {
      case 'validate':
        return this.permission('Dispatch') ? 'Check only, send later' : 'Validate';
      case 'needs_information':
        return 'Save: needs more info';
      case 'duplicate':
        return 'Save: duplicate';
      case 'not_actionable':
        return 'Save: not actionable';
      default:
        return 'Choose a decision first';
    }
  }
  dispatchEligible() {
    const i = this.bundle()?.incident;
    return !!i && i.phase === 'validated' && i.verified_revision === i.content_revision;
  }
  /**
   * The report is not validated (or was changed since), so Dispatch waits for that. E2E round 9 (11 Dec 2026): only then;
   * once teams are sent the incident is past validation, and this never shows while the dispatch's result loads.
   */
  dispatchNeedsValidation() {
    const i = this.bundle()?.incident;
    return !!i && (i.phase === 'received' || (i.phase === 'validated' && i.verified_revision !== i.content_revision));
  }
  cancelEligible() {
    return this.casePhase('dispatched') && this.bundle()!.incident.response_revision === 0;
  }
  responseEligible() {
    return this.casePhase('dispatched', 'responding');
  }
  /** Why a command form is locked, in plain words, or '' when it is open (Final-QA L-6). Mirrors the fieldset's lock. */
  formLock(action: string) {
    if (this.writing()) return 'Saving… wait for it to finish.';
    if (this.pendingHere()) return 'Your last action is still unconfirmed. Check it at the top of this page first.';
    if (this.pendingStorageError())
      return 'This browser doesn’t let the portal store anything. Allow this site to store data, then reload the page.';
    if (!this.permission(action)) return `Your access does not include ${action} for Command & response.`;
    if (this.conflict()) return 'Someone changed this incident. Compare with their version first.';
    if (this.requiresReload()) return 'Reload the incident first.';
    if (this.uploading()) return 'Wait for the uploads to finish.';
    if (this.busy() || this.writing()) return 'Wait for the page to finish loading.';
    return '';
  }
  /** Round 5 board 38 B: the staff intake's lock in a few words, for its header chip and beside the disabled Submit (null when
   *  open). It follows formLock's order; formLock keeps the full sentence. Both parts of the form are locked by it: the boxes, and the
   *  foot row with Add (the reports that may be the same stand between them, and stay open). */
  intakeLock(): { chip: string; why: string } | null {
    if (this.writing()) return { chip: 'saving', why: 'Saving…' };
    if (this.pendingHere()) return { chip: 'last action unconfirmed', why: 'Check your last action first' };
    if (this.pendingStorageError()) return { chip: 'this browser stores nothing', why: 'Allow this site to store data first' };
    if (!this.permission('Edit')) return { chip: 'no Edit access', why: 'Needs Edit for Command & response' };
    if (this.conflict()) return { chip: 'incident changed', why: 'Compare with their version first' };
    if (this.requiresReload()) return { chip: 'reload needed', why: 'Reload the incident first' };
    if (this.uploading()) return { chip: 'uploading', why: 'Wait for the uploads to finish' };
    if (this.busy() || this.writing()) return { chip: 'loading', why: 'Wait for the page to finish loading' };
    if (this.bundle()) return { chip: 'added', why: 'Added. You can add another below' };
    return null;
  }
  /** Why closure cannot be proposed yet, when the form is open but the proposal button is not. */
  closureWait() {
    const i = this.bundle()?.incident;
    if (!i || this.closureEligible()) return '';
    // E2E (10 Dec 2026): after a proposal the form said closure "can be proposed once…", as if nothing was sent.
    if (i.phase === 'closure_review')
      return (
        'Closure was proposed' +
        (i.closure?.proposed_at ? ' ' + this.time(i.closure.proposed_at) : '') +
        '. Someone else approves it: press View at “Approve the closure” to see who.'
      );
    if (i.phase === 'closed' || i.phase === 'legacy_closed') return 'This incident is closed.';
    if (i.evacuees_transported && !this.byPlaces() && !this.admissionReview()?.ready)
      return this.placesOffered()
        ? 'The team took people somewhere: name the places in this form, or confirm the center’s check-in under it first.'
        : 'The team took people to a center: confirm the admission under this form first.';
    if (!this.closureOpen()) return RESPONSE_REQUIRED_TEXT;
    if (this.handoverBlocks()) return this.handoverLine();
    // E2E (11 Dec 2026): said before the press, so the server's refusal is not the first time staff hear of it.
    return 'Fill in “Why some proof is missing” first. ' + this.exceptionNeed();
  }
  /**
   * FI-16 (24 Dec 2026): the handover's state in words on the closure, so staff know the answer to "Did another office
   * take in people?" and whether they can propose closure yet. '' when no handover was asked for.
   */
  handoverLine(): string {
    const i = this.bundle()?.incident;
    if (!i || !handedOver(i)) return '';
    const h = this.handoff()?.handoff,
      office = h ? this.handoffOffice(h) : 'the receiving office';
    if (i.receiving_status === 'acknowledged')
      return `Handed over to ${office}. They confirmed${h?.acknowledged_at ? ' ' + this.time(h.acknowledged_at) : ''}, so you can propose closure.`;
    if (i.receiving_status === 'review_needed')
      return `${office} confirmed an earlier handover, but updates were posted after it. Hand it over again under “Team on the way and on site”, then wait for them to confirm.`;
    // R6 (25 Dec 2026): only the person it was sent to can confirm it, so the wait names them and says since when.
    const who = h ? this.receiverName(h.receiver_person_id, h.destination_office_id) : '';
    return `Handed over to ${who ? who + ', ' : ''}${office}${h?.created_at ? ' on ' + this.time(h.created_at) : ''}. Closure can be proposed once they confirm it in their Receiving inbox.`;
  }
  /** A handover was asked for and is not confirmed for the current response: the server refuses closure until it is. */
  handoverBlocks() {
    const i = this.bundle()?.incident;
    return !!i && handedOver(i) && i.receiving_status !== 'acknowledged';
  }
  /** A handover was asked for on this incident (pending, confirmed, or out of date since later updates). */
  handedOver(): boolean {
    const i = this.bundle()?.incident;
    return !!i && handedOver(i);
  }
  /** Owner (17 Dec 2026): when only the proof reason is missing, its own field says so; the note above the form does not repeat it. */
  closureWaitShown(): string {
    const why = this.closureWait();
    return why.startsWith('Fill in “Why some proof is missing”') ? '' : why;
  }
  /** Closure can be proposed at this phase: the response has started, or a received report was reviewed as a duplicate or not actionable. */
  private closureOpen() {
    const i = this.bundle()?.incident;
    return !!i && (i.phase === 'responding' || this.exceptionPath());
  }
  /** The server's exception path (cases.ts closure): a received report reviewed as a duplicate or not actionable, closed without a team. */
  exceptionPath() {
    const i = this.bundle()?.incident;
    return !!i && i.phase === 'received' && ['duplicate', 'not_actionable'].includes(i.triage?.decision ?? '');
  }
  /**
   * E2E (11 Dec 2026): why "Why some proof is missing" must be filled in, or '' when it is optional. The server requires
   * it always on the exception path, and otherwise when neither this closure nor the last response has a photo or file
   * (cases.ts closure, CLOSURE_EVIDENCE_REQUIRED). A closure photo does not replace it on the exception path. Only while a
   * closure can be proposed; E2E round 7 (11 Dec 2026): on a report closed without a team it stays required once the
   * closure is sent (the field went back to "(if any)").
   */
  exceptionNeed(): string {
    const i = this.bundle()?.incident;
    if (!i) return '';
    if (this.noTeam() && ['received', 'closure_review', 'closed'].includes(i.phase))
      return 'No team was sent, so say why there is no proof of a response.';
    if (!this.closureOpen()) return '';
    if (!this.closure().evidence_ids.length && !(i.response_evidence_ids ?? []).length)
      return 'There are no photos or files from the response or for this closure, so say why there is no proof.';
    return '';
  }
  /**
   * E2E (11 Dec 2026): on the closure review, what a reviewer does after opening a proof file: the tick under Your review
   * (it opens once every proof file is opened). '' for the other files, for someone who cannot record the review, and
   * once the decision is recorded (E2E round 7).
   */
  proofNext(required: boolean): string {
    return required && this.permission('Close') && this.reviewOpen()
      ? 'When you have opened each proof file, tick “I opened and reviewed the closure proof” under Your review.'
      : '';
  }
  /** The proof reason is needed and still empty. */
  exceptionMissing() {
    return !!this.exceptionNeed() && !this.closure().exception.trim();
  }
  /**
   * QA (10 Dec 2026): the status and line the resident's app shows for this incident. E2E (11 Dec 2026): a report staff
   * reviewed as not actionable or a duplicate reads as the app shows it then (the server's `review_outcome`, which is the
   * triage decision while that review stands), not "Staff have not checked it yet".
   */
  residentSees(i: Pick<CommandCase, 'phase' | 'triage'>) {
    return residentView(i.phase, i.triage?.decision);
  }
  /**
   * Edge check U4 (25 Dec 2026): what the resident's app says about the report that is open here, word for word. Opening
   * it is what marks it as seen in the app, except while viewing the portal as someone else. Null for a report staff
   * wrote down or imported, which is in nobody's app.
   */
  residentReads(i: CommandCase) {
    if (i.intake_source !== 'citizen' || !i.owner_user_id) return null;
    return residentView(i.phase, i.triage?.decision, {
      updates: (i.public_updates ?? []).map((u) => u.phase),
      seenAt: i.seen_at,
      opened: !this.access.viewingAs(),
    });
  }
  /** A sentence without its closing full stop, so the page can end it once. */
  noStop(text: string | null | undefined) {
    return (text ?? '').trim().replace(/[.\s]+$/, '');
  }
  reviewWait() {
    const i = this.bundle()?.incident;
    if (!i || this.reviewEligible()) return '';
    // S3.19: who can approve a transport's closure is said above the form (transportReviewBlock); sending back stays open.
    if (i.evacuees_transported && this.reviewDecision() === 'approve' && !this.admissionReview())
      return 'The admission check must load before you can approve.';
    // Round 6: "No closure has been proposed." above already says why; the form needs no second sentence.
    if (!['closure_review'].includes(i.phase)) return '';
    // Flow 2 review (16 Dec 2026): until a decision is chosen the button says "Choose a decision first"; the transport
    // sentence is only for a transport.
    if (!this.reviewDecision() || !i.evacuees_transported) return '';
    if (this.sentPlaces()) return 'To approve this closure, tick both boxes.';
    return 'To approve this closure, the check-in of everyone the team took must be confirmed, and both boxes ticked.';
  }
  /**
   * E2E round 9 (11 Dec 2026): the closure was sent (it waits for review, or the incident is closed). Its form then shows
   * what was sent, read only: no file to add or remove and nothing to send again; the status line above says where it is.
   */
  closureSent() {
    return this.casePhase('closure_review', 'closed', 'legacy_closed');
  }
  closureEligible() {
    const i = this.bundle()?.incident;
    return (
      !!i &&
      (!i.evacuees_transported || this.byPlaces() || !!this.admissionReview()?.ready) &&
      this.closureOpen() &&
      !this.handoverBlocks() &&
      !this.exceptionMissing()
    );
  }
  reviewEligible() {
    // S3.19: only approving a transport's closure needs the MDRRMO review and a current admission; sending it back
    // doesn't (the server's rule), so a reviewer without the assignment can still return it.
    if (
      this.bundle()?.incident.evacuees_transported &&
      this.reviewDecision() === 'approve' &&
      (!this.admissionReview()?.can_review ||
        (!this.sentPlaces() &&
          (!this.admissionReview()?.ready || this.bundle()?.incident.closure?.admission_revision !== this.admissionReview()?.revision)) ||
        !this.admissionAttested())
    )
      return false;
    // Flow 2 review (16 Dec 2026): a decision is chosen first (the button says so).
    return this.casePhase('closure_review') && !!this.reviewDecision();
  }
  /**
   * Sakuna live test S3.19 (25 Dec 2026): a Super Admin filled in the review of a transported closure and only then read
   * "needs a current MDRRMO review assignment". Before any input the review now says that this person can't approve it,
   * why (the server's reasons, when it sends them), who can, and where the assignment is given, with a link for someone
   * who can open Office access. Approve is off; Send back stays.
   */
  readonly officeAccessPath = OFFICE_ACCESS_PATH;
  readonly transportReviewBlock = computed(() => {
    const i = this.bundle()?.incident,
      a = this.admissionReview();
    if (!i?.evacuees_transported || i.phase !== 'closure_review' || !a || a.can_review) return null;
    // What is still open in the closure itself reads only "You can't approve this closure.", so it is said when nothing else is.
    const own = a.review?.reasons.filter((r) => !CLOSURE_STAGE_REASONS.includes(r));
    const reasons = own?.length ? own : a.review?.reasons;
    // "You proposed this closure" already has its own note.
    const why = reasons
      ? [...new Set(reasons.filter((r) => r !== 'INDEPENDENT_CLOSURE_REVIEW_REQUIRED' || !this.closureByMe()).map(reviewReasonWords))]
      : ['You don’t have a current MDRRMO review assignment for this incident.'];
    if (!why.length) return null;
    const assignment = !reasons || reasons.some((r) => ASSIGNMENT_REASONS.includes(r)),
      me = this.access.current();
    return {
      why,
      assignment,
      canAssign:
        assignment && !this.access.viewingAs?.() && officeAccessGate(me) === 'ok' && (a.review?.mdrrmo_assignment.can_assign ?? true),
      sendBack: this.permission('Close') && !this.access.viewingAs?.(),
    };
  });
  /** Live run R-A7.5 (25 Dec 2026): the step says it waits for another officer to anyone who can't approve, not "Your turn". */
  readonly approverIsSomeoneElse = computed(() => !!this.reviewerNeeded());
  /**
   * Live run L2.5 (25 Dec 2026): up to five notes said, each its own way, that this person can't approve. They are one
   * now: another MDRRMO officer reviews it, why, and what this person can still do. Null for someone who can approve.
   */
  readonly reviewerNeeded = computed(() => {
    const i = this.bundle()?.incident;
    if (i?.phase !== 'closure_review') return null;
    const tb = this.transportReviewBlock(),
      viewing = !!this.access.viewingAs?.(),
      close = this.permission('Close');
    if (close && !tb && !this.closureByMe()) return null;
    const why = [
      ...(viewing ? [reviewReasonWords('ACTUAL_MDRRMO_REVIEWER_REQUIRED')] : []),
      ...(close ? [] : [reviewReasonWords('MISSING_ACTION')]),
      ...(this.closureByMe() && !viewing ? [reviewReasonWords('INDEPENDENT_CLOSURE_REVIEW_REQUIRED')] : []),
      ...(tb?.why ?? []),
    ];
    return {
      why: [...new Set(why)],
      assignment: !!tb?.assignment,
      canAssign: !!tb?.canAssign,
      sendBack: close && !viewing,
    };
  });
  /** The closure is waiting for its decision (the review form is open only then). */
  reviewOpen() {
    return this.casePhase('closure_review');
  }
  /** The incident is closed: its closure decision is shown read only. */
  closedCase() {
    return this.casePhase('closed', 'legacy_closed');
  }
  /** E2E round 7: the history entry of the decision that closed the incident (the latest approved review), if loaded. */
  readonly decisionEntry = computed(
    () =>
      this.history()
        .filter((h) => h.action === 'review' && h.snapshot?.phase === 'closed')
        .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0] ?? null,
  );
  /**
   * E2E round 7 (11 Dec 2026): a closed incident's closure decision, read only: the outcome, who decided and when (the
   * server keeps the reviewer in the incident's history, not on the incident). Null while the incident is not closed.
   */
  readonly decision = computed(() => {
    const i = this.bundle()?.incident;
    if (!i || !['closed', 'legacy_closed'].includes(i.phase)) return null;
    if (i.phase === 'legacy_closed')
      return { outcome: 'Closed before this system, not reviewed', by: 'Not recorded', when: 'Not recorded', reason: '' };
    const word = this.noTeamWord(i.triage?.decision);
    const outcome = word
      ? 'Approved · closed without a response: ' + word
      : 'Approved · closed' + (i.closure ? ' as ' + outcomeWord(i.closure.outcome).toLowerCase() : '');
    const h = this.decisionEntry();
    if (!h) {
      const unknown = this.supportingLoading() ? 'Loading…' : 'Not recorded';
      return { outcome, by: unknown, when: unknown, reason: '' };
    }
    return { outcome, by: this.deciderName(h.acting_person_id, i.office_id), when: this.time(h.recorded_at), reason: h.source };
  });
  /**
   * Who recorded the decision: their name in the incident's office, or that the name is not available here. E2E round 9
   * (11 Dec 2026): the viewer's own decision names them too, with "(you)" after it, never a bare "You".
   */
  private deciderName(id: string, office: string) {
    const key = office + '|' + id;
    if (id && id === this.context()?.person_id) {
      const me = this.people()[key] || this.access.current().name;
      return me ? me + ' (you)' : 'You';
    }
    if (this.people()[key]) return this.people()[key];
    return this.finding().includes(key) ? 'Looking up…' : 'Name not available';
  }
  /** Looks up the name of whoever closed the incident, for the read-only decision. */
  private resolveDecider() {
    const i = this.bundle()?.incident,
      h = this.decisionEntry();
    if (this.view !== 'closure-review' || i?.phase !== 'closed' || !h || h.acting_person_id === this.context()?.person_id) return;
    if (!this.people()[i.office_id + '|' + h.acting_person_id]) void this.resolvePerson(h.acting_person_id, i.office_id);
  }
  /** E2E round 7: "Reopen this incident" shows its own short form; nothing is chosen for the person. */
  readonly reopening = signal(false);
  reopenEligible() {
    return this.closedCase() && !!this.reviewReason().trim();
  }
  /**
   * Reopens a closed incident (the server's review decision "reopen", Close permission, closed incidents only). It goes
   * back to Received: the validation, the response and the closure are cleared and done again.
   */
  /** Test matrix E3.1 (24 Dec 2026): Reopen was greyed with no words while the reason was blank; a press now names it. */
  readonly reopenTried = signal(false);
  /** S8 (25 Dec 2026): a decision was pressed with no Reason, so its box is marked and says so. */
  readonly reviewTried = signal(false);
  reopen() {
    const b = this.bundle();
    if (!b || !this.closedCase()) return;
    this.reopenTried.set(!this.reviewReason().trim());
    if (!this.reviewReason().trim()) {
      this.error.set('Some details need fixing. Nothing was sent; your entries are kept. Why reopen it: fill this in.');
      this.reveal();
      return;
    }
    const payload = {
      decision: 'reopen' as const,
      reason: this.reviewReason(),
      evidence_attested: false,
      public_message: this.publicMessage(),
    };
    void this.executeCase('review', 'Close', payload, (key) => this.api.review(b.incident.id, { ...key, ...payload }));
  }
  municipal() {
    return this.access.current().superAdmin || this.access.current().scope === 'lgu';
  }
  readonly legacyRows = signal<Awaited<ReturnType<CommandApi['legacy']>>['items']>([]);
  readonly legacyCursor = signal<string | null>(null);
  readonly legacyReason = signal('');
  async loadLegacy(more = false) {
    if (this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const r = await this.api.legacy(more ? (this.legacyCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        this.legacyRows.set(more ? [...this.legacyRows(), ...r.items] : r.items);
        this.legacyCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async adoptLegacy(row: Awaited<ReturnType<CommandApi['legacy']>>['items'][number]) {
    if (!this.canWrite('Edit')) return;
    const payload = { expected_version: row.version, office_id: this.officeId(), event_id: this.eventId(), reason: this.legacyReason() },
      client_uuid = this.uuid('adopt:' + row.id, payload);
    await this.command(
      'adopt',
      row.id,
      client_uuid,
      () => this.api.adopt(row.id, { ...payload, client_uuid }),
      (result) => {
        this.applyCase(result);
        this.requiresReload.set(true);
        this.legacyRows.set([]);
        this.legacyCursor.set(null);
        this.toasts.success('Incident report ' + result.incident.ref + ' adopted.');
        this.notice.set(
          'Older-app incident adopted under the same incident number. Its old status does not count as validation or a reviewed closure. Reload before you continue.',
        );
        this.error.set('');
      },
    );
  }
  link(view: string, id?: string) {
    return ['/sakuna/command-and-response', view, ...(id ? [id] : [])];
  }
  officeName(id: string) {
    return this.context()?.offices.find((o) => o.id === id)?.name || id;
  }
  barangayName(id: string) {
    return this.context()?.barangays.find((b) => b.id === id)?.name || id;
  }
  private resetChecks(prefix: string) {
    for (const m of this.models())
      if ((prefix && String(m.name).startsWith(prefix)) || (!prefix && typeof m.model === 'boolean')) m.control.setValue(false);
  }
  /** What is on the center admission's own form, on Response, Closure and Review closure. */
  readonly admissionDraft = signal<AdmissionDraft>(emptyAdmissionDraft());
  /**
   * N25 (25 Dec 2026): what staff typed, ticked or chose on an incident's step, the intake or the inbox and have not saved.
   * Leaving asks first (`core/typed-work.ts`); a page that has to clear itself keeps it in memory for the same person.
   */
  readonly typed = typedWork({
    read: () => ({
      fields: this.fields(),
      edit_reason: this.editReason(),
      triage: this.triage(),
      dispatch: {
        lead: this.dispatchLead(),
        instructions: this.dispatchInstructions(),
        destination: this.destination(),
        teams: this.selectedResources().map((s) => ({ resource_id: s.resource_id, quantity: s.quantity })),
        checks: this.quickChecks(),
        cancel_reason: this.cancelReason(),
      },
      response: this.response(),
      handoff: this.handoffDraft(),
      acknowledgement: this.acknowledgement(),
      closure: this.closure(),
      // The center admission's own form sits on Response and Closure: what is on it is typed work too, once something is
      // the person's own (it picks the only transport by itself).
      admission: admissionTyped(this.admissionDraft()) ? this.admissionDraft() : emptyAdmissionDraft(),
      meanwhile: this.meanwhile(),
      public_message: this.publicMessage(),
      review: { decision: this.reviewDecision(), reason: this.reviewReason() },
      // The queue and the teams' page narrow their lists with these same fields: only the forms count them.
      event: this.view === 'intake' || this.caseView ? this.eventId() : null,
      linked: this.caseView ? this.linkTo() : null,
      intake:
        this.view === 'intake'
          ? { office: this.officeId(), barangay: this.barangayId(), reporter: this.reporter(), source: this.intakeSource() }
          : null,
      // Dispatch fills these in for its own readiness check, so only the team's page counts them.
      resource: this.view === 'resource-edit' ? this.resourceFields() : null,
      // The shift check on the Teams list, only while it is open: its ticks start again each time it opens.
      shift: this.shiftOpen() ? { source: this.shiftSource(), ticks: this.shiftTicks() } : null,
    }),
    write: (v) => {
      // Its form opens with it: it is closed when the report opens.
      if (this.view === 'incident' && (v.edit_reason || JSON.stringify(v.fields) !== JSON.stringify(this.fields())))
        this.correcting.set(true);
      this.fields.set(v.fields);
      this.editReason.set(v.edit_reason);
      this.triage.set(v.triage);
      this.dupRef.set(v.triage.duplicate_of ?? '');
      this.dispatchLead.set(v.dispatch.lead);
      this.dispatchInstructions.set(v.dispatch.instructions);
      this.destination.set(v.dispatch.destination);
      // The teams are ticked again once the list has loaded, if they can still go.
      if (v.dispatch.teams.length) this.restoreSelection = v.dispatch.teams;
      this.quickChecks.set(v.dispatch.checks ?? {});
      this.cancelReason.set(v.dispatch.cancel_reason);
      this.response.set(this.postable(v.response));
      this.handoffDraft.set(v.handoff);
      // 25 Dec 2026: with the office comes its staff list; without it "Who receives it" said the office has nobody set up.
      if (v.handoff.destination_office_id) void this.loadReceivers(v.handoff.destination_office_id);
      this.acknowledgement.set(v.acknowledgement);
      this.closure.set(v.closure);
      this.admissionDraft.set(v.admission);
      this.meanwhile.set(v.meanwhile);
      this.publicMessage.set(v.public_message);
      this.reviewDecision.set(v.review.decision);
      this.reviewReason.set(v.review.reason);
      this.eventId.set(v.event);
      this.linkTo.set(v.linked);
      if (v.intake) {
        this.officeId.set(v.intake.office);
        this.barangayId.set(v.intake.barangay);
        this.reporter.set(v.intake.reporter);
        this.intakeSource.set(v.intake.source);
      }
      if (v.resource) this.resourceFields.set(v.resource);
      // Its teams have to be on the list: one can be out on a dispatch by now, or taken off.
      const listed = new Set(this.shiftRows().map((r) => r.resource.id));
      if (v.shift && this.canCheckShift() && Object.keys(v.shift.ticks ?? {}).every((id) => listed.has(id))) {
        // Only what the person changed was kept, so it goes over the check as it opens now.
        const kept = v.shift;
        this.openShift();
        this.shiftSource.set(kept.source ?? '');
        this.shiftTicks.update((all) =>
          Object.fromEntries(Object.entries({ ...all, ...kept.ticks }).map(([id, t]) => [id, { ...SHIFT_TICK, ...all[id], ...t }])),
        );
      }
    },
    key: () => 'command:' + this.view + ':' + (this.id() ?? ''),
    ask: () =>
      (this.view === 'intake' && !this.bundle()
        ? 'This report isn’t saved yet.'
        : 'What you entered' + (this.bundle() ? ' for ' + this.bundle()!.incident.ref : '') + ' isn’t saved.') +
      ' Leave this page and discard it?',
  });
  private clear() {
    // What was typed stays in memory for this person; the records do not.
    this.typed.keep();
    this.admissionDraft.set(emptyAdmissionDraft());
    this.missing.set(false);
    this.notMine.set(false);
    this.queueRead = null;
    this.queueCycle = 0;
    this.queueSize = null;
    this.seenCases = new Set();
    this.heardHelp = new Set();
    this.arrivals.set([]);
    this.seenPhases.set(null);
    this.tail = null;
    this.tailTooLong.set(false);
    this.firstPart.set(false);
    this.casesLost.set(false);
    this.casesSaid = '';
    this.byPhase = false;
    this.missedOnce = new Set();
    this.forgetClosed();
    this.closedMore.set(0);
    this.liveCheckedAt.set(null);
    this.liveFailing.set(false);
    this.admissionReview.set(null);
    this.admissionAttested.set(false);
    this.needsEditing.set(false);
    this.needsTried.set(false);
    this.otherTeamsKey = '';
    this.otherTeams.set(null);
    this.otherTeamsLoading.set(false);
    this.outsideDispatch.set(false);
    this.outsideChosen.set([]);
    this.outsideReason.set('');
    this.retryTask = null;
    this.retryAvailable.set(false);
    this.sent = null;
    this.toValidate = null;
    this.plan = null;
    this.teamsUnread.set('');
    this.quickChecks.set({});
    this.keptTeams.set([]);
    this.checking.set(false);
    this.meanwhile.set('');
    this.readPending();
    this.epoch++;
    this.listSequence++;
    this.resourceSequence++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.keys.clear();
    this.legacyRows.set([]);
    this.legacyCursor.set(null);
    this.legacyReason.set('');
    this.context.set(null);
    this.events.set([]);
    this.eventStates.set(NO_STATES);
    this.eventCursor.set(null);
    this.eventId.set(null);
    this.officeId.set('');
    this.barangayId.set('');
    this.reporter.set('');
    this.intakeSource.set('hotline');
    this.cases.set([]);
    this.caseCursor.set(null);
    this.phase.set('');
    this.search.set('');
    this.overview.set(null);
    this.bundle.set(null);
    this.fields.set(emptyCommandFields());
    this.editReason.set('');
    this.triage.set(emptyCommandTriage());
    this.dupRef.set('');
    this.duplicateRow.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.assignments.set([]);
    this.assignmentCursor.set(null);
    this.resources.set([]);
    this.resourcesAt.set('');
    this.resourceCursor.set(null);
    this.selectedResources.set([]);
    this.dispatchLead.set('');
    this.dispatchInstructions.set('');
    this.destination.set('');
    this.suitability.set(false);
    this.cancelReason.set('');
    this.response.set(responseDraft());
    this.handoff.set(null);
    this.handoffDraft.set({ destination_office_id: '', receiver_person_id: '', summary: '', reference: '' });
    this.receiving.set([]);
    this.receivingCursor.set(null);
    this.receivingLoaded.set(false);
    this.nextReview.set(null);
    this.nextReviewChecked.set(false);
    this.reopenTried.set(false);
    this.reviewTried.set(false);
    this.caseMoved.set('');
    this.formTouched = false;
    this.eventScope.set(null);
    this.handoffAgain.set(false);
    this.handoffTried.set(false);
    this.receiverChoices.set([]);
    this.receiversUnread.set('');
    // Names still being read stop here: a picker never stays on "Loading staff…".
    this.receiversLoading.set(false);
    this.staffLoading.set(false);
    this.followers.set([]);
    this.followersState.set('');
    this.cannotFollow.set({});
    this.resourceTried.set(false);
    this.capError.set('');
    this.acknowledgement.set('');
    this.closure.set(closureDraft());
    this.publicMessage.set('');
    this.reviewDecision.set('');
    this.saved.set(null);
    this.finding.set([]);
    this.notFound.set({});
    this.reviewReason.set('');
    this.reviewAttested.set(false);
    this.inspected.set([]);
    this.originalFailures.set([]);
    this.metadataCache.set({});
    this.uploads.set([]);
    this.resource.set(null);
    this.resourceStatus.set(null);
    this.resourceFields.set(resourceDraft());
    this.readiness.set(readinessDraft());
    this.resourceHistory.set([]);
    this.resourceHistoryCursor.set(null);
    this.people.set({});
    this.shiftOpen.set(false);
    this.shiftSource.set('');
    this.shiftTicks.set({});
    this.shiftResult.set(null);
    this.latest.set(null);
    this.latestResource.set(null);
    this.relation.set(null);
    this.reporterContact.set(null);
    this.reporterNote.set('');
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.resourceConflict.set(false);
    this.resourceRequiresReload.set(false);
    this.error.set('');
    this.notice.set('');
    this.supportingError.set('');
    this.resourcesLoading.set(false);
    this.writing.set(false);
    this.uploading.set(false);
    this.busy.set(true);
    this.resetChecks('');
  }
  /** Moves the reader to the message an action produced (Final-QA L-1). */
  private reveal() {
    revealAlert(this.host, this.injector);
  }
  private handle(e: unknown) {
    // QA (10 Dec 2026): a 403 that is a rule about who may act (approving your own closure, an actual receiver or
    // recorder) refuses that one action; the page and its data stay. Only a lost session or lost access clears it.
    if (e instanceof ApiError && e.status === 403 && ACTOR_RULES.includes(e.code)) {
      this.error.set(describeError(e, COMMAND_FIELD_LABELS[this.view]));
      return;
    }
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.clear();
      this.busy.set(false);
      this.error.set(describeError(e));
      return;
    }
    if (e instanceof ApiError && this.view === 'closure' && FOLLOWER_REFUSED.includes(e.code) && this.followerProblem()) {
      this.error.set('Who follows it up: ' + this.followerProblem() + ' Nothing was sent; your entries are kept.');
      return;
    }
    const shortfall = e instanceof ApiError && e.code === 'CAPABILITY_SHORTFALL' ? this.shortfallText(e) : null;
    this.error.set(shortfall ?? describeError(e, COMMAND_FIELD_LABELS[this.view]));
    if (e instanceof ApiError && e.code === 'RESPONDER_EVENT_SCOPE' && this.view === 'dispatch') void this.explainEventScope();
  }
  /**
   * Test matrix E2.6 (24 Dec 2026): "A person you chose isn't assigned to this disaster. Choose another team." named no one,
   * for the only ready team. The dispatch card now names the disaster and the teams, and, when this person may read the
   * Office assignments, the people missing it; with what to do: take them off the team, or add the disaster to their access.
   */
  readonly eventScope = signal<{ disaster: string; teams: { id: string; name: string }[]; people: string[] } | null>(null);
  readonly listWords = listWords;
  teamNames(teams: { name: string }[]) {
    return teams.map((t) => t.name);
  }
  /** Office assignments opens for this person (the link beside the disaster refusal). */
  canOpenOfficeAccess() {
    const me = this.access.current();
    return me.superAdmin || readsOfficeLists(me);
  }
  private readonly officeAccess = inject(OfficeAccessApi);
  async explainEventScope() {
    const i = this.bundle()?.incident,
      epoch = this.epoch;
    if (!i) return;
    const disaster = this.events().find((e) => e.id === i.event_id)?.name ?? 'this disaster',
      picked = this.selectedResources()
        .map((s) => this.resources().find((r) => r.resource.id === s.resource_id))
        .filter((r): r is CommandResourceBundle => !!r),
      teams = picked.map((r) => ({ id: r.resource.id, name: r.resource.name }));
    this.eventScope.set({ disaster, teams, people: [] });
    this.error.set(
      'Someone on ' +
        (listWords(teams.map((t) => t.name)) || 'the teams you chose') +
        ' isn’t assigned to ' +
        disaster +
        ', so nothing was sent. See what to do above Send.',
    );
    const me = this.access.current();
    const domain = domainSpec('command');
    if (!i.event_id || !domain || !(me.superAdmin || readsOfficeLists(me))) return;
    try {
      const { holdings } = await this.officeAccess.holdings(domain, this.controller?.signal);
      if (epoch !== this.epoch) return;
      const people: string[] = [];
      for (const r of picked) {
        const ids =
          r.resource.kind === 'team' ? r.resource.member_person_ids : r.resource.kind === 'vehicle' ? [r.resource.lead_person_id] : [];
        for (const id of ids) {
          const h = holdings.get(id);
          if (h?.extra && !h.extra.includes(i.event_id)) {
            const name = this.people()[r.resource.office_id + '|' + id] || this.knownName(id) || 'A team member';
            people.push(name + ' (' + r.resource.name + ')');
          }
        }
      }
      this.eventScope.update((s) => (s ? { ...s, people } : s));
    } catch {
      // The names are a help; the line above still says what to do.
    }
  }
  private uuid(action: string, payload: unknown) {
    const data = JSON.stringify(payload),
      old = this.keys.get(action);
    if (old?.payload === data) return old.uuid;
    const uuid = crypto.randomUUID();
    this.keys.set(action, { payload: data, uuid });
    return uuid;
  }
  private canWrite(action: string, resource = false) {
    // Test matrix E2.46 (24 Dec 2026): a second press while the first is still saving (a double-click on Approve and
    // close) is ignored; it read as "An earlier command is unresolved" although the first one saved.
    if (this.writing()) return false;
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError()) {
      this.error.set(
        this.pendingHere()
          ? 'Your last action is still unconfirmed, so nothing new was sent. Check it at the top of this page first.'
          : 'This browser doesn’t let the portal store anything, so nothing was sent. Allow this site to store data, then reload the page.',
      );
      return false;
    }
    if (
      (resource && !this.municipal()) ||
      !this.permission(action) ||
      this.busy() ||
      this.writing() ||
      this.uploading() ||
      (resource ? this.resourceConflict() || this.resourceRequiresReload() : this.conflict() || this.requiresReload())
    ) {
      this.error.set(
        'Someone saved a newer version, or you don’t have access to this. Your changes are kept; reload or compare before saving again.',
      );
      return false;
    }
    return true;
  }
  async load() {
    const epoch = this.epoch;
    // FI-7 (24 Dec 2026): the overview keeps its last totals (greyed) while it reloads; a change of person still clears
    // them, and so does a failed read (owner: old figures must never pass for current ones).
    this.error.set('');
    this.missing.set(false);
    this.notMine.set(false);
    this.busy.set(true);
    // N10: true only while the report or team in the address is being read, so only that read can say it is not there.
    let opening = false;
    try {
      const [context, events] = await Promise.all([
        this.api.context(this.controller?.signal),
        this.api.events(undefined, this.controller?.signal),
      ]);
      if (epoch !== this.epoch) return;
      // QA (1 Dec 2026): barangay pickers and ticks read A to Z.
      this.context.set({ ...context, barangays: [...context.barangays].sort((a, b) => a.name.localeCompare(b.name)) });
      this.events.set(events.items);
      this.eventCursor.set(events.next_cursor);
      this.officeId.set(context.offices[0]?.id || '');
      this.barangayId.set(this.context()!.barangays[0]?.id || '');
      // Owner (17 Dec 2026): a new team starts in the MDRRMO, like a new report, when the person has it.
      const teamOffice = context.offices.find((o) => /disaster risk reduction/i.test(o.name))?.id ?? this.officeId();
      // Test matrix E1.5 (24 Dec 2026): a new team served Bacolod (the first barangay A to Z) before anyone chose; it now
      // starts with none chosen, as staff intake does, unless the person covers only one barangay.
      const only = this.context()!.barangays.length === 1 ? [this.context()!.barangays[0].id] : [];
      this.resourceFields.update((r) => ({ ...r, office_id: teamOffice, barangay_ids: only }));
      if (this.view === 'resource-edit' && !this.id()) {
        this.barangaysOpen.set(!only.length);
        this.resourceBaseline.set(JSON.stringify(this.resourceFields()));
      }
      // QA (10 Dec 2026): staff intake starts on "Choose…" for office and barangay, so an SOS is never filed under the
      // first barangay on the list by mistake. A person with only one office or barangay gets it filled in.
      if (this.view === 'intake') {
        // Owner (16 Dec 2026): a report starts with the MDRRMO as the office handling it, when the person has it.
        const mdrrmo = context.offices.find((o) => /disaster risk reduction/i.test(o.name));
        this.officeId.set(context.offices.length === 1 ? context.offices[0].id : (mdrrmo?.id ?? ''));
        this.barangayId.set(this.context()!.barangays.length === 1 ? this.context()!.barangays[0].id : '');
        // FI-39 (24 Dec 2026): from a disaster (`?event=<id>`) a new report starts linked to it; without one, to the one
        // disaster still going on, when the server marks them and exactly one is open.
        void this.readEventStates(epoch);
        this.eventFromAddress();
        const only = onlyOpen(this.events());
        if (only && !this.eventId() && !this.route.snapshot.queryParamMap?.get('event')) this.eventId.set(only);
      }
      if (this.id()) {
        opening = true;
        if (this.view === 'resource-edit') {
          const r = await this.api.getResource(this.id()!, this.controller?.signal);
          if (epoch !== this.epoch) return;
          opening = false;
          this.applyResource(r.resource, r);
          await this.loadResourceHistory();
        } else {
          const b = await this.api.get(this.id()!, this.controller?.signal);
          if (epoch !== this.epoch) return;
          opening = false;
          const step = this.turnStep(b);
          if (step) {
            await this.router.navigate(this.link(step, b.incident.id), { replaceUrl: true }).catch(() => false);
            // The step's own page is open now; when it could not open, the report shows here with its steps.
            if (epoch !== this.epoch) return;
          }
          this.applyCase(b);
          if (this.view === 'dispatch') this.restoreDispatchDraft(b.incident.id);
          // QA (10 Dec 2026): the incident and its step open as soon as the incident loads; its history, teams and
          // handover fill in after (they can take a few seconds), each saying it is loading meanwhile.
          if (this.view !== 'chat') void this.supporting();
        }
      } else if (this.view === 'command') {
        const overview = await this.api.overview(this.controller?.signal);
        if (epoch === this.epoch) {
          this.overview.set(overview);
          this.seenPhases.set({ ...overview.phases });
          this.liveOk();
        }
      } else if (this.view === 'queue') {
        // FI-16 (24 Dec 2026): a link can open the queue on one phase (?phase=closure_review: "Waiting for approval").
        const asked = this.route.snapshot.queryParamMap?.get('phase') ?? '';
        if (['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'].includes(asked))
          this.phase.set(asked as CommandPhase);
        // FI-39 (24 Dec 2026): `?event=<id>` opens the queue on one disaster's reports.
        this.eventFromAddress();
        void this.phaseTotals();
        await this.loadCases();
      } else if (this.view === 'resources') await this.openOnResources();
      if (epoch === this.epoch && this.typed.bringBack()) {
        this.formTouched = true;
        this.notice.set('What you typed before is back. Check it, then save it.');
      }
      if (this.view === 'resource-edit' && epoch === this.epoch) void this.loadStaffChoices(epoch);
    } catch (e) {
      if (epoch === this.epoch && (e as Error)?.name !== 'AbortError') {
        if (this.view === 'command') this.overview.set(null);
        if (opening && noSuchRecord(e)) this.missing.set(true);
        else {
          this.handle(e);
          this.casesLost.set(this.view === 'queue');
          this.notMine.set(opening && e instanceof ApiError && e.status === 403);
        }
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /**
   * 28 Dec 2026: a report that waits for this person opened on what was reported, with "Continue" to press first. It opens on
   * the step it is at. The report itself opens from its own step ("View"), and wherever the address asks for it
   * (`?view=report`) or for its files. An approval keeps its own way in: who may approve is known only once it is read.
   */
  private turnStep(b: CommandBundle): string | null {
    const asked = this.route.snapshot.queryParamMap;
    if (this.view !== 'incident' || asked?.get('view') === 'report' || asked?.get('files')) return null;
    // What was typed on the report before the page had to clear itself comes back there.
    if (this.typedKeep.record(this.access.current().id, 'command:incident') === b.incident.id) return null;
    const step = this.nextStep(b.incident);
    return step === 'closure-review' ? null : step;
  }
  /** The severity before anyone has rated it: what was reported, and Critical for an SOS. */
  private reportedSeverity(i: CommandCase): CommandSeverity {
    return i.assessment?.type === 'sos' ? 'critical' : (i.assessment?.reported_urgency ?? 'unknown');
  }
  /** The person chose the severity themselves on this form. */
  private readonly severityPicked = signal(false);
  /** The severity shown is still the reported one, so the form says where it comes from. */
  readonly severityReported = computed(() => {
    const i = this.bundle()?.incident,
      saved = i?.triage?.severity;
    return !!i && !this.severityPicked() && (!saved || saved === 'unknown') && this.triage().severity !== 'unknown';
  });
  /** A duplicate or a report nobody acts on isn't rated, so its form doesn't ask how serious it is. */
  readonly asksSeverity = computed(() => !noTeamOutcome(this.triage().decision));
  /** The review form as it opens on this incident. */
  private triageOf(b: CommandBundle): CommandTriage {
    const t = b.incident.triage;
    // Flow 2 review (16 Dec 2026): a report not yet reviewed starts with no decision chosen ("Needs more info" was
    // preselected, so an SOS opened on the wrong answer).
    if (!t) return { ...emptyCommandTriage(), decision: '' as CommandTriage['decision'], severity: this.reportedSeverity(b.incident) };
    const form = Object.fromEntries(
      Object.keys(emptyCommandTriage()).map((k) => [k, structuredClone(t[k as keyof CommandTriage])]),
    ) as unknown as CommandTriage;
    // Owner (16 Dec 2026): a report waiting for more information opens with no decision picked, so staff choose again
    // (Validate to move on) instead of saving "needs more info" a second time. The rest of the saved review stays.
    return t.decision === 'needs_information'
      ? {
          ...form,
          decision: '' as CommandTriage['decision'],
          severity: form.severity === 'unknown' ? this.reportedSeverity(b.incident) : form.severity,
        }
      : form;
  }
  /** The closure form as it opens on this incident. */
  private closureOf(b: CommandBundle): ClosureDraft {
    const c = b.incident.closure;
    if (c)
      return {
        outcome: c.outcome,
        summary: c.summary,
        people: c.people,
        evidence_ids: [...c.evidence_ids],
        exception: c.exception,
        handoff_required: c.handoff_required,
        no_handoff_reason: c.no_handoff_reason,
        followup_owner_person_id: c.followup_owner_person_id,
        followup: c.followup,
        ...(c.arrival_places ? { arrival_places: structuredClone(c.arrival_places) } : {}),
      };
    // Test matrix E2.40, E2.42 / FI-16 (24 Dec 2026): a report handed over to another office starts on "Yes": the
    // server refuses "No" once a handover was asked for, and it said to wait although the office had confirmed.
    return handedOver(b.incident) ? { ...closureDraft(), handoff_required: true, no_handoff_reason: '' } : closureDraft();
  }
  private applyCase(b: CommandBundle) {
    this.formTouched = false;
    this.caseMoved.set('');
    this.admissionReview.set(null);
    this.admissionAttested.set(false);
    this.resourceSequence++;
    this.resourcesLoading.set(false);
    this.dispatchTried.set(false);
    this.eventScope.set(null);
    this.cancelTried.set(false);
    this.followReport(b);
    this.bundle.set(structuredClone(b));
    this.fields.set(structuredClone(b.incident.assessment));
    this.officeId.set(b.incident.office_id);
    this.barangayId.set(b.incident.barangay_id);
    this.eventId.set(b.incident.event_id);
    this.linkTo.set(b.incident.event_id);
    this.disasterNote.set('');
    this.editReason.set('');
    this.triage.set(this.triageOf(b));
    this.severityPicked.set(false);
    this.quickChecks.set({});
    this.keptTeams.set([]);
    this.moreFit.set(false);
    this.teamsUnread.set('');
    this.verifyTried.set(false);
    this.dupRef.set(this.triage().duplicate_of ?? '');
    this.response.set(responseDraft());
    this.responseTried.set(false);
    // QA (10 Dec 2026): the dispatch's "Going to" starts from where the report says it is; staff can change it.
    if (!this.destination()) this.destination.set(b.incident.assessment.location?.description ?? '');
    // 28 Dec 2026: so do the team's instructions, also when the report was checked earlier or by somebody else.
    if (this.view === 'dispatch') this.fillInstructions();
    this.closure.set(this.closureOf(b));
    this.refilled = '';
    this.closureMine = new Set();
    this.admissionDraft.set(emptyAdmissionDraft());
    this.metadataCache.update((all) => ({ ...all, ...Object.fromEntries(b.evidence.map((e) => [e.id, e])) }));
    this.inspected.set([]);
    this.originalFailures.set([]);
    this.reviewAttested.set(false);
    this.suitability.set(false);
    this.resetChecks('review-');
    this.resetChecks('dispatch-');
    this.latest.set(null);
    this.conflict.set(false);
    this.selectedResources.set([]);
    this.resources.set([]);
    this.resourcesAt.set('');
    this.resourceCursor.set(null);
    this.relation.set(null);
    this.handoff.set(null);
    this.reviewReason.set('');
    // E2E (10 Dec 2026): the reviewer chooses (no "Return" by default). E2E round 7 (11 Dec 2026): never a preselected
    // decision; a closed incident shows its decision read only, and reopening it is a separate action (reopen()).
    this.reviewDecision.set('');
    this.reopening.set(false);
    this.publicMessage.set('');
    // An uploaded file is attached once its step is sent; a reload drops what was not sent. Only uploads still waiting
    // or refused stay, to retry.
    this.uploads.update((rows) => (rows.some((j) => j.state === 'uploaded') ? rows.filter((j) => j.state !== 'uploaded') : rows));
    this.typed.settled();
  }
  async supporting() {
    const epoch = this.epoch;
    this.supportingError.set('');
    this.supportingLoading.set(true);
    try {
      await Promise.all([
        this.loadHistory(),
        this.loadAssignments(),
        this.loadHandoff(),
        ...(['resources', 'dispatch'].includes(this.view) ? [this.loadResources()] : []),
      ]);
      if (epoch === this.epoch) this.resolveDecider();
    } catch (e) {
      if (epoch === this.epoch) this.supportingError.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.supportingLoading.set(false);
    }
  }
  async moreEvents() {
    const cursor = this.eventCursor();
    if (!cursor || this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const r = await this.api.events(cursor, this.controller?.signal);
      if (epoch === this.epoch) {
        this.events.update((rows) => [...rows, ...r.items]);
        this.eventCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async loadCases(more = false) {
    const epoch = this.epoch,
      sequence = ++this.listSequence;
    this.busy.set(true);
    const cursor = more ? (this.caseCursor() ?? undefined) : undefined;
    let look = false;
    try {
      const r = await this.api.list(this.queueQuery(cursor), this.controller?.signal);
      if (epoch === this.epoch && sequence === this.listSequence) {
        this.cases.set(more ? [...this.cases(), ...r.items] : r.items);
        this.caseCursor.set(r.next_cursor);
        this.casesGood();
        // A first page (load, filter change or Reload queue) is a fresh look: nothing is new, and the end is found again.
        if (!more) {
          this.seenCases = new Set(r.items.map((c) => c.id));
          this.arrivals.set([]);
          this.tail = null;
          this.tailTooLong.set(false);
          this.queueCycle = 0;
          this.queueSize = r.next_cursor ? null : r.items.length;
          this.missedOnce = new Set();
          this.lookedAt = Date.now() - 60_000;
          this.forgetClosed();
          this.liveOk();
          look = !!r.next_cursor;
          this.firstPart.set(look);
          if (!look) this.byPhase = false;
        } else for (const c of r.items) if (!this.arrivalIds().has(c.id)) this.seenCases.add(c.id);
        if (!r.next_cursor) {
          this.tail = { cursor };
          this.tailTooLong.set(false);
          this.firstPart.set(false);
          this.queueSize = this.cases().length;
        }
        this.hearHelp();
      }
    } catch (e) {
      if (epoch === this.epoch) {
        const newest = sequence === this.listSequence;
        this.handle(e);
        this.casesSaid = this.error();
        if (newest) this.casesLost.set(true);
      }
    } finally {
      if (epoch === this.epoch && sequence === this.listSequence) this.busy.set(false);
    }
    if (look) void this.baseline();
  }
  /** P3-7 (26 Dec 2026): when the teams of the chosen barangay were read; '' until they were. */
  readonly resourcesAt = signal('');
  /** What the page says about a list of teams that could not be read; it goes with the next good one. */
  private resourcesSaid = '';
  async loadResources(more = false) {
    const epoch = this.epoch,
      sequence = ++this.resourceSequence;
    if (!this.barangayId() && !this.allBarangays()) return;
    this.busy.set(true);
    if (!more) this.resourcesLoading.set(true);
    if (this.resourcesSaid && this.error() === this.resourcesSaid) this.error.set('');
    this.resourcesSaid = '';
    try {
      const r = this.allBarangays()
        ? { items: await this.everyTeam(), next_cursor: null }
        : await this.api.resources(this.barangayId(), more ? (this.resourceCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && sequence === this.resourceSequence) {
        // S2.39: teams chosen from outside this barangay stay on the list.
        const kept = more ? [] : this.outsideChosen().filter((o) => !r.items.some((x) => x.resource.id === o.resource.id));
        this.resources.set(more ? [...this.resources(), ...r.items] : [...r.items, ...kept]);
        this.resourceCursor.set(r.next_cursor);
        if (!more) {
          this.resourcesAt.set(new Date().toISOString());
          this.applyKeptSelection();
        }
      }
    } catch (e) {
      if (epoch === this.epoch && sequence === this.resourceSequence) {
        this.handle(e);
        // The teams read before stay on the list, and the reason says from when they are.
        if (!more && this.view === 'resources' && this.resources().length) this.error.update((x) => x + shownFrom(this.resourcesAt()));
        this.resourcesSaid = this.error();
      }
    } finally {
      if (epoch === this.epoch && sequence === this.resourceSequence) {
        this.busy.set(false);
        this.resourcesLoading.set(false);
      }
    }
  }
  /**
   * Flow 2 review (16 Dec 2026): a team's readiness is checked on Dispatch itself, in the team's card, instead of on
   * another page with its own steps. The check starts as Available, timed now for 24 hours, as the resource page does.
   */
  readonly checkingTeam = signal<string | null>(null);
  openCheck(r: CommandResourceBundle) {
    this.applyResource(r.resource, r);
    // Who said it is ready was written on Check the report already.
    const source = this.keptTeams().find((k) => k.resource_id === r.resource.id)?.source;
    this.readiness.update((d) => ({ ...d, state: 'available', ...(source ? { source } : {}) }));
    this.checkingTeam.set(r.resource.id);
  }
  closeCheck() {
    this.checkingTeam.set(null);
  }
  /** E2E (10 Dec 2026): Dispatch opens again with what the person had typed before "Check readiness". */
  private restoreDispatchDraft(incident: string) {
    const d = this.drafts.take(this.access.current().id, incident);
    if (!d) return;
    this.dispatchInstructions.set(d.instructions);
    this.destination.set(d.destination);
    this.dispatchLead.set(d.lead);
    this.restoreSelection = d.resources;
    // Only filled in from the report: nothing of the person's own is lost when they leave.
    if (d.filled) return this.typed.settled();
    this.formTouched = true;
    this.typed.touch();
  }
  /**
   * Teams chosen before this step opened that can't be ticked yet: they need a check, went out or left the list. They were
   * dropped without a word, under a note that said to press Send.
   */
  readonly keptTeams = signal<KeptTeam[]>([]);
  private readonly keptWaiting = computed(() => this.keptTeams().filter((k) => !this.resourceSelected(k.resource_id)));
  /** One line for each: which team, why it isn't ticked, and what to do. */
  readonly keptLines = computed(() =>
    this.keptWaiting().map((k) => {
      const r = this.resources().find((x) => x.resource.id === k.resource_id),
        chosen = 'You chose ' + (r?.resource.name || k.name || 'a team') + '. ';
      // The list can have more pages: it is only said to be missing once all of them were read.
      if (!r)
        return (
          chosen +
          (this.resourceCursor()
            ? 'It is further down the list: press Load more resources.'
            : 'It isn’t on this list now. Choose a team below.')
        );
      const away = this.busyElsewhere(r);
      if (away) return chosen + away + ', so it can’t go. Choose another team.';
      if (!r.readiness_current)
        return (
          chosen +
          this.teamWhy(r) +
          (r.reason === 'canonical_readiness_dependency_unavailable'
            ? ''
            : this.canCheckShift()
              ? ' Save its readiness check below; the team is then ticked.'
              : ' Ask staff who cover the whole municipality to check it, or choose another team.')
        );
      return chosen + (this.teamWhy(r) ? this.teamWhy(r) + ' Choose another team.' : 'It is ready now: tick it below.');
    }),
  );
  /** A chosen team's card has to be in sight: the group of teams that need a check is open. */
  readonly keptStale = computed(() => {
    const ids = new Set(this.keptWaiting().map((k) => k.resource_id));
    return this.staleTeams().find((r) => ids.has(r.resource.id)) ?? null;
  });
  private openKeptCheck() {
    const r = this.keptStale();
    if (r && this.view === 'dispatch' && this.canCheckShift()) this.openCheck(r);
  }
  /** The teams chosen, for the next step or a newer copy of the report: ticked ones, and those that wait to be ticked. */
  private chosenTeams(): KeptTeam[] {
    const ticked = this.selectedResources().map((s) => {
      const r = this.resources().find((x) => x.resource.id === s.resource_id),
        source = r && !r.readiness_current ? this.quickCheck(s.resource_id).source.trim() : '';
      return { resource_id: s.resource_id, quantity: s.quantity, ...(r ? { name: r.resource.name } : {}), ...(source ? { source } : {}) };
    });
    return [...ticked, ...this.keptWaiting()];
  }
  /** The kept draft's teams, once the list has loaded: each one still ready and free, at most as many as are free. */
  private applyKeptSelection() {
    const kept = this.restoreSelection;
    if (!kept) return;
    this.restoreSelection = null;
    const rows = kept.flatMap((k) => {
      const r = this.resources().find((x) => x.resource.id === k.resource_id);
      return r && this.tickable(r) ? [{ r, quantity: Math.min(k.quantity, this.freeNow(r)) }] : [];
    });
    this.selectedResources.set(
      rows.map(({ r, quantity }) => ({ resource_id: r.resource.id, expected_version: r.resource.version, quantity })),
    );
    for (const { r } of rows) void this.resolveRoster(r);
    if (this.dispatchLead() && !this.dispatchLeads().includes(this.dispatchLead())) this.dispatchLead.set('');
    this.defaultLead();
    // On Check the report the teams stand right there with their quick check, and saving says what is missing.
    this.keptTeams.set(this.view === 'dispatch' ? kept.filter((k) => !rows.some((x) => x.r.resource.id === k.resource_id)) : []);
    this.openKeptCheck();
  }
  /** Owner (17 Dec 2026): the team lead starts as the lead of the first team ticked (every team has one), not picked by hand. */
  private defaultLead() {
    if (this.dispatchLead()) return;
    // DR-11: the first ticked team's lead who is free, else the first one (a vehicle or equipment has no lead).
    const leads = this.dispatchLeads(),
      lead = leads.find((id) => !this.busyWith(id)) ?? leads[0];
    if (lead) this.dispatchLead.set(lead);
  }
  /**
   * 28 Dec 2026: Teams & assets opens on every team of the person's offices, not on one barangay's: who can go out is
   * asked for the whole town first. Someone with one barangay gets that one.
   */
  private openOnResources() {
    const mine = this.context()?.barangays ?? [];
    this.barangayId.set(mine.length === 1 ? mine[0].id : '');
    return this.loadResources();
  }
  /** "All barangays" on Teams & assets; anywhere else no barangay means that none is chosen yet. */
  readonly allBarangays = computed(() => this.view === 'resources' && !this.barangayId() && (this.context()?.barangays.length ?? 0) > 1);
  /**
   * Every team, by name. The server lists teams for one barangay: those that serve it and (`area: 'other'`) those that
   * don't. Both lists to their last page are all of them; a page can be short, so only the cursor says when it ends.
   */
  private async everyTeam(): Promise<CommandResourceBundle[]> {
    const any = this.context()!.barangays[0].id,
      found = new Map<string, CommandResourceBundle>();
    for (const area of [undefined, 'other'] as const) {
      const read = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await this.api.resources(any, cursor, this.controller?.signal, area);
        for (const r of page.items) found.set(r.resource.id, r);
        cursor = page.next_cursor && !read.has(page.next_cursor) ? page.next_cursor : undefined;
        if (cursor) read.add(cursor);
      } while (cursor);
    }
    return [...found.values()].sort((a, b) => a.resource.name.localeCompare(b.resource.name));
  }
  changeResourceBarangay(id: string) {
    this.barangayId.set(id);
    this.resources.set([]);
    this.resourcesAt.set('');
    this.resourceCursor.set(null);
    this.selectedResources.set([]);
    this.dispatchLead.set('');
    void this.loadResources();
  }
  /** The newest closure the reviewer sent back, if it was not proposed again since: its reason and the proposal it
   * returned, so the closure step says why and starts from the earlier answers (test matrix A6). */
  readonly sentBack = computed(() => {
    const b = this.bundle();
    if (!b || b.incident.closure || !['received', 'responding', 'dispatched'].includes(b.incident.phase)) return null;
    const h = [...this.history()].sort((x, y) => y.recorded_at.localeCompare(x.recorded_at));
    const at = h.findIndex((x) => x.action === 'review');
    if (at < 0 || h.slice(0, at).some((x) => x.action === 'closure')) return null;
    const r = h[at];
    if (r.snapshot.phase === 'closed' || (r.snapshot.phase === 'received' && !r.snapshot.triage)) return null;
    return { reason: r.source, at: r.occurred_at, prev: h.slice(at + 1).find((x) => x.action === 'closure')?.snapshot.closure ?? null };
  });
  /** The send-back whose answers this form already took: a box cleared since then stays empty. */
  private refilled = '';
  /** The boxes of the closure this person filled in or answered, also when the answer is the one the form opened on. */
  private closureMine = new Set<keyof ClosureDraft>();
  /**
   * After a send-back the closure form takes the returned proposal's answers, once, and only in the boxes this person has
   * not filled in: the history can arrive after they started typing (25 Dec 2026: their new count became the refused one).
   */
  private refillReturned() {
    const back = this.sentBack(),
      c = back?.prev,
      b = this.bundle();
    if (!back || !c || !b || this.refilled === back.at) return;
    this.refilled = back.at;
    const kept = new Set(b.evidence.map((e) => e.id)),
      mine = this.closure();
    this.closure.set({
      ...keepTyped(this.closureOf(b), mine, {
        outcome: c.outcome,
        summary: c.summary,
        people: c.people,
        evidence_ids: c.evidence_ids.filter((id) => kept.has(id)),
        exception: c.exception,
        // Handed over since: the server refuses "No" (see `closureOf`).
        handoff_required: c.handoff_required || handedOver(b.incident),
        no_handoff_reason: c.no_handoff_reason,
        followup_owner_person_id: c.followup_owner_person_id,
        followup: c.followup,
        ...(c.arrival_places ? { arrival_places: structuredClone(c.arrival_places) } : {}),
      }),
      ...Object.fromEntries([...this.closureMine].map((k) => [k, mine[k]])),
    });
  }
  /**
   * The incident's log. The server pages from the oldest, so it is read on to its last page, as a team's history is
   * (25 Dec 2026: past 25 entries the send-back, the earlier answers, "So far" and who proposed the closure were old or
   * missing). What the page fills in from the log waits for its newest entries.
   */
  async loadHistory(more = false) {
    const id = this.bundle()?.incident.id,
      epoch = this.epoch,
      version = this.bundle()?.incident.version;
    if (!id) return;
    this.historyLost.set(false);
    try {
      const rows = more ? [...this.history()] : [];
      let cursor = more ? this.historyCursor() : null;
      for (let i = 0; i < HISTORY_PAGES; i++) {
        const r = await this.api.history(id, cursor ?? undefined, this.controller?.signal);
        if (epoch !== this.epoch || this.bundle()?.incident.version !== version) return;
        rows.push(...r.items);
        cursor = r.next_cursor;
        if (!cursor) break;
      }
      this.history.set(rows);
      this.historyCursor.set(cursor);
      if (cursor) return;
      this.suggestResponse();
      this.refillReturned();
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else {
          this.historyLost.set(true);
          this.supportingError.set('The timeline could not be read. ' + describeError(e));
        }
      }
    }
  }
  async loadAssignments(more = false) {
    const id = this.bundle()?.incident.id,
      epoch = this.epoch,
      version = this.bundle()?.incident.version;
    if (!id) return;
    try {
      const r = await this.api.assignments(id, more ? (this.assignmentCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && this.bundle()?.incident.version === version) {
        this.assignments.set(more ? [...this.assignments(), ...r.items] : r.items);
        this.assignmentCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else this.supportingError.set('The teams sent to this incident could not be read. ' + describeError(e));
      }
    }
  }
  async loadHandoff() {
    const id = this.bundle()?.incident.id,
      epoch = this.epoch,
      version = this.bundle()?.incident.version;
    if (!id) return;
    try {
      const r = await this.api.getHandoff(id, this.controller?.signal);
      if (epoch === this.epoch && this.bundle()?.incident.version === version) {
        this.handoff.set(r);
        // The sent handover names who receives it (E2.34); their name is looked up once when not already known.
        const h = r.handoff;
        // Only in an office this person works with: the server refuses the lookup for any other office.
        if (
          h &&
          !this.receiverName(h.receiver_person_id, h.destination_office_id) &&
          this.context()?.offices.some((o) => o.id === h.destination_office_id)
        )
          void this.resolvePerson(h.receiver_person_id, h.destination_office_id);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else this.supportingError.set('The handover could not be read. ' + describeError(e));
      }
    }
  }
  async executeCase(kind: string, action: string, payload: object, task: (key: CommandKey) => Promise<CommandBundle>) {
    const b = this.bundle();
    if (!b || !this.canWrite(action)) return;
    const key = {
      expected_version: b.incident.version,
      client_uuid: this.uuid(kind, { expected_version: b.incident.version, ...payload }),
    };
    await this.command(
      kind,
      b.incident.id,
      key.client_uuid,
      () => task(key),
      async (result) => {
        // Check and send: the team's part follows by itself, so the check's own note and next page wait for it.
        if (kind === 'verify' && this.plan) {
          this.plan.checked = true;
          this.applySaved(kind, b, result);
          this.overview.set(null);
          this.keys.clear();
          this.notice.set('');
          return;
        }
        // QA (1 Dec 2026): the toast first, so a page that fails to redraw afterwards still says the action was saved.
        // 29 Dec 2026: in the words of the card, so the corner too says who acts next (who approves, who confirms, whom to call).
        const text = savedText(kind, result.incident, b.incident.phase);
        this.toasts.success(text);
        if (kind === 'dispatch') this.drafts.clear();
        this.applySaved(kind, b, result);
        // QA (10 Dec 2026): after Validate or Dispatch, open the next step instead of leaving the finished form on screen.
        // Owner (16 Dec 2026): Next always moves on. A report that needs more information opens the chat with the
        // resident (where the information comes from); a duplicate or not-actionable one opens Close the incident, even
        // though its phase stays Received.
        const decision = result.incident.triage?.decision;
        const next =
          kind === 'verify' && decision === 'needs_information'
            ? this.chatTab(result.incident.id)
              ? 'chat'
              : null
            : kind === 'verify' || kind === 'dispatch'
              ? this.caseNext(result.incident.phase, decision)
              : null;
        // E2E (10 Dec 2026): the same result in the card where the action was done, with what comes next. E2E (11 Dec
        // 2026): kept until the next action, also on the screen the page opens next for this incident (no timer); round
        // 7: only there, so another action's screen does not repeat it.
        this.saved.set({ view: this.view, kind, text });
        this.savedNotes.keep({ person: this.actor(), incident: result.incident.id, kind, view: next ?? this.view, text });
        this.overview.set(null);
        // QA (10 Dec 2026): the saved incident is already on the page, so the next step opens without a manual reload.
        this.keys.clear();
        this.notice.set('');
        await this.supporting();
        if (next) void this.router.navigate(this.link(next, result.incident.id)).catch(() => {});
      },
      (e) => {
        if (kind === 'dispatch' && this.plan) this.error.set('The team or the report changed at that moment.');
        else this.clash(kind, b, e);
      },
    );
  }
  /**
   * The incident as just saved. The center admission is confirmed in the middle of the closure (or an update), and the
   * other way round: saving one keeps what is typed on the other (25 Dec 2026; confirming emptied the closure).
   */
  private applySaved(kind: string, was: CommandBundle, now: CommandBundle) {
    const admission = this.admissionDraft();
    if (kind === 'admission') this.putTypedOn(was, now, emptyAdmissionDraft(), ['response', 'closure', 'public_message']);
    else this.applyCase(now);
    if (['response', 'handoff'].includes(kind) && admissionTyped(admission)) {
      this.admissionDraft.set(admission);
      this.typed.touch();
    }
    this.formTouched = this.typed.dirty();
    // Nothing else was typed: what the page fills in next is its own again.
    if (!this.formTouched) this.typed.settled();
  }
  /**
   * A save made on an older copy (I2, I3, 25 Dec 2026): said once, in the card with both ways on, not in a line that says
   * to reload. A dispatch, or a cancelled one, can also be refused over a team; then the incident never changed.
   */
  private clash(kind: string, b: CommandBundle, e: unknown) {
    if (!(e instanceof ApiError) || e.code !== 'VERSION_CONFLICT') {
      this.conflict.set(true);
      return;
    }
    this.error.set('');
    if (kind === 'dispatch' || kind === 'cancel') void this.teamClash(kind, b);
    else this.conflict.set(true);
  }
  /**
   * I3: reads the incident again. Changed: the usual card. Unchanged: a team is what changed, so those teams are read
   * again, the ones still free stay ticked, and the line names the team. Nothing was sent, and nothing typed is lost.
   */
  private async teamClash(kind: 'dispatch' | 'cancel', b: CommandBundle) {
    const epoch = this.epoch,
      moved = () => epoch !== this.epoch || this.bundle() !== b;
    this.busy.set(true);
    try {
      const fresh = await this.api.get(b.incident.id, this.controller?.signal);
      if (moved()) return;
      if (fresh.incident.version !== b.incident.version) {
        this.latest.set(fresh);
        this.conflict.set(true);
        return;
      }
      const picked = this.selectedResources(),
        out = this.assignments().find((a) => a.id === b.incident.active_assignment_id)?.resources ?? [],
        ids = (kind === 'dispatch' ? picked : out).map((r) => r.resource_id),
        read = await Promise.all(
          ids.map((id) =>
            Promise.resolve()
              .then(() => this.api.getResource(id, this.controller?.signal))
              .catch(() => null),
          ),
        );
      if (moved()) return;
      const got = read.filter((r): r is CommandResourceBundle => !!r),
        swap = (list: CommandResourceBundle[]) => list.map((x) => got.find((r) => r.resource.id === x.resource.id) ?? x);
      this.resources.update(swap);
      this.outsideChosen.update(swap);
      if (kind === 'cancel') {
        this.error.set(
          'A team on this dispatch was changed by someone else, so nothing was cancelled. Your reason is kept. Press Cancel the dispatch again.',
        );
        return;
      }
      const free = (r: CommandResourceBundle) => r.readiness_current && r.available_quantity >= 1,
        gone = got.filter((r) => !free(r)),
        changed = got.filter(
          (r) => free(r) && picked.find((s) => s.resource_id === r.resource.id)?.expected_version !== r.resource.version,
        );
      this.selectedResources.set(
        picked.flatMap((s) => {
          const r = got.find((x) => x.resource.id === s.resource_id);
          if (!r) return [s];
          return free(r) ? [{ ...s, expected_version: r.resource.version, quantity: Math.min(s.quantity, r.available_quantity) }] : [];
        }),
      );
      for (const r of changed) void this.resolveRoster(r);
      if (!this.dispatchLeads().includes(this.dispatchLead())) this.dispatchLead.set('');
      this.defaultLead();
      // The person confirmed these teams as they were; a changed one is confirmed again.
      this.suitability.set(false);
      this.resetChecks('dispatch-');
      const names = (rows: CommandResourceBundle[]) => listWords(rows.map((r) => r.resource.name));
      this.error.set(
        [
          changed.length
            ? names(changed) + ' changed since you picked ' + (changed.length === 1 ? 'it.' : 'them.')
            : gone.length
              ? ''
              : 'A team you picked changed.',
          gone.length
            ? names(gone) +
              (gone.length === 1
                ? ' can’t be sent now, so it is no longer ticked: it is out or needs a new check.'
                : ' can’t be sent now, so they are no longer ticked: they are out or need a new check.')
            : '',
          'Nothing was sent, and your instructions are kept. Check the teams and press Send again.',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch {
      // The incident could not be read: the card's own button tries again.
      if (!moved()) this.conflict.set(true);
    } finally {
      if (epoch === this.epoch) {
        this.busy.set(false);
        this.reveal();
      }
    }
  }
  /** Add the report pressed with boxes empty: those boxes turn red and one line names them (test matrix A8). */
  readonly intakeTried = signal(false);
  private readonly intakeMissing = computed(() => {
    const f = this.fields();
    const all: [string, string, boolean][] = [
      ['office', 'Office handling it', !this.officeId()],
      ['barangay', 'Barangay', !this.barangayId()],
      ['title', 'Short title', !f.title?.trim()],
      ['description', 'What they said', !f.description?.trim()],
      ['reporter', 'Who reported it', !this.reporter().trim()],
      ['place', 'Place or landmark', !f.location?.description?.trim()],
      ['call-needs', 'What they need', this.callConfirmed() && this.permission('Verify') && !this.callNeeds().length],
    ];
    return all.filter((m) => m[2]);
  });
  readonly intakeBad = computed<ReadonlySet<string>>(() => new Set(this.intakeTried() ? this.intakeMissing().map((m) => m[0]) : []));
  async create() {
    if (this.bundle() || !this.canWrite('Edit')) return;
    const miss = this.intakeMissing();
    if (miss.length) {
      this.intakeTried.set(true);
      this.error.set('Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '.');
      return;
    }
    this.intakeTried.set(false);
    this.callFollowUp.set(null);
    const body = {
        office_id: this.officeId(),
        barangay_id: this.barangayId(),
        event_id: this.eventId(),
        reporter: this.reporter(),
        source: this.intakeSource(),
        data: structuredClone(this.fields()),
      },
      client_uuid = this.uuid('create', body),
      // FI-4 (24 Dec 2026): "I confirmed it on the call" validates the report as it is saved, then opens Dispatch.
      chain = this.callConfirmed() && this.permission('Verify');
    await this.command(
      'create',
      null,
      client_uuid,
      () => this.api.create({ ...body, client_uuid }),
      (r) => this.reportSaved(r, chain),
    );
    await this.validateSaved();
  }
  /** A new report is saved, whether its answer came at once, on a second try or by a check: its number, and what is next. */
  private reportSaved(r: CommandBundle, confirmed = false) {
    const i = r.incident,
      more = this.meanwhile().trim(),
      // Found by a check later on, a colleague may have gone on with it already.
      waiting = i.phase === 'received',
      chain = confirmed && waiting && !more;
    // RG4h: what else the caller said opens in the report's own form, to look over and save; it is not checked before that.
    if (more)
      this.typedKeep.put(this.access.current().id, 'command:incident:' + i.id, [
        { path: ['fields', 'description'], value: this.withMeanwhile(i.assessment.description) },
        { path: ['edit_reason'], value: 'The caller said more while the report was being saved.' },
      ]);
    this.meanwhile.set('');
    this.applyCase(r);
    this.toasts.success(
      'Incident report ' + i.ref + ' saved.' + (chain || !waiting ? '' : ' Validate it next; nothing is dispatched yet.'),
    );
    this.error.set('');
    if (chain) {
      this.toValidate = r;
      return;
    }
    // QA (10 Dec 2026): open the new report, so its next step is one click away. FI-4: that is Validate for someone
    // who can validate (the toast said "Validate it next" but the read-only view opened).
    const next = waiting && !more && this.permission('Verify') ? 'validate' : 'incident';
    this.savedNotes.keep({
      person: this.actor(),
      incident: i.id,
      kind: 'create',
      view: next,
      text: 'Report ' + i.ref + ' saved.' + (waiting ? ' Nothing is dispatched yet.' : ''),
    });
    void this.router.navigate(this.link(next, i.id)).catch(() => {});
  }
  /** FI-4: a report confirmed on the call is validated right after it is saved, also when that took a second try or a check. */
  private toValidate: CommandBundle | null = null;
  private async validateSaved() {
    const r = this.toValidate;
    this.toValidate = null;
    if (r) await this.validateFromCall(r);
  }
  /** FI-4: the intake's "I confirmed it on the call" tick; only someone who can validate sees it. */
  readonly callConfirmed = signal(false);
  /** S2.39: the needs the officer ticked under it; null while they follow what the report suggests. */
  readonly callNeedsPicked = signal<CommandNeed['capability'][] | null>(null);
  readonly callNeeds = computed(() => this.callNeedsPicked() ?? suggestedNeeds(this.fields()));
  toggleCallNeed(c: CommandNeed['capability'], on: boolean) {
    const now = this.callNeeds().filter((x) => x !== c);
    this.callNeedsPicked.set(on ? this.capabilities.filter((x) => x === c || now.includes(x)) : now);
  }
  /** FI-4: the report was saved but validating it right after did not go through; the page links to Validate. */
  readonly callFollowUp = signal<{ id: string; ref: string } | null>(null);
  /** FI-4: one press for a phoned-in SOS: type SOS and urgency Critical. */
  markSos() {
    this.setFields({ ...this.fields(), type: 'sos', reported_urgency: 'critical' });
  }
  /** What the officer confirmed on the call, as Validate would ask for it: the needs they ticked, the officer as the source. */
  callTriage(i: CommandCase, needs: CommandNeed['capability'][] = this.callNeeds()): CommandTriage {
    const a = i.assessment,
      who = this.access.current().name;
    return {
      ...emptyCommandTriage(),
      decision: 'validate',
      severity: a.type === 'sos' ? 'critical' : a.reported_urgency,
      source: 'Hotline call, confirmed by ' + who,
      notes: 'Confirmed on the call by ' + who + ' while adding the report.',
      location_reviewed: true,
      source_checked: true,
      needs_reviewed: true,
      duplicates_checked: true,
      // S2.39: one line per need ticked; how many people each is for is what the caller said (at least 1). Transport and
      // fire are one vehicle (suggestedNeed).
      requirements: (needs.length ? needs : suggestedNeeds(a)).map((capability) => suggestedNeed(capability, a.people ?? 1)),
    };
  }
  private async validateFromCall(r: CommandBundle) {
    if (this.bundle()?.incident.id !== r.incident.id) return;
    this.triage.set(this.callTriage(r.incident));
    const problems = this.triageProblems();
    if (!problems.length) {
      const triage = structuredClone(this.triage());
      // executeCase opens Dispatch when it is saved (caseNext), with the "validated" note there. The team's instructions
      // start from what the caller just said.
      if (this.permission('Dispatch')) {
        this.dispatchInstructions.set(suggestedInstructions(r.incident.assessment));
        this.destination.set(r.incident.assessment?.location?.description ?? '');
        this.holdDispatch(true);
      }
      await this.executeCase('verify', 'Verify', { triage }, (key) => this.api.verify(r.incident.id, { ...key, triage }));
    }
    const now = this.bundle();
    if (now?.incident.id !== r.incident.id) return;
    if (now.incident.phase !== 'received') {
      // Validated, but this person cannot dispatch: the report's own page, not the intake form.
      if (!this.caseNext(now.incident.phase, now.incident.triage?.decision))
        void this.router.navigate(this.link('incident', now.incident.id)).catch(() => {});
      return;
    }
    const why = problems.length ? problems.join(' ') : this.error();
    this.callFollowUp.set({ id: r.incident.id, ref: r.incident.ref });
    this.error.set(
      'Report ' + r.incident.ref + ' was saved, but it was not validated' + (why ? ': ' + why : '.') + ' Open Validate to finish it.',
    );
  }
  newIntake() {
    if (this.busy() || this.writing()) return;
    this.readPending();
    // A new report with no answer yet keeps its form until it is known whether it was saved.
    if (!this.bundle() && (this.pendingHere() || this.pendingStorageError())) return;
    // "Add and validate" with no answer to its validation (26 Dec 2026): the button did nothing while the next caller was on the
    // line. That report is saved and waits on its card at the top, where it is checked; it isn't sent again from here, which
    // would open it over the new one.
    this.retryTask = null;
    this.retryFor.set(null);
    this.retryAvailable.set(false);
    this.sent = null;
    this.bundle.set(null);
    this.fields.set(emptyCommandFields());
    this.uploads.set([]);
    this.metadataCache.set({});
    this.eventId.set(null);
    this.reporter.set('');
    this.intakeTried.set(false);
    this.callConfirmed.set(false);
    this.callNeedsPicked.set(null);
    this.callFollowUp.set(null);
    this.meanwhile.set('');
    this.history.set([]);
    this.assignments.set([]);
    this.handoff.set(null);
    this.requiresReload.set(false);
    this.conflict.set(false);
    this.keys.clear();
    this.error.set('');
    this.notice.set('New report started. The one you saved stays as it is.');
    this.typed.settled();
  }
  saveFields() {
    const b = this.bundle();
    if (!b) return;
    const payload = { data: structuredClone(this.fields()), reason: this.editReason(), event_id: this.eventId() };
    void this.executeCase('edit', 'Edit', payload, (key) => this.api.edit(b.incident.id, { ...key, ...payload }));
  }
  /** Sakuna step 6: link the report to the chosen disaster, or unlink it, at any phase (closed too). Its phase and the resident's updates stay as they are. */
  /** FI-39: the disaster named by `?event=`, when it is one of the disasters read. */
  private eventFromAddress() {
    const asked = this.route.snapshot.queryParamMap?.get('event') ?? '';
    if (asked && this.events().some((e) => e.id === asked)) this.eventId.set(asked);
  }
  async saveDisaster() {
    const b = this.bundle();
    if (!b) return;
    const event_id = this.linkTo();
    const name = this.disasterName(event_id);
    this.disasterNote.set('');
    await this.executeCase('disaster', 'Edit', { event_id }, (key) => this.api.linkDisaster(b.incident.id, { ...key, event_id }));
    const now = this.bundle();
    if (now && now !== b && now.incident.id === b.incident.id && now.incident.event_id === event_id)
      this.disasterNote.set(event_id ? 'Linked to ' + name + '.' : 'No longer linked to a disaster.');
  }
  setFields(fields: CommandFields) {
    this.fields.set(fields);
    this.resetChecks('triage-');
    this.triage.update((t) => ({
      ...t,
      location_reviewed: false,
      source_checked: false,
      needs_reviewed: false,
      duplicates_checked: false,
    }));
  }
  // The review boxes attest to the saved assessment, so triage choices and requirements keep them (Final-QA L-3);
  // a change to the assessment itself (setFields) still clears them, and so does another decision: the one tick then
  // says something else ("I compared it with the other report"), which nobody confirmed yet.
  setTriage<K extends keyof CommandTriage>(key: K, value: CommandTriage[K]) {
    const was = this.triage().decision;
    if (key === 'decision' && value !== was && (was || value !== 'validate')) this.setChecked(false, true);
    this.triage.update((t) => ({ ...t, [key]: value, ...(key === 'decision' && value !== 'duplicate' ? { duplicate_of: null } : {}) }));
    if (key === 'decision' && value !== 'duplicate') this.dupRef.set('');
    // Owner (16 Dec 2026): Validate needs at least one need; choosing it starts one from the report's type and people,
    // which staff can change, so the step does not stop on an empty list.
    // S2.39: from what the report says too (injured, trapped, to the hospital), not only its type.
    const i = this.bundle()?.incident;
    if (key === 'decision' && value === 'validate' && i && !this.triage().requirements.length)
      this.triage.update((t) => ({
        ...t,
        requirements: suggestedNeeds(i.assessment).map((capability) => suggestedNeed(capability, i.assessment?.people ?? 1)),
      }));
    if (key === 'severity') this.severityPicked.set(true);
  }
  /**
   * The "Some details need fixing" message is already listed above the step's button, so the top of the page skips it. Also once
   * the last one is filled in (28 Dec 2026): the old list then jumped to the top and asked for what stood in the boxes.
   */
  errorShownInline() {
    const e = this.error();
    return (
      e.startsWith('Some details need fixing.') &&
      ((this.view === 'validate' && this.verifyTried()) || (this.view === 'dispatch' && this.dispatchTried()))
    );
  }
  /** Set after a save was refused for missing details, so the list shows above the button. */
  readonly verifyTried = signal(false);
  private invalidateChecks(target: 'triage' | 'resource') {
    if (target === 'resource') {
      this.resetChecks('resource-check-');
      this.readiness.update((r) => ({ ...r, roster_checked: false, equipment_checked: false, comms_checked: false }));
    }
  }
  addNeed(target: 'triage' | 'resource') {
    this.invalidateChecks(target);
    // S2.39: a new line starts on a need not listed yet (it always started as General); transport and fire in units.
    const listed = (target === 'triage' ? this.triage().requirements : this.resourceFields().capabilities).map((n) => n.capability),
      need = suggestedNeed(this.capabilities.find((c) => !listed.includes(c)) ?? 'general');
    if (target === 'triage') this.triage.update((t) => ({ ...t, requirements: [...t.requirements, need] }));
    else this.resourceFields.update((r) => ({ ...r, capabilities: [...r.capabilities, need] }));
  }
  setNeed(target: 'triage' | 'resource', index: number, key: keyof CommandNeed, value: string | number) {
    this.invalidateChecks(target);
    if (target === 'triage')
      this.triage.update((t) => ({ ...t, requirements: t.requirements.map((r, i) => (i === index ? { ...r, [key]: value } : r)) }));
    else
      this.resourceFields.update((t) => ({ ...t, capabilities: t.capabilities.map((r, i) => (i === index ? { ...r, [key]: value } : r)) }));
  }
  removeNeed(target: 'triage' | 'resource', index: number) {
    this.invalidateChecks(target);
    if (target === 'triage') this.triage.update((t) => ({ ...t, requirements: t.requirements.filter((_, i) => i !== index) }));
    else this.resourceFields.update((t) => ({ ...t, capabilities: t.capabilities.filter((_, i) => i !== index) }));
  }
  /** What the server would refuse in this triage, by label, so one message names all of it (Final-QA L-3). */
  triageProblems() {
    return [...this.triageMissing(), ...this.tickMissing()];
  }
  private triageMissing() {
    const t = this.triage(),
      out: string[] = [];
    // QA (1 Dec 2026): every missing required field at once, in the form's order, not one per try.
    if (t.decision === 'validate' && t.severity === 'unknown') out.push('Severity: choose how serious it is.');
    if (!t.source?.trim()) out.push('Who confirmed it: say who or what confirmed the report.');
    if (!t.notes?.trim()) out.push('Note for staff: add your notes.');
    if (t.decision === 'duplicate' && !t.duplicate_of) out.push('Duplicate of incident: give the incident this report repeats.');
    if (t.decision === 'validate' && !t.requirements.length) out.push('Needs: add at least one.');
    t.requirements.forEach((n, i) => {
      if (Number(n.quantity) > 100_000) out.push('Required quantity ' + (i + 1) + ': enter 100,000 or less.');
    });
    return out;
  }
  private tickMissing() {
    return this.checkedAll() ? [] : [this.checkedWords() + ': tick this box.'];
  }
  /** Only a real request needs the place, the reporter and the needs checked; any answer needs the look for the same report. */
  private asksAllChecks() {
    return ['', 'validate'].includes(this.triage().decision);
  }
  /** What the one tick says, for the decision chosen: everything it stands for. */
  checkedWords(): string {
    if (this.triage().decision === 'duplicate') return 'I compared it with the other report';
    const words = TRIAGE_CHECKS.filter(([key]) => key === 'duplicates_checked' || this.asksAllChecks()).map(([, w]) => w as string),
      n = this.sendsHere() ? this.selectedResources().length : 0;
    return 'I checked ' + listWords([...words, ...(n ? [n === 1 ? 'the team I send' : 'the teams I send'] : [])]);
  }
  /** The tick shows as ticked only while everything its words name was confirmed. */
  checkedAll(): boolean {
    const t = this.triage();
    return (
      TRIAGE_CHECKS.every(([key]) => t[key] || (key !== 'duplicates_checked' && !this.asksAllChecks())) &&
      (!this.sendsHere() || !this.selectedResources().length || this.suitability())
    );
  }
  setChecked(on: boolean, all = this.asksAllChecks()) {
    this.triage.update((t) => ({
      ...t,
      ...(all ? { location_reviewed: on, source_checked: on, needs_reviewed: on } : {}),
      duplicates_checked: on,
    }));
    if (this.sendsHere() || !on) this.suitability.set(on);
  }
  /** What the list above the buttons names: with "Check and send the team" pressed, the team's part too. */
  stillNeeded(): string[] {
    return this.dispatchTried() && this.sendsHere()
      ? [...this.triageMissing(), ...this.sendMissing(), ...this.tickMissing()]
      : this.triageProblems();
  }
  /** The duplicate box takes the report number staff see (IR-2026-0010), not the record's internal id (test matrix A7). */
  readonly dupRef = signal('');
  /** The box still holds the report on record, which the server keeps by its id: nothing else was typed or picked. */
  readonly dupKept = computed(() => !!this.dupRef() && this.dupRef() === this.duplicateOf());
  /** CMD-7 (25 Dec 2026): what the box shows. That id read as a long code; its number stands there, or nothing until it is known. */
  readonly dupShown = computed(() => (this.dupKept() ? (this.duplicate()?.ref ?? '') : this.dupRef()));
  setDupRef(v: string) {
    this.dupRef.set(v);
    this.setTriage('duplicate_of', v.trim() || null);
  }
  /** FI-40 (24 Dec 2026): the report being checked, for the reports that may be the same; kept while its key facts stay. */
  readonly dupSubject = computed<DupSubject | null>(
    () => {
      const i = this.bundle()?.incident;
      return i?.id && i.barangay_id && i.created_at
        ? { id: i.id, barangay_id: i.barangay_id, type: i.assessment?.type ?? 'other', created_at: i.created_at }
        : null;
    },
    {
      equal: (a, b) =>
        a === b || (!!a && !!b && a.id === b.id && a.barangay_id === b.barangay_id && a.type === b.type && a.created_at === b.created_at),
    },
  );
  /**
   * CMD-7 (25 Dec 2026): the call being taken, for the open reports that may tell of the same event already. Its time is
   * fixed once barangay and type are chosen, so typing on never reads the list again.
   */
  readonly callSubject = computed<DupSubject | null>(
    () => {
      const barangay_id = this.barangayId(),
        type = this.fields().type;
      return this.view === 'intake' && barangay_id && !this.bundle()
        ? { id: '', barangay_id, type, created_at: new Date(this.serverClock.now()).toISOString() }
        : null;
    },
    { equal: (a, b) => a === b || (!!a && !!b && a.barangay_id === b.barangay_id && a.type === b.type) },
  );
  private readonly callList = viewChild<PossibleDuplicates>('callList');
  /** Live check (26 Dec 2026): how many there are, said once more at Add itself, where nobody can miss it; '' when none. */
  readonly callLike = computed(() => {
    const n = this.callList()?.count() ?? 0;
    return n ? (n === 1 ? '1 open report looks' : n + ' open reports look') + ' like this one.' : '';
  });
  /** FI-40 (24 Dec 2026): a report offered as possibly the same one: Duplicate, its number in the box, duplicates checked. */
  markDuplicate(ref: string) {
    this.setTriage('decision', 'duplicate');
    this.setDupRef(ref);
    this.setTriage('duplicates_checked', true);
  }
  /** IR-2026-0010 → that report's id, found in the incident register; null when no report has that number. */
  private async dupId(ref: string): Promise<string | null> {
    if (!/^ir-\d{4}-\d+$/i.test(ref)) return ref;
    // I10 (25 Dec 2026): with no dates the register looks at the last 90 days only, so an older report read as "not found".
    const page = await this.registerApi.list({ q: ref, from: Number(ref.slice(3, 7)) - 1 + '-12-31' }, null, 10);
    const row = page.items.find((r) => r.kind === 'command' && r.ref.toUpperCase() === ref.toUpperCase());
    // Once this is saved, its number shows without another search.
    if (row) this.duplicateRow.set(row);
    return row?.id ?? null;
  }
  /** The review as it is sent. A severity nobody chose isn't recorded on a report that isn't rated. */
  private triageToSend(): CommandTriage {
    const t = structuredClone(this.triage());
    return this.asksSeverity() || !this.severityReported() ? t : { ...t, severity: 'unknown' };
  }
  async verify() {
    const b = this.bundle();
    if (!b) return;
    this.dispatchTried.set(false);
    const problems = this.triageProblems();
    if (problems.length) {
      this.verifyTried.set(true);
      this.error.set(['Some details need fixing. Nothing was sent; your entries are kept.', ...problems].join(' '));
      return;
    }
    const triage = this.triageToSend();
    if (triage.decision === 'duplicate' && triage.duplicate_of) {
      const ref = triage.duplicate_of.trim();
      let id: string | null;
      try {
        id = await this.dupId(ref);
      } catch (e) {
        this.error.set(describeError(e));
        return;
      }
      if (!id) {
        this.verifyTried.set(true);
        this.error.set(`Duplicate of incident: no report numbered ${ref} was found. Check the number on the report it repeats.`);
        return;
      }
      if (id === b.incident.id) {
        this.error.set('Duplicate of incident: this is the same report. Give the number of the report it repeats.');
        return;
      }
      triage.duplicate_of = id;
    }
    // Sent later: the Dispatch step opens with what is here already.
    if (this.sendsHere()) {
      this.fillInstructions();
      this.holdDispatch(!this.sendTouched(b));
    }
    void this.executeCase('verify', 'Verify', { triage }, (key) => this.api.verify(b.incident.id, { ...key, triage }));
  }
  /** The team's instructions start from the report, while nothing is written there. */
  private fillInstructions() {
    if (!this.dispatchInstructions().trim()) this.dispatchInstructions.set(suggestedInstructions(this.bundle()?.incident.assessment));
  }
  /**
   * "Going to" and the instructions as the page filled them in from the report follow the report: when a colleague corrects the
   * place, the old one never stays in the boxes that are sent (a fresh reader, 29 Dec 2026). What somebody wrote stays.
   */
  private followReport(next: CommandBundle) {
    const was = this.bundle()?.incident;
    if (was?.id !== next.incident.id) return;
    const place = was.assessment.location?.description ?? '',
      told = suggestedInstructions(was.assessment);
    if (place && this.destination() === place) this.destination.set(next.incident.assessment.location?.description ?? '');
    if (told && this.dispatchInstructions().trim() === told) this.dispatchInstructions.set(suggestedInstructions(next.incident.assessment));
  }
  /** The person chose a team or wrote on its instructions themselves. */
  private sendTouched(b: CommandBundle) {
    return !!this.selectedResources().length || this.dispatchInstructions().trim() !== suggestedInstructions(b.incident.assessment);
  }

  /*
   * Check and send (28 Dec 2026). From a call to a team on its way took some twenty presses and eleven boxes: Continue,
   * Validate, four ticks, save, then a page for the team with its own check, three ticks, a save, the instructions typed
   * again, a tick and Send. The teams that can do what is needed now stand on Check the report, and one button checks the
   * report, records a team's quick check and sends it: the same requests, rights and server checks as before, one after the
   * other. When one is refused, the rest waits on Send a team with everything filled in; what was saved is never sent again.
   */
  /** This person sends teams as well, and the report reads as a real request: the teams show on this step. */
  readonly sendsHere = computed(
    () => this.view === 'validate' && this.triage().decision === 'validate' && this.casePhase('received') && this.permission('Dispatch'),
  );
  /** Why the teams can't be shown here; '' while they can. */
  readonly teamsUnread = signal('');
  readonly teamsReading = signal(false);
  readonly quickChecks = signal<Record<string, QuickCheck>>({});
  readonly moreFit = signal(false);
  private plan: SendPlan | null = null;
  quickCheck(id: string): QuickCheck {
    return this.quickChecks()[id] ?? { source: '', ready: false };
  }
  setQuickCheck(id: string, change: Partial<QuickCheck>) {
    this.quickChecks.update((all) => ({ ...all, [id]: { ...this.quickCheck(id), ...change } }));
    this.suitability.set(false);
  }
  /** The teams of the report's barangay, to the last page. A failed read says so here; the report can still be checked. */
  async readTeamsHere() {
    const epoch = this.epoch,
      sequence = ++this.resourceSequence,
      barangay = this.barangayId(),
      live = () => epoch === this.epoch && sequence === this.resourceSequence;
    if (!barangay) return;
    this.teamsUnread.set('');
    this.teamsReading.set(true);
    try {
      const rows: CommandResourceBundle[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < TEAM_PAGES; i++) {
        const page = await this.api.resources(barangay, cursor, this.controller?.signal);
        if (!live()) return;
        rows.push(...page.items);
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      this.resources.set(rows);
      this.resourcesAt.set(new Date(this.serverClock.now()).toISOString());
      this.applyKeptSelection();
    } catch (e) {
      if (!live()) return;
      if (e instanceof ApiError && e.status === 401) this.handle(e);
      else this.teamsUnread.set(describeError(e));
    } finally {
      if (live()) this.teamsReading.set(false);
    }
  }
  /** How many of a team can go: the server's own count, or, before its readiness check, those not out already. */
  freeNow(r: CommandResourceBundle): number {
    return r.readiness_current ? r.available_quantity : Math.max(0, r.resource.quantity - r.resource.reserved_quantity);
  }
  /** Ready and free; on Check the report also a team that needs a readiness check, for someone who may record one. */
  tickable(r: CommandResourceBundle): boolean {
    return (
      this.freeNow(r) >= 1 &&
      (r.readiness_current || (this.view === 'validate' && this.canCheckShift())) &&
      (this.view !== 'validate' || !this.busyElsewhere(r))
    );
  }
  /** The needs on the form this team is set up for. */
  private covers(r: CommandResourceBundle): number {
    return this.triage().requirements.filter((n) => r.resource.capabilities.some((c) => c.capability === n.capability && c.unit === n.unit))
      .length;
  }
  /** The teams that can do something of what is needed and aren't out: the ones that can go now first, then those that cover most. */
  readonly fitTeams = computed(() =>
    this.sendableTeams()
      .map((r) => ({ r, covers: this.covers(r), now: this.tickable(r) ? 1 : 0, ready: r.readiness_current ? 1 : 0 }))
      .filter((x) => x.covers > 0 || !!this.resourceSelected(x.r.resource.id))
      .sort((a, b) => b.now - a.now || b.covers - a.covers || b.ready - a.ready || a.r.resource.name.localeCompare(b.r.resource.name))
      .map((x) => x.r),
  );
  readonly fitShown = computed(() =>
    this.moreFit() ? this.fitTeams() : this.fitTeams().filter((r, i) => i < FIT_SHOWN || !!this.resourceSelected(r.resource.id)),
  );
  /** Teams that could do it but are out on another incident. */
  readonly fitAway = computed(() => this.inUseTeams().filter((r) => !!this.busyElsewhere(r) && this.covers(r) > 0).length);
  /** What "Check and send the team" still lacks for the team, in the form's order. */
  private sendMissing(): string[] {
    const picked = this.selectedResources(),
      out: string[] = [];
    if (!picked.length)
      return [
        this.fitTeams().some((r) => this.tickable(r))
          ? 'Team: tick the team that goes. To choose it later, press “Check only, send later”.'
          : 'Team: none can be ticked here now. Press “Check only, send later”: the next step looks for teams in other barangays too.',
      ];
    for (const s of picked) {
      const r = this.resources().find((x) => x.resource.id === s.resource_id);
      if (!r || r.readiness_current) continue;
      const check = this.quickCheck(s.resource_id),
        miss = [...(check.source.trim() ? [] : ['who says it is ready']), ...(check.ready ? [] : ['the tick that it is ready'])];
      if (miss.length) out.push(r.resource.name + ': ' + listWords(miss) + '.');
    }
    if (!this.leadToSend())
      out.push(
        this.dispatchLeads().length
          ? 'Team lead: choose the team lead.'
          : 'Team lead: tick a team too; a vehicle or equipment has no team lead.',
      );
    if (!this.dispatchInstructions().trim()) out.push('Instructions: fill this in.');
    const short = this.coverageShortfalls();
    if (short.length)
      out.push(
        [
          'Not covered: ' + short.map((x) => this.shortfallPart(x.capability, x.unit, x.needed, x.selected)).join('; ') + '.',
          this.unitMismatch(short),
        ]
          .filter(Boolean)
          .join(' '),
      );
    return out;
  }
  sendLabel(): string {
    const n = this.selectedResources().length;
    return this.writing() ? 'Saving…' : n > 1 ? `Check and send ${n} teams` : 'Check and send the team';
  }
  async checkAndSend() {
    const b = this.bundle();
    if (!b || !this.sendsHere() || this.writing()) return;
    this.dispatchTried.set(true);
    const problems = this.stillNeeded();
    this.dispatchTried.set(problems.length > 0);
    this.verifyTried.set(problems.length > 0);
    if (problems.length) {
      this.error.set(['Some details need fixing. Nothing was sent; your entries are kept.', ...problems].join(' '));
      return;
    }
    const triage = this.triageToSend();
    this.plan = {
      incident: b.incident.id,
      ref: b.incident.ref,
      checked: false,
      teams: this.selectedResources().flatMap((s) => {
        const r = this.resources().find((x) => x.resource.id === s.resource_id);
        return r
          ? [
              {
                id: s.resource_id,
                name: r.resource.name,
                quantity: s.quantity,
                version: r.resource.version,
                updated_at: r.resource.updated_at,
                check: r.readiness_current ? null : this.quickCheck(s.resource_id).source.trim(),
              },
            ]
          : [];
      }),
      lead: this.leadToSend(),
      instructions: this.dispatchInstructions(),
      destination: this.destination(),
    };
    await this.executeCase('verify', 'Verify', { triage }, (key) => this.api.verify(b.incident.id, { ...key, triage }));
    await this.sendPlanned();
  }
  /** Check and send, from where it got to: each team's quick check, then the dispatch. */
  private async sendPlanned() {
    const plan = this.plan,
      epoch = this.epoch,
      waits = (record: string) => this.pendingAll().some((p) => this.pendingScope(p) === record);
    if (!plan) return;
    if (waits(plan.incident)) return this.planWaits(plan, 'It isn’t known yet whether the team was sent.');
    if (!plan.checked) {
      // The check itself was refused: the form is as it was, with the reason on top.
      this.plan = null;
      return;
    }
    for (const t of plan.teams) {
      if (t.check === null) continue;
      const readiness: CommandReadiness = {
          state: 'available',
          source: t.check,
          ...freshReadinessTimes(this.serverClock.now(), t.updated_at),
          roster_checked: true,
          equipment_checked: true,
          comms_checked: true,
        },
        body = { expected_version: t.version, readiness },
        client_uuid = this.uuid('quick-check|' + t.id, body);
      await this.command(
        'readiness',
        t.id,
        client_uuid,
        () => this.api.readiness(t.id, { ...body, client_uuid }),
        (saved) => {
          t.version = saved.version;
          t.check = null;
        },
        () => this.error.set(t.name + ' was changed by someone at that moment.'),
      );
      if (epoch !== this.epoch) return this.planCut(plan);
      if (t.check !== null)
        return waits(t.id)
          ? this.planWaits(plan, 'The team isn’t sent yet: the check of ' + t.name + ' got no clear answer.')
          : this.handOver(plan);
    }
    const payload = {
      resources: plan.teams.map((t) => ({ resource_id: t.id, expected_version: t.version, quantity: t.quantity })),
      lead_person_id: plan.lead,
      instructions: plan.instructions,
      proposed_destination: plan.destination,
      suitability_attested: true as const,
    };
    if (this.bundle()?.incident.phase === 'validated')
      await this.executeCase('dispatch', 'Dispatch', payload, (key) => this.api.dispatch(plan.incident, { ...key, ...payload }));
    if (epoch !== this.epoch) return this.planCut(plan);
    if (this.bundle()?.incident.phase !== 'validated') this.plan = null;
    else if (waits(plan.incident)) this.planWaits(plan, 'It isn’t known yet whether the team was sent.');
    else this.handOver(plan);
  }
  /** One request got no clear answer: the card at the top settles it, and what follows waits for that. */
  private planWaits(plan: SendPlan, what: string) {
    if (plan.checked)
      this.error.set('Report ' + plan.ref + ' is checked and saved. ' + what + ' Settle your last action at the top of this page.');
  }
  /** The page had to clear itself in the middle (the person's access was refused): what was saved is still said. */
  private planCut(plan: SendPlan) {
    if (plan.checked && this.error())
      this.error.update((e) => 'Report ' + plan.ref + ' is checked and saved, but the team was not sent. ' + e);
  }
  /** The report is saved and the team isn't sent: Send a team opens with everything filled in, and says why. */
  private handOver(plan: SendPlan, why = this.error()) {
    this.plan = null;
    this.error.set('');
    this.drafts.keep({
      person: this.access.current().id,
      incident: plan.incident,
      ref: plan.ref,
      resources: plan.teams.map((t) => ({
        resource_id: t.id,
        quantity: t.quantity,
        name: t.name,
        ...(t.check ? { source: t.check } : {}),
      })),
      lead: plan.lead,
      instructions: plan.instructions,
      destination: plan.destination,
    });
    this.savedNotes.keep({
      person: this.actor(),
      incident: plan.incident,
      kind: NOT_SENT,
      view: 'dispatch',
      text: [
        'Report ' + plan.ref + ' is checked and saved, but the team isn’t sent yet.',
        why,
        // A team that still needs its check is named on the page itself, with what to do (`keptLines`).
        plan.teams.some((t) => t.check !== null) ? '' : 'Check the team below, then send it.',
      ]
        .filter(Boolean)
        .join(' '),
    });
    void this.router.navigate(this.link('dispatch', plan.incident)).catch(() => {});
  }
  /** The unanswered action was settled by a check, or put away: on with what is left, never with what was saved. */
  private planAnswered(why = '') {
    const plan = this.plan,
      i = this.bundle()?.incident;
    if (!plan || !i || i.id !== plan.incident) return;
    if (i.phase === 'validated') return this.handOver(plan, why);
    this.plan = null;
    const next = i.phase === 'received' ? null : this.caseNext(i.phase, i.triage?.decision);
    if (next) void this.router.navigate(this.link(next, i.id)).catch(() => {});
  }
  readonly notSent = NOT_SENT;
  selectResource(r: CommandResourceBundle, value: boolean) {
    // Another team ticked instead: the one chosen before is not asked for any more.
    if (!value) this.keptTeams.update((list) => list.filter((k) => k.resource_id !== r.resource.id));
    else if (!this.keptTeams().some((k) => k.resource_id === r.resource.id)) this.keptTeams.set([]);
    this.selectedResources.update((rows) =>
      value
        ? [
            ...rows.filter((x) => x.resource_id !== r.resource.id),
            { resource_id: r.resource.id, expected_version: r.resource.version, quantity: 1 },
          ]
        : rows.filter((x) => x.resource_id !== r.resource.id),
    );
    this.eventScope.set(null);
    this.dispatchLead.set('');
    this.defaultLead();
    if (value && this.sendsHere()) this.fillInstructions();
    this.suitability.set(false);
    this.resetChecks('dispatch-');
    if (value) void this.resolveRoster(r);
  }
  /** Loads the names of a selected resource's people for the lead picker (Final-QA L-4). A failed name read is not an error: the picker says the name is unavailable. */
  private async resolveRoster(r: CommandResourceBundle) {
    const epoch = this.epoch,
      office = r.resource.office_id;
    for (const id of new Set([r.resource.lead_person_id, ...r.resource.member_person_ids])) {
      if (!id || this.people()[office + '|' + id]) continue;
      try {
        const p = await this.api.person(id, office, this.controller?.signal);
        if (epoch === this.epoch) this.people.update((all) => ({ ...all, [office + '|' + p.person_id]: p.name }));
      } catch {
        /* the picker shows the name as unavailable */
      }
    }
  }
  /** The lead picker's text for a person: their name, never their ID (Final-QA L-4). */
  /**
   * QA (10 Dec 2026): a person on the roster of a team that is out on an incident is reserved there, so the server
   * refuses them as a lead. The list says so before anyone sends: the team they are out with, or '' when free.
   */
  busyWith(id: string) {
    return (
      this.resources().find(
        (r) =>
          !this.resourceSelected(r.resource.id) &&
          r.resource.reserved_quantity > 0 &&
          [r.resource.lead_person_id, ...r.resource.member_person_ids].includes(id),
      )?.resource.name ?? ''
    );
  }
  /** Every person who could lead the chosen teams is out with another team. */
  readonly allLeadsBusy = computed(() => {
    const people = this.dispatchLeads();
    return people.length > 0 && people.every((id) => !!this.busyWith(id));
  });
  dispatchPersonLabel(id: string, index: number) {
    const r = this.resources().find(
        (r) => this.resourceSelected(r.resource.id) && [r.resource.lead_person_id, ...r.resource.member_person_ids].includes(id),
      ),
      name = r ? this.people()[r.resource.office_id + '|' + id] : undefined;
    return name ?? `Team member ${index + 1} (name not found)`;
  }
  resourceQuantity(id: string, value: number) {
    this.selectedResources.update((rows) => rows.map((r) => (r.resource_id === id ? { ...r, quantity: value } : r)));
    this.suitability.set(false);
    this.resetChecks('dispatch-');
  }
  resourceSelected(id: string) {
    return this.selectedResources().find((r) => r.resource_id === id);
  }
  /**
   * Disp-B (owner's pick, 10 Dec 2026): the teams ready to send (readiness current, one free) come first; the teams that
   * need a readiness check are folded under them, named in the fold's line. E2E round 9 (11 Dec 2026): the teams in use
   * have a heading of their own, so "Ready to send" never counts 0 above a card that reads "In use".
   */
  readonly readyTeams = computed(() =>
    this.resources().filter((r) => r.readiness_current && r.available_quantity >= 1 && !this.busyElsewhere(r)),
  );
  readonly freeTeams = computed(() => this.readyTeams().length);
  /**
   * In use: out on an incident, or none free. A team out on an incident (busyElsewhere) is listed here even when its check
   * has run out: its readiness can't be checked again while it is out, so it never belongs under "Needs a readiness check".
   */
  readonly inUseTeams = computed(() =>
    this.resources().filter((r) => !!this.busyElsewhere(r) || (r.readiness_current && r.available_quantity < 1)),
  );
  /** The in-use group's heading: where those teams are, when they are all in the same place. */
  inUseHeading() {
    const where = this.inUseTeams().map((r) => this.busyElsewhere(r) ?? '');
    if (where.every((w) => w.startsWith('On another incident'))) return 'In use on other incidents';
    if (where.every((w) => w === 'Already sent to this incident')) return 'Already sent to this incident';
    return where.includes('') ? 'In use or not available' : 'In use';
  }
  readonly staleTeams = computed(() => this.resources().filter((r) => !r.readiness_current && !this.busyElsewhere(r)));
  staleNames() {
    return this.staleTeams()
      .map((r) => r.resource.name)
      .join(', ');
  }
  /** A team's skills and office on one line ("Medical, 4 persons · MDRRMO"); its kind when no skill is recorded. */
  teamLine(r: CommandResourceBundle) {
    const caps = r.resource.capabilities.map(
      (n, i) => `${i ? this.w(n.capability).toLowerCase() : this.w(n.capability)}, ${unitCount(n.quantity, n.unit)}`,
    );
    return [...(caps.length ? caps : [this.w(r.resource.kind)]), this.officeName(r.resource.office_id)].join(' · ');
  }
  /** "1 team · Medical team" beside Send them: what this dispatch sends. */
  sendSummary() {
    const names = this.selectedResources().map((s) => this.resources().find((r) => r.resource.id === s.resource_id)?.resource.name ?? '');
    if (!names.length) return 'No team chosen yet';
    return `${names.length} ${names.length === 1 ? 'team' : 'teams'} · ${names.filter(Boolean).join(', ')}`;
  }
  setDispatch(key: 'lead' | 'instructions' | 'destination', value: string) {
    if (key === 'lead') this.dispatchLead.set(value);
    else if (key === 'instructions') this.dispatchInstructions.set(value);
    else this.destination.set(value);
    this.suitability.set(false);
    this.resetChecks('dispatch-');
  }
  /**
   * DR-11 (Sakuna data review, 24 Dec 2026): the server takes only the registered lead of a ticked team as the dispatch's
   * team lead (B `command/resources.ts`, DISPATCH_TEAM_LEAD_REQUIRED); a vehicle or equipment has none. So these are the
   * only people offered, and one ticked team's lead is shown as text, not picked.
   */
  dispatchLeads() {
    return [
      ...new Set(
        this.resources()
          .filter((r) => this.resourceSelected(r.resource.id) && r.resource.kind === 'team' && !!r.resource.lead_person_id)
          .map((r) => r.resource.lead_person_id),
      ),
    ];
  }
  /** The lead sent: the one ticked team's lead, or the one chosen among several teams' leads. */
  leadToSend() {
    const leads = this.dispatchLeads();
    return leads.length === 1 ? leads[0]! : leads.includes(this.dispatchLead()) ? this.dispatchLead() : '';
  }
  dispatchPeople() {
    return [
      ...new Set(
        this.resources()
          .filter((r) => this.resourceSelected(r.resource.id))
          .flatMap((r) => [r.resource.lead_person_id, ...r.resource.member_person_ids]),
      ),
    ];
  }
  /**
   * E2E (10 Dec 2026, flow 05): everything a dispatch still lacks, in the form's order, so one message names all of it
   * (it named only the tick box, then only the lead and the instructions, and never the missing team).
   */
  dispatchProblems(): string[] {
    const out: string[] = [];
    // E2E (11 Dec 2026): the team lead is named too when no team is chosen yet, so one message lists everything missing.
    if (!this.selectedResources().length) out.push('Choose teams: tick at least one team to send.');
    if (!this.leadToSend())
      out.push(
        !this.selectedResources().length
          ? 'Team lead: choose one from the teams you tick.'
          : this.dispatchLeads().length
            ? 'Team lead: choose the team lead.'
            : 'Team lead: tick a team too; a vehicle or equipment has no team lead.',
      );
    if (!this.dispatchInstructions().trim()) out.push('Instructions: fill this in.');
    if (this.outsideTicked().length && !this.outsideReason().trim())
      out.push(
        'Why send ' +
          this.outsideNames() +
          ' outside ' +
          (this.outsideTicked().length === 1 ? 'its' : 'their') +
          ' barangays: fill this in.',
      );
    // Test matrix E2.5 (24 Dec 2026): a team stays ticked when a skill is added to it; until its readiness is checked
    // again, the list says so instead of the server refusing the send.
    for (const s of this.selectedResources()) {
      const r = this.resources().find((x) => x.resource.id === s.resource_id);
      if (r && !r.readiness_current) out.push(r.resource.name + ': check its readiness first (Check readiness on its card).');
    }
    const short = this.coverageShortfalls();
    if (this.selectedResources().length && short.length)
      out.push(
        [
          'Not covered: ' + short.map((s) => this.shortfallPart(s.capability, s.unit, s.needed, s.selected)).join('; ') + '.',
          this.unitMismatch(short),
        ]
          .filter(Boolean)
          .join(' '),
      );
    if (!this.suitability()) out.push('I checked the team, how many are sent, the team lead and the instructions: tick this box.');
    return out;
  }
  /**
   * What the chosen resources cover of each need, counted as the server counts it: the same capability in the same
   * unit, times how many are sent. Only the needs that fall short.
   */
  coverageShortfalls(): { capability: string; unit: string; needed: number; selected: number }[] {
    // Test matrix E2.18 (24 Dec 2026): with a team already out, what it covers counts too (Send another team warned of
    // needs the team out already covered).
    const have = this.sentCoverage();
    for (const s of this.selectedResources()) {
      const r = this.resources().find((x) => x.resource.id === s.resource_id)?.resource;
      for (const c of r?.capabilities ?? [])
        have.set(c.capability + ':' + c.unit, (have.get(c.capability + ':' + c.unit) ?? 0) + c.quantity * s.quantity);
    }
    return this.needsNow()
      .map((n) => ({ capability: n.capability, unit: n.unit, needed: n.quantity, selected: have.get(n.capability + ':' + n.unit) ?? 0 }))
      .filter((s) => s.selected < s.needed);
  }
  /** Teams that could go now or after a readiness check (not out on another incident). */
  readonly sendableTeams = computed(() => this.resources().filter((r) => !this.busyElsewhere(r)));
  /** Needs that none of those teams is set up for, and the team already out doesn't cover: nothing can be sent until one is. */
  readonly uncoveredNeeds = computed(() => {
    const sent = this.sentCoverage();
    return this.needsNow().filter(
      (n) =>
        (sent.get(n.capability + ':' + n.unit) ?? 0) < n.quantity &&
        !this.sendableTeams().some((r) => r.resource.capabilities.some((c) => c.capability === n.capability && c.unit === n.unit)),
    );
  });
  /**
   * Test matrix S2.39 (25 Dec 2026): a road accident in Bara read "No response teams or assets serve this barangay yet"
   * and stopped there at night, while the municipal rescue team served Tawad only. The server sends a team only to the
   * barangays it serves, so Dispatch lists the teams of the person's other barangays (those that can do what is still
   * needed first) with a one-press "Add Brgy. Bara to Rescue Team Alpha" and a link to the team's page that comes back
   * here. Read once per incident, when no team here can go or none covers a need. A newer server also sends a team
   * outside its barangays with a reason (`outside_area_reason`) and lists those teams itself (`area=other`); when it
   * does, a ready team can be sent here as it is, with "Why send it outside its barangays" filled in.
   */
  readonly otherTeams = signal<CommandResourceBundle[] | null>(null);
  readonly otherTeamsLoading = signal(false);
  /** The server lists teams outside the barangay, so it takes them on a dispatch with a reason. */
  readonly outsideDispatch = signal(false);
  /** Outside teams chosen for this dispatch: kept in the team list across a reload of it. */
  private readonly outsideChosen = signal<CommandResourceBundle[]>([]);
  readonly outsideReason = signal('');
  /** A team that doesn't serve the incident's barangay. */
  isOutside(r: CommandResourceBundle) {
    return !!this.barangayId() && !r.resource.barangay_ids.includes(this.barangayId());
  }
  /**
   * The ticked teams that don't serve this barangay, by name: they need "Why send it outside its barangays". Review (25
   * Dec 2026): only on a server that listed outside teams itself; an older one refuses `outside_area_reason` (its dispatch
   * takes no other field), so there it is neither asked for nor sent, and that server decides on the team itself.
   */
  readonly outsideTicked = computed(() =>
    !this.outsideDispatch()
      ? []
      : this.selectedResources()
          .map((s) => this.resources().find((r) => r.resource.id === s.resource_id))
          .filter((r): r is CommandResourceBundle => !!r && this.isOutside(r)),
  );
  outsideNames(): string {
    return listWords(this.outsideTicked().map((r) => r.resource.name));
  }
  /** "Send it here": a ready, free team from elsewhere joins this dispatch's list, ticked. */
  sendOutside(r: CommandResourceBundle) {
    if (!this.outsideDispatch() || !this.permission('Dispatch') || !r.readiness_current || r.available_quantity < 1) return;
    this.outsideChosen.update((list) => [...list.filter((x) => x.resource.id !== r.resource.id), r]);
    if (!this.resources().some((x) => x.resource.id === r.resource.id)) this.resources.update((list) => [...list, r]);
    this.selectResource(r, true);
  }
  private otherTeamsKey = '';
  readonly otherTeamsWanted = computed(() => {
    const b = this.bundle();
    if (this.view !== 'dispatch' || !b || b.incident.phase !== 'validated' || this.teamsLoading() || !this.barangayId()) return '';
    return this.sendableTeams().length && !this.uncoveredNeeds().length ? '' : b.incident.id + ':' + this.barangayId();
  });
  /** What a team from elsewhere is weighed by: the needs still uncovered, or all the report's needs when no team here can go. */
  private otherNeeds() {
    return this.sendableTeams().length ? this.uncoveredNeeds() : (this.bundle()?.incident.triage?.requirements ?? []);
  }
  /** Those needs a team is set up for, in words ("medical, transport"). */
  otherCovers(r: CommandResourceBundle): string[] {
    return this.otherNeeds()
      .filter((n) => r.resource.capabilities.some((c) => c.capability === n.capability && c.unit === n.unit))
      .map((n) => this.w(n.capability).toLowerCase());
  }
  /** At most five, free ones only; when teams here can go, only those that can do what they can't. */
  readonly otherTeamsShown = computed(() => {
    const here = new Set(this.resources().map((r) => r.resource.id)),
      only = this.sendableTeams().length > 0;
    return (this.otherTeams() ?? [])
      .filter((r) => !here.has(r.resource.id) && !this.busyElsewhere(r))
      .map((r) => ({ r, covers: this.otherCovers(r).length }))
      .filter((x) => !only || x.covers > 0)
      .sort((a, b) => b.covers - a.covers || a.r.resource.name.localeCompare(b.r.resource.name))
      .slice(0, 5)
      .map((x) => x.r);
  });
  /** "Tawad and Bara": the barangays a team serves now. */
  servesWords(r: CommandResourceBundle): string {
    return listWords(r.resource.barangay_ids.map((id) => this.barangayName(id)));
  }
  /** The same for a row on Teams & assets, short when there are many: "all barangays", "12 barangays". */
  servesShort(r: CommandResourceBundle, most = 3): string {
    const ids = r.resource.barangay_ids,
      all = this.context()?.barangays ?? [],
      names = all.filter((b) => ids.includes(b.id)).map((b) => b.name);
    if (names.length > 1 && this.municipal() && names.length === all.length) return 'all barangays';
    // Staff of some barangays have no name for the others a team serves, so then it is only counted.
    return ids.length > most || names.length < ids.length ? this.plural(ids.length, 'barangay', 'barangays') : listWords(names);
  }
  /** Adding a team, or a barangay to one, is a team edit: town-wide staff who can edit teams (the team page asks the same). */
  canServeHere() {
    return this.municipal() && this.permission('Edit');
  }
  private async findOtherTeams(key: string) {
    if (this.otherTeamsKey === key) return;
    this.otherTeamsKey = key;
    const epoch = this.epoch,
      here = this.barangayId(),
      all = (this.context()?.barangays ?? []).filter((b) => b.id !== here),
      found = new Map<string, CommandResourceBundle>();
    const live = () => epoch === this.epoch && this.otherTeamsKey === key;
    this.otherTeams.set(null);
    this.otherTeamsLoading.set(true);
    try {
      // A newer server lists them in one read; an older one ignores `area` and sends this barangay's own teams again.
      const listed = await Promise.resolve()
        .then(() => this.api.resources(here, undefined, this.controller?.signal, 'other'))
        .catch(() => null);
      if (!live()) return;
      const outside = (listed?.items ?? []).filter((r) => !r.resource.barangay_ids.includes(here));
      if (outside.length) {
        this.outsideDispatch.set(true);
        this.otherTeams.set(outside);
        return;
      }
      for (let i = 0; i < all.length; i += 6) {
        const pages = await Promise.all(
          all.slice(i, i + 6).map((b) =>
            Promise.resolve()
              .then(() => this.api.resources(b.id, undefined, this.controller?.signal))
              .catch(() => null),
          ),
        );
        if (!live()) return;
        for (const p of pages) for (const r of p?.items ?? []) if (!r.resource.barangay_ids.includes(here)) found.set(r.resource.id, r);
      }
      this.otherTeams.set([...found.values()]);
    } finally {
      if (live()) this.otherTeamsLoading.set(false);
    }
  }
  /**
   * S2.39: the team serves this barangay too from now on. Changing a team clears its readiness (the server's rule), so it
   * joins the list here under "Needs a readiness check" with the check open; once checked it can be sent.
   */
  async serveHere(r: CommandResourceBundle) {
    if (!this.canWrite('Edit', true)) return;
    const res = r.resource,
      here = this.barangayId(),
      data = resourceFields(res);
    if (!here || data.barangay_ids.includes(here)) return;
    data.barangay_ids = [...data.barangay_ids, here];
    const payload = { expected_version: res.version, data },
      client_uuid = this.uuid('resource-edit', payload);
    await this.command(
      'resource-edit',
      res.id,
      client_uuid,
      () => this.api.editResource(res.id, { client_uuid, ...payload }),
      async (saved) => {
        this.toasts.success('Brgy. ' + this.barangayName(here) + ' added to ' + saved.name + '. Check its readiness, then send it.');
        this.keys.clear();
        await this.loadResources();
        const now = this.resources().find((x) => x.resource.id === saved.id);
        if (now && !now.readiness_current) this.openCheck(now);
      },
    );
  }
  /**
   * Test matrix S2.39 (25 Dec 2026): changing what a validated report needs took three pages and some twenty presses
   * (open the report, Correct details, validate again). The server takes a new triage on a validated report as it is (it
   * stays Validated), so Dispatch changes the needs in place: the validation's other answers stay as they were.
   */
  readonly needsEditing = signal(false);
  readonly needsDraft = signal<CommandNeed[]>([]);
  readonly needsTried = signal(false);
  /** The incident's needs as this box was filled from them, and what to say when another desk changed them since. */
  private needsFrom = '';
  readonly needsMoved = signal('');
  canChangeNeeds() {
    const i = this.bundle()?.incident;
    return (
      this.view === 'dispatch' &&
      i?.phase === 'validated' &&
      i.triage?.decision === 'validate' &&
      this.permission('Verify') &&
      !this.dispatchNeedsValidation()
    );
  }
  openNeedsEdit() {
    const t = this.bundle()?.incident.triage;
    if (!t || !this.canChangeNeeds()) return;
    this.needsDraft.set(structuredClone(t.requirements));
    this.needsFrom = needsKey(t.requirements);
    this.needsMoved.set('');
    this.needsTried.set(false);
    this.needsEditing.set(true);
  }
  closeNeedsEdit() {
    this.needsEditing.set(false);
    this.needsTried.set(false);
    this.needsMoved.set('');
  }
  addDraftNeed() {
    const listed = this.needsDraft().map((n) => n.capability);
    this.needsDraft.update((d) => [...d, suggestedNeed(this.capabilities.find((c) => !listed.includes(c)) ?? 'general')]);
  }
  setDraftNeed(index: number, key: keyof CommandNeed, value: string | number) {
    this.needsDraft.update((d) => d.map((n, i) => (i === index ? { ...n, [key]: key === 'quantity' ? Number(value) : value } : n)));
  }
  removeDraftNeed(index: number) {
    this.needsDraft.update((d) => d.filter((_, i) => i !== index));
  }
  needsDraftProblems(): string[] {
    const d = this.needsDraft(),
      keys = d.map((n) => n.capability + ':' + n.unit),
      out: string[] = [];
    if (!d.length) out.push('Add at least one need.');
    if (d.some((n) => !Number.isInteger(n.quantity) || n.quantity < 1 || n.quantity > 100_000))
      out.push('How many: a whole number, from 1 to 100,000.');
    if (new Set(keys).size !== keys.length) out.push('Each need once: two lines ask for the same thing.');
    return out;
  }
  async saveNeeds() {
    const b = this.bundle(),
      t = b?.incident.triage;
    if (!b || !t) return;
    if (!this.canChangeNeeds())
      return this.needsMoved.set('The needs can’t be changed here any more: this incident changed while this was open. Nothing was saved.');
    this.needsTried.set(true);
    this.needsMoved.set('');
    if (this.needsDraftProblems().length) return;
    // 25 Dec 2026: the incident is read again by itself under this box, so Save sent the older list on the newer version,
    // and a need another desk had just added was gone without a word. It is said first; the next press is this person's own.
    const saved = needsKey(t.requirements);
    if (saved !== this.needsFrom && saved !== needsKey(this.needsDraft())) {
      this.needsFrom = saved;
      this.needsMoved.set(
        `Someone else changed the needs while this was open. Saved now: ${this.needsText() || 'none'}. Your list isn’t saved yet: check it, then press Save the needs again.`,
      );
      return;
    }
    const triage: CommandTriage = {
      decision: t.decision,
      severity: t.severity,
      source: t.source,
      notes: t.notes,
      location_reviewed: t.location_reviewed,
      source_checked: t.source_checked,
      needs_reviewed: true,
      duplicates_checked: t.duplicates_checked,
      duplicate_of: t.duplicate_of ?? null,
      requirements: structuredClone(this.needsDraft()),
    };
    await this.executeCase('verify', 'Verify', { triage }, (key) => this.api.verify(b.incident.id, { ...key, triage }));
    const now = this.bundle();
    if (now?.incident.id !== b.incident.id || now.incident.version === b.incident.version) return;
    this.closeNeedsEdit();
    this.saved.set({ view: this.view, kind: 'verify', text: 'Needs of ' + now.incident.ref + ' changed: ' + this.needsText() + '.' });
  }
  /** The incident's dispatch that is out now, if its teams are loaded. */
  readonly activeAssignment = computed(() => {
    const id = this.bundle()?.incident.active_assignment_id;
    return (id && this.assignments().find((a) => a.id === id && a.state === 'active')) || null;
  });
  /** What the teams already out cover, by capability and unit, counted as the server counts a dispatch. */
  sentCoverage(): Map<string, number> {
    const have = new Map<string, number>();
    for (const s of this.activeAssignment()?.resources ?? [])
      for (const c of s.snapshot?.capabilities ?? [])
        have.set(c.capability + ':' + c.unit, (have.get(c.capability + ':' + c.unit) ?? 0) + c.quantity * s.quantity);
    return have;
  }
  /** The teams out now, by name ("Tawad Water Rescue Team, Rescue Team Alpha"). */
  sentTeamNames(): string {
    return listWords((this.activeAssignment()?.resources ?? []).map((s) => s.snapshot?.name).filter((n): n is string => !!n));
  }
  /** Who leads the teams out now, by name when this page knows it already; it isn't looked up for this. */
  sentLead(): string {
    const id = this.activeAssignment()?.lead_person_id;
    return id ? this.knownName(id) : '';
  }
  /**
   * Test matrix E2.17 (24 Dec 2026): "Send another team" kept Send greyed with no reason. The server takes one dispatch per
   * report at a time (it refuses a dispatch once the report reads Dispatched), so the form says so and offers what can be
   * done: cancel the dispatch that is out while it hasn't started and send all the teams together ('cancel'), or, once it
   * has started, ask for more help with an Escalate update ('started'). '' when Send works as usual.
   */
  secondTeamBlock(): '' | 'cancel' | 'started' {
    if (!this.moreTeams() || !this.casePhase('dispatched', 'responding')) return '';
    return this.cancelEligible() ? 'cancel' : 'started';
  }
  /**
   * Owner (16 Dec 2026): the person who proposed a closure can't approve it (the server's two-person rule), nor can
   * anyone while viewing as someone else, so Approve the closure says it waits for another officer instead of "Your turn".
   */
  readonly closureByMe = computed(() => {
    const i = this.bundle()?.incident;
    if (!i?.closure || i.phase !== 'closure_review') return false;
    if (this.access.viewingAs()) return true;
    const me = this.context()?.person_id,
      last = this.history()
        .filter((h) => h.action === 'closure')
        .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0];
    return !!me && !!last && last.acting_person_id === me;
  });
  /** The first ticked team, for the "Add medical to Rescue Team Alpha" fix. */
  firstTicked(): CommandResourceBundle | null {
    const id = this.selectedResources()[0]?.resource_id;
    return (id && this.resources().find((r) => r.resource.id === id)) || null;
  }
  /**
   * Owner (16 Dec 2026): the team can do what the report needs, so staff add it to the team here, in one press, instead
   * of finding the team's page. Changing a team clears its readiness (the server's rule), so the team moves under "Needs
   * a readiness check" with its Check readiness button; once checked it is ticked again.
   */
  async coverWith(r: CommandResourceBundle, s: { capability: string; unit: string; needed: number }) {
    if (!this.canWrite('Edit', true)) return;
    const res = r.resource,
      data = resourceFields(res),
      at = data.capabilities.findIndex((c) => c.capability === s.capability && c.unit === s.unit);
    data.capabilities =
      at >= 0
        ? data.capabilities.map((c, i) => (i === at ? { ...c, quantity: Math.max(c.quantity, s.needed) } : c))
        : [
            ...data.capabilities,
            { capability: s.capability as CommandNeed['capability'], quantity: s.needed, unit: s.unit as CommandNeed['unit'] },
          ];
    const payload = { expected_version: res.version, data },
      client_uuid = this.uuid('resource-edit', payload);
    await this.command(
      'resource-edit',
      res.id,
      client_uuid,
      () => this.api.editResource(res.id, { client_uuid, ...payload }),
      async (saved) => {
        this.toasts.success(this.w(s.capability) + ' added to ' + saved.name + '. Check its readiness, then send it.');
        // Test matrix E2.5 (24 Dec 2026): the team stays ticked (it was unticked, so the list turned into "Choose teams…");
        // it keeps its new version, so the send names the team as changed here.
        this.keepSelectedVersion(saved.id, saved.version);
        this.keys.clear();
        await this.loadResources();
        const now = this.resources().find((x) => x.resource.id === saved.id);
        if (now) this.keepSelectedVersion(now.resource.id, now.resource.version);
        if (now && !now.readiness_current) this.openCheck(now);
      },
    );
  }
  /** A ticked team changed here (a skill added, a check saved): it stays ticked, at its saved version. */
  private keepSelectedVersion(id: string, version: number) {
    this.selectedResources.update((rows) => rows.map((x) => (x.resource_id === id ? { ...x, expected_version: version } : x)));
  }
  /** "medical (needs 1 person, chosen 0)": the needs the ticked teams fall short of, in words. */
  coverageWords(): string {
    return this.coverageShortfalls()
      .map((s) => this.shortfallPart(s.capability, s.unit, s.needed, s.selected))
      .join('; ');
  }
  /** Dispatch was pressed with something missing: the fields it names are marked until they are filled in. */
  readonly dispatchTried = signal(false);
  /** E2E round 9 (11 Dec 2026): a field the "Some details need fixing" message names, marked invalid while it still lacks it. */
  dispatchInvalid(key: 'teams' | 'lead' | 'instructions' | 'suitability' | 'outside') {
    if (!this.dispatchTried()) return false;
    if (key === 'teams') return !this.selectedResources().length;
    if (key === 'outside') return !!this.outsideTicked().length && !this.outsideReason().trim();
    if (key === 'lead') return !this.leadToSend();
    if (key === 'instructions') return !this.dispatchInstructions().trim();
    return !this.suitability();
  }
  dispatch() {
    const b = this.bundle();
    if (!b) return;
    const problems = this.dispatchProblems();
    this.dispatchTried.set(problems.length > 0);
    if (problems.length) {
      // Owner (16 Dec 2026): the list shows above Send; the page no longer jumps to the top.
      this.error.set(['Some details need fixing. Nothing was sent; your entries are kept.', ...problems].join(' '));
      return;
    }
    const outside = new Set(this.outsideTicked().map((r) => r.resource.id)),
      reason = this.outsideReason().trim();
    const payload = {
      resources: this.selectedResources().map((s) => (outside.has(s.resource_id) ? { ...s, outside_area_reason: reason } : { ...s })),
      lead_person_id: this.leadToSend(),
      instructions: this.dispatchInstructions(),
      proposed_destination: this.destination(),
      suitability_attested: true as const,
    };
    void this.executeCase('dispatch', 'Dispatch', payload, (key) => this.api.dispatch(b.incident.id, { ...key, ...payload }));
  }
  readonly cancelTried = signal(false);
  async cancel() {
    const b = this.bundle();
    if (!b) return;
    if (this.supportingLoading()) {
      this.error.set("This incident's teams are still loading. Try again in a moment.");
      return;
    }
    // Test matrix E2.12 (24 Dec 2026): a blank reason is named here, with its box in red; it went to the server.
    this.cancelTried.set(!this.cancelReason().trim());
    if (!this.cancelReason().trim()) {
      this.error.set('Fill in the box in red: Why cancel it. Nothing was sent.');
      this.reveal();
      return;
    }
    const a = this.assignments().find((a) => a.id === b.incident.active_assignment_id),
      versions: Record<string, number> = {};
    // S2.39: a team sent from outside this barangay isn't on its team list; it is read on its own, for its version.
    // Review (25 Dec 2026): it joins the list for now. Only a team the server itself recorded as sent outside its
    // barangays (`outside_area`, which an older server never sends) stays among the outside teams chosen, with the reason
    // asked again on the next send; an older server refuses that reason.
    const missing = (a?.resources ?? []).filter((r) => !this.resources().some((x) => x.resource.id === r.resource_id));
    if (a && missing.length) {
      const epoch = this.epoch,
        got = await Promise.all(
          missing.map((m) =>
            Promise.resolve()
              .then(() => this.api.getResource(m.resource_id, this.controller?.signal))
              .catch(() => null),
          ),
        );
      if (epoch !== this.epoch) return;
      const found = got.filter((r): r is CommandResourceBundle => !!r),
        sentOutside = found.filter((r) => a.outside_area?.some((o) => o.resource_id === r.resource.id));
      if (sentOutside.length) {
        this.outsideDispatch.set(true);
        this.outsideChosen.update((list) => [
          ...list.filter((x) => !sentOutside.some((r) => r.resource.id === x.resource.id)),
          ...sentOutside,
        ]);
      }
      this.resources.update((list) => [...list, ...found.filter((r) => !list.some((x) => x.resource.id === r.resource.id))]);
    }
    if (!a || a.resources.some((r) => !this.resources().some((x) => x.resource.id === r.resource_id))) {
      this.error.set('The teams that are out are still loading, so nothing was cancelled. Press Reload on the team list, then try again.');
      return;
    }
    for (const r of a.resources) versions[r.resource_id] = this.resources().find((x) => x.resource.id === r.resource_id)!.resource.version;
    const payload = { reason: this.cancelReason(), resource_versions: versions };
    void this.executeCase('cancel', 'Dispatch', payload, (key) => this.api.cancel(b.incident.id, { ...key, ...payload }));
  }
  setResponse<K extends keyof ResponseDraft>(key: K, value: ResponseDraft[K]) {
    this.response.update((r) => ({ ...r, [key]: value }));
  }
  setResponseTime(value: string) {
    this.setResponse('occurred_at', reliefTimeFromPHT(value));
  }
  /** Test matrix E2.20, E2.21, E2.23 (24 Dec 2026): Post update with boxes empty names them and marks them red; nothing is sent. */
  readonly responseTried = signal(false);
  responseMissing(): { key: string; label: string }[] {
    const r = this.response(),
      people = r.people === null || (r.people as unknown) === '' ? NaN : Number(r.people);
    return [
      { key: 'time', label: 'Time it happened', bad: !this.responseNow() && !r.occurred_at },
      {
        key: 'people',
        label: 'Number of people (how many were transported, 1 or more)',
        bad: r.action === 'evacuees_transported' && !(Number.isInteger(people) && people >= 1),
      },
      { key: 'notes', label: 'Note', bad: !r.notes.trim() },
    ]
      .filter((m) => m.bad)
      .map(({ key, label }) => ({ key, label }));
  }
  responseBad(key: string) {
    return this.responseTried() && this.responseMissing().some((m) => m.key === key);
  }
  recordResponse() {
    const b = this.bundle();
    if (!b) return;
    if (this.response().action === 'evacuees_transported' && this.hasTrip()) {
      this.error.set('This report already has its “Evacuees transported” update. Choose Update instead. Nothing was sent.');
      this.reveal();
      return;
    }
    const missing = this.responseMissing();
    this.responseTried.set(missing.length > 0);
    if (missing.length) {
      this.error.set('Fill in the boxes in red: ' + missing.map((m) => m.label).join(', ') + '. Nothing was sent.');
      this.reveal();
      return;
    }
    // "Now" stamps the time once, on the first save; a retry then sends the same command.
    if (this.responseNow() && !this.response().occurred_at) this.setResponse('occurred_at', new Date(this.serverClock.now()).toISOString());
    const payload = structuredClone(this.response());
    void this.executeCase('response', 'Respond', payload, (key) => this.api.response(b.incident.id, { ...key, ...payload }));
  }
  setHandoff(key: keyof ReturnType<typeof this.handoffDraft>, value: string) {
    const officeChanged = key === 'destination_office_id' && value !== this.handoffDraft().destination_office_id;
    this.handoffDraft.update((h) => ({ ...h, [key]: value }));
    // Hand over (24 Dec 2026): the receiver is chosen from the receiving office's staff, so a new office clears them.
    if (officeChanged) {
      this.handoffDraft.update((h) => ({ ...h, receiver_person_id: '' }));
      void this.loadReceivers(value);
    }
  }
  /** Staff of the receiving office who can confirm a handover (the same list as a team's people). */
  readonly receiverChoices = signal<PersonChoice[]>([]);
  readonly receiversLoading = signal(false);
  /** Why the names could not be read; '' while they are being read or once they are. Not the same as an office without staff. */
  readonly receiversUnread = signal('');
  private receiverSequence = 0;
  async loadReceivers(office: string) {
    const sequence = ++this.receiverSequence,
      epoch = this.epoch;
    this.receiverChoices.set([]);
    this.receiversUnread.set('');
    if (!office) return;
    this.receiversLoading.set(true);
    try {
      const r = await this.api.responders(office, this.controller?.signal);
      if (epoch !== this.epoch || sequence !== this.receiverSequence) return;
      const me = this.context()?.person_id;
      this.receiverChoices.set(
        r.items.map((p) => ({ id: p.person_id, name: p.name, ...(p.person_id === me ? { note: 'You' } : p.role ? { note: p.role } : {}) })),
      );
      this.people.update((all) => ({ ...all, ...Object.fromEntries(r.items.map((p) => [office + '|' + p.person_id, p.name])) }));
    } catch (e) {
      // The picker still takes a typed staff ID.
      if (epoch === this.epoch && sequence === this.receiverSequence)
        this.receiversUnread.set('The names of this office’s staff could not be read. ' + describeError(e));
    } finally {
      if (epoch === this.epoch && sequence === this.receiverSequence) this.receiversLoading.set(false);
    }
  }
  /** The receiving person's name for the hand-over form and its sent card, or '' when it is not known here. */
  receiverName(id: string, office = this.handoffDraft().destination_office_id) {
    return this.people()[office + '|' + id] || this.knownName(id);
  }
  /** An office's name, from the offices this person works with, or the office catalogue when known. */
  receivingOfficeName(id: string) {
    const name = this.officeName(id);
    return name && name !== id ? name : 'the receiving office';
  }
  /** Live test E2.38 (24 Dec 2026): the office a handoff is for, by the name the server sends, else as before. */
  handoffOffice(h: Pick<CommandHandoff, 'destination_office_id' | 'destination_office_name'>) {
    return h.destination_office_name?.trim() || this.receivingOfficeName(h.destination_office_id);
  }
  /** E2.38: who sent a handoff and from which office ("MDRRMO Staff 2 · MDRRMO"); '' when the server doesn't say. */
  handoffSender(h: Pick<CommandHandoff, 'sender_name' | 'sender_office_name'>) {
    return [h.sender_name?.trim(), h.sender_office_name?.trim()].filter(Boolean).join(' · ');
  }
  /** "Ask them to confirm" was pressed with boxes empty: those boxes turn red until filled. */
  readonly handoffTried = signal(false);
  handoffMissing(): { key: string; label: string }[] {
    const h = this.handoffDraft();
    return [
      { key: 'office', label: 'Receiving office', bad: !h.destination_office_id },
      { key: 'receiver', label: 'Who receives it', bad: !h.receiver_person_id },
      { key: 'summary', label: 'What they need to know', bad: !h.summary.trim() },
      { key: 'reference', label: 'Coordination reference', bad: !h.reference.trim() },
    ]
      .filter((m) => m.bad)
      .map(({ key, label }) => ({ key, label }));
  }
  handoffBad(key: string) {
    return this.handoffTried() && this.handoffMissing().some((m) => m.key === key);
  }
  /** Test matrix E2.34 (24 Dec 2026): after sending, the handover shows what was sent; "Hand over again" opens a new form. */
  readonly handoffAgain = signal(false);
  /** The sent handover's state in words: waiting, confirmed (and when), or out of date since later updates. */
  handoverStatus(): { word: string; tone: string; text: string } {
    const h = this.handoff();
    if (!h?.handoff) return { word: this.supportingLoading() ? 'Loading…' : 'Not requested', tone: 'slate', text: '' };
    if (!h.current)
      return {
        word: 'Needs a new handover',
        tone: 'gold',
        text: 'Updates were posted after this handover, so it is for an earlier response. Hand it over again so they confirm the latest.',
      };
    if (h.handoff.state === 'acknowledged')
      return {
        word: 'Confirmed',
        tone: 'green',
        text: 'Confirmed' + (h.handoff.acknowledged_at ? ' ' + this.time(h.handoff.acknowledged_at) : '') + '. You can propose closure.',
      };
    return { word: 'Waiting to be confirmed', tone: 'gold', text: 'Waiting for them to confirm it in their Receiving inbox.' };
  }
  requestHandoff() {
    const b = this.bundle();
    if (!b) return;
    // Test matrix E2.27-E2.31: every empty box is named before anything is sent (it came back as server words, one box
    // at a time, and "Receiving office: enter a valid ID" for an office not chosen).
    const missing = this.handoffMissing();
    this.handoffTried.set(missing.length > 0);
    if (missing.length) {
      this.error.set('Fill in the boxes in red: ' + missing.map((m) => m.label).join(', ') + '. Nothing was sent.');
      this.reveal();
      return;
    }
    const payload = structuredClone(this.handoffDraft());
    void this.executeCase('handoff', 'Respond', payload, (key) => this.api.handoff(b.incident.id, { ...key, ...payload })).then(() => {
      if (this.bundle()?.incident.current_handoff_id && !this.error()) {
        this.handoffAgain.set(false);
        this.handoffTried.set(false);
        this.handoffDraft.set({ destination_office_id: '', receiver_person_id: '', summary: '', reference: '' });
      }
    });
  }
  /** The receiving inbox was read at least once, so an empty list means none are waiting. */
  readonly receivingLoaded = signal(false);
  /** One handover in the receiving inbox, in words: waiting for you, confirmed (and when), or out of date. */
  receivingState(r: Receiving): { word: string; tone: string; text: string; canConfirm: boolean } {
    if (r.state === 'acknowledged')
      return {
        word: 'Confirmed',
        tone: 'green',
        text: 'You confirmed it' + (r.acknowledged_at ? ' ' + this.time(r.acknowledged_at) : '') + '.',
        canConfirm: false,
      };
    if (!r.current)
      return {
        word: 'Out of date',
        tone: 'slate',
        text: 'Updates were posted after this was sent, so it can’t be confirmed. The office handling the report hands it over again.',
        canConfirm: false,
      };
    return { word: 'Waiting for you', tone: 'gold', text: '', canConfirm: this.permission('Respond') };
  }
  async loadReceiving(more = false) {
    if (!this.permission('Respond') || this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const r = await this.api.receiving(more ? (this.receivingCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        this.receiving.set(more ? [...this.receiving(), ...r.items] : r.items);
        this.receivingCursor.set(r.next_cursor);
        this.receivingLoaded.set(true);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async acknowledge(r: Receiving) {
    if (!this.canWrite('Respond')) return;
    const payload = { expected_version: r.incident_version, handoff_expected_version: r.version, acknowledgement: this.acknowledgement() },
      client_uuid = this.uuid('ack:' + r.id, payload);
    await this.command(
      'acknowledge',
      r.id,
      client_uuid,
      () => this.api.acknowledge(r.id, { ...payload, client_uuid }),
      (result) => {
        // Test matrix E2.37 (24 Dec 2026): the row turns to Confirmed where it is, and the line says what happens next in
        // plain words (it said "recorded at incident v11. Reload inbox/current case").
        this.receiving.update((rows) =>
          rows.map((x) => (x.id === r.id ? { ...x, ...result.handoff, incident_version: result.incident_version } : x)),
        );
        if (this.bundle()?.incident.id === r.incident_id) this.requiresReload.set(true);
        this.toasts.success('Handover of ' + r.incident_ref + ' confirmed.');
        this.notice.set(
          'You confirmed the handover of ' +
            r.incident_ref +
            '. The office handling the report can now propose closing it. Checking people in at a center is still done in Evacuee monitoring.',
        );
        this.acknowledgement.set('');
        this.error.set('');
      },
    );
  }
  runAdmission(command: AdmissionCommand) {
    void this.executeCase(command.kind, command.action, command.payload, command.submit);
  }
  setAdmissionReview(state: AdmissionReviewState | null) {
    this.admissionReview.set(state);
    this.admissionAttested.set(false);
  }
  /** RG9b: the card itself says why a check-in was refused; the closure being written stays while the report still opens. */
  admissionDenied(error: unknown) {
    void this.reportStays(error);
  }
  /**
   * S8 (26 Dec 2026): people the team took may be at several places, or at one that checks nobody in (a hospital, a relative's
   * house). The closure then says place by place where they are, and the MDRRMO officer who approves it checks with those places.
   */
  readonly placeOptions = [
    [false, 'One center that checked them in'],
    [true, 'Several places, or somewhere else'],
  ] as const;
  placesOffered() {
    return !!this.bundle()?.incident.evacuees_transported && (this.byPlaces() || !!this.admissionReview()?.by_places);
  }
  byPlaces() {
    return !!this.bundle()?.incident.evacuees_transported && !!this.closure().arrival_places?.length;
  }
  setByPlaces(on: boolean) {
    if (on !== this.byPlaces())
      this.setClosure('arrival_places', on ? [{ place: '', people: this.bundle()?.incident.last_response?.people || null }] : undefined);
  }
  setPlace(index: number, change: { place?: string; people?: number | null }) {
    this.setClosure(
      'arrival_places',
      this.closure().arrival_places?.map((p, i) => (i === index ? { ...p, ...change } : p)),
    );
  }
  addPlace() {
    this.setClosure('arrival_places', [...(this.closure().arrival_places ?? []), { place: '', people: null }]);
  }
  removePlace(index: number) {
    this.setClosure(
      'arrival_places',
      this.closure().arrival_places?.filter((_, i) => i !== index),
    );
  }
  placeOk(p: { place: string; people: number | null }) {
    return !!p.place.trim() && Number.isSafeInteger(p.people) && p.people! >= 1;
  }
  /** How many people the lines name, beside the number of the team's latest update. */
  placesLine() {
    const named = (this.closure().arrival_places ?? []).reduce((n, p) => n + (Number(p.people) || 0), 0),
      took = this.bundle()?.incident.last_response?.people;
    return (
      `${named} ${named === 1 ? 'person' : 'people'} named.` + (took && took !== named ? ` The team’s latest update says ${took}.` : '')
    );
  }
  /** The places on the closure that was sent, in place of a center's check-in. */
  readonly sentPlaces = computed(() => {
    const c = this.bundle()?.incident.closure;
    return c?.arrival_places?.length && !c.admission_revision ? c.arrival_places : null;
  });
  placesText(places: { place: string; people: number }[]) {
    return places.map((p) => `${p.place} (${p.people} ${p.people === 1 ? 'person' : 'people'})`).join(', ');
  }
  setClosure<K extends keyof ClosureDraft>(key: K, value: ClosureDraft[K]) {
    this.closure.update((c) => ({ ...c, [key]: value }));
    this.closureMine.add(key);
    this.reviewAttested.set(false);
    this.resetChecks('review-');
  }
  /** Send for approval pressed with boxes empty: they turn red and one line names them (test matrix A6). */
  readonly closureTried = signal(false);
  /** The server needs how many people were helped, 0 included (CLOSURE_COUNT_REQUIRED): a whole number from 0. */
  closurePeopleOk() {
    const n = this.closure().people;
    return typeof n === 'number' && Number.isInteger(n) && n >= 0;
  }
  /** I14 (25 Dec 2026): "No" to another office taking in people needs its reason (the server's NO_HANDOFF_REASON_REQUIRED). */
  whyNotMissing() {
    return !this.closure().handoff_required && !this.closure().no_handoff_reason.trim();
  }
  /**
   * Coordinator (25 Dec 2026): "Who follows it up" took a typed staff ID, which nobody knows on a disaster day. It is
   * picked by name now, from the staff set up for the incident's office (GET /staff/command-people, the list the
   * handover and the teams use; anyone who may open the incident may read it). The server also wants a person whose own
   * access covers the barangay and the disaster, which that list doesn't say (see `outOfReach`).
   */
  readonly followers = signal<PersonChoice[]>([]);
  /** 'unread': the names could not be read, so the staff ID is typed, with a hint. */
  readonly followersState = signal<'' | 'loading' | 'ready' | 'unread'>('');
  /** Staff who can't follow this incident up, with why. They are not offered; one chosen before says so. */
  readonly cannotFollow = signal<Record<string, string>>({});
  readonly cannotFollowIds = computed(() => Object.keys(this.cannotFollow()));
  private followersKey = '';
  /** The office, barangay and disaster to list staff for, while the closure asks who follows it up; else ''. */
  readonly followersFor = computed(() => {
    const i = this.bundle()?.incident;
    return i && this.view === 'closure' && this.closure().outcome === 'unable_to_complete' && !this.closureSent()
      ? [i.office_id, i.barangay, i.event_id ?? ''].join('|')
      : '';
  });
  async loadFollowers() {
    const i = this.bundle()?.incident,
      key = this.followersFor(),
      epoch = this.epoch;
    if (!i || !key) return;
    const stale = () => epoch !== this.epoch || key !== this.followersKey;
    this.followersKey = key;
    this.followersState.set('loading');
    this.cannotFollow.set({});
    try {
      const { items } = await this.api.responders(i.office_id, this.controller?.signal);
      const out = await this.outOfReach(i);
      if (stale()) return;
      const me = this.context()?.person_id,
        office = this.officeName(i.office_id);
      this.people.update((all) => ({ ...all, ...Object.fromEntries(items.map((p) => [i.office_id + '|' + p.person_id, p.name])) }));
      this.cannotFollow.set(out);
      this.followers.set(
        items.map((p) => ({
          id: p.person_id,
          name: p.name,
          note: [p.person_id === me ? 'You' : '', p.role, office].filter(Boolean).join(' · '),
        })),
      );
      this.followersState.set('ready');
    } catch {
      if (stale()) return;
      this.followersState.set('unread');
      void this.nameFollower(this.closure().followup_owner_person_id);
    }
  }
  /**
   * Of the office's staff, those who can't open this incident: their barangays or disasters don't cover it, or their role
   * has no Command & response. Known only to someone who may open Office access; for anyone else the server says it when
   * the closure is sent (`followerRefusal`).
   */
  private async outOfReach(i: CommandCase): Promise<Record<string, string>> {
    const domain = domainSpec('command'),
      out: Record<string, string> = {};
    if (!domain || this.access.viewingAs?.() || officeAccessGate(this.access.current()) !== 'ok') return out;
    try {
      const [staff, { holdings }] = await Promise.all([
        this.officeAccess.staff(this.controller?.signal),
        this.officeAccess.holdings(domain, this.controller?.signal),
      ]);
      for (const s of staff) {
        const scope = (s.person as Partial<Person> | undefined)?.scope,
          events = s.super_admin ? null : holdings.get(s.person_id)?.extra;
        if (Array.isArray(scope) && !scope.includes(i.barangay)) out[s.person_id] = 'can’t open reports of Brgy. ' + i.barangay;
        else if (i.event_id && events && !events.includes(i.event_id)) out[s.person_id] = 'isn’t assigned to ' + this.incidentDisaster(i);
        else if (s.person && !s.super_admin && !hasFunction(s.person, domain)) out[s.person_id] = 'can’t open Command & response';
      }
      return out;
    } catch {
      // A help, never a blocker: the office's whole list is offered, and the server checks the person.
      return {};
    }
  }
  private incidentDisaster(i: CommandCase) {
    return this.events().find((e) => e.id === i.event_id)?.name ?? 'this disaster';
  }
  /** Someone chosen whose name the list didn't give: a typed staff ID, or the person on a closure that was sent. */
  private readonly followerToName = computed(() => {
    const i = this.bundle()?.incident,
      c = this.closure(),
      id = c.followup_owner_person_id;
    if (!i || !id || c.outcome !== 'unable_to_complete' || !['closure', 'closure-review'].includes(this.view)) return '';
    if (this.view === 'closure' && !this.closureSent() && this.followersState() !== 'ready') return '';
    return this.receiverName(id, i.office_id) ? '' : id;
  });
  /** Looks one person up by staff ID, and says so when they can't follow this incident up. */
  async nameFollower(id: string | null) {
    const i = this.bundle()?.incident,
      epoch = this.epoch;
    if (!i || !id || this.receiverName(id, i.office_id)) return;
    const key = i.office_id + '|' + id;
    this.finding.update((all) => [...new Set([...all, key])]);
    try {
      const p = await this.api.person(id, i.office_id, this.controller?.signal);
      if (epoch === this.epoch) this.people.update((all) => ({ ...all, [key]: p.name }));
    } catch (e) {
      // With no list either, a 404 may only mean this server can't look names up: the server checks the ID when it is sent.
      const unknown = e instanceof ApiError && (e.code === 'INVALID_RESPONDER' || (e.status === 404 && this.followersState() === 'ready'));
      if (epoch === this.epoch && unknown && !this.closureSent())
        this.cannotFollow.update((all) => ({ ...all, [id]: 'doesn’t belong to anyone set up for ' + this.officeName(i.office_id) }));
    } finally {
      if (epoch === this.epoch) this.finding.update((all) => all.filter((k) => k !== key));
    }
  }
  /** Who follows it up, by name; their staff ID in words only while no name is known. */
  followerWords(id: string) {
    const office = this.bundle()?.incident.office_id ?? '',
      name = this.receiverName(id, office);
    if (name) return name;
    if (this.finding().includes(office + '|' + id)) return 'Looking up the name…';
    return id === this.context()?.person_id ? 'You' : staffIdWords(id);
  }
  /** CMD-3 (25 Dec 2026): someone else is to follow it up, and nothing but a call tells them. */
  callFollower(id: string | null) {
    return !!id && id !== this.context()?.person_id && !this.followerProblem();
  }
  /** Why the person chosen can't follow it up, or ''. */
  readonly followerProblem = computed(() => {
    const id = this.closure().followup_owner_person_id,
      why = id && this.cannotFollow()[id];
    return why ? `${this.followerWords(id)} ${why}. Choose someone else.` : '';
  });
  /** The box is empty after Send for approval was pressed, or the person in it can't follow the incident up. */
  followerBad() {
    return (this.closureTried() && !this.closure().followup_owner_person_id) || !!this.followerProblem();
  }
  setFollower(id: string | null | undefined) {
    this.setClosure('followup_owner_person_id', id?.trim() || null);
  }
  /**
   * The server refused the person chosen to follow it up: the box says so by name and they are not offered again. Its 403
   * about the disaster has the same code as the sender's own lost access, so the incident is read once more: still open to
   * the sender means it is about the person chosen, and the page stays.
   */
  private async followerRefusal(i: CommandCase, id: string | null, e: unknown): Promise<unknown> {
    if (!id || !(e instanceof ApiError)) return e;
    const event = e.code === 'COMMAND_EVENT_OUT_OF_SCOPE' && id !== this.context()?.person_id;
    if (!event && !FOLLOWER_REFUSED.includes(e.code)) return e;
    if (event) {
      try {
        await this.api.get(i.id, this.controller?.signal);
      } catch {
        return e;
      }
    }
    const why = event
      ? 'isn’t assigned to ' + this.incidentDisaster(i)
      : e.code === 'INVALID_RESPONDER'
        ? 'isn’t an active staff member'
        : 'isn’t set up for ' + this.officeName(i.office_id) + ' in Brgy. ' + i.barangay;
    this.cannotFollow.update((all) => ({ ...all, [id]: why }));
    return event ? new ApiError(400, 'FOLLOWUP_OWNER_OUT_OF_SCOPE', e.serverMessage) : e;
  }
  proposeClosure() {
    const b = this.bundle();
    if (!b) return;
    const unable = this.closure().outcome === 'unable_to_complete';
    const missing = [
      ...(unable && !this.closure().followup_owner_person_id ? ['Who follows it up: choose who.'] : []),
      ...(unable && this.followerProblem() ? ['Who follows it up: ' + this.followerProblem()] : []),
      ...(unable && !this.closure().followup.trim() ? ['What still needs to be done: say what is left.'] : []),
      ...(!this.closure().summary.trim() ? ['What was done: say what the team did.'] : []),
      ...(!this.closurePeopleOk() ? ['People helped: enter how many, or 0 if none.'] : []),
      ...(this.byPlaces() && !this.closure().arrival_places!.every((p) => this.placeOk(p))
        ? ['Where the team took them: name each place and how many people are there.']
        : []),
      ...(this.exceptionMissing() ? ['Why some proof is missing: ' + this.exceptionNeed()] : []),
      ...(this.whyNotMissing() ? ['Why not: say why no other office took in people.'] : []),
    ];
    if (missing.length) {
      this.closureTried.set(true);
      this.error.set(['Some details need fixing. Nothing was sent; your entries are kept.', ...missing].join(' '));
      this.reveal();
      return;
    }
    this.closureTried.set(false);
    if (b.incident.evacuees_transported && !this.byPlaces() && !this.admissionReview()?.ready) {
      this.error.set('The team took people to a center. Confirm their check-in under this form first, then send the closure.');
      return;
    }
    // E2E (11 Dec 2026): the server refuses a closure without this reason (CLOSURE_EVIDENCE_REQUIRED); say so first.
    if (this.exceptionMissing()) {
      this.error.set(
        'Some details need fixing. Nothing was sent; your entries are kept. Why some proof is missing: ' + this.exceptionNeed(),
      );
      this.reveal();
      return;
    }
    const { arrival_places, ...answers } = structuredClone(this.closure()),
      places = this.byPlaces() ? arrival_places!.map((p) => ({ place: p.place.trim(), people: p.people! })) : null;
    const payload = {
      // The follow-up is asked only of a response that could not be completed: an answer hidden since is not sent.
      closure: {
        ...answers,
        ...(unable ? {} : { followup_owner_person_id: null, followup: '' }),
        ...(places ? { arrival_places: places } : {}),
      },
      public_message: this.publicMessage(),
      ...(b.incident.evacuees_transported && !places ? { expected_admission_revision: this.admissionReview()!.revision } : {}),
    };
    void this.executeCase('closure', 'Respond', payload, async (key) => {
      try {
        return await this.api.closure(b.incident.id, { ...key, ...payload });
      } catch (e) {
        throw await this.followerRefusal(b.incident, payload.closure.followup_owner_person_id, e);
      }
    });
  }
  review() {
    const b = this.bundle();
    if (!b) return;
    const decision = this.reviewDecision();
    if (b.incident.evacuees_transported && decision === 'approve' && !this.reviewEligible()) {
      this.error.set(
        this.sentPlaces()
          ? 'Another MDRRMO officer must review this closure, and tick that each place was checked.'
          : 'Another MDRRMO officer must review this closure, and the check-in of everyone the team took must be confirmed first.',
      );
      return;
    }
    if (!decision) {
      this.error.set('Decision: choose Approve and close, or Send it back. Nothing was sent.');
      this.reveal();
      return;
    }
    // Live Flow 2 (14 Dec 2026): an empty Reason went to the server and came back as "Reason is required", leaving the
    // incident in closure review. The server needs a reason for both decisions, so check it here, as reopen() does.
    this.reviewTried.set(!this.reviewReason().trim());
    if (!this.reviewReason().trim()) {
      this.error.set('Some details need fixing. Nothing was sent; your entries are kept. Reason: fill this in.');
      this.reveal();
      return;
    }
    if (decision === 'approve' && (!this.evidenceReady() || !this.reviewAttested())) {
      this.error.set(
        this.closureFiles().some((f) => f.required)
          ? 'Open each closure proof file under Photos and files, then tick that you reviewed them. Nothing was sent.'
          : 'Read why the proof is missing, then tick that you reviewed it. Nothing was sent.',
      );
      this.reveal();
      return;
    }
    const payload = {
      decision,
      reason: this.reviewReason(),
      evidence_attested: this.reviewAttested(),
      evidence_digest: b.evidence_digest,
      public_message: this.publicMessage(),
      ...(b.incident.evacuees_transported && decision === 'approve'
        ? this.sentPlaces()
          ? { arrival_places_attested: this.admissionAttested() }
          : { expected_admission_revision: this.admissionReview()!.revision, admission_review_attested: this.admissionAttested() }
        : {}),
    };
    void this.executeCase('review', 'Close', payload, (key) => this.api.review(b.incident.id, { ...key, ...payload })).then(() => {
      if (this.bundle()?.incident.id === b.incident.id && this.bundle()?.incident.phase !== 'closure_review') void this.findNextReview();
    });
  }
  /**
   * FI-16 (24 Dec 2026): after a decision the reviewer goes straight to the next closure waiting for approval (it stayed
   * on the closed incident with Reopen only). The oldest other one; its own page says when it was this person's proposal.
   */
  readonly nextReview = signal<{ id: string; ref: string; count: number } | null>(null);
  readonly nextReviewChecked = signal(false);
  /** 30 Dec 2026: the list could not be read, so the page must not say that nothing else is waiting. */
  readonly nextReviewUnread = signal(false);
  async findNextReview() {
    const here = this.bundle()?.incident.id,
      epoch = this.epoch;
    try {
      const r = await this.api.list({ phase: 'closure_review' }, this.controller?.signal);
      if (epoch !== this.epoch) return;
      const others = r.items.filter((c) => c.id !== here).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
      this.nextReview.set(others.length ? { id: others[0].id, ref: others[0].ref, count: others.length } : null);
      this.nextReviewUnread.set(false);
    } catch {
      if (epoch !== this.epoch) return;
      this.nextReview.set(null);
      this.nextReviewUnread.set(true);
    } finally {
      if (epoch === this.epoch) this.nextReviewChecked.set(true);
    }
  }
  async reload() {
    this.correcting.set(false);
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError()) {
      this.error.set('Your last action is still unconfirmed. Check it at the top of this page first; what you typed is kept.');
      return;
    }
    const id = this.bundle()?.incident.id ?? this.id(),
      epoch = this.epoch;
    if (!id || this.busy() || this.writing() || this.uploading()) return;
    this.busy.set(true);
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.applyCase(b);
      this.requiresReload.set(false);
      this.keys.clear();
      this.error.set('');
      this.notice.set('The saved version is shown now. What you had typed was replaced.');
      await this.supporting();
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    const id = this.bundle()?.incident.id ?? this.id(),
      epoch = this.epoch;
    if (!id || this.busy() || this.writing()) return;
    this.busy.set(true);
    try {
      const r = await this.api.get(id, this.controller?.signal);
      if (epoch === this.epoch) this.latest.set(r);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async adopt() {
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError()) return;
    const b = this.latest();
    if (!b) return;
    this.applyCase(b);
    this.requiresReload.set(false);
    this.keys.clear();
    this.error.set('');
    this.notice.set('Their version is shown now. Yours was not saved.');
    await this.supporting();
  }
  /** What this person typed on the step they are on, for the comparison. */
  typedHere(): Record<string, unknown> {
    const a = this.admissionDraft(),
      written = {
        ...(a.reference.trim() ? { reference: a.reference } : {}),
        ...(a.association.trim() ? { source_for_the_disaster_link: a.association } : {}),
        ...(a.correction.trim() ? { reason_for_the_correction: a.correction } : {}),
      },
      admission = admissionTyped(a) ? { center_admission: written } : {};
    switch (this.view) {
      case 'validate':
        return {
          triage: this.triage(),
          ...(this.sendsHere() && this.selectedResources().length
            ? { instructions: this.dispatchInstructions(), destination: this.destination() }
            : {}),
        };
      case 'dispatch':
        return { instructions: this.dispatchInstructions(), destination: this.destination(), handover: this.handoffDraft().summary };
      case 'response':
        return { response: this.response(), handover: this.handoffDraft().summary, ...admission };
      case 'closure':
        return {
          closure: this.closure(),
          // The record's own IDs are not shown, so the person chosen goes by name.
          ...(this.closure().followup_owner_person_id
            ? { who_follows_it_up: this.followerWords(this.closure().followup_owner_person_id!) }
            : {}),
          public_message: this.publicMessage(),
          ...admission,
        };
      case 'closure-review':
        return { decision: this.reviewDecision(), reason: this.reviewReason(), public_message: this.publicMessage(), ...admission };
      default:
        return { assessment: this.fields(), reason: this.editReason() };
    }
  }
  /** The step this person is on is still open on the newer version, so what they typed can still be saved. */
  keepable(now: CommandBundle): boolean {
    const was = this.bundle()?.incident.phase,
      p = now.incident.phase;
    if (was === p) return true;
    if (this.view === 'incident') return p === 'received' || p === 'validated';
    if (this.view === 'validate') return p === 'received';
    return ['dispatch', 'response', 'closure'].includes(this.view) && !['closure_review', 'closed', 'legacy_closed'].includes(p);
  }
  /**
   * I2 (25 Dec 2026): what this person typed, put on the incident as it is saved now. Boxes they left alone take the
   * other desk's values. The checks they ticked are asked again when the report itself changed. Nothing is saved until
   * they press the step's button again.
   */
  async keepMine() {
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError() || this.busy() || this.writing() || this.uploading()) return;
    const was = this.bundle(),
      now = this.latest();
    if (!was || !now || !this.keepable(now)) return;
    const reportChanged = this.putTypedOn(was, now, this.admissionDraft());
    this.formTouched = true;
    this.requiresReload.set(false);
    this.keys.clear();
    this.error.set('');
    this.notice.set(
      'What you typed is kept on the latest saved incident. Check it, then save it again.' +
        (reportChanged && this.view === 'validate' ? ' The report itself changed, so tick the checks again.' : ''),
    );
    await this.supporting();
  }
  /**
   * Shows `now` with what is typed on the page put back on it, still unsaved. `admission` is what stays on the center
   * admission's own form; `own` is what this newer record can't have changed. True when the report itself changed, so its
   * checks are asked again.
   */
  private putTypedOn(
    was: CommandBundle,
    now: CommandBundle,
    admission: AdmissionDraft,
    own: ('response' | 'closure' | 'public_message')[] = [],
  ): boolean {
    const mine = {
        fields: this.fields(),
        eventId: this.eventId(),
        linkTo: this.linkTo(),
        editReason: this.editReason(),
        triage: this.triage(),
        response: this.response(),
        closure: this.closure(),
        publicMessage: this.publicMessage(),
        decision: this.reviewDecision(),
        reason: this.reviewReason(),
        uploads: this.uploads(),
        teams: this.chosenTeams(),
        severityPicked: this.severityPicked(),
        quickChecks: this.quickChecks(),
      },
      triageWas = this.triageOf(was),
      closureWas = this.closureOf(was),
      refilled = this.refilled,
      closureMine = this.closureMine,
      reportChanged = was.incident.content_revision !== now.incident.content_revision,
      closureSame = JSON.stringify(was.incident.closure) === JSON.stringify(now.incident.closure),
      stillTyped = this.typed.carry(['dispatch', 'handoff', 'acknowledgement', ...own]);
    this.applyCase(now);
    this.admissionDraft.set(admission);
    this.fields.set(keepTyped(was.incident.assessment, mine.fields, now.incident.assessment));
    if (mine.eventId !== was.incident.event_id) this.eventId.set(mine.eventId);
    if (mine.linkTo !== was.incident.event_id) this.linkTo.set(mine.linkTo);
    this.editReason.set(mine.editReason);
    this.triage.set(keepTyped(triageWas, mine.triage, this.triageOf(now)));
    this.dupRef.set(this.triage().duplicate_of ?? '');
    this.severityPicked.set(mine.severityPicked);
    this.quickChecks.set(mine.quickChecks);
    if (reportChanged) {
      this.triage.update((t) => ({
        ...t,
        location_reviewed: false,
        source_checked: false,
        needs_reviewed: false,
        duplicates_checked: false,
      }));
      this.resetChecks('triage-');
    }
    this.response.set(this.postable(mine.response));
    this.closure.set(keepTyped(closureWas, mine.closure, this.closureOf(now)));
    this.refilled = refilled;
    this.closureMine = closureMine;
    this.publicMessage.set(mine.publicMessage);
    this.reviewReason.set(mine.reason);
    if (closureSame) this.reviewDecision.set(mine.decision);
    this.uploads.set(mine.uploads);
    // The teams are ticked again once the list has loaded, each one at its version now and only while it is free.
    if (['dispatch', 'validate'].includes(this.view) && mine.teams.length) this.restoreSelection = mine.teams;
    stillTyped();
    return reportChanged;
  }
  /** What the check of the household or family a report was made for found, in words (it showed codes and an ID). */
  readonly relationWords = {
    none: 'This report isn’t linked to a household or family on record.',
    unavailable: 'The household or family on record can’t be read now. Try again later.',
    scope_mismatch: 'The household or family on record is outside the barangays you can see.',
    resolved: 'The household or family is on record. Whether they need extra help isn’t confirmed yet.',
  };
  /** The server checks a household only for someone who may open Residents › Households, which the MDRRMO's roles don't have. */
  canCheckHousehold() {
    const me = this.access.current();
    return canOpenSub(me, 'residents', 'households') && can(me, 'residents', 'Households', 'View');
  }
  async resolveRelation() {
    const b = this.bundle(),
      epoch = this.epoch;
    if (!b || this.busy() || !this.canCheckHousehold()) return;
    this.busy.set(true);
    this.relation.set(null);
    this.reporterNote.set('');
    try {
      const r = await this.api.relation(b.incident.id, this.controller?.signal);
      if (epoch === this.epoch) this.relation.set(r);
    } catch (e) {
      if (epoch === this.epoch && (await this.reportStays(e))) this.reporterNote.set(this.relationProblem(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Why the household could not be checked, for the line beside the button. */
  private relationProblem(e: unknown) {
    if (!(e instanceof ApiError) || e.status !== 403) return 'The household wasn’t checked. ' + describeError(e);
    return e.code === 'OUT_OF_SCOPE'
      ? this.relationWords.scope_mismatch
      : 'Your access doesn’t include Households under Residents, so it can’t be checked here.';
  }
  /**
   * Browser test RG9b (25 Dec 2026): "Check the household on record" emptied the whole report for the MDRRMO. A look-up
   * beside the report (a household, one photo, a check-in) can be refused while the report itself is still this person's,
   * so the report is read once more, as for a follow-up person the server refuses (`followerRefusal`). It still opens: only
   * the look-up says no, and the page stays. It doesn't: the access is gone, and the page clears as always.
   */
  private async reportStays(e: unknown): Promise<boolean> {
    const id = this.bundle()?.incident.id,
      epoch = this.epoch,
      lost = (x: unknown) => x instanceof ApiError && [401, 403].includes(x.status);
    if ((e as Error)?.name === 'AbortError') return false;
    if (!lost(e)) return true;
    let why = e;
    if (id && (e as ApiError).status === 403) {
      try {
        await this.api.get(id, this.controller?.signal);
        return epoch === this.epoch;
      } catch (own) {
        // Without an answer about the report itself it stays too: its own next reading says if it is still theirs.
        if (!lost(own)) return epoch === this.epoch;
        why = own;
      }
    }
    if (epoch === this.epoch) this.handle(why);
    return false;
  }
  metadata(id: string) {
    return this.bundle()?.evidence.find((e) => e.id === id) ?? this.metadataCache()[id] ?? null;
  }
  /** E2E (10 Dec 2026): an attached file by its name and size, never its ID. */
  fileLabel(id: string) {
    const m = this.metadata(id);
    return m ? (m.original_name || 'Attached file') + ' (' + fileSize(m.size) + ')' : 'Attached file';
  }
  originalInspected(e: { id: string; sha256: string }) {
    const file = this.bundle()?.evidence.find((f) => f.id === e.id);
    if (!file || file.sha256 !== e.sha256) return;
    this.inspected.update((ids) => [...new Set([...ids, e.id])]);
    this.originalFailures.update((ids) => ids.filter((id) => id !== e.id));
    this.error.set('');
  }
  originalFailed(error: unknown, id: string) {
    this.inspected.update((ids) => ids.filter((old) => old !== id));
    this.originalFailures.update((ids) => [...new Set([...ids, id])]);
    this.reviewAttested.set(false);
    this.resetChecks('review-');
    // RG9b: one photo the server refuses doesn't empty the report; its own line says why.
    if (error instanceof ApiError && error.status === 403)
      void this.reportStays(error).then((stays) => stays && this.error.set(describeError(error)));
    else this.handle(error);
  }
  /** E2E (11 Dec 2026): an upload's step and state in words ("Closure · Uploaded"), never "closure · uploaded". */
  uploadLine(job: UploadJob) {
    const stage = { assessment: 'Report', response: 'Response update', closure: 'Closure' }[job.stage],
      state = { pending: 'Waiting to upload', uploaded: 'Uploaded', failed: 'Not uploaded' }[job.state];
    return [job.file.name, stage, job.message || state].join(' · ');
  }
  /** E2E round 7 (11 Dec 2026): uploads still waiting or refused; the uploads card shows only while there are any. */
  readonly uploadsLeft = computed(() => this.uploads().filter((j) => j.state !== 'uploaded'));
  /**
   * E2E round 7: beside a file on a step's form, that it is not sent yet (saving or sending the step attaches it), with
   * its virus scan; '' once the step was saved with it.
   */
  unsentNote(stage: UploadJob['stage'], id: string): string {
    const i = this.bundle()?.incident,
      kept = !i ? [] : stage === 'assessment' ? i.assessment.evidence_ids : stage === 'closure' ? (i.closure?.evidence_ids ?? []) : [];
    if (kept.includes(id)) return '';
    const m = this.metadataCache()[id];
    return 'Not sent yet: attached when you save or send this step.' + (m && 'scan_status' in m ? ' ' + virusScanText(m.scan_status) : '');
  }
  stageIds(stage: UploadJob['stage']) {
    return stage === 'assessment'
      ? this.fields().evidence_ids
      : stage === 'response'
        ? this.response().evidence_ids
        : this.closure().evidence_ids;
  }
  setStageIds(stage: UploadJob['stage'], ids: string[]) {
    if (stage === 'assessment') this.setFields({ ...this.fields(), evidence_ids: ids });
    else if (stage === 'response') this.setResponse('evidence_ids', ids);
    else this.setClosure('evidence_ids', ids);
  }
  removeEvidence(stage: UploadJob['stage'], id: string) {
    this.setStageIds(
      stage,
      this.stageIds(stage).filter((old) => old !== id),
    );
  }
  async chooseFiles(event: Event, stage: UploadJob['stage']) {
    const input = event.target as HTMLInputElement;
    let files = Array.from(input.files ?? []);
    input.value = '';
    // Test matrix A8: a file of the wrong kind or too big is named at once, not dropped without a word.
    const media = this.context()?.media;
    const bad = media ? files.filter((f) => !media.staff.mimes.includes(f.type) || f.size > proofLimit(media, f.type)) : [];
    if (media && bad.length) {
      const mb = (type: string) => Math.round(proofLimit(media, type) / 1048576);
      const limit = mb('video/mp4') === mb('') ? '' : `, and a video up to ${mb('video/mp4')} MB`;
      this.error.set(
        `Not added: ${bad.map((f) => f.name).join(', ')}. Proof can be a JPEG, PNG, WebP, MP4 or PDF file of up to ${mb('')} MB${limit}.` +
          (bad.some((f) => /\.hei[cf]$/i.test(f.name)) ? ' For an iPhone photo (HEIC), add a screenshot of it instead.' : ''),
      );
      // RG10b (25 Dec 2026): choosing a file presses no button, so nothing brought these words into view on a phone.
      this.reveal();
      files = files.filter((f) => !bad.includes(f));
    }
    if (!files.length) return;
    this.uploads.update((rows) => [
      ...rows,
      ...files.map((file) => ({ id: crypto.randomUUID(), file, stage, state: 'pending' as const, message: '' })),
    ]);
    const epoch = this.epoch;
    await this.uploadPending();
    // A photo that stayed behind looked as if it was on the report: its card, with the way to send it again, comes into view.
    if (epoch === this.epoch && this.uploadsLeft().some((j) => files.includes(j.file))) revealPart(this.host, this.injector, '#files-left');
  }
  async uploadPending() {
    const action = this.view === 'response' ? 'Respond' : this.view === 'closure' ? 'Respond' : 'Edit';
    if (!this.canWrite(action)) return;
    const epoch = this.epoch;
    this.uploading.set(true);
    try {
      for (const job of this.uploads().filter((j) => j.state !== 'uploaded')) {
        try {
          const media = this.context()!.media,
            policy = media.staff,
            ids = this.stageIds(job.stage);
          if (job.file.size > proofLimit(media, job.file.type) || !policy.mimes.includes(job.file.type))
            throw new Error('This kind of file, or its size, is not allowed.');
          if (ids.length >= policy.count)
            throw new Error('Only ' + policy.count + ' files can be added here. Remove one, then press Retry the uploads.');
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await job.file.arrayBuffer())))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          const duplicate = ids.find((id) => this.metadata(id)?.sha256 === hash);
          if (duplicate) {
            // The same photo picked again: it seemed to do nothing, as an uploaded file's words are not on the page.
            this.uploads.update((rows) => rows.filter((j) => j.id !== job.id));
            this.toasts.info(job.file.name + ' is already added here, so it was not added a second time.');
            continue;
          }
          const file = await this.api.upload(job.file);
          if (epoch !== this.epoch) return;
          if (file.sha256 !== hash)
            throw new Error('The uploaded file did not match the one you selected. It was not attached; try again.');
          this.metadataCache.update((all) => ({ ...all, [file.id]: file }));
          this.setStageIds(job.stage, [...this.stageIds(job.stage), file.id]);
          this.uploads.update((rows) =>
            rows.map((j) =>
              j.id === job.id
                ? {
                    ...j,
                    state: 'uploaded',
                    // E2E (11 Dec 2026): the file's id is already in this step's draft; saving or sending the step attaches it.
                    // E2E round 7: the step's file list says so (unsentNote) until it is sent.
                    message: 'Uploaded. ' + virusScanText(file.scan_status),
                  }
                : j,
            ),
          );
        } catch (e) {
          if (epoch !== this.epoch) return;
          if (e instanceof ApiError && [401, 403].includes(e.status)) {
            this.handle(e);
            return;
          }
          this.uploads.update((rows) =>
            rows.map((j) =>
              j.id === job.id
                ? {
                    ...j,
                    state: 'failed',
                    message: e instanceof ApiError ? describeError(e) : e instanceof Error ? e.message : describeError(e),
                  }
                : j,
            ),
          );
        }
      }
    } finally {
      if (epoch === this.epoch) this.uploading.set(false);
    }
  }
  private applyResource(r: CommandResource, status: CommandResourceBundle | null) {
    // Team page A (16 Dec 2026): the people on the team show by name at once; no "Find" to press.
    for (const id of new Set([r.lead_person_id, ...r.member_person_ids].filter(Boolean)))
      if (!this.people()[r.office_id + '|' + id]) void this.resolvePerson(id, r.office_id);
    this.resource.set(structuredClone(r));
    this.resourceStatus.set(status);
    this.resourceFields.set(resourceFields(r));
    this.resourceBaseline.set(JSON.stringify(this.resourceFields()));
    if (this.view === 'resource-edit') this.typed.settled();
    this.resourceTried.set(false);
    this.readiness.set(savedReadiness(r, this.serverClock.now()));
    this.latestResource.set(null);
    this.resourceConflict.set(false);
    // E2E round 7 (11 Dec 2026): the check shows its ticks as saved (they were cleared after Save readiness).
    this.readinessTimesEdited.set(false);
    this.checkBaseline = this.checkNow();
  }
  setResource<K extends keyof CommandResourceFields>(key: K, value: CommandResourceFields[K]) {
    const before = this.resourceFields(),
      officeChanged = key === 'office_id' && value !== before.office_id,
      kindChanged = key === 'kind' && value !== before.kind;
    this.resourceFields.update((r) => ({ ...r, [key]: value }));
    if (kindChanged) {
      // Test matrix E1.14 (24 Dec 2026): a vehicle or equipment has no roster (its card is hidden, so hidden members
      // were still sent), and a team or a vehicle is one unit (the server's rule). A vehicle's lead is its driver;
      // equipment's is who looks after it, the person adding it unless they choose someone else.
      this.resourceFields.update((r) => ({
        ...r,
        member_person_ids: value === 'team' ? (r.lead_person_id ? [r.lead_person_id] : []) : [],
        quantity: value === 'equipment' ? r.quantity : 1,
      }));
      if (value === 'equipment' && !this.resourceFields().lead_person_id) void this.useActingLead();
    }
    if (officeChanged && this.view === 'resource-edit') {
      void this.loadStaffChoices();
      // Test matrix E1.2, E1.3: the people already chosen are checked again in the new office; their names stay, and the
      // old "not found yet" line goes, since it was about the other office.
      if (this.error().startsWith(PEOPLE_ERROR)) this.error.set('');
      const f = this.resourceFields();
      for (const id of new Set([f.lead_person_id, ...f.member_person_ids].filter(Boolean))) void this.resolvePerson(id, f.office_id);
    }
    this.readiness.update((r) => ({ ...r, roster_checked: false, equipment_checked: false, comms_checked: false }));
    this.resetChecks('resource-check-');
  }
  /** How many of the listed barangays a team serves: "27 of 27" beside "All barangays". */
  barangaysServed(): number {
    const ids = this.resourceFields().barangay_ids;
    return (this.context()?.barangays ?? []).filter((b) => ids.includes(b.id)).length;
  }
  /** "All barangays": one tick for a team that goes anywhere, instead of one for each. */
  setAllBarangays(value: boolean) {
    const listed = (this.context()?.barangays ?? []).map((b) => b.id),
      others = this.resourceFields().barangay_ids.filter((id) => !listed.includes(id));
    this.setResource('barangay_ids', value ? [...others, ...listed] : others);
  }
  toggleResourceBarangay(id: string, value: boolean) {
    const ids = this.resourceFields().barangay_ids;
    this.setResource('barangay_ids', value ? [...new Set([...ids, id])] : ids.filter((old) => old !== id));
  }
  setRoster(value: string) {
    this.setResource(
      'member_person_ids',
      value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
  }
  setReadiness<K extends keyof CommandReadiness>(key: K, value: CommandReadiness[K]) {
    // QA (10 Dec 2026): fixing a time keeps the ticks; only a change of readiness state asks for them again.
    if (key === 'state') {
      this.resetChecks('resource-check-');
      this.readiness.update((r) => ({ ...r, roster_checked: false, equipment_checked: false, comms_checked: false }));
    }
    this.readiness.update((r) => ({ ...r, [key]: value }));
  }
  setReadinessTime(key: 'checked_at' | 'expires_at', value: string) {
    this.readinessTimesEdited.set(true);
    this.setReadiness(key, reliefTimeFromPHT(value));
  }
  /**
   * E2E round 7 (11 Dec 2026): the person set the check's times themselves. Until they do, the check is timed when it is
   * saved (Checked said 11:05, the time the page opened, for a check saved at 11:08).
   */
  readonly readinessTimesEdited = signal(false);
  /** E2E round 7: what a saved readiness check confirmed, for its history ("Roster, Equipment, Communications"). */
  checksText(c: CommandReadiness | null | undefined): string {
    if (!c) return '';
    const done = this.readinessChecks.filter(([key]) => c[key]).map(([, label]) => label);
    return done.length ? done.join(', ') : 'Nothing ticked';
  }
  /** The backend refuses to edit or recheck a resource that is out on an incident (RESOURCE_ALLOCATED); Res-A says so first. */
  resourceAllocated() {
    return (this.resource()?.reserved_quantity ?? 0) > 0;
  }
  /** Res-A Cancel: the check goes back to the saved one (a fresh 24 hours when that has run out); the resource fields stay. */
  discardReadiness() {
    const r = this.resource();
    if (!r) return;
    this.resetChecks('resource-check-');
    this.readiness.set(savedReadiness(r, this.serverClock.now()));
    this.readinessTimesEdited.set(false);
  }
  /** Res-A: the check's window on a 24-hour bar: how long it lasts and whether it stays inside the limit. */
  readonly readinessWindow = computed(() => {
    const d = this.readiness(),
      start = Date.parse(d.checked_at),
      end = Date.parse(d.expires_at);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    const day = 24 * 3_600_000,
      span = end - start,
      minutes = Math.max(0, Math.round(span / 60_000));
    return {
      start: dayTime(start),
      limit: dayTime(start + day),
      share: Math.min(100, Math.max(0, (span / day) * 100)),
      ok: span > 0 && span <= day,
      text:
        span <= 0
          ? 'Expires before the check'
          : span > day
            ? 'Longer than 24 hours'
            : `Ready for ${Math.floor(minutes / 60)} h ${minutes % 60} m`,
    };
  });
  /** Team page A (owner's pick, 16 Dec 2026): what the team can do is added one chip at a time. */
  readonly newCap = signal<CommandNeed>({ capability: 'rescue', quantity: 1, unit: 'persons' });
  setNewCap<K extends keyof CommandNeed>(key: K, value: CommandNeed[K]) {
    this.newCap.update((c) => ({ ...c, [key]: value }));
    if (key === 'quantity') this.capError.set('');
  }
  /** Test matrix E1.6, E1.7 (24 Dec 2026): "How many" 0, blank or letters is refused beside the box, not turned into 1. */
  readonly capError = signal('');
  addCapability() {
    const c = this.newCap(),
      typed = c.quantity as unknown,
      quantity = typed === null || typed === '' ? NaN : Number(typed),
      caps = this.resourceFields().capabilities;
    // Edge check, limits (25 Dec 2026): the server takes up to 100,000 of one need.
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) {
      this.capError.set(
        quantity > 100_000
          ? 'How many: enter 100,000 or less. Nothing was added.'
          : 'How many: enter a whole number, 1 or more. Nothing was added.',
      );
      return;
    }
    this.capError.set('');
    const at = caps.findIndex((x) => x.capability === c.capability && x.unit === c.unit);
    // The server takes one row per capability and unit, so adding one already there changes its number.
    this.setResource(
      'capabilities',
      at >= 0 ? caps.map((x, i) => (i === at ? { ...x, quantity } : x)) : [...caps, { capability: c.capability, quantity, unit: c.unit }],
    );
    this.newCap.set({ capability: c.capability, quantity: 1, unit: c.unit });
  }
  readonly leadEditing = signal(false);
  readonly leadDraft = signal('');
  readonly memberDraft = signal('');
  readonly barangaysOpen = signal(false);
  readonly checkOpen = signal(false);
  /** Test matrix E1.22 (24 Dec 2026): History is open and fills the side column down to the form's end (no dead space). */
  readonly historyOpen = signal(true);
  /** What happened last comes first: the server lists the team's history from its first day. */
  readonly newestHistory = computed(() => [...this.resourceHistory()].reverse());
  /** Live run H1.10 (25 Dec 2026): the incidents this team is out on now, sent there and not back yet, from its history. */
  readonly holding = computed(() => {
    const out = new Map<string, { id: string; ref: string }>();
    for (const h of this.resourceHistory()) {
      const [kind, assignment = ''] = h.action.split(':');
      if (kind === 'released') out.delete(assignment);
      else if (kind === 'allocated' && h.incident_id) out.set(assignment, { id: h.incident_id, ref: h.incident_ref ?? 'the incident' });
    }
    return [...out.values()].filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  });
  /** "See its history" goes to the history, wherever it sits on the page. */
  showHistory() {
    this.historyOpen.set(true);
    revealPart(this.host, this.injector, '#cl-thist-h');
  }
  /** Opening a new check starts on "Yes, ready to send" when the saved one has run out; staff change it if not. */
  openTeamCheck() {
    // An old refusal is not about this check.
    this.error.set('');
    if (!this.resourceStatus()?.readiness_current && this.readiness().state !== 'available') this.setReadiness('state', 'available');
    this.checkBaseline = this.checkNow();
    this.checkOpen.set(true);
  }
  private readonly adminUsers = inject(AdminPermissionsApi);
  private readonly staffList = signal<PersonChoice[]>([]);
  readonly staffLoading = signal(false);
  /** The server gave everyone who can be on a team of this office (its check takes nobody else), so no ID is typed. */
  readonly staffListed = signal(false);
  /** Why a name may be missing from that list, and who can change it. */
  readonly staffWhy = computed(
    () =>
      `Only staff whose account has ${this.officeName(this.resourceFields().office_id) || 'this office'} for Command & response are listed. Someone missing? Ask the Super Admin to add this office on their page.`,
  );
  /** What the People pickers offer: the staff found for this office, the person using the page, and anyone already on the team. */
  readonly staffChoices = computed<PersonChoice[]>(() => {
    const f = this.resourceFields(),
      names = this.people(),
      out = new Map<string, PersonChoice>(this.staffList().map((c) => [c.id, c]));
    const me = this.context()?.person_id;
    if (me) out.set(me, { id: me, name: out.get(me)?.name || names[f.office_id + '|' + me] || this.access.current().name, note: 'You' });
    // Someone already on the team under another spelling of their ID is not listed twice.
    const listed = new Set([...out.values()].map((c) => c.name));
    for (const id of [f.lead_person_id, ...f.member_person_ids]) {
      const name = id ? names[f.office_id + '|' + id] : '';
      if (id && name && !out.has(id) && !listed.has(name)) out.set(id, { id, name });
    }
    return [...out.values()];
  });
  /**
   * Owner (17 Dec 2026, "a dropdown here instead of just entering staff id"): the staff the People pickers offer. Staff
   * accounts come from Admin users when the person may open it, and from the teams serving the same barangays. Each is
   * checked against the team's office the way the server checks a responder, so only staff who can be on this office's
   * team are offered.
   */
  async loadStaffChoices(epoch = this.epoch) {
    const office = this.resourceFields().office_id;
    if (!office) return;
    this.staffLoading.set(true);
    this.staffListed.set(false);
    // The server's own list of the office's responders, for everyone who may open the team page. A server from before
    // 17 Dec 2026 does not have it yet; then the list is put together from Admin users and the teams, as before.
    try {
      const r = await this.api.responders(office, this.controller?.signal);
      // The office was changed again meanwhile: its own names are on their way.
      if (epoch !== this.epoch || office !== this.resourceFields().office_id) return;
      this.staffListed.set(true);
      this.staffList.set(r.items.map((p) => ({ id: p.person_id, name: p.name, ...(p.role ? { note: p.role } : {}) })));
      this.people.update((all) => ({ ...all, ...Object.fromEntries(r.items.map((p) => [office + '|' + p.person_id, p.name])) }));
      this.staffLoading.set(false);
      return;
    } catch {
      // Not on this server yet: the older way below.
    }
    const found = new Map<string, string>();
    try {
      const me = this.access.current();
      if (me.superAdmin || canOpenSub(me, 'access', 'admin-users')) {
        let cursor: string | undefined;
        for (let page = 0; page < 10; page++) {
          const r = await this.adminUsers.users(cursor, this.controller?.signal);
          for (const u of r.items) if (!u.disabled_at && u.person_id) found.set(u.person_id, u.role || '');
          if (!r.next_cursor) break;
          cursor = r.next_cursor;
        }
      }
    } catch {
      // Not allowed or not reachable: the teams below still give a list.
    }
    try {
      for (const b of this.resourceFields().barangay_ids.slice(0, 3)) {
        const r = await this.api.resources(b, undefined, this.controller?.signal);
        for (const x of r.items)
          for (const id of [x.resource.lead_person_id, ...x.resource.member_person_ids]) if (id && !found.has(id)) found.set(id, '');
      }
    } catch {
      // The list is a help, never a blocker: typing a staff ID still works.
    }
    if (epoch !== this.epoch) return;
    const ids = [...found.keys()].slice(0, 120),
      ok: PersonChoice[] = [];
    for (let i = 0; i < ids.length; i += 6) {
      await Promise.all(
        ids.slice(i, i + 6).map(async (id) => {
          try {
            const p = await this.api.person(id, office, this.controller?.signal);
            ok.push({ id: p.person_id, name: p.name, ...(found.get(id) ? { note: found.get(id) } : {}) });
            this.people.update((all) => ({ ...all, [office + '|' + id]: p.name, [office + '|' + p.person_id]: p.name }));
          } catch {
            // Not a responder for this office: left off the list.
          }
        }),
      );
      if (epoch !== this.epoch) return;
    }
    this.staffList.set(ok);
    this.staffLoading.set(false);
  }
  /** A team lead picked from the list. */
  chooseLead(id: string) {
    this.leadDraft.set(id);
    return this.setLead();
  }
  /** A member picked from the list. */
  pickMember(id: string) {
    this.memberDraft.set(id);
    return this.addMember();
  }
  /** A new team lead by staff ID: on the team too, and looked up at once. */
  async setLead() {
    const id = this.leadDraft().trim();
    if (!id) return;
    this.setResource('lead_person_id', id);
    if (this.resourceFields().kind === 'team')
      this.setResource('member_person_ids', [...new Set([...this.resourceFields().member_person_ids, id])]);
    this.leadDraft.set('');
    this.leadEditing.set(false);
    await this.resolvePerson(id);
  }
  async addMember() {
    const id = this.memberDraft().trim();
    if (!id) return;
    this.setResource('member_person_ids', [...new Set([...this.resourceFields().member_person_ids, id])]);
    this.memberDraft.set('');
    await this.resolvePerson(id);
  }
  removeMember(id: string) {
    this.setResource(
      'member_person_ids',
      this.resourceFields().member_person_ids.filter((m) => m !== id),
    );
  }
  /** A person's name as found in any office (they were chosen under another office), or ''. */
  knownName(id: string): string {
    const end = '|' + id;
    for (const [key, name] of Object.entries(this.people())) if (key.endsWith(end) && name) return name;
    return '';
  }
  /**
   * A person on the team by name; while looking up, or when not in this office, says so. Test matrix E1.2 (24 Dec 2026):
   * after the office changed, people chosen under the old one kept showing as raw account ids "(not found yet)".
   */
  personShort(id: string): string {
    const lk = this.personLookup(id),
      name = this.knownName(id);
    if (lk.state === 'found') return lk.text;
    if (lk.state === 'missing') return (name || id) + ' · not in this office';
    return name || (lk.state === 'busy' ? 'Looking up…' : id);
  }
  /** Whether a chosen person is not on the staff of the team's office (the chip turns red). */
  personMissing(id: string) {
    return this.personLookup(id).state === 'missing';
  }
  /** People on the team the server could not find in this office, said once, by name, with what to do. */
  peopleProblems(): string[] {
    const f = this.resourceFields(),
      names = [...new Set([f.lead_person_id, ...f.member_person_ids].filter(Boolean))]
        .filter((id) => this.personMissing(id))
        .map((id) => this.knownName(id) || id);
    if (!names.length) return [];
    const office = this.officeName(f.office_id) || 'this office';
    return [
      `${listWords(names)} ${names.length === 1 ? 'isn’t' : 'aren’t'} on the staff of ${office} for Command & response, so they can’t be on its ${f.kind === 'team' ? 'team' : 'record'}. Remove them, or choose the office they work in.`,
    ];
  }
  /** The name of the lead's box for this kind: a team's lead, a vehicle's driver, who looks after equipment. */
  leadLabel(kind = this.resourceFields().kind) {
    return kind === 'vehicle' ? 'Driver' : kind === 'equipment' ? 'Who looks after it' : 'Team lead';
  }
  /** Test matrix E1.1, E1.14 (24 Dec 2026): every box a new or changed resource still lacks, by its words on the page. */
  resourceMissing(): { key: string; label: string }[] {
    const f = this.resourceFields(),
      about = f.kind === 'team' ? 'About this team' : 'About it',
      quantity = Number(f.quantity);
    return [
      { key: 'capabilities', label: 'What it can do', bad: !f.capabilities.length },
      { key: 'lead', label: this.leadLabel(f.kind), bad: !f.lead_person_id },
      { key: 'barangays', label: 'Barangays it serves', bad: !f.barangay_ids.length },
      { key: 'name', label: 'Name', bad: !f.name.trim() },
      { key: 'office', label: 'Office', bad: !f.office_id },
      {
        key: 'quantity',
        label: 'How many (a whole number, from 1 to 10,000)',
        bad: f.kind === 'equipment' && !(Number.isInteger(quantity) && quantity >= 1 && quantity <= 10_000),
      },
      { key: 'notes', label: about, bad: !f.notes.trim() },
    ]
      .filter((m) => m.bad)
      .map(({ key, label }) => ({ key, label }));
  }
  /** Add it or Save changes was pressed with boxes missing: those boxes turn red until filled. */
  readonly resourceTried = signal(false);
  resourceBad(key: string) {
    return this.resourceTried() && this.resourceMissing().some((m) => m.key === key);
  }
  /** The form as it was opened or last saved, to tell whether leaving would lose typed changes. */
  readonly resourceBaseline = signal('');
  /** The readiness check as it opened: opening one already sets its state, which is not the person's change. */
  private checkBaseline = '';
  /** What the check holds. Its times count once the person sets them; until then the save times it. */
  private checkNow() {
    const { checked_at, expires_at, ...entered } = this.readiness();
    return JSON.stringify(this.readinessTimesEdited() ? { ...entered, checked_at, expires_at } : entered);
  }
  private fieldsDirty() {
    return !!this.resourceBaseline() && JSON.stringify(this.resourceFields()) !== this.resourceBaseline();
  }
  /** Test matrix E1.17 (24 Dec 2026): the team page has changes that are not saved, in its boxes or in its readiness check. */
  resourceDirty() {
    return (
      this.view === 'resource-edit' &&
      !this.writing() &&
      (this.fieldsDirty() || (this.checkOpen() && this.checkNow() !== this.checkBaseline))
    );
  }
  /** Leaving the team page with unsaved changes asks first (the route's canDeactivate, as on Center teams). */
  leave(): boolean {
    if (!this.resourceDirty()) return true;
    const name = this.resourceFields().name.trim();
    if (!this.fieldsDirty()) return confirm('The readiness check for ' + name + ' isn’t saved. Leave this page and discard it?');
    return confirm(
      (name ? 'Your changes to ' + name + ' aren’t saved.' : 'This new team or asset isn’t added yet.') +
        ' Leave this page and discard them?',
    );
  }
  @HostListener('window:beforeunload', ['$event'])
  protected unload(e: BeforeUnloadEvent) {
    if (this.resourceDirty()) e.preventDefault();
  }
  kindWord(kind: string) {
    return ({ team: 'Team', vehicle: 'Vehicle', equipment: 'Equipment' } as Record<string, string>)[kind] ?? kind;
  }
  waitedAgo(iso: string | null | undefined) {
    return iso ? waited(iso, this.serverClock.near()) + ' ago' : '';
  }
  /** Res-A: the three ticks of a readiness check, as chips with their icons. */
  readonly readinessChecks = [
    ['roster_checked', 'Roster', 'users'],
    ['equipment_checked', 'Equipment', 'gear'],
    ['comms_checked', 'Communications', 'wifi'],
  ] as const;
  // FI-17 (24 Dec 2026): at the start of a shift every team is checked in one go, so a 2 AM dispatch is not a
  // readiness form first. Each ticked team's check is saved as its own readiness check (the same one a team's page saves).
  readonly shiftOpen = signal(false);
  readonly shiftSource = signal('');
  readonly shiftTicks = signal<Record<string, ShiftTick>>({});
  readonly shiftTried = signal(false);
  readonly shiftResult = signal<{ saved: string[]; failed: string[] } | null>(null);
  /** Teams and assets on the list that can be checked now: one out on a dispatch is checked when it comes back. */
  readonly shiftRows = computed(() =>
    this.resources()
      .filter((r) => !r.resource.reserved_quantity)
      // Those that need a check stand first: the list can hold every team of the town.
      .sort((a, b) => Number(a.readiness_current) - Number(b.readiness_current)),
  );
  readonly shiftOut = computed(() => this.resources().filter((r) => r.resource.reserved_quantity > 0));
  readonly shiftOutNames = computed(() => listWords(this.shiftOut().map((r) => r.resource.name)));
  /** Who records readiness checks: Verify, for the whole municipality (edge matrix M13: Dispatch's button asks the same). */
  canCheckShift() {
    return this.municipal() && this.permission('Verify');
  }
  /**
   * Opens the shift check with nothing ticked (28 Dec 2026): a tick for what was checked ticks its team too, and on the
   * list of every barangay the teams nobody checked would each have to be unticked before the check could be saved.
   */
  openShift() {
    this.shiftTicks.set({});
    this.shiftTried.set(false);
    this.shiftResult.set(null);
    this.shiftOpen.set(true);
    this.typed.settled();
  }
  closeShift() {
    this.shiftOpen.set(false);
    this.typed.settled();
  }
  /** A tick in a team's row also ticks the team, so no box waits greyed out. */
  setShift(id: string, key: keyof ShiftTick, value: boolean) {
    this.shiftTicks.update((t) => ({
      ...t,
      [id]: { ...(t[id] ?? SHIFT_TICK), [key]: value, ...(key !== 'on' && value ? { on: true } : {}) },
    }));
  }
  shiftTick(id: string): ShiftTick {
    return this.shiftTicks()[id] ?? SHIFT_TICK;
  }
  shiftChosen() {
    return this.shiftRows().filter((r) => this.shiftTick(r.resource.id).on);
  }
  /** Every missing part at once, by the words on the page. */
  shiftMissing(): string[] {
    const out: string[] = [];
    if (!this.shiftChosen().length) out.push('Tick at least one team');
    if (!this.shiftSource().trim()) out.push('Who confirmed it');
    for (const r of this.shiftChosen()) {
      const t = this.shiftTick(r.resource.id),
        miss = this.readinessChecks.filter(([k]) => !t[k]).map(([, label]) => label);
      if (miss.length) out.push(r.resource.name + ': ' + listWords(miss));
    }
    return out;
  }
  /** Red after a refused save: the name box, or one team's row with a missing tick. */
  shiftBad(id?: string) {
    if (!this.shiftTried()) return false;
    if (!id) return !this.shiftSource().trim();
    const t = this.shiftTick(id);
    return t.on && this.readinessChecks.some(([k]) => !t[k]);
  }
  async saveShift() {
    if (!this.canWrite('Verify', true)) return;
    const missing = this.shiftMissing();
    this.shiftTried.set(missing.length > 0);
    if (missing.length) {
      this.error.set('Fill in the boxes in red: ' + missing.join('; ') + '. Nothing was saved.');
      this.reveal();
      return;
    }
    const source = this.shiftSource().trim(),
      rows = this.shiftChosen(),
      saved: string[] = [],
      failed: string[] = [],
      epoch = this.epoch;
    this.error.set('');
    this.shiftResult.set(null);
    this.writing.set(true);
    try {
      for (const r of rows) {
        const t = this.shiftTick(r.resource.id),
          body = {
            expected_version: r.resource.version,
            readiness: {
              state: 'available' as const,
              source,
              ...freshReadinessTimes(this.serverClock.now(), r.resource.updated_at),
              roster_checked: t.roster_checked,
              equipment_checked: t.equipment_checked,
              comms_checked: t.comms_checked,
            },
          };
        try {
          await this.api.readiness(r.resource.id, { ...body, client_uuid: this.uuid('shift-check|' + r.resource.id, body) });
          saved.push(r.resource.name);
        } catch (e) {
          if (epoch !== this.epoch) return;
          if (e instanceof ApiError && e.status === 401) {
            this.handle(e);
            return;
          }
          failed.push(r.resource.name + ': ' + describeError(e, COMMAND_FIELD_LABELS['resource-edit']));
        }
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
    this.shiftResult.set({ saved, failed });
    if (saved.length) this.toasts.success('Readiness saved for ' + listWords(saved) + '.');
    if (!failed.length) {
      this.shiftSource.set('');
      this.closeShift();
    }
    await this.loadResources();
  }
  /** The resource screen's steps, so the locked banner can open History. */
  private readonly parts = viewChild(PageParts);
  showPart(label: string) {
    this.parts()?.show(label);
  }
  readonly outcome = outcomeWord;
  /**
   * E2E (10 Dec 2026): "Find lead" and "Find team member" said nothing until the name came back (the lead's name was
   * only inside the field's info tip). The field now says "Looking up…" at once, then the name or why it was not found.
   */
  async resolvePerson(id: string, office_id = this.resourceFields().office_id) {
    const epoch = this.epoch,
      key = office_id + '|' + id;
    if (!id || !office_id) return;
    this.finding.update((all) => [...new Set([...all, key])]);
    this.notFound.update((all) => {
      const next = { ...all };
      delete next[key];
      return next;
    });
    try {
      const p = await this.api.person(id, office_id, this.controller?.signal);
      // Kept under the ID as typed too, so the field shows the name even when the server spells the ID its own way.
      if (epoch === this.epoch) this.people.update((all) => ({ ...all, [key]: p.name, [office_id + '|' + p.person_id]: p.name }));
    } catch (e) {
      if (epoch === this.epoch) {
        // RG9b: a name the server doesn't give is said beside that person; it never empties the page.
        if (e instanceof ApiError && e.status === 401) this.handle(e);
        else this.notFound.update((all) => ({ ...all, [key]: 'Not found in this office: ' + describeError(e) }));
      }
    } finally {
      if (epoch === this.epoch) this.finding.update((all) => all.filter((k) => k !== key));
    }
  }
  personName(id: string, office = this.resourceFields().office_id) {
    return this.people()[office + '|' + id] || 'Not resolved in this office';
  }
  /** What the field says about one staff ID: looking up, the name found, why it was not found, or nothing yet. */
  personLookup(id: string, office = this.resourceFields().office_id): { state: 'busy' | 'found' | 'missing' | 'none'; text: string } {
    const key = office + '|' + id;
    if (!id) return { state: 'none', text: '' };
    if (this.finding().includes(key)) return { state: 'busy', text: 'Looking up ' + id + '…' };
    if (this.people()[key]) return { state: 'found', text: this.people()[key] };
    if (this.notFound()[key]) return { state: 'missing', text: this.notFound()[key] };
    return { state: 'none', text: 'Not looked up yet. Press Find.' };
  }
  async useActingLead() {
    const id = this.context()?.person_id;
    if (id) {
      this.setResource('lead_person_id', id);
      if (this.resourceFields().kind === 'team')
        this.setResource('member_person_ids', [...new Set([...this.resourceFields().member_person_ids, id])]);
      await this.resolvePerson(id);
    }
  }
  async saveResource(check = false) {
    if (!this.canWrite(check ? 'Verify' : 'Edit', true)) return;
    const r = this.resource(),
      data = structuredClone(this.resourceFields()),
      readiness = structuredClone(this.readiness());
    if (this.id() && !r) {
      this.error.set('This team or asset can’t be opened. Go back to Response teams & assets.');
      return;
    }
    if (check && !r) return;
    // E2E round 7: a check the person did not time themselves is timed now, at the save, and the form shows that time.
    if (check && !this.readinessTimesEdited()) {
      Object.assign(readiness, freshReadinessTimes(this.serverClock.now(), r!.updated_at));
      this.readiness.update((d) => ({ ...d, checked_at: readiness.checked_at, expires_at: readiness.expires_at }));
    }
    if (check && Date.parse(readiness.checked_at) > this.serverClock.now() + 60_000) {
      this.error.set("The check time can't be later than now. Use the time the team was checked.");
      return;
    }
    if (check && Date.parse(readiness.checked_at) < Date.parse(r!.updated_at)) {
      this.error.set(
        `This resource was changed at ${dateTime(r!.updated_at)}, after the check time. Check it again: set Checked to that time or later.`,
      );
      return;
    }
    if (check && JSON.stringify(resourceFields(r!)) !== JSON.stringify(data)) {
      this.error.set('You changed its details. Press Save changes first, then save the check.');
      return;
    }
    if (!check) {
      // Test matrix E1.1, E1.14 (24 Dec 2026): a blank form named only the lead, and a vehicle or equipment could never
      // be added (its lead was checked as a team's). Every missing box is named and turns red; nothing is sent.
      const missing = this.resourceMissing();
      this.resourceTried.set(missing.length > 0);
      if (missing.length) {
        this.error.set('Fill in the boxes in red: ' + missing.map((m) => m.label).join(', ') + '. Nothing was saved.');
        this.reveal();
        return;
      }
      // Test matrix E1.2: people are named, never by account id, and the lead is checked as well as the members.
      const people = [...new Set([data.lead_person_id, ...data.member_person_ids].filter(Boolean))],
        checking = people.filter((id) => this.personLookup(id, data.office_id).state === 'busy'),
        absent = people.filter((id) => !this.people()[data.office_id + '|' + id] && !checking.includes(id));
      if (checking.length || absent.length) {
        const office = this.officeName(data.office_id) || 'this office';
        this.error.set(
          PEOPLE_ERROR +
            (absent.length
              ? ` aren’t on the staff of ${office} for Command & response: ${listWords(absent.map((id) => this.knownName(id) || id))}. Remove them, or choose the office they work in. Nothing was saved.`
              : ` are still being checked in ${office}. Try again in a moment. Nothing was saved.`),
        );
        for (const id of absent) if (this.personLookup(id, data.office_id).state === 'none') void this.resolvePerson(id, data.office_id);
        return;
      }
      data.quantity = Number(data.quantity);
    }
    const payload = check ? { expected_version: r!.version, readiness } : r ? { expected_version: r.version, data } : data,
      kind = check ? 'readiness' : r ? 'resource-edit' : 'resource-create',
      client_uuid = this.uuid(kind, payload);
    await this.command(
      kind,
      r?.id ?? null,
      client_uuid,
      () =>
        check
          ? this.api.readiness(r!.id, { client_uuid, expected_version: r!.version, readiness })
          : r
            ? this.api.editResource(r.id, { client_uuid, expected_version: r.version, data })
            : this.api.createResource({ ...data, client_uuid }),
      async (saved) => {
        this.applyResource(saved, null);
        const text = check
          ? 'Readiness check for ' + saved.name + ' saved.' + (this.fromIncident ? ' Go back to dispatch to send it.' : '')
          : saved.name + (r ? ' saved.' : ' added. Check its readiness before it can be sent.');
        this.toasts.success(check ? 'Readiness check saved.' : r ? 'Resource saved.' : text);
        // Test matrix E1.10 (24 Dec 2026): a new resource opens its own page, so the address names it (it stayed on
        // /resource-edit, where a reload showed an empty form). The note goes with it.
        if (!check && !r) {
          this.resourceBaseline.set(JSON.stringify(this.resourceFields()));
          // Said here at once as well, so the note shows even if opening the new page is slow or fails.
          this.saved.set({ view: 'resource-edit', text });
          this.savedNotes.keep({ person: this.actor(), incident: saved.id, kind: 'resource-create', view: 'resource-edit', text });
          void this.router
            .navigate(this.link('resource-edit', saved.id), {
              replaceUrl: true,
              ...(this.fromIncident ? { queryParams: { from: this.fromIncident } } : {}),
            })
            .catch(() => {});
          return;
        }
        // E2E (10 Dec 2026): saving a team said nothing on the page; the note stays beside the form.
        this.saved.set({ view: check ? 'resource-check' : 'resource-edit', text });
        this.notice.set('');
        this.error.set('');
        // QA (10 Dec 2026): read the saved resource back here, so the next change needs no manual reload.
        try {
          const fresh = await this.api.getResource(saved.id, this.controller?.signal);
          this.applyResource(fresh.resource, fresh);
          this.keys.clear();
        } catch {
          this.resourceRequiresReload.set(true);
        }
        await this.loadResourceHistory();
        // Team page A: the check folds back to its Readiness card once saved; the note says it was saved.
        if (check) this.checkOpen.set(false);
        // Flow 2 review (16 Dec 2026): checked from Dispatch, the team list is read again and the team chosen.
        if (check && this.view === 'dispatch') {
          this.checkingTeam.set(null);
          await this.loadResources();
          const ready = this.resources().find((x) => x.resource.id === saved.id);
          if (ready && this.resourceSelected(saved.id)) this.keepSelectedVersion(saved.id, ready.resource.version);
          else if (ready?.readiness_current && ready.available_quantity > 0) {
            const many = this.keptTeams().find((k) => k.resource_id === saved.id)?.quantity ?? 1;
            this.selectResource(ready, true);
            if (many > 1) this.resourceQuantity(saved.id, Math.min(many, ready.available_quantity));
            // The next chosen team that needs its check, if there is one.
            this.openKeptCheck();
          }
        }
      },
      (e) => {
        // I2 (25 Dec 2026): said once, in the card with both ways on, not in a line that says to reload.
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') this.error.set('');
        this.resourceConflict.set(true);
        // A check made in the team's card on Dispatch has no such card: the team is read again under what was typed.
        if (this.view === 'dispatch')
          void Promise.resolve()
            .then(() => this.reloadResource(true))
            .then(() => this.keepResource());
      },
    );
  }
  async reloadResource(compare = false) {
    this.readPending();
    if (!compare && (this.pendingHere() || this.pendingStorageError())) {
      this.error.set('Your last action is still unconfirmed. Check it at the top of this page first; what you typed is kept.');
      return;
    }
    const id = this.resource()?.id ?? this.id(),
      epoch = this.epoch;
    if (!id || this.busy() || this.writing()) return;
    this.busy.set(true);
    try {
      const r = await this.api.getResource(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      if (compare) this.latestResource.set(r);
      else {
        this.applyResource(r.resource, r);
        this.resourceRequiresReload.set(false);
        this.keys.clear();
        this.error.set('');
        await this.loadResourceHistory();
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async adoptResource() {
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError()) return;
    const r = this.latestResource();
    if (r) {
      this.applyResource(r.resource, r);
      this.resourceRequiresReload.set(false);
      this.keys.clear();
      this.error.set('');
      await this.loadResourceHistory();
    }
  }
  /** What this person's team form and the saved team say differently, box by box and in words (nothing was shown before). */
  resourceCompare(): { label: string; mine: string; theirs: string }[] {
    const now = this.latestResource();
    if (!now) return [];
    const a = this.resourceFields(),
      b = resourceFields(now.resource),
      row = (label: string, words: (f: CommandResourceFields) => string) => ({
        label,
        mine: words(a) || 'Nothing',
        theirs: words(b) || 'Nothing',
      });
    return [
      row('What it can do', (f) => f.capabilities.map((n) => this.w(n.capability) + ', ' + unitCount(n.quantity, n.unit)).join('; ')),
      row(this.leadLabel(), (f) => (f.lead_person_id ? this.personShort(f.lead_person_id) : '')),
      row('Members', (f) => listWords(f.member_person_ids.map((id) => this.personShort(id)))),
      row('Barangays it serves', (f) => listWords(f.barangay_ids.map((id) => this.barangayName(id)))),
      row('Name', (f) => f.name),
      row('How many', (f) => String(f.quantity)),
      row('About it', (f) => f.notes),
    ].filter((r) => r.mine !== r.theirs);
  }
  /**
   * I2 (25 Dec 2026): what was typed, put on the team as it is saved now. Boxes left alone take the other person's
   * values. A readiness check is ticked again when the team itself changed. Nothing is saved until the button is pressed.
   */
  async keepResource() {
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError() || this.busy() || this.writing()) return;
    const was = this.resource(),
      now = this.latestResource();
    if (!was || !now) return;
    const before = resourceFields(was),
      after = resourceFields(now.resource),
      mine = this.resourceFields(),
      check = this.readiness(),
      timed = this.readinessTimesEdited(),
      checking = this.checkOpen() || !!this.checkingTeam(),
      teamChanged = JSON.stringify(before) !== JSON.stringify(after),
      swap = (list: CommandResourceBundle[]) => list.map((x) => (x.resource.id === now.resource.id ? now : x)),
      opened = this.checkBaseline,
      stillTyped = this.typed.carry();
    this.applyResource(now.resource, now);
    this.resourceFields.set(keepTyped(before, mine, after));
    stillTyped();
    this.resources.update(swap);
    this.outsideChosen.update(swap);
    if (this.resourceSelected(now.resource.id)) this.keepSelectedVersion(now.resource.id, now.resource.version);
    if (checking) {
      this.readiness.set(teamChanged ? { ...check, roster_checked: false, equipment_checked: false, comms_checked: false } : check);
      this.readinessTimesEdited.set(timed);
      this.checkBaseline = opened;
      if (teamChanged) this.resetChecks('resource-check-');
    }
    this.resourceRequiresReload.set(false);
    this.keys.clear();
    this.error.set('');
    this.notice.set(
      'What you typed is kept on the latest saved team. Check it, then save it again.' +
        (checking && teamChanged ? ' The team itself changed, so tick the checks again.' : ''),
    );
    await this.loadResourceHistory();
  }
  async loadResourceHistory(more = false) {
    const id = this.resource()?.id,
      epoch = this.epoch;
    if (!id) return;
    this.supportingError.set('');
    try {
      // The server pages from the oldest, so the latest event (the incident a team is out on) is on the last page.
      const rows = more ? [...this.resourceHistory()] : [];
      let cursor = more ? this.resourceHistoryCursor() : null;
      for (let i = 0; i < HISTORY_PAGES; i++) {
        const r = await this.api.resourceHistory(id, cursor ?? undefined, this.controller?.signal);
        if (epoch !== this.epoch) return;
        rows.push(...r.items);
        cursor = r.next_cursor;
        if (!cursor) break;
      }
      this.resourceHistory.set(rows);
      this.resourceHistoryCursor.set(cursor);
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else this.supportingError.set('Its history could not be read. ' + describeError(e));
      }
    }
  }
}
