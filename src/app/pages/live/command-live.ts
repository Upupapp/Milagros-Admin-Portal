import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import { CommandOverviewPanel } from './command-overview';
import { AUTO_REFRESH, AutoRefresh, LiveUpdates } from './live-refresh';
import {
  Component,
  DestroyRef,
  ElementRef,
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
import { AccessService, can, canOpenSub, canReadIncidentChat } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CommandPendingReference, commandActionWords, commandPendingKey, readCommandPending } from '../../core/command-pending';
import { ApiError, FieldLabels, describeError, isStaleWrite } from '../../core/api-client';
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
} from '../../core/command-api';
import { IncidentRegisterApi, typeLabel } from '../../core/incident-register-api';
import { canReadDisasters as readsDisasters } from '../../core/disasters-api';
import { AdminPermissionsApi } from '../../core/admin-permissions-api';
import { PersonChoice, PersonPick } from '../person-pick';
import { plainKey } from '../../core/plain-words';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { CommandFieldsEditor } from './command-fields';
import { CommandOriginal } from './command-original';
import { CommandAdmissionPanel } from './command-admission';
import { AdmissionCommand, AdmissionReviewState } from '../../core/command-admission-api';
import { OfficeAssignmentHint } from './office-access';
import { PageParts } from '../page-parts';
import { CommandFieldsSummary, filesCount, outcomeWord, urgencyWord } from './command-fields';
import { revealAlert } from '../reveal-alert';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { IncidentPanel, IncidentPanelView, incidentSeverity } from '../board/incident-panel';
import { IncidentProgress } from '../step-progress';
import { RequestChat } from '../request-chat';
import { statusTone } from '../../core/incident-register-api';
import { BannerFigure, PageFrame } from '../page-frame';
import { BackLink } from '../back-link';
import { BOARD_STYLES, BoardTab, BoardTabs, waited } from '../board/board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from '../board/sakuna-chips';
import { CASE_PHASES, OPS_BOARD_STYLES, phaseAt, phaseBar, severityTone } from '../board/ops-board';
import { dateTime, dayLabel, dayTime, fmtDate, ManilaPipe } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { PHASE_LABELS, RESIDENT_PHASE, incidentState, noTeamOutcome, residentView } from '../../core/status';
import { InfoTip } from '../info-tip';
import { DispatchDrafts } from '../../core/dispatch-draft';
import { CommandSavedNotes } from '../../core/command-saved-note';
import { fileSize, fileType } from '../../core/files-api';
import { plural } from '../../core/overview';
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
/** An unconfirmed action older than this is checked with the server when the page loads (QA flow 05). */
export const PENDING_STALE_MS = 15 * 60_000;

export function definiteRefusal(e: unknown): boolean {
  return e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && !!e.code;
}
/** FE-06: the incident's own screens, in order (the chips above a selected incident). Chat: the report's chat with its resident (23 Nov 2026). */
const CASE_VIEWS = ['incident', 'validate', 'dispatch', 'response', 'closure', 'closure-review', 'chat'];
type ResponseDraft = Omit<Parameters<CommandApi['response']>[1], keyof CommandKey>;
type ClosureDraft = Omit<CommandClosure, 'response_revision' | 'proposed_by_user_id' | 'proposed_at'>;
type ResourceHistory = Awaited<ReturnType<CommandApi['resourceHistory']>>['items'][number];
type Receiving = Awaited<ReturnType<CommandApi['receiving']>>['items'][number];
interface UploadJob {
  id: string;
  file: File;
  stage: 'assessment' | 'response' | 'closure';
  state: 'pending' | 'uploaded' | 'failed';
  message: string;
}
/** The four triage review boxes, with the label each shows and errors use (Final-QA L-3). */
export const TRIAGE_CHECKS = [
  // Inc-A (owner's pick, 10 Dec 2026): short chip words after "I checked".
  ['location_reviewed', 'Location'],
  ['source_checked', 'Source'],
  ['needs_reviewed', 'Needs'],
  ['duplicates_checked', 'Duplicates'],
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
    '/triage/location_reviewed': 'Before saving, I checked · Location',
    '/triage/source_checked': 'Before saving, I checked · Source',
    '/triage/needs_reviewed': 'Before saving, I checked · Needs',
    '/triage/duplicates_checked': 'Before saving, I checked · Duplicates',
  },
  dispatch: {
    '/resources': 'Choose teams',
    '/resources/*/quantity': 'How many to send (team {n})',
    '/suitability_attested': 'I checked the team, how many are sent, the team lead and the instructions',
    '/lead_person_id': 'Team lead',
    '/instructions': 'Instructions',
    '/proposed_destination': 'Going to',
    '/reason': 'Reason for cancelling the dispatch',
  },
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
    '/closure/no_handoff_reason': 'Why no other office took in people',
    '/closure/followup_owner_person_id': 'Follow-up owner',
    '/closure/followup': 'Accountable follow-up action',
    '/public_message': 'Closing message for the resident',
  },
  'closure-review': {
    '/decision': 'Decision',
    '/reason': 'Reason',
    '/public_message': 'Message to the resident',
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
/** One line of an incident's timeline (Timeline A, 16 Dec 2026). */
export interface TimelineEvent {
  id: string;
  at: string;
  title: string;
  detail: string;
  files: CommandEvidence[];
}
/** E2E (10 Dec 2026): what an incident action saved, and what comes next, for the note in the card where it was done. */
export function savedText(kind: string, i: Pick<CommandCase, 'ref' | 'phase' | 'triage'>, before: string): string {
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
    case 'dispatch':
      return ref + ' dispatched. The team’s updates are posted under Response.';
    case 'response':
      return 'Update for ' + i.ref + ' posted.' + (i.phase === before ? '' : ' It moved to ' + (PHASE_LABELS[i.phase] ?? i.phase) + '.');
    case 'closure':
      return 'Closure of ' + i.ref + ' proposed. It waits for review by someone else who can close incidents.';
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
const savedReadiness = (r: CommandResource): CommandReadiness => {
  const saved = r.readiness
    ? (Object.fromEntries(
        Object.keys(readinessDraft()).map((k) => [k, r.readiness![k as keyof CommandReadiness]]),
      ) as unknown as CommandReadiness)
    : readinessDraft();
  if (!saved.expires_at || Date.parse(saved.expires_at) <= Date.now())
    Object.assign(saved, freshReadinessTimes(Date.now(), r.updated_at), {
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
    DidNote,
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
    BoardTabs,
    BackLink,
    Icon,
    RequestChat,
    InfoTip,
    IncidentPanel,
    IncidentProgress,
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
  private route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly context = signal<CommandContext | null>(null);
  readonly events = signal<{ id: string; version: number; name: string; started_on: string }[]>([]);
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
  private restoreSelection: { resource_id: string; quantity: number }[] | null = null;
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
        return { text: 'Check that the report is real, say how serious it is and what’s needed, then save.' + then('validated') };
      case 'dispatch':
        return {
          text:
            'Pick a ready team (check its readiness here first if needed), choose the team lead, write the instructions, then send.' +
            then('dispatched'),
        };
      case 'response':
        return i.phase === 'responding'
          ? { text: 'Keep posting what the team does. When the work is done, go to Closure.', go: go('closure') }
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
            ? 'The team is on site. Post what it does; when the work is done, go to Close the incident below.'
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
          : this.closureByMe()
            ? 'You proposed this closure. Another MDRRMO officer approves it.'
            : 'Open the proof, then approve or send it back.';
    }
    return '';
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
  readonly responseActions = [
    ['update', 'Update'],
    ['en_route', 'En route'],
    ['arrived', 'Arrived'],
    ['assistance_started', 'Helping'],
    ['evacuees_transported', 'Evacuees transported'],
    ['escalation', 'Escalate'],
  ] as const;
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
      return c && Date.parse(c.expires_at) <= Date.now()
        ? 'The readiness check expired ' + this.time(c.expires_at) + '. Check readiness again before the next dispatch.'
        : 'Check readiness again before the next dispatch.';
    }
    return r.reason ? this.w(r.reason) : r.readiness_current ? 'Ready' : 'Not checked';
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
    const b = this.bundle();
    if (!b) return;
    this.drafts.keep({
      person: this.access.current().id,
      incident: b.incident.id,
      ref: b.incident.ref,
      resources: this.selectedResources().map((s) => ({ resource_id: s.resource_id, quantity: s.quantity })),
      lead: this.dispatchLead(),
      instructions: this.dispatchInstructions(),
      destination: this.destination(),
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
    const r = this.bundle()?.incident.triage?.requirements ?? [];
    return r.map((n) => `${this.w(n.capability).toLowerCase()}, ${unitCount(n.quantity, n.unit)}`).join('; ');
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
  readonly respTab = signal<'post' | 'handover' | 'inbox'>('post');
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
    return !done.has('response:en_route') ? 'en_route' : !done.has('response:arrived') ? 'arrived' : 'update';
  }
  /** The usual next update is chosen for the person while the form is untouched. */
  private suggestResponse() {
    const r = this.response(),
      phase = this.bundle()?.incident.phase;
    if (r.notes || r.public_message || r.evidence_ids.length || r.people !== null || r.occurred_at) return;
    if (phase !== 'dispatched' && phase !== 'responding') return;
    this.response.update((d) => ({ ...d, action: this.nextResponseAction() }));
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
            detail = a ? teams(a) : '';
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
      line: ['Brgy. ' + c.barangay, fmtDate(c.created_at), waited(c.created_at) + ' ago'].join(' · '),
      phase: c.phase,
      decision: c.triage?.decision ?? null,
      app: this.residentSees(c)?.status ?? null,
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
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly triageChecks = TRIAGE_CHECKS;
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
    }
  }
  /** One frozen command; retries deliberately use the exact submitted body and key. */
  private async command<T>(
    action: string,
    target: string | null,
    client_uuid: string,
    task: () => Promise<T>,
    apply: (result: T) => void | Promise<void>,
    conflict?: () => void,
  ) {
    this.readPending();
    if (this.pendingAll().some((p) => this.pendingScope(p) === (target ?? '')) || this.pendingStorageError()) {
      this.error.set('An earlier command needs recovery. No replacement command was sent.');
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
      this.error.set('Cannot retain a safe command reference. No command was sent; keep this input and restore browser storage.');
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
          if (isStaleWrite(e)) conflict?.();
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
        this.error.set(
          'The action was saved, but this page could not clear its pending reference. Further actions stay blocked; reload the page.',
        );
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
   * the reference is cleared and the page reloads. Not saved yet: it stays, with Try again (same reference) and Discard.
   * A failed check keeps it.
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
      else
        this.error.set(
          "Couldn't check whether it was saved. " + describeError(e) + ' Try again, or give the reference to an administrator.',
        );
      this.reveal();
      return;
    }
    if (epoch !== this.epoch) return;
    this.checking.set(false);
    if (reply?.found !== true && reply?.found !== false) {
      this.error.set("Couldn't check whether it was saved. Try again, or give the reference to an administrator.");
      this.reveal();
      return;
    }
    // BE-01: "not found" can also mean the server is still working on it, so the reference stays until the person
    // either sends the same action again (same client_uuid, which the server runs at most once) or discards it.
    if (!reply.found) {
      this.notSavedYet.set(true);
      return;
    }
    try {
      this.dropPending(p.client_uuid);
    } catch {
      this.pendingStorageError.set(true);
      return;
    }
    this.toasts.success('Your ' + commandActionWords(p) + ' was saved.');
    await this.load();
  }
  /** The server had no record of the action when asked (UI review FE-02 / BE-01). */
  readonly notSavedYet = signal(false);
  /** Clears an unconfirmed action the server said it has not saved, so other actions open again. */
  discardPending() {
    const p = this.pending();
    if (!p || this.writing() || this.checking()) return;
    try {
      this.dropPending(p.client_uuid);
    } catch {
      this.pendingStorageError.set(true);
      return;
    }
    this.toasts.info('Your ' + commandActionWords(p) + ' was discarded. You can do it again.');
  }
  /** Try again resends only the action still in memory, and only from its own card. */
  canRetry(p: CommandPendingReference) {
    return this.retryAvailable() && this.retryFor() === p.client_uuid;
  }
  /** What the card's action holds back, named by its record (QA flow 05: other records stay open). */
  pendingHold(p: CommandPendingReference) {
    if (p.ref) return 'Actions on ' + p.ref + ' wait until you check; other incidents stay open.';
    if (p.target === null)
      return p.action === 'resource-create' ? 'New resources wait until you check.' : 'New staff intakes wait until you check.';
    return 'Actions on that record wait until you check; other records stay open.';
  }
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
        let found: boolean;
        try {
          const reply = await this.api.commandResult(p.client_uuid);
          if (reply?.found !== true && reply?.found !== false) continue;
          found = reply.found;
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
        if (found) this.toasts.success('Your ' + commandActionWords(p) + ' was saved.');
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
   * is not left at the end of the list; everything else keeps the server's order.
   */
  readonly filteredCases = computed(() => {
    const urgent = (c: CommandCase) =>
      (c.assessment.type === 'sos' || c.triage?.severity === 'critical') && (c.phase === 'received' || c.phase === 'validated');
    return this.cases()
      .filter((c) => `${c.ref} ${c.assessment.title} ${c.barangay}`.toLowerCase().includes(this.search().toLowerCase()))
      .sort((a, b) => Number(urgent(b)) - Number(urgent(a)));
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
  readonly arrivalsBeyond = computed(() => {
    const loaded = new Set(this.cases().map((c) => c.id));
    return this.arrivals().filter((c) => !loaded.has(c.id));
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
  readonly freshText = computed(() => {
    const n = this.view === 'queue' ? this.arrivals().length : this.view === 'command' ? this.newOnOverview() : 0;
    return n ? (n === 1 ? '1 new incident since you looked' : n + ' new incidents since you looked') : '';
  });
  readonly liveCheckedAt = signal<string | null>(null);
  readonly liveFailing = signal(false);
  /** The cursor that reads the queue's last page (`undefined`: the first page is the last); null while unknown. */
  private tail: { cursor: string | undefined } | null = null;
  /** The queue is longer than AUTO_REFRESH.maxPages pages, so it is not watched. */
  readonly tailTooLong = signal(false);
  /** Rows in the queue (current filters) at the last complete read; null while unknown. */
  private queueSize: number | null = null;
  /** Refresh cycles since the last full re-read of a longer queue. */
  private queueCycle = 0;
  /** The queue read in flight (the look's baseline or a refresh); only one runs at a time. */
  private queueRead: object | null = null;
  private readonly refresher = new AutoRefresh(() => this.poll());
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
    return true;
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
  /** Reads the queue (current filters) from `cursor` to its end, at most AUTO_REFRESH.maxPages pages; null when overtaken. */
  private async walk(
    cursor: string | undefined,
    live: () => boolean,
  ): Promise<{ rows: CommandCase[]; last: string | undefined; complete: boolean } | null> {
    const rows: CommandCase[] = [];
    let at = cursor;
    for (let page = 0; page < AUTO_REFRESH.maxPages; page++) {
      const r = await this.api.list(
        { phase: this.phase() || undefined, event_id: this.eventId() || undefined, cursor: at },
        this.controller?.signal,
      );
      if (!live()) return null;
      rows.push(...r.items);
      if (!r.next_cursor) return { rows, last: at, complete: true };
      at = r.next_cursor;
    }
    return { rows, last: at, complete: false };
  }
  /** After a look that did not reach the end: the rest of the queue then is not new; find where it ends. Supersedes any refresh in flight. */
  private async baseline() {
    const epoch = this.epoch,
      seq = this.listSequence,
      from = this.caseCursor();
    if (!from) return;
    const token = {};
    this.queueRead = token;
    try {
      const w = await this.walk(from, () => epoch === this.epoch && seq === this.listSequence);
      if (!w) return;
      for (const c of w.rows) this.seenCases.add(c.id);
      this.tail = w.complete ? { cursor: w.last } : null;
      this.tailTooLong.set(!w.complete);
      this.queueSize = w.complete ? this.cases().length + w.rows.length : null;
    } catch (e) {
      if (epoch === this.epoch && e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
    } finally {
      if (this.queueRead === token) this.queueRead = null;
    }
  }
  /**
   * The queue is oldest first by when a case was received, so a brand-new incident comes at its end, but a case that
   * moves back into a filtered phase (returned for information, edited, dispatch cancelled, reopened) keeps its place
   * mid-list. So a short queue (AUTO_REFRESH.fullReadPages pages) is re-read whole every cycle; a longer one has its
   * last page read every cycle and is re-read whole every AUTO_REFRESH.fullReadEvery cycles. One read at a time.
   */
  private async pollQueue() {
    if (this.queueRead || this.tailTooLong()) return true;
    const token = {};
    this.queueRead = token;
    const epoch = this.epoch,
      seq = this.listSequence,
      live = () => epoch === this.epoch && seq === this.listSequence && !this.busy();
    try {
      const small = this.queueSize !== null && this.queueSize <= AUTO_REFRESH.fullReadPages * QUEUE_PAGE;
      this.queueCycle++;
      if (!this.tail || small || this.queueCycle >= AUTO_REFRESH.fullReadEvery) {
        const w = await this.walk(undefined, live);
        if (!w) return true;
        this.queueCycle = 0;
        if (!w.complete) {
          this.tail = null;
          this.queueSize = null;
          this.tailTooLong.set(true);
          return this.liveOk();
        }
        this.tail = { cursor: w.last };
        this.queueSize = w.rows.length;
        this.applyFullRead(w.rows);
      } else {
        const w = await this.walk(this.tail.cursor, live);
        if (!w) return true;
        this.tail = w.complete ? { cursor: w.last } : null;
        this.applyTailRead(w.rows);
      }
      return this.liveOk();
    } catch (e) {
      return this.liveFailed(e, epoch);
    } finally {
      if (this.queueRead === token) this.queueRead = null;
    }
  }
  /**
   * The whole queue, freshly read. A case that left the list and is in it again counts as new. The loaded part keeps
   * the server's order and current rows (phase changes show; cases that left the filter go), up to the last loaded case
   * still in the list, or all of it when the list was loaded to the end; new cases past that show in their own block.
   */
  private applyFullRead(rows: CommandCase[]) {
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
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        // E2E (11 Dec 2026): the last action's note stays on the incident's screen the person lands on (Validate opens
        // Dispatch, Dispatch opens Response); another incident, or a screen that is not an incident's, drops it.
        const note = this.caseView ? this.savedNotes.on(this.actor(), this.id(), this.view) : null;
        if (!this.caseView) this.savedNotes.clear();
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
    if (this.view === 'queue' || this.view === 'command') {
      const focus = () => this.refresher.nudge();
      window.addEventListener('focus', focus);
      this.refresher.start();
      inject(DestroyRef).onDestroy(() => {
        this.refresher.stop();
        window.removeEventListener('focus', focus);
      });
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
    if (!value && !this.closure().no_handoff_reason.trim()) this.setClosure('no_handoff_reason', NO_HANDOFF_REASON);
  }
  /** Flow 2 review (16 Dec 2026): the closure decision's two answers, in words that say what they do. */
  readonly reviewOptions = [
    ['approve', 'Approve and close'],
    ['return', 'Send it back'],
  ] as const;
  reviewLabel(): string {
    const d = this.reviewDecision();
    return d === 'approve' ? 'Approve and close' : d === 'return' ? 'Send it back' : 'Choose a decision first';
  }
  /** Flow 2 review (16 Dec 2026): the Validate button names what saving does, for the decision chosen. */
  verifyLabel(): string {
    switch (this.triage().decision) {
      case 'validate':
        return this.permission('Dispatch') ? 'Validate and go to Dispatch' : 'Validate';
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
    if (this.pendingHere()) return 'An earlier command is still unconfirmed; resolve it at the top of this page first.';
    if (this.pendingStorageError()) return 'This browser cannot keep a safe command reference; restore browser storage first.';
    if (!this.permission(action)) return `Your access does not include ${action} for Command & response.`;
    if (this.conflict()) return 'The incident changed since it was loaded; load the latest version first.';
    if (this.requiresReload()) return 'Reload the current incident before another command.';
    if (this.uploading()) return 'Wait for the uploads to finish.';
    if (this.busy() || this.writing()) return 'Wait for the current request to finish.';
    return '';
  }
  /** Round 5 board 38 B: the staff intake's lock in a few words, for its header chip and beside the disabled Submit (null when
   *  open). It mirrors the intake fieldset's lock in formLock's order; formLock keeps the full sentence. */
  intakeLock(): { chip: string; why: string } | null {
    if (this.writing()) return { chip: 'saving', why: 'Saving…' };
    if (this.pendingHere()) return { chip: 'last action unconfirmed', why: 'Check your last action first' };
    if (this.pendingStorageError()) return { chip: 'browser storage unavailable', why: 'Restore browser storage first' };
    if (!this.permission('Edit')) return { chip: 'no Edit access', why: 'Needs Edit for Command & response' };
    if (this.conflict()) return { chip: 'incident changed', why: 'Load the latest version first' };
    if (this.requiresReload()) return { chip: 'reload needed', why: 'Reload before another command' };
    if (this.uploading()) return { chip: 'uploading', why: 'Wait for the uploads to finish' };
    if (this.busy() || this.writing()) return { chip: 'working', why: 'Wait for the current request' };
    if (this.bundle()) return { chip: 'submitted', why: 'Submitted · prepare another below' };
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
        '. It waits for review by someone else who can close incidents.'
      );
    if (i.phase === 'closed' || i.phase === 'legacy_closed') return 'This incident is closed.';
    if (i.evacuees_transported && !this.admissionReview()?.ready)
      return 'Proposing closure for a transport needs a current complete admission confirmation (read it above).';
    if (!this.closureOpen()) return RESPONSE_REQUIRED_TEXT;
    // E2E (11 Dec 2026): said before the press, so the server's refusal is not the first time staff hear of it.
    return 'Fill in “Why some proof is missing” first. ' + this.exceptionNeed();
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
  /** A sentence without its closing full stop, so the page can end it once. */
  noStop(text: string | null | undefined) {
    return (text ?? '').trim().replace(/[.\s]+$/, '');
  }
  reviewWait() {
    const i = this.bundle()?.incident;
    if (!i || this.reviewEligible()) return '';
    const a = this.admissionReview();
    if (i.evacuees_transported && !a?.can_review)
      return 'Reviewing the closure of a transport needs a current MDRRMO review assignment for this incident.';
    // Round 6: "No closure has been proposed." above already says why; the form needs no second sentence.
    if (!['closure_review'].includes(i.phase)) return '';
    // Flow 2 review (16 Dec 2026): until a decision is chosen the button says "Choose a decision first"; the transport
    // sentence is only for a transport.
    if (!this.reviewDecision() || !i.evacuees_transported) return '';
    return 'To approve closing a transport, every admission must be confirmed, and you must tick the box above.';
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
    return !!i && (!i.evacuees_transported || !!this.admissionReview()?.ready) && this.closureOpen() && !this.exceptionMissing();
  }
  reviewEligible() {
    if (
      this.bundle()?.incident.evacuees_transported &&
      (!this.admissionReview()?.can_review ||
        (this.reviewDecision() === 'approve' &&
          (!this.admissionReview()?.ready ||
            this.bundle()?.incident.closure?.admission_revision !== this.admissionReview()?.revision ||
            !this.admissionAttested())))
    )
      return false;
    // Flow 2 review (16 Dec 2026): a decision is chosen first (the button says so).
    return this.casePhase('closure_review') && !!this.reviewDecision();
  }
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
  reopen() {
    const b = this.bundle();
    if (!b || !this.closedCase()) return;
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
  private clear() {
    this.queueRead = null;
    this.queueCycle = 0;
    this.queueSize = null;
    this.seenCases = new Set();
    this.arrivals.set([]);
    this.seenPhases.set(null);
    this.tail = null;
    this.tailTooLong.set(false);
    this.liveCheckedAt.set(null);
    this.liveFailing.set(false);
    this.admissionReview.set(null);
    this.admissionAttested.set(false);
    this.retryTask = null;
    this.retryAvailable.set(false);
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
    this.history.set([]);
    this.historyCursor.set(null);
    this.assignments.set([]);
    this.assignmentCursor.set(null);
    this.resources.set([]);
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
    this.latest.set(null);
    this.latestResource.set(null);
    this.relation.set(null);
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
    const shortfall = e instanceof ApiError && e.code === 'CAPABILITY_SHORTFALL' ? this.shortfallText(e) : null;
    this.error.set(shortfall ?? describeError(e, COMMAND_FIELD_LABELS[this.view]));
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
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError()) {
      this.error.set(
        'An earlier command is unresolved. Use its exact retry if available; a reload or changed draft does not prove it was not recorded.',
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
    if (this.view === 'command') this.overview.set(null);
    this.error.set('');
    this.busy.set(true);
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
      this.resourceFields.update((r) => ({ ...r, office_id: teamOffice, barangay_ids: this.barangayId() ? [this.barangayId()] : [] }));
      // QA (10 Dec 2026): staff intake starts on "Choose…" for office and barangay, so an SOS is never filed under the
      // first barangay on the list by mistake. A person with only one office or barangay gets it filled in.
      if (this.view === 'intake') {
        // Owner (16 Dec 2026): a report starts with the MDRRMO as the office handling it, when the person has it.
        const mdrrmo = context.offices.find((o) => /disaster risk reduction/i.test(o.name));
        this.officeId.set(context.offices.length === 1 ? context.offices[0].id : (mdrrmo?.id ?? ''));
        this.barangayId.set(this.context()!.barangays.length === 1 ? this.context()!.barangays[0].id : '');
      }
      if (this.id()) {
        if (this.view === 'resource-edit') {
          const r = await this.api.getResource(this.id()!, this.controller?.signal);
          if (epoch !== this.epoch) return;
          this.applyResource(r.resource, r);
          await this.loadResourceHistory();
        } else {
          const b = await this.api.get(this.id()!, this.controller?.signal);
          if (epoch !== this.epoch) return;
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
        void this.phaseTotals();
        await this.loadCases();
      } else if (this.view === 'resources') await this.openOnResources(epoch);
      if (this.view === 'resource-edit' && epoch === this.epoch) void this.loadStaffChoices(epoch);
    } catch (e) {
      if (epoch === this.epoch && (e as Error)?.name !== 'AbortError') this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private applyCase(b: CommandBundle) {
    this.admissionReview.set(null);
    this.admissionAttested.set(false);
    this.resourceSequence++;
    this.resourcesLoading.set(false);
    this.dispatchTried.set(false);
    this.bundle.set(structuredClone(b));
    this.fields.set(structuredClone(b.incident.assessment));
    this.officeId.set(b.incident.office_id);
    this.barangayId.set(b.incident.barangay_id);
    this.eventId.set(b.incident.event_id);
    this.linkTo.set(b.incident.event_id);
    this.disasterNote.set('');
    this.editReason.set('');
    this.triage.set(
      b.incident.triage
        ? (Object.fromEntries(
            Object.keys(emptyCommandTriage()).map((k) => [k, structuredClone(b.incident.triage![k as keyof CommandTriage])]),
          ) as unknown as CommandTriage)
        : // Flow 2 review (16 Dec 2026): a report not yet reviewed starts with no decision chosen ("Needs more info" was
          // preselected, so an SOS opened on the wrong answer).
          { ...emptyCommandTriage(), decision: '' as CommandTriage['decision'] },
    );
    // Owner (16 Dec 2026): a report waiting for more information opens with no decision picked, so staff choose again
    // (Validate to move on) instead of saving "needs more info" a second time. The rest of the saved review stays.
    if (b.incident.triage?.decision === 'needs_information')
      this.triage.update((t) => ({ ...t, decision: '' as CommandTriage['decision'] }));
    this.verifyTried.set(false);
    this.dupRef.set(this.triage().duplicate_of ?? '');
    this.response.set(responseDraft());
    // QA (10 Dec 2026): the dispatch's "Going to" starts from where the report says it is; staff can change it.
    if (!this.destination()) this.destination.set(b.incident.assessment.location?.description ?? '');
    const c = b.incident.closure;
    this.closure.set(
      c
        ? {
            outcome: c.outcome,
            summary: c.summary,
            people: c.people,
            evidence_ids: [...c.evidence_ids],
            exception: c.exception,
            handoff_required: c.handoff_required,
            no_handoff_reason: c.no_handoff_reason,
            followup_owner_person_id: c.followup_owner_person_id,
            followup: c.followup,
          }
        : closureDraft(),
    );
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
      const r = await this.api.list(
        { phase: this.phase() || undefined, event_id: this.eventId() || undefined, cursor },
        this.controller?.signal,
      );
      if (epoch === this.epoch && sequence === this.listSequence) {
        this.cases.set(more ? [...this.cases(), ...r.items] : r.items);
        this.caseCursor.set(r.next_cursor);
        // A first page (load, filter change or Reload queue) is a fresh look: nothing is new, and the end is found again.
        if (!more) {
          this.seenCases = new Set(r.items.map((c) => c.id));
          this.arrivals.set([]);
          this.tail = null;
          this.tailTooLong.set(false);
          this.queueCycle = 0;
          this.queueSize = r.next_cursor ? null : r.items.length;
          this.liveOk();
          look = !!r.next_cursor;
        } else for (const c of r.items) if (!this.arrivalIds().has(c.id)) this.seenCases.add(c.id);
        if (!r.next_cursor) {
          this.tail = { cursor };
          this.tailTooLong.set(false);
          this.queueSize = this.cases().length;
        }
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch && sequence === this.listSequence) this.busy.set(false);
    }
    if (look) void this.baseline();
  }
  async loadResources(more = false) {
    const epoch = this.epoch,
      sequence = ++this.resourceSequence;
    if (!this.barangayId()) return;
    this.busy.set(true);
    if (!more) this.resourcesLoading.set(true);
    try {
      const r = await this.api.resources(
        this.barangayId(),
        more ? (this.resourceCursor() ?? undefined) : undefined,
        this.controller?.signal,
      );
      if (epoch === this.epoch && sequence === this.resourceSequence) {
        this.resources.set(more ? [...this.resources(), ...r.items] : r.items);
        this.resourceCursor.set(r.next_cursor);
        if (!more) this.applyKeptSelection();
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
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
    this.readiness.update((d) => ({ ...d, state: 'available' }));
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
  }
  /** The kept draft's teams, once the list has loaded: each one still ready and free, at most as many as are free. */
  private applyKeptSelection() {
    const kept = this.restoreSelection;
    if (!kept) return;
    this.restoreSelection = null;
    const rows = kept.flatMap((k) => {
      const r = this.resources().find((x) => x.resource.id === k.resource_id);
      return r && r.readiness_current && r.available_quantity >= 1 ? [{ r, quantity: Math.min(k.quantity, r.available_quantity) }] : [];
    });
    this.selectedResources.set(
      rows.map(({ r, quantity }) => ({ resource_id: r.resource.id, expected_version: r.resource.version, quantity })),
    );
    for (const { r } of rows) void this.resolveRoster(r);
    if (this.dispatchLead() && !this.dispatchPeople().includes(this.dispatchLead())) this.dispatchLead.set('');
    this.defaultLead();
  }
  /** Owner (17 Dec 2026): the team lead starts as the lead of the first team ticked (every team has one), not picked by hand. */
  private defaultLead() {
    if (this.dispatchLead()) return;
    const first = this.selectedResources()[0],
      lead = first && this.resources().find((x) => x.resource.id === first.resource_id)?.resource.lead_person_id;
    if (lead && this.dispatchPeople().includes(lead)) this.dispatchLead.set(lead);
  }
  /**
   * QA (1 Dec 2026): the resources screen opens on the first barangay (A to Z) that has resources, not on an empty one.
   * The server lists resources one service barangay at a time, so the barangays are read a few at a time until one has
   * some; with none anywhere it stays on the first barangay and says so.
   */
  private async openOnResources(epoch: number) {
    const all = this.context()?.barangays ?? [];
    for (let i = 0; i < all.length; i += 6) {
      const batch = all.slice(i, i + 6);
      const pages = await Promise.all(batch.map((b) => this.api.resources(b.id, undefined, this.controller?.signal).catch(() => null)));
      if (epoch !== this.epoch) return;
      const at = pages.findIndex((p) => !!p?.items.length);
      if (at >= 0) {
        this.resourceSequence++;
        this.barangayId.set(batch[at].id);
        this.resources.set(pages[at]!.items);
        this.resourceCursor.set(pages[at]!.next_cursor);
        return;
      }
    }
    await this.loadResources();
  }
  changeResourceBarangay(id: string) {
    this.barangayId.set(id);
    this.resources.set([]);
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
  /** After a send-back, an empty closure form takes the returned proposal's answers. */
  private refillReturned() {
    const c = this.sentBack()?.prev,
      b = this.bundle();
    if (!c || !b || this.closure().summary.trim()) return;
    const kept = new Set(b.evidence.map((e) => e.id));
    this.closure.set({
      outcome: c.outcome,
      summary: c.summary,
      people: c.people,
      evidence_ids: c.evidence_ids.filter((id) => kept.has(id)),
      exception: c.exception,
      handoff_required: c.handoff_required,
      no_handoff_reason: c.no_handoff_reason,
      followup_owner_person_id: c.followup_owner_person_id,
      followup: c.followup,
    });
  }
  async loadHistory(more = false) {
    const id = this.bundle()?.incident.id,
      epoch = this.epoch,
      version = this.bundle()?.incident.version;
    if (!id) return;
    try {
      const r = await this.api.history(id, more ? (this.historyCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && this.bundle()?.incident.version === version) {
        this.history.set(more ? [...this.history(), ...r.items] : r.items);
        if (!more) this.suggestResponse();
        if (!more) this.refillReturned();
        this.historyCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else this.supportingError.set('History unavailable: ' + describeError(e));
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
        else this.supportingError.set('Assignment history unavailable: ' + describeError(e));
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
      if (epoch === this.epoch && this.bundle()?.incident.version === version) this.handoff.set(r);
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else this.supportingError.set('Handoff unavailable: ' + describeError(e));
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
        // QA (1 Dec 2026): the toast first, so a page that fails to redraw afterwards still says the action was saved.
        const phase = result.incident.phase;
        this.toasts.success(
          kind === 'dispatch'
            ? 'Incident report ' + result.incident.ref + ' dispatched.'
            : phase === b.incident.phase
              ? 'Incident report ' + result.incident.ref + ' saved.'
              : 'Incident report ' + result.incident.ref + ' moved to ' + (PHASE_LABELS[phase] ?? phase) + '.',
        );
        if (kind === 'dispatch') this.drafts.clear();
        this.applyCase(result);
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
              ? this.caseNext(phase, decision)
              : null;
        // E2E (10 Dec 2026): the same result in the card where the action was done, with what comes next. E2E (11 Dec
        // 2026): kept until the next action, also on the screen the page opens next for this incident (no timer); round
        // 7: only there, so another action's screen does not repeat it.
        const text = savedText(kind, result.incident, b.incident.phase);
        this.saved.set({ view: this.view, kind, text });
        this.savedNotes.keep({ person: this.actor(), incident: result.incident.id, kind, view: next ?? this.view, text });
        this.overview.set(null);
        // QA (10 Dec 2026): the saved incident is already on the page, so the next step opens without a manual reload.
        this.keys.clear();
        this.notice.set('');
        await this.supporting();
        if (next) void this.router.navigate(this.link(next, result.incident.id)).catch(() => {});
      },
      () => this.conflict.set(true),
    );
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
    const body = {
        office_id: this.officeId(),
        barangay_id: this.barangayId(),
        event_id: this.eventId(),
        reporter: this.reporter(),
        source: this.intakeSource(),
        data: structuredClone(this.fields()),
      },
      client_uuid = this.uuid('create', body);
    await this.command(
      'create',
      null,
      client_uuid,
      () => this.api.create({ ...body, client_uuid }),
      (r) => {
        this.applyCase(r);
        this.toasts.success('Incident report ' + r.incident.ref + ' saved. Validate it next; nothing is dispatched yet.');
        this.error.set('');
        // QA (10 Dec 2026): open the new report, so its next step is one click away.
        void this.router.navigate(this.link('incident', r.incident.id)).catch(() => {});
      },
    );
  }
  newIntake() {
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError() || this.busy() || this.writing()) return;
    this.bundle.set(null);
    this.fields.set(emptyCommandFields());
    this.uploads.set([]);
    this.metadataCache.set({});
    this.eventId.set(null);
    this.reporter.set('');
    this.intakeTried.set(false);
    this.history.set([]);
    this.assignments.set([]);
    this.handoff.set(null);
    this.requiresReload.set(false);
    this.conflict.set(false);
    this.keys.clear();
    this.error.set('');
    this.notice.set('New staff intake started. The earlier saved record is unchanged.');
  }
  saveFields() {
    const b = this.bundle();
    if (!b) return;
    const payload = { data: structuredClone(this.fields()), reason: this.editReason(), event_id: this.eventId() };
    void this.executeCase('edit', 'Edit', payload, (key) => this.api.edit(b.incident.id, { ...key, ...payload }));
  }
  /** Sakuna step 6: link the report to the chosen disaster, or unlink it, at any phase (closed too). Its phase and the resident's updates stay as they are. */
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
  // a change to the assessment itself (setFields) still clears them.
  setTriage<K extends keyof CommandTriage>(key: K, value: CommandTriage[K]) {
    this.triage.update((t) => ({ ...t, [key]: value, ...(key === 'decision' && value !== 'duplicate' ? { duplicate_of: null } : {}) }));
    if (key === 'decision' && value !== 'duplicate') this.dupRef.set('');
    // Owner (16 Dec 2026): Validate needs at least one need; choosing it starts one from the report's type and people,
    // which staff can change, so the step does not stop on an empty list.
    const i = this.bundle()?.incident;
    if (key === 'decision' && value === 'validate' && i && !this.triage().requirements.length)
      this.triage.update((t) => ({
        ...t,
        requirements: [
          {
            capability: NEED_FOR_TYPE[i.assessment?.type ?? ''] ?? 'general',
            quantity: Math.max(1, i.assessment?.people ?? 1),
            unit: 'persons',
          },
        ],
      }));
  }
  /** The "Some details need fixing" message is already listed above the step's button, so the top of the page skips it. */
  errorShownInline() {
    const e = this.error();
    return (
      e.startsWith('Some details need fixing.') &&
      ((this.view === 'validate' && this.verifyTried() && this.triageProblems().length > 0) ||
        (this.view === 'dispatch' && this.dispatchTried() && this.dispatchProblems().length > 0))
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
    const need: CommandNeed = { capability: 'general', quantity: 1, unit: 'persons' };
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
    const t = this.triage(),
      out: string[] = [];
    // QA (1 Dec 2026): every missing required field at once, in the form's order, not one per try.
    if (t.decision === 'validate' && t.severity === 'unknown') out.push('Severity: choose how serious it is.');
    if (!t.source?.trim()) out.push('Who confirmed it: say who or what confirmed the report.');
    if (!t.notes?.trim()) out.push('Note for staff: add your notes.');
    if (t.decision === 'duplicate' && !t.duplicate_of) out.push('Duplicate of incident: give the incident this report repeats.');
    if (t.decision === 'validate' && !t.requirements.length) out.push('Needs: add at least one.');
    if (!t.duplicates_checked) out.push('Before saving, I checked · Duplicates: tick this box.');
    if (t.decision === 'validate')
      for (const [key, label] of TRIAGE_CHECKS)
        if (key !== 'duplicates_checked' && !t[key]) out.push('Before saving, I checked · ' + label + ': tick this box.');
    return out;
  }
  /** The duplicate box takes the report number staff see (IR-2026-0010), not the record's internal id (test matrix A7). */
  readonly dupRef = signal('');
  setDupRef(v: string) {
    this.dupRef.set(v);
    this.setTriage('duplicate_of', v.trim() || null);
  }
  /** IR-2026-0010 → that report's id, found in the incident register; null when no report has that number. */
  private async dupId(ref: string): Promise<string | null> {
    if (!/^ir-\d{4}-\d+$/i.test(ref)) return ref;
    const page = await this.registerApi.list({ q: ref }, null, 10);
    return page.items.find((r) => r.kind === 'command' && r.ref.toUpperCase() === ref.toUpperCase())?.id ?? null;
  }
  async verify() {
    const b = this.bundle();
    if (!b) return;
    const problems = this.triageProblems();
    if (problems.length) {
      this.verifyTried.set(true);
      this.error.set(['Some details need fixing. Nothing was sent; your entries are kept.', ...problems].join(' '));
      return;
    }
    const triage = structuredClone(this.triage());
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
    void this.executeCase('verify', 'Verify', { triage }, (key) => this.api.verify(b.incident.id, { ...key, triage }));
  }
  selectResource(r: CommandResourceBundle, value: boolean) {
    this.selectedResources.update((rows) =>
      value
        ? [
            ...rows.filter((x) => x.resource_id !== r.resource.id),
            { resource_id: r.resource.id, expected_version: r.resource.version, quantity: 1 },
          ]
        : rows.filter((x) => x.resource_id !== r.resource.id),
    );
    this.dispatchLead.set('');
    this.defaultLead();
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
    const people = this.dispatchPeople();
    return people.length > 0 && people.every((id) => !!this.busyWith(id));
  });
  dispatchPersonLabel(id: string, index: number) {
    const r = this.resources().find(
        (r) => this.resourceSelected(r.resource.id) && [r.resource.lead_person_id, ...r.resource.member_person_ids].includes(id),
      ),
      name = r ? this.people()[r.resource.office_id + '|' + id] : undefined;
    return name ?? `Roster person ${index + 1} (name unavailable)`;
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
    return 'In use';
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
    if (!this.dispatchLead())
      out.push(this.selectedResources().length ? 'Team lead: choose the team lead.' : 'Team lead: choose one from the teams you tick.');
    if (!this.dispatchInstructions().trim()) out.push('Instructions: fill this in.');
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
    const have = new Map<string, number>();
    for (const s of this.selectedResources()) {
      const r = this.resources().find((x) => x.resource.id === s.resource_id)?.resource;
      for (const c of r?.capabilities ?? [])
        have.set(c.capability + ':' + c.unit, (have.get(c.capability + ':' + c.unit) ?? 0) + c.quantity * s.quantity);
    }
    return (this.bundle()?.incident.triage?.requirements ?? [])
      .map((n) => ({ capability: n.capability, unit: n.unit, needed: n.quantity, selected: have.get(n.capability + ':' + n.unit) ?? 0 }))
      .filter((s) => s.selected < s.needed);
  }
  /** Teams that could go now or after a readiness check (not out on another incident). */
  readonly sendableTeams = computed(() => this.resources().filter((r) => !this.busyElsewhere(r)));
  /** Needs that none of those teams is set up for: nothing can be sent until one is. */
  readonly uncoveredNeeds = computed(() =>
    (this.bundle()?.incident.triage?.requirements ?? []).filter(
      (n) => !this.sendableTeams().some((r) => r.resource.capabilities.some((c) => c.capability === n.capability && c.unit === n.unit)),
    ),
  );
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
        this.selectResource(r, false);
        this.keys.clear();
        await this.loadResources();
        const now = this.resources().find((x) => x.resource.id === saved.id);
        if (now && !now.readiness_current) this.openCheck(now);
      },
    );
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
  dispatchInvalid(key: 'teams' | 'lead' | 'instructions' | 'suitability') {
    if (!this.dispatchTried()) return false;
    if (key === 'teams') return !this.selectedResources().length;
    if (key === 'lead') return !this.dispatchLead();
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
    const payload = {
      resources: structuredClone(this.selectedResources()),
      lead_person_id: this.dispatchLead(),
      instructions: this.dispatchInstructions(),
      proposed_destination: this.destination(),
      suitability_attested: true as const,
    };
    void this.executeCase('dispatch', 'Dispatch', payload, (key) => this.api.dispatch(b.incident.id, { ...key, ...payload }));
  }
  cancel() {
    const b = this.bundle();
    if (!b) return;
    if (this.supportingLoading()) {
      this.error.set("This incident's teams are still loading. Try again in a moment.");
      return;
    }
    const a = this.assignments().find((a) => a.id === b.incident.active_assignment_id),
      versions: Record<string, number> = {};
    if (!a || a.resources.some((r) => !this.resources().some((x) => x.resource.id === r.resource_id))) {
      this.error.set('Load all assigned resource pages/current versions before cancelling; no partial release is attempted.');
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
  recordResponse() {
    const b = this.bundle();
    if (!b) return;
    // "Now" stamps the time once, on the first save; a retry then sends the same command.
    if (this.responseNow() && !this.response().occurred_at) this.setResponse('occurred_at', new Date().toISOString());
    const payload = structuredClone(this.response());
    void this.executeCase('response', 'Respond', payload, (key) => this.api.response(b.incident.id, { ...key, ...payload }));
  }
  setHandoff(key: keyof ReturnType<typeof this.handoffDraft>, value: string) {
    this.handoffDraft.update((h) => ({ ...h, [key]: value }));
  }
  requestHandoff() {
    const b = this.bundle();
    if (!b) return;
    const payload = structuredClone(this.handoffDraft());
    void this.executeCase('handoff', 'Respond', payload, (key) => this.api.handoff(b.incident.id, { ...key, ...payload }));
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
        this.receiving.set([]);
        this.receivingCursor.set(null);
        if (this.bundle()?.incident.id === r.incident_id) this.requiresReload.set(true);
        this.toasts.success('Receiving acknowledged.');
        this.notice.set(
          'Actual receiving acknowledgment recorded at incident v' +
            result.incident_version +
            '. Reload inbox/current case; this is office coordination, not center admission.',
        );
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
  admissionDenied(error: unknown) {
    this.handle(error);
  }
  setClosure<K extends keyof ClosureDraft>(key: K, value: ClosureDraft[K]) {
    this.closure.update((c) => ({ ...c, [key]: value }));
    this.reviewAttested.set(false);
    this.resetChecks('review-');
  }
  /** Send for approval pressed with boxes empty: they turn red and one line names them (test matrix A6). */
  readonly closureTried = signal(false);
  proposeClosure() {
    const b = this.bundle();
    if (!b) return;
    const missing = [
      ...(!this.closure().summary.trim() ? ['What was done: say what the team did.'] : []),
      ...(this.exceptionMissing() ? ['Why some proof is missing: ' + this.exceptionNeed()] : []),
    ];
    if (missing.length) {
      this.closureTried.set(true);
      this.error.set(['Some details need fixing. Nothing was sent; your entries are kept.', ...missing].join(' '));
      this.reveal();
      return;
    }
    this.closureTried.set(false);
    if (b.incident.evacuees_transported && !this.admissionReview()?.ready) {
      this.error.set('A current complete admission confirmation is required before proposing transported closure.');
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
    const payload = {
      closure: structuredClone(this.closure()),
      public_message: this.publicMessage(),
      ...(b.incident.evacuees_transported ? { expected_admission_revision: this.admissionReview()!.revision } : {}),
    };
    void this.executeCase('closure', 'Respond', payload, (key) => this.api.closure(b.incident.id, { ...key, ...payload }));
  }
  review() {
    const b = this.bundle();
    if (!b) return;
    if (b.incident.evacuees_transported && !this.reviewEligible()) {
      this.error.set('Only MDRRMO reviewers can do this, and every admission must be confirmed first.');
      return;
    }
    const decision = this.reviewDecision();
    if (!decision) {
      this.error.set('Decision: choose Approve or Return. Nothing was sent.');
      this.reveal();
      return;
    }
    // Live Flow 2 (14 Dec 2026): an empty Reason went to the server and came back as "Reason is required", leaving the
    // incident in closure review. The server needs a reason for both decisions, so check it here, as reopen() does.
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
      ...(b.incident.evacuees_transported
        ? { expected_admission_revision: this.admissionReview()!.revision, admission_review_attested: this.admissionAttested() }
        : {}),
    };
    void this.executeCase('review', 'Close', payload, (key) => this.api.review(b.incident.id, { ...key, ...payload }));
  }
  async reload() {
    this.correcting.set(false);
    this.readPending();
    if (this.pendingHere() || this.pendingStorageError()) {
      this.error.set('Keep the unresolved submission. Compare current data without replacing its draft.');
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
      this.notice.set('Current saved case loaded. Your earlier draft was replaced.');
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
    this.notice.set('Latest saved case loaded without saving yours. Your kept input was replaced.');
    await this.supporting();
  }
  async resolveRelation() {
    const b = this.bundle(),
      epoch = this.epoch;
    if (!b || this.busy()) return;
    this.busy.set(true);
    try {
      const r = await this.api.relation(b.incident.id, this.controller?.signal);
      if (epoch === this.epoch) this.relation.set(r);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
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
    this.handle(error);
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
    const policy = this.context()?.media.staff;
    const bad = policy ? files.filter((f) => !policy.mimes.includes(f.type) || f.size > policy.per_file_bytes) : [];
    if (policy && bad.length) {
      this.error.set(
        `Not added: ${bad.map((f) => f.name).join(', ')}. Proof can be a JPEG, PNG, WebP, MP4 or PDF file of up to ${Math.round(policy.per_file_bytes / 1048576)} MB.`,
      );
      files = files.filter((f) => !bad.includes(f));
    }
    if (!files.length) return;
    this.uploads.update((rows) => [
      ...rows,
      ...files.map((file) => ({ id: crypto.randomUUID(), file, stage, state: 'pending' as const, message: '' })),
    ]);
    await this.uploadPending();
  }
  async uploadPending() {
    const action = this.view === 'response' ? 'Respond' : this.view === 'closure' ? 'Respond' : 'Edit';
    if (!this.canWrite(action)) return;
    const epoch = this.epoch;
    this.uploading.set(true);
    try {
      for (const job of this.uploads().filter((j) => j.state !== 'uploaded')) {
        try {
          const policy = this.context()!.media.staff,
            ids = this.stageIds(job.stage);
          if (job.file.size > policy.per_file_bytes || ids.length >= policy.count || !policy.mimes.includes(job.file.type))
            throw new Error('This file is not allowed: check the file type, the size limit and the number of files.');
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await job.file.arrayBuffer())))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          const duplicate = ids.find((id) => this.metadata(id)?.sha256 === hash);
          if (duplicate) {
            this.uploads.update((rows) =>
              rows.map((j) =>
                j.id === job.id ? { ...j, state: 'uploaded', message: 'Exact original already selected; no duplicate upload.' } : j,
              ),
            );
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
    this.readiness.set(savedReadiness(r));
    this.latestResource.set(null);
    this.resourceConflict.set(false);
    // E2E round 7 (11 Dec 2026): the check shows its ticks as saved (they were cleared after Save readiness).
    this.readinessTimesEdited.set(false);
  }
  setResource<K extends keyof CommandResourceFields>(key: K, value: CommandResourceFields[K]) {
    const officeChanged = key === 'office_id' && value !== this.resourceFields().office_id;
    this.resourceFields.update((r) => ({ ...r, [key]: value }));
    if (officeChanged && this.view === 'resource-edit') void this.loadStaffChoices();
    this.readiness.update((r) => ({ ...r, roster_checked: false, equipment_checked: false, comms_checked: false }));
    this.resetChecks('resource-check-');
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
    this.readiness.set(savedReadiness(r));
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
  }
  addCapability() {
    const c = this.newCap(),
      quantity = Math.max(1, Math.floor(Number(c.quantity) || 1)),
      caps = this.resourceFields().capabilities,
      at = caps.findIndex((x) => x.capability === c.capability && x.unit === c.unit);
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
  readonly historyOpen = signal(false);
  /** Opening a new check starts on "Yes, ready to send" when the saved one has run out; staff change it if not. */
  openTeamCheck() {
    if (!this.resourceStatus()?.readiness_current && this.readiness().state !== 'available') this.setReadiness('state', 'available');
    this.checkOpen.set(true);
  }
  private readonly adminUsers = inject(AdminPermissionsApi);
  private readonly staffList = signal<PersonChoice[]>([]);
  readonly staffLoading = signal(false);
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
    // The server's own list of the office's responders, for everyone who may open the team page. A server from before
    // 17 Dec 2026 does not have it yet; then the list is put together from Admin users and the teams, as before.
    try {
      const r = await this.api.responders(office, this.controller?.signal);
      if (epoch !== this.epoch) return;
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
  /** A person on the team by name; while looking up, or when not found, says so. */
  personShort(id: string): string {
    const lk = this.personLookup(id);
    return lk.state === 'found' ? lk.text : lk.state === 'busy' ? 'Looking up…' : id + ' (not found yet)';
  }
  /** People on the team the server could not find in this office, said once each. */
  peopleProblems(): string[] {
    const f = this.resourceFields();
    return [...new Set([f.lead_person_id, ...f.member_person_ids].filter(Boolean))]
      .map((id) => this.personLookup(id))
      .filter((lk) => lk.state === 'missing')
      .map((lk) => lk.text);
  }
  kindWord(kind: string) {
    return ({ team: 'Team', vehicle: 'Vehicle', equipment: 'Equipment' } as Record<string, string>)[kind] ?? kind;
  }
  waitedAgo(iso: string | null | undefined) {
    return iso ? waited(iso) + ' ago' : '';
  }
  /** Res-A: the three ticks of a readiness check, as chips with their icons. */
  readonly readinessChecks = [
    ['roster_checked', 'Roster', 'users'],
    ['equipment_checked', 'Equipment', 'gear'],
    ['comms_checked', 'Communications', 'wifi'],
  ] as const;
  /** The resource screen's steps, so the locked banner can open History. */
  private readonly parts = viewChild(PageParts);
  showPart(label: string) {
    this.parts()?.show(label);
  }
  /** Close-B: the closure review's side shows the decision; the map and record details open under it on request. */
  readonly showRail = signal(false);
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
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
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
      this.error.set('Resource unavailable; return to the registry. No replacement resource is created.');
      return;
    }
    if (check && !r) return;
    // E2E round 7: a check the person did not time themselves is timed now, at the save, and the form shows that time.
    if (check && !this.readinessTimesEdited()) {
      Object.assign(readiness, freshReadinessTimes(Date.now(), r!.updated_at));
      this.readiness.update((d) => ({ ...d, checked_at: readiness.checked_at, expires_at: readiness.expires_at }));
    }
    if (check && Date.parse(readiness.checked_at) > Date.now() + 60_000) {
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
      this.error.set('Save and reload changed resource fields before checking readiness separately.');
      return;
    }
    const unfound = [...new Set([data.lead_person_id, ...data.member_person_ids])].filter(
      (id) => !this.people()[data.office_id + '|' + id],
    );
    if (!check && unfound.length) {
      this.error.set(
        'Find each lead and roster person in this office before saving. Not found yet: ' + (unfound.join(', ') || 'the team lead') + '.',
      );
      return;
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
        this.toasts.success(check ? 'Readiness check saved.' : 'Resource saved.');
        // E2E (10 Dec 2026): saving a team said nothing on the page; the note stays beside the form.
        this.saved.set({
          view: check ? 'resource-check' : 'resource-edit',
          text: check
            ? 'Readiness check for ' + saved.name + ' saved.' + (this.fromIncident ? ' Go back to dispatch to send it.' : '')
            : saved.name + (r ? ' saved.' : ' added. Check its readiness before it can be sent.'),
        });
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
          if (ready?.readiness_current && ready.available_quantity > 0 && !this.resourceSelected(saved.id))
            this.selectResource(ready, true);
        }
      },
      () => this.resourceConflict.set(true),
    );
  }
  async reloadResource(compare = false) {
    this.readPending();
    if (!compare && (this.pendingHere() || this.pendingStorageError())) {
      this.error.set('Keep the unresolved submission. Compare current data without replacing its draft.');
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
  async loadResourceHistory(more = false) {
    const id = this.resource()?.id,
      epoch = this.epoch;
    if (!id) return;
    try {
      const r = await this.api.resourceHistory(id, more ? (this.resourceHistoryCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        this.resourceHistory.set(more ? [...this.resourceHistory(), ...r.items] : r.items);
        this.resourceHistoryCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        else this.supportingError.set('Resource history unavailable: ' + describeError(e));
      }
    }
  }
}
