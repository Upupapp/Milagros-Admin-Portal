import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import { plainKey } from '../../core/plain-words';
import { CentreSummary } from './centre-summary';
import { BarangayChips, BarangayFilter, BarangayFilterState, BarangayOption } from '../board/barangay-filter';
import { LocationPicker, PickedLocation } from './location-picker';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { typedWork } from '../../core/typed-work';
import { ApiError, FieldLabels, describeError, isStaleWrite, noSuchRecord } from '../../core/api-client';
import { Clock } from '../../core/clock';
import { keepTyped } from '../../core/keep-typed';
import {
  CentreProfilesApi,
  CentreProfile,
  ManagedCentre,
  CentreContext,
  CentreReceipt,
  CentreHistory,
  PublicCentre,
  blankCentreProfile,
  centreLeaseRemaining,
  changesApproved,
  reportedServiceFields,
  normalizedReportedServices,
  ReportedServiceKey,
  ReportedServiceStatus,
  ReportedServices,
} from '../../core/centre-profiles-api';
import { SavedCentreLocationView } from './saved-centre-location';

import { dateTime, fromManilaInput, manilaInput, manilaOffset, oldest, shownFrom } from '../../core/dates';
import { notTheirs } from '../../core/refused-read';
import { Toasts } from '../../core/toast';
import { DialogKeys } from '../dialog';
import { Pager, pageOf } from '../pager';
import { toneOf } from '../../core/status';
import { barangayShort } from '../../core/barangays';
import { roleByKey } from '../../core/roles';
import { Icon } from '../../core/ui';
import { revealRefusals } from '../reveal-alert';
import { BackLink } from '../back-link';
import { NgTemplateOutlet } from '@angular/common';
import { can, canOpenSub } from '../../core/access';
import {
  CentreReadinessApi,
  REvidence,
  RFact,
  RHistory,
  RMaterial,
  ROutcome,
  RTotals,
  RView,
  approvalCounts,
  approvalEndsNote,
  basisNow,
  factsInForce,
  keepsApproval,
  sentByThisPerson,
  sentChanged,
} from '../../core/centre-readiness-api';
import { CentreConfigurationApi, OHistory, OView, SETUP_PART_COUNT, resultOf, setupParts } from '../../core/centre-configuration-api';
import { LiveCentreConfiguration } from './centre-configuration';
import { CentreInside } from './centre-inside';
import { CentreTeam } from './centre-team';
import { plural } from '../../core/overview';
import {
  ONLY_APPROVER_NOTE,
  OPENING_PLANS,
  READINESS_TOLD,
  readinessTold,
  centreAttentionText,
  centreStopText,
  openingPlanFor,
  openingPlanProblem,
  readinessActionLabel,
  readinessReasonLabel,
  sendNotes,
  sendProblems,
  shutReasons,
} from '../../core/centre-readiness-copy';
import { DISASTER_SUBS, DisastersApi, PINNED_LIMIT, PinnedDisasters, canReadDisasters } from '../../core/disasters-api';
import { destinationUrl, mapPoint, viewportTiles } from '../../core/centre-map';
import { load as loadPref, save as savePref } from '../../core/persist';
import { fmtDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { PhoneFrame } from '../board/phone-frame';
import { NotHere } from '../not-here';
import { AsOf, ConfirmDialog } from './live-bits';
import { WhoDoes } from '../who-does';

/** What a profile history entry did, in words. */
/** The profile form's labels, so a refused save names each field as the form does (test matrix B2.1). */
const PROFILE_LABELS: FieldLabels = {
  '/profile/name': 'Center name',
  '/profile/barangay_id': 'Barangay',
  '/profile/address': 'Address or landmark',
  '/profile/reported_capacity': 'Number of places',
  '/profile/reported_status': 'Status',
  '/profile/manager': 'Manager',
  '/profile/contact': 'Contact',
  '/profile/source_evidence': 'Where the information comes from',
  '/profile/location_source': 'Location source',
  '/name': 'Center name',
  '/barangay_id': 'Barangay',
  '/address': 'Address or landmark',
  '/reported_capacity': 'Number of places',
  '/manager': 'Manager',
  '/contact': 'Contact',
  '/source_evidence': 'Where the information comes from',
  // Test matrix D2.5, D2.6: the Share with residents dialog, as it labels its fields.
  '/checked_at': 'Details checked on',
  '/expires_at': 'Share until',
  '/evidence': 'How you checked',
};
/** Edge check J9: the most people one center can be recorded for; more is a typing slip. */
const CAPACITY_MAX = 100_000;
/** The longest a center is shared before someone checks its details again (the server's own limit, 25 Dec 2026). */
const SHARE_MAX_DAYS = 366;
/** Which box each refused sharing date belongs to; an older server gives one code for every date mistake. */
const SHARE_REFUSALS: Record<string, string[] | undefined> = {
  CENTRE_SHARING_CHECKED_IN_FUTURE: ['checked'],
  CENTRE_SHARING_ENDED: ['expires'],
  CENTRE_SHARING_TOO_LONG: ['expires'],
  CENTRE_SHARING_WINDOW: ['checked', 'expires'],
};
const PROFILE_ACTIONS: Record<string, string> = {
  create: 'Center added',
  edit: 'Profile updated',
  status: 'Status changed',
  share: 'Shared with residents',
  withdraw: 'Sharing stopped',
  adopt: 'Profile taken over',
};
type Dialog = '' | 'open' | 'close' | 'share' | 'stop' | 'profile' | 'setup' | 'preview' | 'send' | 'review';
/**
 * The four setup parts, as Center configuration names its tabs (owner, 15 Dec 2026: Setup holds the facts), in the order of
 * `setupParts`. EC-7 (25 Dec 2026): Draft policy stands before the evidence, because saving it puts the evidence out of date.
 */
const SETUP = [
  ['rooms', 'Rooms and zones'],
  ['policy', 'Draft policy'],
  ['capacity', 'Capacity evidence'],
  ['assessment', 'Assessments'],
] as const;
export type SetupPart = (typeof SETUP)[number][0];
/** The page has no center to show, and trying again changes nothing. */
const noCentre = (e: unknown): '' | 'gone' | 'outside' =>
  noSuchRecord(e) ? 'gone' : e instanceof ApiError && e.code === 'OUT_OF_SCOPE' ? 'outside' : '';

/** What is still missing before readiness can be sent, and which setup part fixes it. */
export interface SendBlocker {
  text: string;
  part: SetupPart | null;
  /** The evidence to save again, when the line is about one (FI-26: its "Fix in Setup" opens on it). */
  evidence?: string;
}
/** FI-50: this center's team for an open disaster, as the center page shows it. */
export interface OpenTeam {
  disaster: { id: string; name: string };
  /** The leader's name, or '' when the team has none yet. */
  leader: string;
  /** Everyone on the team, the leader included. */
  size: number;
  /** This person may name the team (the server's `can_assign`). */
  assign: boolean;
}
/** The server's reasons a send was refused, in words (READINESS_NOT_APPLICABLE details.reasons). */
const SEND_REASONS: Record<string, string> = {
  SOURCE_NOT_EFFECTIVE: 'The evidence doesn’t apply yet.',
  SOURCE_ENDED: 'The evidence has expired.',
  EVIDENCE_NOT_CURRENT: 'Some evidence was saved for an older setup. Save it again in Setup.',
  CENTRE_FACTS_UNKNOWN_OR_NOT_READY: 'The center limit is unknown.',
  OPENING_NOT_FULLY_RECONCILED: 'Tick that everyone on record was checked.',
  ACTIVE_ROOM_REQUIRED: 'No room is in use.',
  ROOM_SET_CHANGED: 'The rooms changed. Close this and open it again.',
  CENTRE_OVER_CAPACITY: 'More people are inside or held than the center limit.',
  ROOM_FACTS_UNKNOWN_OR_NOT_READY: 'A room’s limit or what it can take is unknown.',
  ROOM_OVER_CAPACITY: 'A room has more people than its limit.',
  PERSON_NEEDS_UNKNOWN: 'Someone inside has needs that aren’t recorded yet.',
  PERSON_SUPPORT_UNAVAILABLE: 'Someone inside needs help their room isn’t ready for.',
  ROOM_SUPPORT_REVIEW_REQUIRED: 'Someone inside needs a check of what their room can take.',
  DUPLICATE_EVIDENCE: 'The same evidence was listed twice.',
};

/** EC-6 (25 Dec 2026): the rooms take more people than the center limit lets in; '' when not, or when a limit isn't known. */
function overCentreLimit(rooms: { limit: number | null }[], limit: number | null | undefined): string {
  const places = rooms.reduce((a, r) => a + (r.limit ?? NaN), 0);
  if (typeof limit !== 'number' || !(places > limit)) return '';
  return `The rooms add up to ${places} places, but the center limit is ${limit}, so only ${plural(limit, 'person', 'people')} can be checked in.`;
}
/** Names as a sentence list: "A", "A and B", "A, B and C". */
function listOf(names: string[]) {
  return names.length < 2 ? (names[0] ?? '') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}
/**
 * Who shares a center with residents: Share centre profiles is a deciding action, held by the MDRRMO head and not its
 * staff (docs/ROLES.md, "MDRRMO: incident response and advisories"); Access control can give it to someone else.
 */
export function centreSharerText(again = false): string {
  const head = roleByKey('mdrrmo')?.title ?? 'MDRRMO head';
  return (
    'Only the ' +
    head +
    ', or someone given Share center profiles in Access control, can share it ' +
    (again ? 'again.' : 'with residents.')
  );
}
/**
 * What a recorded command did to public sharing (E2E 10 Dec 2026: saving ended sharing silently, and sharing still
 * read "Center profile saved."). `wasShared` is the record before the command, for a receipt without
 * `public_share_ended` (an edit replayed from before BE-14).
 */
export function centreCommandCopy(
  action: 'save' | 'share' | 'withdraw',
  r: Pick<CentreReceipt, 'public_share_ended'>,
  after: Pick<ManagedCentre, 'sharing_current' | 'state'> | null,
  wasShared: boolean,
  canShare: boolean,
): { toast: string; notice: string } {
  const until = after?.state.sharing?.expires_at ? dateTime(after.state.sharing.expires_at) : '';
  if (action === 'share')
    return {
      toast: 'Center profile shared' + (until ? ' until ' + until : '') + '.',
      notice: 'Shared with residents' + (until ? ' until ' + until : '') + '. Saving any change ends sharing.',
    };
  if (action === 'withdraw')
    return { toast: 'Public sharing withdrawn.', notice: 'Public sharing withdrawn. Residents no longer see this center in the app.' };
  const again = canShare ? 'Share it again below.' : centreSharerText(true);
  if (r.public_share_ended ?? wasShared)
    return {
      toast: 'Center profile saved. Public sharing ended.',
      notice: 'Saved privately. Saving ended public sharing: residents no longer see this center in the app. ' + again,
    };
  return {
    toast: 'Center profile saved.',
    notice: 'Saved privately; residents don’t see it until it is shared.' + (canShare ? '' : ' ' + centreSharerText()),
  };
}
/** The parts of one center's page, each with the time it was read. */
const NEVER_READ = { profile: '', inside: '', setup: '', team: '', teams: '' };
@Component({
  selector: 'app-live-centre-profiles',
  imports: [
    WhoDoes,
    AsOf,
    DidNote,
    NotHere,
    BackLink,
    PlainRecord,
    FormsModule,
    RouterLink,
    SavedCentreLocationView,
    CentreSummary,
    Pager,
    Icon,
    BarangayFilter,
    BarangayChips,
    LocationPicker,
    NgTemplateOutlet,
    LiveCentreConfiguration,
    CentreInside,
    CentreTeam,
    PhoneFrame,
    ConfirmDialog,
    DialogKeys,
  ],
  templateUrl: './centre-profiles.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    '.twocol{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:var(--s-3)} .twocol>:not(label){grid-column:1/-1} pre{white-space:pre-wrap;overflow-wrap:anywhere} input,textarea,select{max-width:100%} .stack{min-width:0}',
    `.maphead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); }
    .maphead h2 { margin: 0; }
    .phead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); }
    .phead h1 { margin: 0; }
    .hact { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .ptable { padding: 0; overflow: hidden; }
    /* Keeps the hidden column label inside the scrolling table; outside it, a phone's whole page slides sideways. */
    .scroll-x { position: relative; }
    .plist { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    .plist th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); }
    .plist td { padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); vertical-align: middle; color: var(--text); }
    .plist td b { display: block; font-weight: 500; color: var(--ink); }
    /* FI-57: as cards, the fields sit close together and only the cards are ruled apart. */
    @media (max-width: 960px) { .plist.wide td { padding: 0 var(--s-1); border-bottom: 0; } }
    .plist .s { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .plist .r { text-align: right; white-space: nowrap; }
    .plist td:nth-child(n + 3) { white-space: nowrap; overflow-wrap: normal; }
    .plist td:first-child { min-width: 12rem; }
    .plist a { color: var(--brand-700); font-weight: 500; text-decoration: none; }
    .plist a:hover { text-decoration: underline; }
    .pfoot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--s-2); padding: var(--s-2) var(--s-4) var(--s-3); }
    .pfoot:empty { display: none; }
    .pfoot .fine { margin-right: auto; font-size: var(--fs-xs); color: var(--muted); }
    .ptitle { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-1) var(--s-4); min-width: 0; }
    .trow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .trow > .back { align-self: center; }
    .ptitle .sub { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .ptitle .sub:empty { display: none; }
    .cform { display: block; min-width: 0; }
    .cset { border: 0; margin: 0; padding: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(18rem, 26rem); gap: var(--s-3); align-items: stretch; }
    .cfields, .cfac { margin: 0; }
    .frow { display: grid; gap: var(--s-3); }
    .f2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .f3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .f2b { grid-template-columns: minmax(0, 1fr) minmax(6rem, 8rem); }
    .f2p { grid-template-columns: minmax(0, 1fr) minmax(8rem, 11rem); }
    .hint { font-size: var(--fs-xs); color: var(--muted); }
    .cfields .hint { margin-top: calc(-1 * var(--s-2)); }
    .priv { border: 1px solid var(--gold-50); background: var(--gold-50); border-radius: var(--r-md); padding: var(--s-3); }
    .priv summary { cursor: pointer; display: flex; align-items: center; gap: var(--s-2); font-weight: 500; color: var(--gold-800); }
    .priv .frow { margin-top: var(--s-3); }
    .cfac h3 { margin: 0; font-size: var(--fs-lg); }
    .fmatrix { width: 100%; min-width: 0; border-collapse: collapse; font-size: var(--fs-md); }
    .fmatrix th, .fmatrix td { text-align: left; padding: var(--s-2) var(--s-1); border-top: 1px solid var(--line); vertical-align: middle; }
    .fmatrix thead th { border-top: 0; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
    .fmatrix tbody th { font-weight: 400; color: var(--ink); }
    .fmatrix input { flex: none; width: 1.1rem; height: 1.1rem; accent-color: var(--brand); margin: 0; }
    .fopt { display: inline-flex; align-items: center; gap: var(--s-1); cursor: pointer; }
    .fo { display: none; font-size: var(--fs-sm); color: var(--text); white-space: nowrap; }
    /* Over the whole width (Add a center, 29 Dec 2026) every facility is a box of its own with its three answers written beside their circles: under headings far away they were hard to match. */
    @media (min-width: 761px) {
      .cmore .fmatrix, .cmore .fmatrix tbody { display: block; } .cmore .fmatrix thead { display: none; } .cmore .fo { display: inline; }
      .cmore .fmatrix tbody { display: grid; gap: var(--s-2); }
      .cmore .fmatrix tr { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-4); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
      .cmore .fmatrix :is(th, td) { padding: 0; border: 0; } .cmore .fmatrix tbody th { flex: 1 1 8rem; font-weight: 500; } .cmore .fopt { min-height: var(--ctl-sm); }
    }
    @media (min-width: 1200px) { .cmore .fmatrix tbody { grid-template-columns: repeat(3, minmax(0, 1fr)); } .cmore .fmatrix tbody th { flex-basis: 100%; } .cmore .fmatrix tr { gap: 0 var(--s-3); } }
    @media (max-width: 760px) { .fmatrix thead th { overflow-wrap: normal; padding-right: var(--s-2); } .fopt { min-width: var(--ctl-sm); min-height: var(--ctl-sm); } }
    .cfoot { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .cfoot .note { flex: 1 1 20rem; margin: 0; }
    .pview { display: block; min-width: 0; }
    .pgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem); gap: var(--s-3); align-items: stretch; }
    .pgrid h3 { margin: 0; font-size: var(--fs-lg); }
    /* Section 3 (Kim, 19 Dec 2026): the app's Center detail inside the shared phone frame. "Open in maps" stays at the
       foot of the screen as the app's footer button does. */
    .cd { flex: 1 0 auto; display: flex; flex-direction: column; gap: var(--s-2); }
    .cdcard { background: var(--white); border-radius: var(--r-lg); box-shadow: var(--shadow-sm); }
    .cdhead { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); }
    .cdhrow { display: flex; align-items: flex-start; gap: var(--s-2); }
    .cdhtext { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); }
    .cdname { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .cdmeta { font-size: var(--fs-2xs); color: var(--muted); }
    .cdchip { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--muted); font-size: var(--fs-2xs); font-weight: 500; }
    .cdchip.good { background: var(--green-50); color: var(--green); }
    .cdchip.bad { background: var(--rose-50); color: var(--rose); }
    .cdmap { flex: none; width: 72px; height: 72px; border-radius: var(--r-md); background: var(--brand-50); }
    .cdpin { fill: var(--brand); }
    .cdosm { align-self: flex-end; font-size: var(--fs-2xs); color: var(--muted); }
    .cdgroup { display: flex; flex-direction: column; }
    .cdghead { display: flex; align-items: center; gap: var(--s-1); min-height: var(--ctl); padding: var(--s-2) var(--s-3); border: 0; background: none; font: inherit; color: var(--ink); text-align: left; cursor: pointer; }
    .cdghead b { font-size: var(--fs-sm); font-weight: 500; }
    .cdtip { display: inline-flex; color: var(--brand); }
    .cdsum { margin-left: auto; font-size: var(--fs-2xs); color: var(--muted); }
    .cdghead .cdchev, .cdsvc .cdchev { color: var(--muted); transition: transform 160ms ease-out; }
    .cdghead .cdchev { margin-left: auto; }
    .cdsum + .cdchev { margin-left: 0; }
    .cdchev.up { transform: rotate(180deg); }
    .cdfacts { display: flex; flex-direction: column; gap: var(--s-1); margin: 0 var(--s-3); padding: var(--s-2) 0 var(--s-3); border-top: 1px solid var(--line); }
    .cdfact { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-3); font-size: var(--fs-2xs); }
    .cdfact > span:first-child { flex: none; color: var(--muted); }
    .cdfact > span:last-child { min-width: 0; text-align: right; color: var(--ink); overflow-wrap: anywhere; display: inline-flex; align-items: center; gap: var(--s-1); justify-content: flex-end; }
    .cdfact > span.mut, .cdfact .mut { color: var(--muted); }
    .cdsvc { width: 100%; min-height: var(--ctl-sm); padding: 0; border: 0; background: none; font: inherit; cursor: pointer; align-items: center; }
    .cdsvclist { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); background: var(--sky-50); }
    .cdfoot { display: flex; align-items: flex-start; gap: var(--s-1); margin: 0; font-size: var(--fs-2xs); color: var(--muted); }
    .cdfoot app-icon { flex: none; margin-top: 1px; }
    .cdtext { margin: 0; font-size: var(--fs-xs); color: var(--text); }
    .cdh3 { font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
    .cdmaps { position: sticky; bottom: 0; margin-top: auto; display: flex; align-items: center; justify-content: center; gap: var(--s-1); min-height: var(--ctl); border-radius: var(--r-pill); background: var(--brand-700); color: var(--white); font-weight: 600; }
    .cdnotice { margin: var(--s-2) 0 0; text-align: center; }
    .ring { width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand); display: grid; place-items: center; }
    .fine { font-size: var(--fs-xs); color: var(--muted); }
    .receipt { display: flex; align-items: center; gap: var(--s-2); margin: 0; }
    @media (max-width: 900px) { .pgrid { grid-template-columns: minmax(0, 1fr); } }
    /* Beside the menu on a small laptop the facilities go under the fields: next to that long column their card stood half empty. */
    @media (max-width: 1180px) { .cset { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 600px) { .f2, .f2b, .f3, .f2p { grid-template-columns: minmax(0, 1fr); } }`,
    `/* 28 Dec 2026: Add a center asks for six boxes, beside what comes after saving; the other thirty wait under "More details".
       On a small laptop and a phone what comes after stands below Save, so the button stays near the boxes. */
    .fw { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .cnext { margin: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    .cnext h3 { margin: 0; font-size: var(--fs-lg); }
    .cnext .slist { flex: 1; justify-content: space-between; }
    .cnext .sl b { font-weight: 500; }
    .cmore { grid-column: 1 / -1; margin: 0; }
    .cmore > summary { cursor: pointer; font-weight: 500; color: var(--brand-700); }
    /* 29 Dec 2026: the facilities beside the location box left most of the left half blank. */
    .cmgrid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-4); margin-top: var(--s-3); }
    .cmgrid > .stack { min-width: 0; gap: var(--s-3); }
    @media (max-width: 1180px) { .cnext { order: 1; } }
    /* Below the boxes the steps stand two by two over the whole width; one under the other left half of the card empty,
       and five in one row made narrow, tall boxes with their lower part blank (30 Dec 2026). */
    @media (min-width: 701px) and (max-width: 1180px) {
      .cnext .slist { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .cnext .slist li { align-items: center; padding: var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); }
      .cnext .slist li:last-child:nth-child(odd) { grid-column: 1 / -1; }
    }
    /* What a center still needs first, across the top of its page. */
    .nextbar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-4); padding: var(--s-3) var(--s-4); background: var(--brand-50); }
    .nextbar .stext b { font-weight: 600; }`,
    `/* One center (owner-approved design, 15 Dec 2026): Summary and History; the sharing switch, Profile, Readiness, Setup
       and Services cards on Summary, each changed through its Update button. */
    .phead .pctl { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); align-self: flex-end; }
    .seg { display: inline-flex; gap: var(--s-0); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
    .seg button { min-height: var(--ctl-sm); padding: 0 var(--s-4); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--ink); font-size: var(--fs-md); cursor: pointer; }
    .seg button.on { background: var(--brand); color: var(--white); font-weight: 500; }
    .cgrid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-4); }
    .cgrid > .card { margin: 0; min-width: 0; }
    .sharebar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-4); padding: var(--s-3) var(--s-4); }
    .switch { flex: none; position: relative; width: calc(var(--ctl-sm) * 1.6); height: var(--ctl-sm); border-radius: var(--r-pill); border: 0; background: var(--slate); cursor: pointer; padding: 0; }
    .switch span { position: absolute; top: var(--s-1); left: var(--s-1); width: calc(var(--ctl-sm) - var(--s-2)); height: calc(var(--ctl-sm) - var(--s-2)); border-radius: 50%; background: var(--white); transition: left .15s ease; }
    .switch[aria-checked='true'] { background: var(--brand); }
    .switch[aria-checked='true'] span { left: calc(100% - var(--ctl-sm) + var(--s-1)); }
    .switch:disabled { opacity: .55; cursor: default; }
    .switch:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .statusbar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-4); padding: var(--s-3) var(--s-4); }
    .statusbar .stext b { font-weight: 600; }
    .statusbar .ciwait { font-size: var(--fs-sm); color: var(--muted); }
    .stext { flex: 1 1 20rem; display: flex; flex-direction: column; gap: var(--s-0); }
    .stext b { font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .stext span { font-size: var(--fs-sm); color: var(--muted); }
    .pcardx { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
    .smap { position: relative; flex: 1 1 11rem; min-height: 11rem; background: var(--brand-wash); overflow: hidden; }
    .smap svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .mbg { fill: var(--brand-50); } .mgrid { stroke: var(--white); stroke-width: 2; }
    .spin { position: absolute; left: 50%; top: 50%; width: 22px; height: 22px; margin: -26px 0 0 -11px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); background: var(--rose); border: 2px solid var(--white); box-shadow: var(--shadow-sm); }
    .stool { position: absolute; right: var(--s-2); top: var(--s-2); background: var(--white); }
    .sattr { position: absolute; right: 0; bottom: 0; padding: var(--s-0) var(--s-2); background: var(--white); font-size: var(--fs-2xs); color: var(--slate); }
    /* 28 Dec 2026: without a pin there is no map to show: one line with its button, and the facts below share the height. */
    .snone { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); padding: var(--s-3) var(--s-4); background: var(--brand-wash); font-size: var(--fs-sm); color: var(--slate); }
    .snone span { flex: 1 1 14rem; }
    .snone + .cbody { flex: 1; }
    .snone + .cbody > .kv2 { flex: 1; gap: var(--s-2); }
    .snone + .cbody > .kv2 div { justify-content: center; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    .cbody { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); }
    .cgrid > .cbody, .ccol > .cbody { padding: var(--s-4) var(--s-5); }
    .wide { grid-column: 1 / -1; }
    /* FI-50: the center's team for each open disaster, a full-width bar so no card is left alone in a row. */
    .teambar { grid-column: 1 / -1; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4); }
    .teambar .tmrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); }
    #inside { scroll-margin-top: calc(var(--ctl-xl) + var(--s-4)); }
    /* 28 Dec 2026: Profile and Setup beside Readiness and the manager. Each column's cards share the height of the taller one;
       on a phone the cards stand under one another in the order they are read. */
    .ccols { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4); }
    .ccol { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
    .ccol > * { flex: 1 1 auto; margin: 0; min-width: 0; }
    @media (max-width: 760px) {
      .ccols, .ccol { display: contents; }
      .ccol > .cready { order: 1; } .ccol > .csetup { order: 2; } .ccol > app-centre-team { order: 3; } .cgrid > .wide { order: 4; }
    }
    .chd { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); }
    .chd h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .chd > .btn, .chd > button { flex-shrink: 0; white-space: nowrap; }
    .ct { display: flex; flex-direction: column; gap: var(--s-0); }
    .cbody h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .kv2 { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3) var(--s-4); font-size: var(--fs-md); }
    .kv2 div { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; }
    .kv2 dt { font-size: var(--fs-xs); color: var(--muted); } .kv2 dd { margin: 0; }
    .cgo { margin-top: auto; justify-content: center; }
    .cempty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-2); text-align: center; padding: var(--s-4); border-radius: var(--r-md); background: var(--brand-wash); }
    .cempty p { margin: 0; max-width: 22rem; font-size: var(--fs-sm); color: var(--muted); }
    .rbig { display: flex; align-items: stretch; gap: var(--s-4); }
    .rnum { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: var(--s-0); }
    .rnum b { font-size: var(--fs-4xl); line-height: 1; font-weight: 600; font-variant-numeric: tabular-nums; }
    .rnum span { font-size: var(--fs-md); color: var(--muted); }
    .rside { flex: none; margin: 0; display: flex; flex-direction: column; justify-content: center; gap: var(--s-1); padding-left: var(--s-4); border-left: 1px solid var(--line); font-size: var(--fs-sm); }
    .rside div { display: flex; justify-content: space-between; gap: var(--s-4); } .rside dt { color: var(--muted); } .rside dd { margin: 0; font-weight: 500; } .rside .ok { color: var(--green); }
    .rbar { display: flex; height: var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .rbar.thin { height: 6px; } .rbar .u { background: var(--brand); } .rbar .h { background: var(--brand-300); }
    .rrooms, .rneeds { display: flex; flex-direction: column; gap: var(--s-2); }
    .rgrid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2) var(--s-4); }
    .rroom { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); }
    .rrt { display: flex; justify-content: space-between; gap: var(--s-2); } .rrt b { font-weight: 500; color: var(--ink); } .rrt .fine { white-space: nowrap; }
    .rneeds { padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .rn3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
    .rn3 div { display: flex; align-items: baseline; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); }
    .rn3 b { font-size: var(--fs-lg); font-weight: 600; } .rn3 span { font-size: var(--fs-xs); color: var(--muted); }
    .rfoot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .linkish { flex: none; background: none; border: 0; padding: 0 var(--s-1); min-height: var(--ctl-sm); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .sdone { font-size: var(--fs-sm); font-weight: 500; color: var(--sky-700); }
    .slist { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-3); font-size: var(--fs-md); }
    .slist li { display: flex; align-items: flex-start; gap: var(--s-3); }
    /* 28 Dec 2026: beside a taller card the four steps share its height as tiles, instead of a gap under them. */
    .ccol > .cbody > .slist { flex: 1; gap: var(--s-2); }
    .ccol > .cbody > .slist li { flex: 1 1 auto; align-items: center; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    .slist.big li { align-items: center; padding: var(--s-2) 0; border-bottom: 1px solid var(--line); }
    .sdot { flex: none; width: var(--s-6); height: var(--s-6); border-radius: 50%; display: grid; place-items: center; background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 500; }
    .sdot.on { background: var(--green-50); color: var(--green); }
    .sl { flex: 1; display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .slt { display: flex; justify-content: space-between; gap: var(--s-2); } .slt b { font-weight: 500; } .slt .fine { white-space: nowrap; }
    .snote { margin: auto 0 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--sky-50); color: var(--sky-700); font-size: var(--fs-sm); }
    .svgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
    @media (max-width: 760px) { .svgrid { grid-template-columns: minmax(0, 1fr); } }
    .svc { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); font-size: var(--fs-md); }
    .htable { padding: var(--s-2) var(--s-4); }
    .htable tbody th { font-weight: 400; white-space: nowrap; }
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .dlg { position: fixed; z-index: 41; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(40rem, calc(100vw - var(--s-6))); max-height: calc(100vh - var(--s-7)); overflow: auto; display: flex; flex-direction: column; gap: var(--s-4); padding: var(--s-6); border-radius: var(--r-xl); background: var(--white); box-shadow: var(--shadow); }
    /* 25 Dec 2026: a box taller than the window scrolls as a whole. A part that scrolls by itself (the rooms an approver checks) gave way first, down to no room at all. */
    .dlg > * { flex-shrink: 0; }
    .dlg.wide { width: min(64rem, calc(100vw - var(--s-6))); }
    .dlg .cset { grid-template-columns: minmax(0, 1fr) minmax(20rem, 24rem); }
    .dlg .fmatrix thead th { white-space: nowrap; }
    .dlg .cfields, .dlg .cfac { box-shadow: none; }
    .dhd { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-3); }
    .dhd > div { display: flex; flex-direction: column; gap: var(--s-0); }
    .dhd h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; }
    .x { flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); display: grid; place-items: center; cursor: pointer; color: var(--ink); }
    .dfoot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); }
    @media (max-width: 900px) { .dlg .cset { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 600px) { .kv2, .rgrid2 { grid-template-columns: minmax(0, 1fr); } .rbig { flex-direction: column; } .rside { padding: var(--s-3) 0 0; border-left: 0; border-top: 1px solid var(--line); } }`,
    `/* Readiness is a status summary with Send and Review pop-ups; Setup is a pop-up of four parts (owner, 15 Dec 2026). */
    .btn.go { border-color: var(--brand); color: var(--brand-700); background: var(--white); }
    .rstat { margin-top: auto; display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .rstat.ok { background: var(--green-50); } .rstat.ok b { color: var(--green); }
    .rstat.info { background: var(--sky-50); } .rstat.info b { color: var(--sky-700); }
    .rstat.warn { background: var(--gold-50); } .rstat.warn b, .rstat.warn .blist span { color: var(--gold-800); }
    .rstat b { font-weight: 500; }
    .rsrow { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--s-1) var(--s-2); }
    .rsub { color: var(--muted); }
    .rlinks { flex: none; display: flex; gap: var(--s-1); }
    .rlinks a.linkish { display: inline-flex; align-items: center; text-decoration: none; }
    .blist { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-0); }
    .blist li { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .stiles { display: flex; flex-direction: column; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .rn4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-2); }
    .rn4 div { display: flex; flex-direction: column; gap: 0; padding: var(--s-2); border-radius: var(--r-md); background: var(--brand-wash); }
    .rn4 b { font-size: var(--fs-lg); font-weight: 600; } .rn4 span { font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; }
    .dlg.mid { width: min(52rem, calc(100vw - var(--s-6))); }
    .dlg.wide:has(.sgrid) { width: min(72rem, calc(100vw - var(--s-6))); }
    .sgrid { display: flex; flex-wrap: wrap; gap: var(--s-5); align-items: flex-start; }
    .snav { flex: 0 1 14rem; display: flex; flex-direction: column; gap: var(--s-1); }
    .snav button:not(.btn) { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border: 0; border-radius: var(--r-md); background: transparent; text-align: left; font-size: var(--fs-md); color: var(--ink); cursor: pointer; }
    .snav button.on { background: var(--brand-50); font-weight: 500; }
    .snav button:not(.btn):disabled { cursor: not-allowed; opacity: 0.55; }
    .snav .snext { margin-top: var(--s-2); justify-content: center; }
    .snav .sl .fine { font-weight: 400; }
    .snav .snote { margin-top: var(--s-2); font-size: var(--fs-xs); }
    .sform { flex: 1 1 32rem; min-width: 0; }
    /* 25 Dec 2026: once the form no longer fits beside the steps, they stand in one row above it (two rows on a phone), not in a narrow column with half the box blank. */
    @media (max-width: 860px) { .snav { flex: 1 1 100%; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); } .snav .snext, .snav .snote { grid-column: 1 / -1; margin-top: 0; } .snav .snext { justify-self: start; } }
    .stbl th[scope='row'] { font-weight: 400; } .stbl th[scope='row'] .s { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .stbl td.miss { color: var(--gold-800); font-weight: 500; }
    .stbl input[type='checkbox'] { width: 1.25rem; height: 1.25rem; accent-color: var(--brand); margin: 0; }
    /* 25 Dec 2026: on a phone each room is a short card with its column names, so no column is out of sight to the right.
       Its own small width too: the shared 680 px of vulnerability.css made each card wider than the box. */
    .stbl { min-width: 0; }
    @media (max-width: 600px) { .stbl thead { display: none; } .stbl tbody tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-1) var(--s-5); padding: var(--s-2) 0; border-bottom: 1px solid var(--line); }
      .stbl tbody th { grid-column: 1 / -1; padding: 0; border-bottom: 0; font-size: var(--fs-md); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; } .stbl tbody td { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); padding: 0; border-bottom: 0; white-space: normal; }
      .stbl tbody td[data-label]::before { content: attr(data-label); font-size: var(--fs-xs); color: var(--muted); } .stbl tbody td[colspan] { grid-column: 1 / -1; } }
    .srow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .check { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-md); }
    .check input { width: 1.25rem; height: 1.25rem; accent-color: var(--brand); margin: 0; flex: none; }
    @media (max-width: 600px) { .rn4, .snav { grid-template-columns: repeat(2, minmax(0, 1fr)); } }`,
  ],
})
export class LiveCentreProfiles {
  readonly w = plainKey;
  readonly when = dateTime;
  /** Section 3 (Kim, 19 Dec 2026), the preview's folds as the app's Center detail opens them: Reported by staff open, Services and Sharing folded. */
  readonly cdReported = signal(true);
  readonly cdServices = signal(false);
  readonly cdSharing = signal(false);
  readonly mapPoint = mapPoint;
  /** The app's status chip tone (evac_parts.dart reportedStatusTone): Open green, Closed and Full red, the rest grey. */
  chipTone(status: string) {
    return status === 'Open' ? 'good' : status === 'Closed' || status === 'Full' ? 'bad' : '';
  }
  /** "5 reported": the services staff marked available or unavailable, as the app counts them. */
  reportedCount(s: ReportedServices) {
    return Object.values(s).filter((v) => v !== 'unknown').length;
  }
  /** "1,250", the app's groupDigits. */
  digits(n: number) {
    return n.toLocaleString('en-US');
  }
  /** "16 Mar", the app's shortDate on the folded Sharing row. */
  dayMonth(v: string) {
    return fmtDate(v).split(' ').slice(0, 2).join(' ');
  }
  /** The app's 96-point map square at zoom 14 (public_centre_map.dart), drawn at the preview's scale. */
  thumbTiles(p: PublicCentre) {
    return viewportTiles({ lat: p.latitude!, lng: p.longitude! }, 14, { w: 72, h: 72 });
  }
  /** A date for a datetime-local input, to the minute (Manila time). */
  local(iso: string) {
    return manilaInput(iso).slice(0, 16);
  }
  /** What is picked is read as Manila time and sent as an ISO instant. */
  fromLocal(v: string) {
    return v ? (fromManilaInput(v) ?? '') : '';
  }
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly toasts = inject(Toasts);
  private readonly clock = inject(Clock);
  private api = inject(CentreProfilesApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroy = inject(DestroyRef);
  readonly view = this.route.snapshot.data['view'] as 'registry' | 'profile' | 'map' | 'unavailable';
  private routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))), { initialValue: this.route.snapshot.paramMap.get('id') });
  get id() {
    return this.routeId() ?? (this.view === 'profile' ? 'new' : null);
  }
  private readonly readinessApi = inject(CentreReadinessApi);
  private readonly configApi = inject(CentreConfigurationApi);
  /** Back to the list this page was opened from (the Centers board or Center profiles). */
  readonly backTo = this.router.url.startsWith('/sakuna/evacuation-centres') ? '/sakuna/evacuation-centres' : '/sakuna/centre-profiles';
  readonly part = signal<'summary' | 'history'>('summary');
  readonly dialog = signal<Dialog>('');
  readonly readiness = signal<RView | null>(null);
  readonly readinessError = signal('');
  private readonly disastersApi = inject(DisastersApi);
  private readonly pinned = inject(PinnedDisasters);
  /** FI-50 (24 Dec 2026): who leads this center for each open disaster, read from that disaster's center teams. */
  readonly openTeams = signal<OpenTeam[]>([]);
  /** 30 Dec 2026: the teams were never read, so the page says that instead of leaving the bar out without a word. */
  readonly teamsUnread = computed(() => !this.openTeams().length && !!this.teamsError());
  readonly setupView = signal<OView | null>(null);
  /** The setup was read (a center with no configuration yet has none of its parts). */
  readonly setupKnown = signal(false);
  readonly setupError = signal('');
  readonly rHistory = signal<RHistory[]>([]);
  readonly oHistory = signal<OHistory[]>([]);
  readonly historyBusy = signal(false);
  /** Why some of the history could not be read; "No changes on record" then stays away. */
  readonly historyError = signal('');
  private historyAt = '';
  /** P3-7 (26 Dec 2026): when each part of the center's page was read ('' while it never was). */
  private readonly readTimes = signal(NEVER_READ);
  /** From when the page is: its oldest part. */
  readonly asOf = computed(() => oldest(Object.values(this.readTimes())));
  /** Refresh is on its way: what was read before stays until its answers are in. */
  readonly refreshing = signal(false);
  /** Counts the refreshes, so the card with the manager and the approver reads them again too. */
  readonly refreshes = signal(0);
  private readonly profileError = signal('');
  private readonly teamsError = signal('');
  readonly teamCardError = signal('');
  /** What could not be read again while the page still shows it, and from when that is: one line with one "Try again". */
  readonly staleNote = computed(() => {
    const at = this.readTimes(),
      parts = [
        { name: '', why: this.profileError(), at: at.profile },
        { name: 'the manager and approver', why: this.teamCardError(), at: at.team },
        { name: 'the people inside', why: this.readiness() ? this.readinessError() : '', at: at.inside },
        { name: 'the setup', why: this.setupKnown() ? this.setupError() : '', at: at.setup },
        { name: 'the teams', why: this.openTeams().length ? this.teamsError() : '', at: at.teams },
      ].filter((p) => p.why);
    if (!parts.length) return '';
    // Without its profile it is the center as a whole; else the parts are named.
    const names = this.profileError() ? ['this center'] : parts.map((p) => p.name),
      what = [names.slice(0, -1).join(', '), names.at(-1)!].filter(Boolean).join(' and ');
    return what[0].toUpperCase() + what.slice(1) + ' could not be read again. ' + parts[0].why + shownFrom(oldest(parts.map((p) => p.at)));
  });
  private readonly streetKey = computed(() => 'centres-map.street.' + this.access.current().id);
  readonly street = signal(true);
  readonly context = signal<CentreContext | null>(null);
  readonly barangays = signal<{ id: string; name: string }[]>([]);
  readonly rows = signal<ManagedCentre[]>([]);
  /** Saved centers for the location picker on the add and edit form. */
  readonly nearby = signal<ManagedCentre[]>([]);
  readonly next = signal<string | null>(null);
  readonly record = signal<ManagedCentre | null>(null);
  readonly draft = signal<CentreProfile>(blankCentreProfile());
  readonly latest = signal<ManagedCentre | null>(null);
  readonly receipt = signal<CentreReceipt | null>(null);
  readonly readRequired = signal(false);
  readonly conflict = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly shareEvidence = signal('');
  readonly checked = signal('');
  readonly expires = signal('');
  readonly attested = signal(false);
  readonly history = signal<CentreHistory[]>([]);
  readonly historyNext = signal<string | null>(null);
  readonly publicRecord = signal<PublicCentre | null>(null);
  readonly publicNotice = signal('Refresh to see the current public profile.');
  readonly statuses = ['Standby', 'Open', 'Full', 'Closed'] as const;
  /** Profiles B (owner, 8 Dec 2026): the centers as a table, 10 a page. */
  readonly tablePage = signal(0);
  readonly page = computed(() => pageOf(this.rows(), this.tablePage()));
  readonly tone = toneOf;
  /** Map: the barangay filter shared with the Centers board (owner, 15 Dec 2026). */
  private readonly brgyState = inject(BarangayFilterState);
  readonly brgyOptions = computed<BarangayOption[]>(() => {
    const scope = this.access.scopeFilter();
    return this.barangays()
      .filter((b) => scope === 'ALL' || b.name === scope)
      .map((b) => ({ id: b.id, name: b.name, count: this.rows().filter((r) => r.state.profile.barangay_id === b.id).length }));
  });
  readonly mapRows = computed(() => this.rows().filter((r) => this.brgyState.has(r.state.profile.barangay_id)));
  brgy(id: string) {
    const name = this.barangays().find((b) => b.id === id)?.name;
    return name ? barangayShort(name) : 'Barangay not recorded';
  }
  readonly serviceFields = reportedServiceFields;
  readonly services = normalizedReportedServices;
  /** Add a center B (owner, 10 Dec 2026): each facility is one row of three choices. */
  readonly serviceOptions: { value: ReportedServiceStatus; label: string }[] = [
    { value: 'available', label: 'Available' },
    { value: 'unavailable', label: 'Unavailable' },
    { value: 'unknown', label: 'Not confirmed' },
  ];
  serviceLabel(status: ReportedServiceStatus) {
    return status === 'available' ? 'Reported available' : status === 'unavailable' ? 'Reported unavailable' : 'Not confirmed';
  }
  setService(key: ReportedServiceKey, status: ReportedServiceStatus) {
    if (!['unknown', 'available', 'unavailable'].includes(status)) return;
    this.draft.update((p) => ({ ...p, reported_services: { ...normalizedReportedServices(p.reported_services), [key]: status } }));
    this.attested.set(false);
  }
  publicServices(p: PublicCentre) {
    const checked = Date.parse(p.services_checked_at ?? '');
    return Number.isFinite(checked) && checked <= Date.parse(p.server_time)
      ? normalizedReportedServices(p.reported_services)
      : normalizedReportedServices(undefined);
  }
  readonly savedLocation = computed(() => {
    const c = this.record();
    return c ? { ...c.state.profile, id: c.id, version: c.version } : null;
  });
  /** N28: the profile box, the sharing details and a review's reason, asked about before they are lost. */
  readonly typed = typedWork({
    read: () => ({
      profile: this.draft(),
      evidence: this.shareEvidence(),
      checked: this.checked(),
      expires: this.expires(),
      reason: this.reviewReason(),
      // Setup, open in its box, asks for itself on Close; Back and a reload are asked about here.
      setup: !!this.setupForm()?.unsaved(),
    }),
    write: (v) => {
      this.draft.set(v.profile);
      this.shareEvidence.set(v.evidence);
      this.checked.set(v.checked);
      this.expires.set(v.expires);
      this.reviewReason.set(v.reason);
    },
    key: () => 'centre-profile:' + this.id,
    ask: 'What you typed about this center isn’t saved. Leave this page and discard it?',
  });
  private generation = 0;
  private controller?: AbortController;
  private pending: { fingerprint: string; uuid: string } | null = null;
  private leaseTimer?: ReturnType<typeof setTimeout>;
  constructor() {
    // A3 (25 Dec 2026): a clash is said by its card, high above the button that was pressed, so it is brought into view too.
    revealRefusals(() => (this.nameTaken() ? '' : this.error() || (this.conflict() ? 'clash' : '')));
    effect(() => {
      const key = this.streetKey();
      untracked(() => this.street.set(loadPref<boolean>(key, true) !== false));
    });
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      this.id;
      untracked(() => {
        this.reset();
        void this.initial();
      });
    });
    const hide = () => {
      this.clearPublic();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('offline', hide);
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller?.abort();
      this.clearPublic();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('offline', hide);
    });
  }
  private clearPublic() {
    clearTimeout(this.leaseTimer);
    this.cdReported.set(true);
    this.cdServices.set(false);
    this.cdSharing.set(false);
    this.publicRecord.set(null);
    this.publicNotice.set('Refresh to see the current public profile.');
  }
  readonly recheckDestination = async () => {
    const prior = this.publicRecord(),
      g = this.generation;
    if (!prior || this.busy() || document.hidden) return false;
    const start = performance.now();
    try {
      const fresh = await this.api.publicDetail(prior.id, this.controller?.signal);
      if (g !== this.generation || this.publicRecord() !== prior || document.hidden) return false;
      const remaining = centreLeaseRemaining(fresh, start, performance.now());
      const same =
        fresh.id === prior.id &&
        fresh.version === prior.version &&
        fresh.content_revision === prior.content_revision &&
        fresh.latitude === prior.latitude &&
        fresh.longitude === prior.longitude &&
        fresh.reported_status === prior.reported_status &&
        fresh.name === prior.name &&
        fresh.address === prior.address;
      this.clearPublic();
      if (!remaining) return false;
      this.publicRecord.set(same ? prior : fresh);
      this.leaseTimer = setTimeout(() => this.clearPublic(), remaining);
      this.publicNotice.set(
        same
          ? 'Current shared destination rechecked. Route safety and admission remain unconfirmed.'
          : 'Public profile changed. Review it and give consent again.',
      );
      return same && fresh.reported_status !== 'Closed';
    } catch {
      if (g === this.generation) this.clearPublic();
      return false;
    }
  };
  /** The center the sharing details were typed for: they stay while the page shows it (test matrix D2.9). */
  private shareFor = '';
  private clearActions() {
    this.shareFor = '';
    this.shareTried.set(false);
    this.shareRefused.set(null);
    this.shareEvidence.set('');
    // "Source checked at" starts at now, to the minute.
    this.checked.set(this.fromLocal(this.local(new Date(this.serverClock.now()).toISOString())));
    this.expires.set('');
    this.attested.set(false);
  }
  private clearProtected() {
    this.typed.keep();
    this.context.set(null);
    this.rows.set([]);
    this.next.set(null);
    this.record.set(null);
    this.latest.set(null);
    this.draft.set(blankCentreProfile());
    this.history.set([]);
    this.historyNext.set(null);
    this.readiness.set(null);
    this.readinessError.set('');
    this.setupView.set(null);
    this.setupKnown.set(false);
    this.setupError.set('');
    this.openTeams.set([]);
    this.teamsError.set('');
    this.teamCardError.set('');
    this.profileError.set('');
    this.readTimes.set(NEVER_READ);
    this.rHistory.set([]);
    this.oHistory.set([]);
    this.historyError.set('');
    this.historyAt = '';
    this.dialog.set('');
    this.clearActions();
    this.clearPublic();
  }
  /** N14: the address leads to no center: `app-not-here` in place of the page, with the way back to the list. */
  /** Why there is no center to show: it isn't there, or it is in a barangay outside this person's access (29 Dec 2026). */
  readonly missing = signal<'' | 'gone' | 'outside'>('');
  /** Add a center: "More details" is open. Closed at first (28 Dec 2026): on a typhoon night six boxes are enough. */
  readonly more = signal(false);
  /** Something was typed or chosen under "More details". */
  private moreTyped() {
    const d = this.draft(),
      blank = blankCentreProfile();
    return !!d.contact.trim() || d.reported_status !== blank.reported_status || d.latitude !== null || !!d.reported_services;
  }
  /** What a new center still needs before it takes anyone in, said beside the form. It is saved as Standby unless they chose another. */
  readonly afterSaving = computed<(readonly [string, string])[]>(() => [
    ['Set up the rooms', 'How many people each room takes.'],
    ['Choose the manager and approver', 'Two staff accounts: one sends for approval, the other approves.'],
    ['Send it for approval', 'Check-in opens once it is approved.'],
    ...(this.draft().reported_status === 'Standby'
      ? ([['Set it to Open when its doors open', 'Until then it is on Standby, and check-in lists it after the open centers.']] as const)
      : []),
    ['Share it with residents', 'Only then the app shows it.'],
  ]);
  private reset() {
    this.generation++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.missing.set('');
    this.more.set(false);
    this.clearProtected();
    this.barangays.set([]);
    this.receipt.set(null);
    this.pending = null;
    this.conflict.set(false);
    this.readRequired.set(false);
    this.busy.set(false);
    this.refreshing.set(false);
    this.historyBusy.set(false);
    this.error.set('');
    this.notice.set('');
  }
  private async run(task: (g: number) => Promise<void>) {
    if (this.busy()) return;
    const g = this.generation;
    this.busy.set(true);
    this.error.set('');
    this.nameTaken.set(false);
    try {
      await task(g);
    } catch (e) {
      if (g === this.generation) {
        this.error.set(describeError(e, PROFILE_LABELS));
        // X1 (25 Dec 2026): only a newer saved version is a clash. A name another center has is about one box: it turns
        // red and everything typed stays open to correct and save.
        if (isStaleWrite(e)) {
          this.conflict.set(true);
          // The card says it; "Reload it and try again" above it would tell people to throw their typing away.
          this.error.set('');
        }
        if (e instanceof ApiError && e.code === 'CENTRE_DUPLICATE') this.refuseName();
        // The box the message names can be one under "More details": it is opened, not looked for.
        if (this.id === 'new' && e instanceof ApiError && e.code === 'VALIDATION_FAILED') this.more.set(true);
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.clearProtected();
      }
    } finally {
      if (g === this.generation) this.busy.set(false);
    }
  }
  /** X1: the name typed belongs to another center; the box is red, with the reason under it, until it is changed. */
  readonly nameTaken = signal(false);
  /** 26 Dec 2026: the center that has the name already, one press away; null while it isn't found in this person's list. */
  readonly twin = signal<{ id: string; name: string } | null>(null);
  private async findTwin(name: string) {
    const g = this.generation,
      same = (x: string) => x.trim().toLowerCase() === name.trim().toLowerCase();
    try {
      for (let cursor: string | undefined, i = 0; i < 10; i++) {
        const p = await this.api.list(cursor, this.controller?.signal);
        if (g !== this.generation || !this.nameTaken()) return;
        const c = p.items.find((x) => x.id !== this.id && same(x.state.profile.name));
        if (c) return this.twin.set({ id: c.id, name: c.state.profile.name });
        if (!p.next_cursor) return;
        cursor = p.next_cursor;
      }
    } catch {
      // The message says what to do without the link too.
    }
  }
  private refuseName() {
    this.nameTaken.set(true);
    this.twin.set(null);
    void this.findTwin(this.draft().name);
    afterNextRender(
      () => {
        const box = this.host.nativeElement.querySelector<HTMLElement>('.cform input[name="name"]');
        box?.scrollIntoView?.({ block: 'center' });
        box?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
  private async initial() {
    if (this.view === 'unavailable') return;
    await this.run(async (g) => {
      const [context, refs] = await Promise.all([this.api.context(this.controller?.signal), this.api.barangays(this.controller?.signal)]);
      if (g !== this.generation) return;
      this.context.set(context);
      this.barangays.set(refs.items);
      if (this.view === 'registry' || this.view === 'map') {
        const p = await this.api.list(undefined, this.controller?.signal);
        if (g === this.generation) {
          this.rows.set(p.items);
          this.next.set(p.next_cursor);
        }
      } else if (this.id) {
        // The location picker shows the other saved centers and starts its map over them.
        // Optional: without it the picker simply has no grey dots, so a failed list never blocks the form.
        const signal = this.controller?.signal;
        Promise.resolve()
          .then(() => this.api.list(undefined, signal))
          .then(
            (p) => g === this.generation && this.nearby.set(p?.items ?? []),
            () => undefined,
          );
      }
      if (this.id && this.id !== 'new' && this.view !== 'registry' && this.view !== 'map') {
        let c: Awaited<ReturnType<CentreProfilesApi['get']>>;
        try {
          c = await this.api.get(this.id, this.controller?.signal);
        } catch (e) {
          const why = noCentre(e);
          if (!why) throw e;
          if (g === this.generation) this.missing.set(why);
          return;
        }
        if (g === this.generation) {
          this.apply(c);
          void this.loadOperations(g, c.id);
        }
      }
      if (this.view === 'profile') this.bringBack();
    });
  }
  /** What was typed before the session ended or an access was refused, back in the box it was typed in. */
  private bringBack() {
    if (!this.canEdit() && !this.canShare()) return;
    if (!this.typed.bringBack()) return;
    if (this.id === 'new') this.more.set(this.moreTyped());
    if (this.dirty()) this.dialog.set('profile');
    else if (this.record() && this.shareEvidence()) this.dialog.set('share');
    const said = 'What you typed before is back. Check it, then save it.';
    // Said in the profile box when it opens over the page, as `keepMine` does.
    if (this.dialog() === 'profile') this.kept.set(said);
    this.notice.set(said);
  }
  private opsRead = 0;
  private readNow(part: keyof typeof NEVER_READ, at = new Date().toISOString()) {
    this.readTimes.update((t) => ({ ...t, [part]: at }));
  }
  /** The card with the manager and the approver was read, or could not be read again and still shows the two. */
  teamRead(why: string) {
    this.teamCardError.set(why);
    if (!why) this.readNow('team');
  }
  /**
   * P3-7 (26 Dec 2026): reads the center again: its profile, the people inside, the setup, the teams and, when it is
   * open, the history. What was read before stays meanwhile, and when a read fails; the reason then says from when it is.
   * An answer is not put under a box that was opened meanwhile, so nobody saves over what they were not shown.
   */
  async refreshCentre() {
    const id = this.record()?.id,
      g = this.generation;
    if (!id || this.busy() || this.refreshing()) return;
    this.refreshing.set(true);
    this.error.set('');
    this.refreshes.update((n) => n + 1);
    await Promise.all([this.readProfileAgain(g, id), this.loadOperations(g, id, true), this.loadTeams(g, id)]);
    if (g === this.generation && this.part() === 'history' && !this.staleNote()) await this.openHistory(true);
    if (g === this.generation) this.refreshing.set(false);
  }
  private async readProfileAgain(g: number, id: string) {
    try {
      const c = await this.api.get(id, this.controller?.signal);
      if (g !== this.generation || this.dialog() || this.dirty() || this.busy()) return;
      // Something was saved while it was on its way: the page already shows the newer center.
      if (c.version < (this.record()?.version ?? 0)) return;
      const history = this.history(),
        next = this.historyNext();
      this.apply(c);
      this.history.set(history);
      this.historyNext.set(next);
    } catch (e) {
      if (g !== this.generation) return;
      const why = noCentre(e);
      if (why) {
        if (why === 'outside') this.clearProtected();
        this.missing.set(why);
      } else if (e instanceof ApiError && [401, 403].includes(e.status)) {
        this.clearProtected();
        this.error.set(describeError(e));
      } else this.profileError.set(describeError(e));
    }
  }
  /**
   * The readiness record and the setup, for the Readiness and Setup cards. Each is optional: a card says why it is empty.
   * One that can't be read again stays as it was read before; `again`: on Refresh, and never under an open box.
   */
  private async loadOperations(g: number, id: string, again = false) {
    const signal = this.controller?.signal,
      turn = ++this.opsRead,
      // A refresh gives way to an open box, and to the read that follows a save.
      stop = () => g !== this.generation || (again && (!!this.dialog() || turn !== this.opsRead));
    // On a refresh the setup is known already, so it is read again also when the people inside can't be.
    let configId: string | null = again ? (this.readiness()?.centre.configuration_id ?? null) : null;
    if (!again) void this.loadTeams(g, id);
    if (this.canOpenReadiness()) {
      try {
        const r = await this.readinessApi.get(id, signal);
        if (stop()) return;
        this.readiness.set(r);
        this.readinessError.set('');
        this.readNow('inside');
        configId = r.centre.configuration_id;
        // FI-50: "People inside" on the Centers board opens this page at the list of families inside.
        if (!again && this.route.snapshot.fragment === 'inside')
          afterNextRender(() => document.getElementById('inside')?.scrollIntoView?.({ block: 'start' }), { injector: this.injector });
      } catch (e) {
        if (stop()) return;
        // No longer this person's to see: the names and numbers inside go; after any other failure they stay.
        if (notTheirs(e)) {
          this.readiness.set(null);
          this.readNow('inside', '');
          this.readNow('team', '');
          this.teamCardError.set('');
        }
        this.readinessError.set(
          // EC-8 (25 Dec 2026): a refusal is about a family inside this person can't see, not about the center's record.
          e instanceof ApiError && e.status === 403
            ? readinessReasonLabel('READINESS_MEMBER_SCOPE')
            : e instanceof ApiError && e.status === 404
              ? 'This center has no readiness record you can see.'
              : describeError(e),
        );
      }
    }
    if (!this.canOpenSetup()) return;
    try {
      if (!configId) {
        let cursor: string | undefined;
        for (let page = 0; page < 5 && !configId; page++) {
          const p = await this.configApi.centres(cursor, signal);
          configId = p.items.find((c) => c.id === id)?.configuration_id ?? null;
          if (!p.next_cursor) break;
          cursor = p.next_cursor;
        }
      }
      const v = configId ? await this.configApi.get(configId, signal) : null;
      if (stop()) return;
      this.setupView.set(v);
      this.setupError.set('');
      this.setupKnown.set(true);
      this.readNow('setup');
    } catch (e) {
      if (stop()) return;
      if (notTheirs(e)) {
        this.setupView.set(null);
        this.setupKnown.set(false);
        this.readNow('setup', '');
      }
      this.setupError.set(describeError(e));
    }
  }
  /** The disaster's Center teams page opens for disaster staff and for those who open evacuation centers (its route). */
  canOpenTeams() {
    const p = this.access.current();
    return [...DISASTER_SUBS, 'centre-profiles', 'evacuation-centres'].some((s) => canOpenSub(p, 'sakuna', s));
  }
  /**
   * FI-50: this center's team for each open disaster (active first, at most the few the sidebar pins). Only for people
   * who can list disasters and open Center teams; a disaster whose teams can't be read is left out, and one read before
   * keeps its line.
   */
  async loadTeams(g: number, id: string) {
    if (!canReadDisasters(this.access.current()) || !this.canOpenTeams()) {
      this.openTeams.set([]);
      return;
    }
    const before = this.openTeams();
    let failed = '';
    try {
      // It fails when the disasters were never read, so the page doesn't look as if there were none.
      await this.pinned.open();
      const open = this.pinned.ordered().slice(0, PINNED_LIMIT);
      const rows = await Promise.all(
        open.map(async (d): Promise<OpenTeam | null> => {
          try {
            const t = await this.disastersApi.teams(d.id, this.controller?.signal);
            const row = t.centres.find((c) => c.centre.id === id);
            if (!row) return null;
            const members = row.team?.members ?? [];
            return {
              disaster: { id: d.id, name: d.name },
              leader: members.find((m) => m.role === 'leader')?.name ?? '',
              size: members.length,
              assign: t.can_assign,
            };
          } catch (e) {
            if (notTheirs(e)) return null;
            failed = describeError(e);
            return before.find((t) => t.disaster.id === d.id) ?? null;
          }
        }),
      );
      if (g !== this.generation) return;
      this.openTeams.set(rows.filter((r): r is OpenTeam => !!r));
      this.teamsError.set(failed);
      if (!failed) this.readNow('teams');
    } catch (e) {
      // The rest of the page stands; a line in the bar's place says that the teams could not be read.
      if (g === this.generation) this.teamsError.set(notTheirs(e) ? '' : describeError(e));
    }
  }
  readTeamsAgain() {
    const id = this.record()?.id;
    if (id) void this.loadTeams(this.generation, id);
  }
  /** "Leader: MDRRMO Staff 2 · 3 more on the team", or that no team is named yet. */
  teamLine(t: OpenTeam) {
    if (!t.size) return 'No team named yet.';
    const more = t.size - (t.leader ? 1 : 0);
    return (
      (t.leader ? 'Leader: ' + t.leader : 'No leader named yet') +
      (more > 0 ? ' · ' + more + (t.leader ? ' more' : '') + (more === 1 ? ' person' : ' people') + ' on the team' : '')
    );
  }
  can(action: string) {
    return !!this.context()?.actions.includes(action);
  }
  private actorKey() {
    return JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs()]);
  }
  private actual() {
    return !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs();
  }
  canEdit() {
    return this.actual() && this.can('Edit centre profiles') && this.can('View centre private');
  }
  /** QA (1 Dec 2026): the upload page's rule, so its link shows only to people who can use it. */
  canUpload() {
    return this.actual() && ['View', 'Import centre profiles', 'Edit centre profiles', 'View centre private'].every((a) => this.can(a));
  }
  canShare() {
    return this.actual() && this.can('Share centre profiles') && this.can('View centre private');
  }
  /** Shown in the sharing step to someone who can't share (MDRRMO staff): who can. */
  readonly sharerText = centreSharerText;
  /** "Shared with residents until 12 Dec 2026, 5:00 PM", or not shared. */
  sharingLine(c: ManagedCentre) {
    const until = c.state.sharing?.expires_at;
    return c.sharing_current ? 'Shared with residents' + (until ? ' until ' + dateTime(until) : '') : 'Not shared with residents';
  }
  /** Test matrix D2.11, D4.2: a profile or setup change ends an approval in force; said before the save. */
  readonly approvalEnds = computed(() => approvalEndsNote(this.readiness()));
  /** What was changed in the form ends that approval; a corrected name, manager, phone number or map pin doesn't (26 Dec 2026). */
  readonly profileEndsApproval = computed(() => {
    const c = this.record();
    return c && changesApproved(c.state.profile, this.draft()) ? this.approvalEnds() : '';
  });
  /** What saving the profile ends, said beside Save: the readiness approval, and sharing with residents. */
  saveEndsNote() {
    return [this.profileEndsApproval(), this.record()?.sharing_current ? this.shareEndsNote() : ''].filter(Boolean).join(' ');
  }
  /** Before saving a shared center: saving ends sharing, and who shares it again. */
  shareEndsNote() {
    return (
      'This center is shared with residents now. Saving any change ends sharing. ' +
      (this.canShare() ? 'Share it again after saving.' : centreSharerText(true))
    );
  }
  private apply(c: ManagedCentre) {
    this.record.set(c);
    this.profileError.set('');
    this.readNow('profile');
    this.draft.set(structuredClone(c.state.profile));
    this.latest.set(null);
    this.conflict.set(false);
    this.kept.set('');
    this.nameTaken.set(false);
    this.readRequired.set(false);
    this.history.set([]);
    this.historyNext.set(null);
    this.pending = null;
    // Test matrix D2.9: what was typed in Share with residents is offered again in the same visit; only the tick is asked
    // again. Another center starts afresh.
    if (c.id !== this.shareFor) this.clearActions();
    else this.attested.set(false);
    this.shareFor = c.id;
    this.clearPublic();
    this.typed.settled();
  }
  setText(key: 'name' | 'address' | 'manager' | 'contact' | 'location_source' | 'source_evidence' | 'barangay_id', value: string) {
    if (key === 'name' && this.nameTaken()) {
      this.nameTaken.set(false);
      this.error.set('');
    }
    this.draft.update((p) => ({ ...p, [key]: value }));
    this.attested.set(false);
  }
  setNumber(key: 'reported_capacity' | 'latitude' | 'longitude', value: string | number | null) {
    const raw = value === null ? '' : String(value);
    this.draft.update((p) => ({ ...p, [key]: raw.trim() === '' ? null : Number(raw) }));
    this.attested.set(false);
  }
  /** The location picker sets both coordinates and their source together. */
  setLocation(l: PickedLocation) {
    this.draft.update((p) => ({ ...p, ...l }));
    this.attested.set(false);
  }
  /** Saved centers with coordinates, other than this one: grey dots on the picker and where its map starts. */
  readonly aroundPoints = computed(() =>
    this.nearby()
      .filter((r) => r.id !== this.id && r.state.profile.latitude !== null && r.state.profile.longitude !== null)
      .map((r) => ({ lat: r.state.profile.latitude!, lng: r.state.profile.longitude! })),
  );
  setStatus(value: CentreProfile['reported_status']) {
    this.draft.update((p) => ({ ...p, reported_status: value }));
    this.attested.set(false);
  }
  dirty() {
    return !!this.record() && JSON.stringify(this.record()!.state.profile) !== JSON.stringify(this.draft());
  }
  private key(action: string, body: unknown) {
    const fingerprint = JSON.stringify([action, this.record()?.id, this.record()?.version, body]);
    if (this.pending?.fingerprint !== fingerprint) this.pending = { fingerprint, uuid: crypto.randomUUID() };
    return { client_uuid: this.pending.uuid, expected_version: this.record()?.version ?? 1 };
  }
  private write(
    action: string,
    body: unknown,
    command: (key: { client_uuid: string; expected_version: number }, guard: () => boolean) => Promise<CentreReceipt>,
  ) {
    if (this.conflict() || this.readRequired()) return;
    const key = this.key(action, body),
      actor = this.actorKey(),
      wasShared = !!this.record()?.sharing_current,
      // The approval this save ends: the Readiness card is read again after it, so it no longer shows as approved.
      endsApproval = action === 'save' && !!this.approvalEnds(),
      reviewed = JSON.stringify([this.record(), this.draft(), this.shareEvidence(), this.checked(), this.expires(), this.attested()]);
    this.clearPublic();
    void this.run(async (g) => {
      const guard = () =>
        g === this.generation &&
        actor === this.actorKey() &&
        this.actual() &&
        (action === 'save' ? this.canEdit() : this.canShare()) &&
        !this.conflict() &&
        !this.readRequired() &&
        this.pending?.uuid === key.client_uuid &&
        reviewed === JSON.stringify([this.record(), this.draft(), this.shareEvidence(), this.checked(), this.expires(), this.attested()]);
      const receipt = await command(key, guard);
      if (g !== this.generation || actor !== this.actorKey()) return;
      this.receipt.set(receipt);
      this.readRequired.set(true);
      this.notice.set('Saved. Reading the center again…');
      const kind = action === 'share' || action === 'withdraw' ? action : 'save';
      try {
        const c = await this.api.get(receipt.entity_id, this.controller?.signal);
        if (g !== this.generation) return;
        this.apply(c);
        this.dialog.set('');
        const opensSetup = endsApproval && this.setupAfterSave;
        if (endsApproval && !opensSetup) void this.loadOperations(g, c.id);
        const said = centreCommandCopy(kind, receipt, c, wasShared, this.canShare());
        this.toasts.success(said.toast);
        this.notice.set(said.notice);
        if (this.id !== c.id) await this.router.navigate(['/sakuna/centre-profiles/profile', c.id], { replaceUrl: true });
        else if (opensSetup) {
          this.setupAfterSave = false;
          // Read first: Setup opened on the older record had no "Link to the new profile" in it.
          await this.loadOperations(g, c.id);
          if (g === this.generation && !this.dialog()) this.openSetup('rooms');
        }
      } catch (e) {
        if (g === this.generation) {
          this.toasts.success(centreCommandCopy(kind, receipt, null, wasShared, this.canShare()).toast);
          this.record.set(null);
          this.typed.settled();
          this.notice.set('Saved, but the center couldn’t be read again. Press Read the saved center before you change anything else.');
        }
        throw e;
      }
    });
  }
  /** A box opens with nothing said in it yet: an old refusal is not about it. */
  openBox(box: Dialog) {
    this.error.set('');
    this.dialog.set(box);
  }
  /** The status asked for while people are inside: Closed is confirmed first (Kim, 16 Dec 2026). */
  readonly insideNow = computed(() => this.readyCounts());
  readonly plural = plural;
  /** One click on the center's status. Opening or closing it asks first (live run H1.9): residents act on either at once. */
  pickStatus(status: CentreProfile['reported_status']) {
    const c = this.record();
    if (!c || !this.canEdit() || this.busy() || c.state.profile.reported_status === status) return;
    if (status === 'Open' || status === 'Closed') return this.openBox(status === 'Open' ? 'open' : 'close');
    this.changeStatus(status);
  }
  /**
   * Kim, 16 Dec 2026: saves the status alone. Editing it through the profile ended sharing, and with the approval bound to
   * the profile it stopped check-ins. Sharing, the approval and the counts now stay. The toast offers Undo.
   */
  changeStatus(status: CentreProfile['reported_status'], undo = false) {
    const c = this.record();
    if (!c || !this.canEdit() || this.conflict() || this.readRequired()) return;
    // Test matrix D2.4: a newer status takes the older toast away, so its Undo can't put back a status from before.
    if (this.statusToast) this.toasts.dismiss(this.statusToast);
    this.statusToast = 0;
    const before = c.state.profile.reported_status,
      actor = this.actorKey();
    void this.run(async (g) => {
      const uuid = crypto.randomUUID(),
        guard = () => g === this.generation && actor === this.actorKey() && this.canEdit();
      let at = c;
      try {
        await this.api.setStatus(c.id, status, { client_uuid: uuid, expected_version: at.version }, guard);
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'VERSION_CONFLICT') throw e;
        // Someone saved something else on this center. Their change stands; the status is set on top of it, unless it was
        // the status they changed: then this page shows theirs and changes nothing.
        at = await this.api.get(c.id, this.controller?.signal);
        if (g !== this.generation) return;
        if (at.state.profile.reported_status !== before) {
          this.apply(at);
          this.dialog.set('');
          this.toasts.info('Someone else just marked it ' + at.state.profile.reported_status + '. Nothing was changed.');
          return;
        }
        await this.api.setStatus(c.id, status, { client_uuid: crypto.randomUUID(), expected_version: at.version }, guard);
      }
      if (g !== this.generation) return;
      const fresh = await this.api.get(c.id, this.controller?.signal);
      if (g !== this.generation) return;
      this.apply(fresh);
      this.dialog.set('');
      let mine = 0;
      mine = this.statusToast = this.toasts.success(
        'Marked ' + status + '. ' + (fresh.sharing_current ? 'Still shared with residents.' : 'Not shared with residents.'),
        undo
          ? undefined
          : { label: 'Undo', run: () => this.statusToast === mine && this.record()?.id === c.id && this.changeStatus(before, true) },
      );
    });
  }
  /** The last status toast, the only one whose Undo still applies. */
  private statusToast = 0;
  /** Check in a family opens for someone who may find a family and record an arrival, from their own account. */
  canCheckIn() {
    const p = this.access.current();
    return (
      this.actual() &&
      canOpenSub(p, 'sakuna', 'evacuee-monitoring') &&
      ['View', 'View evacuee needs', 'Register evacuees', 'Manage evacuation'].every((a) => can(p, 'sakuna', 'Evacuee monitoring', a))
    );
  }
  /** EC-2 (25 Dec 2026): Evacuees lists the families inside by name when this page can't. */
  canOpenEvacuees() {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'evacuee-monitoring') && can(p, 'sakuna', 'Evacuee monitoring', 'View');
  }
  canCheckOut() {
    const p = this.access.current();
    return (
      this.actual() &&
      canOpenSub(p, 'sakuna', 'evacuee-monitoring') &&
      ['View', 'Manage evacuation'].every((a) => can(p, 'sakuna', 'Evacuee monitoring', a))
    );
  }
  /** Save pressed with boxes empty: they turn red and one line names them as the form does (test matrix B2.1). */
  readonly saveTried = signal(false);
  private readonly saveMissing = computed(() => {
    const d = this.draft();
    const all: [string, string, boolean][] = [
      ['name', 'Center name', !d.name.trim()],
      ['address', 'Address or landmark', !d.address.trim()],
      ['barangay', 'Barangay', !d.barangay_id],
      ['manager', 'Manager', !d.manager.trim()],
      ['source', 'Where the information comes from', !d.source_evidence.trim()],
    ];
    return all.filter((m) => m[2]);
  });
  /**
   * Edge check J9 (25 Dec 2026): a capacity typed as 999999999 was saved. A larger number already on record stays as it
   * is until someone changes it, so an old profile can still be edited.
   */
  private readonly capacityBad = computed(() => {
    const n = this.draft().reported_capacity;
    if (n === null || n === (this.record()?.state.profile.reported_capacity ?? null)) return false;
    return !Number.isInteger(n) || n < 0 || n > CAPACITY_MAX;
  });
  readonly saveBad = computed<ReadonlySet<string>>(
    () =>
      new Set([
        ...(this.saveTried() ? [...this.saveMissing().map((m) => m[0]), ...(this.capacityBad() ? ['capacity'] : [])] : []),
        ...(this.nameTaken() ? ['name'] : []),
      ]),
  );
  /** FI-1 (24 Dec 2026): Save pressed on a change that ends the readiness approval: asked first, in a dialog. */
  readonly confirmEnds = signal(false);
  /**
   * FI-1, EC-5 (25 Dec 2026): after that save the center's Setup opens at "Link to the new profile". The readiness page
   * opened before could show and send nothing until that was pressed, and didn't say so.
   */
  private setupAfterSave = false;
  save(confirmed = false) {
    if (!this.canEdit()) return;
    const c = this.record(),
      profile = structuredClone(this.draft());
    if (!c && this.id !== 'new') return;
    const miss = this.saveMissing();
    if (miss.length) {
      this.saveTried.set(true);
      this.error.set('Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.');
      return;
    }
    if (this.capacityBad()) {
      this.saveTried.set(true);
      this.error.set('Number of places: enter a whole number, up to 100,000. Nothing was saved.');
      return;
    }
    this.saveTried.set(false);
    if (c && this.profileEndsApproval() && !confirmed) {
      this.confirmEnds.set(true);
      return;
    }
    this.confirmEnds.set(false);
    this.setupAfterSave = !!c && confirmed && this.canLinkSetup();
    this.write('save', profile, (key, guard) =>
      c ? this.api.edit(c.id, profile, key, guard) : this.api.create(profile, key.client_uuid, guard),
    );
  }
  /** Share pressed with boxes empty: they turn red and one line names them as the dialog does (test matrix D2.5, D2.6). */
  readonly shareTried = signal(false);
  private readonly shareMissing = computed(() => {
    const all: [string, string, boolean][] = [
      ['checked', 'Details checked on', !this.checked()],
      ['expires', 'Share until', !this.expires()],
      ['evidence', 'How you checked', !this.shareEvidence().trim()],
    ];
    return all.filter((m) => m[2]);
  });
  /**
   * Edge check J11 (25 Dec 2026): each date mistake is checked here first and named by its box, with the server's own
   * limits. An older server answered all three with one line, "The source for these details has expired".
   */
  private readonly shareWrong = computed(() => {
    const now = this.serverClock.now(this.clock.now()),
      checked = Date.parse(this.checked()),
      until = Date.parse(this.expires());
    const all: [string, string, boolean][] = [
      ['checked', 'Details checked on: it can’t be later than now.', checked > now],
      ['expires', 'Share until: choose a time after now.', until <= now],
      ['expires', `Share until: ${SHARE_MAX_DAYS} days from now at most. Check the year.`, until > now + SHARE_MAX_DAYS * 86_400_000],
    ];
    return all.filter((m) => m[2]);
  });
  /** The boxes the server refused, with the two dates it refused them for: they stay red until a date changes. */
  private readonly shareRefused = signal<{ boxes: string[]; dates: string } | null>(null);
  private readonly shareDates = computed(() => this.checked() + '|' + this.expires());
  readonly shareBad = computed<ReadonlySet<string>>(() => {
    const refused = this.shareRefused();
    return new Set([
      ...(this.shareTried() ? [...this.shareMissing(), ...this.shareWrong()].map((m) => m[0]) : []),
      ...(refused?.dates === this.shareDates() ? refused.boxes : []),
    ]);
  });
  /** What the two pickers allow: checked up to now, shared from now to the last day the server takes. */
  protected readonly shareLimits = computed(() => {
    const now = this.serverClock.now(this.clock.now()),
      last = new Date(now + SHARE_MAX_DAYS * 86_400_000).toISOString();
    return { now: this.local(new Date(now).toISOString()), last: this.local(last), lastWords: dateTime(last), days: SHARE_MAX_DAYS };
  });
  share() {
    const c = this.record();
    if (!c || !this.canShare() || this.dirty() || !this.attested()) return;
    this.clock.tick();
    const miss = this.shareMissing();
    if (miss.length) {
      this.shareTried.set(true);
      this.error.set('Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.');
      return;
    }
    const wrong = this.shareWrong();
    if (wrong.length) {
      this.shareTried.set(true);
      this.error.set(wrong.map((m) => m[1]).join(' ') + ' Nothing was saved.');
      return;
    }
    this.shareTried.set(false);
    // The API takes each time with its offset: sent as Manila time, as picked (test matrix D2.5).
    const a = {
      attested: true as const,
      evidence: this.shareEvidence(),
      checked_at: manilaOffset(this.local(this.checked())) ?? this.checked(),
      expires_at: manilaOffset(this.local(this.expires())) ?? this.expires(),
    };
    this.shareRefused.set(null);
    this.write('share', a, async (key, guard) => {
      try {
        return await this.api.share(c.id, key, a, guard);
      } catch (e) {
        const boxes = e instanceof ApiError ? SHARE_REFUSALS[e.code] : undefined;
        if (boxes) this.shareRefused.set({ boxes, dates: this.shareDates() });
        throw e;
      }
    });
  }
  withdraw() {
    const c = this.record();
    if (!c || !this.canShare() || this.dirty()) return;
    this.write('withdraw', {}, (key, guard) => this.api.withdraw(c.id, key, guard));
  }
  compare() {
    const id = this.record()?.id ?? this.receipt()?.entity_id ?? this.id;
    if (!id || id === 'new') return;
    void this.run(async (g) => {
      const c = await this.api.get(id, this.controller?.signal);
      if (g === this.generation) this.latest.set(c);
    });
  }
  adoptLatest() {
    const c = this.latest();
    if (c) {
      // After a save whose record couldn't be read, the latest is what this person saved: nothing was discarded.
      const saved = this.readRequired();
      // Taking the latest discards what was typed, the sharing details too.
      this.clearActions();
      this.apply(c);
      this.notice.set(
        saved
          ? 'Your change was saved. This is the center as it is now.'
          : 'Latest saved profile loaded; your input was discarded and nothing was saved.',
      );
      if (this.id !== c.id) void this.router.navigate(['/sakuna/centre-profiles/profile', c.id], { replaceUrl: true });
    }
  }
  /** Said in the form after Keep what I typed, until it is saved. */
  readonly kept = signal('');
  /**
   * I2 (25 Dec 2026): what this person changed, put on the center as it is saved now. Boxes they left alone take the
   * other person's values, so saving undoes nobody's work. The sharing details typed stay too. Nothing is saved yet.
   */
  keepMine() {
    const c = this.latest(),
      was = this.record();
    if (!c || !was || c.id !== was.id || this.busy()) return;
    const profile = keepTyped(was.state.profile, this.draft(), c.state.profile),
      stillTyped = this.typed.carry(['evidence', 'checked', 'expires', 'reason', 'setup']);
    this.apply(c);
    this.draft.set(profile);
    stillTyped();
    this.error.set('');
    const said = this.dirty()
      ? 'What you typed is kept on the latest saved profile. Check it, then press Save privately.'
      : 'This is the latest saved center. Nothing was saved.';
    this.kept.set(said);
    this.notice.set(said);
  }
  selectMap(id: string) {
    if (this.busy()) return;
    this.record.set(null);
    this.clearPublic();
    void this.run(async (g) => {
      const c = await this.api.get(id, this.controller?.signal);
      if (g !== this.generation) return;
      this.apply(c);
      // QA (10 Dec 2026): the location opens below the list; take the reader to it, or the click seems to do nothing.
      afterNextRender(() => document.getElementById('saved-location')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), {
        injector: this.injector,
      });
    });
  }
  refresh(more = false) {
    if (this.busy()) return;
    if (this.view === 'map') {
      this.record.set(null);
      this.clearPublic();
    }
    void this.run(async (g) => {
      const p = await this.api.list(more ? (this.next() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation) {
        this.rows.set(more ? [...this.rows(), ...p.items] : p.items);
        this.next.set(p.next_cursor);
      }
    });
  }
  loadHistory(more = false) {
    const id = this.record()?.id;
    if (!id || !this.can('View centre history')) return;
    void this.run(async (g) => {
      const p = await this.api.history(id, more ? (this.historyNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === this.record()?.id) {
        this.history.set(more ? [...this.history(), ...p.items] : p.items);
        this.historyNext.set(p.next_cursor);
      }
    });
  }
  previewPublic() {
    const id = this.record()?.id;
    if (!id) return;
    this.clearPublic();
    void this.run(async (g) => {
      try {
        const start = performance.now(),
          p = await this.api.publicDetail(id, this.controller?.signal);
        if (g !== this.generation) return;
        const remaining = centreLeaseRemaining(p, start, performance.now());
        if (!remaining) {
          this.publicNotice.set('Public profile expired or unavailable. Refresh to recheck.');
          return;
        }
        this.publicRecord.set(p);
        this.publicNotice.set('Fresh public profile.');
        this.leaseTimer = setTimeout(() => this.clearPublic(), remaining);
      } catch (e) {
        if (g === this.generation) {
          this.clearPublic();
          this.publicNotice.set('Public profile not available. No older or sample copy is shown instead.');
        }
        throw e;
      }
    });
  }
  barangayName(id: string) {
    return this.barangays().find((b) => b.id === id)?.name ?? 'Barangay unavailable';
  }
  json(value: unknown) {
    return JSON.stringify(value, null, 2);
  }

  // ── One center: Summary and History (owner-approved design, 15 Dec 2026) ──
  readonly dateOnly = (v: string | null | undefined) => (v ? fmtDate(v) : 'not recorded');
  brgyLong(id: string) {
    return this.barangays().find((b) => b.id === id)?.name ?? 'Barangay not recorded';
  }
  /** The manager's card reads the readiness. Without it, Setup stands under Readiness, so both columns hold their share. */
  teamShown() {
    return this.canOpenReadiness() && (!!this.readiness() || !this.readinessError());
  }
  canOpenReadiness() {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'centre-readiness') && can(p, 'sakuna', 'Centre readiness', 'View');
  }
  canOpenSetup() {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'centre-configuration') && can(p, 'sakuna', 'Centre configuration', 'View');
  }
  /** EC-5: this person can press "Link to the new profile" in Setup. */
  canLinkSetup() {
    const p = this.access.current();
    return this.actual() && this.canOpenSetup() && can(p, 'sakuna', 'Centre configuration', 'Edit configuration inventory');
  }
  /**
   * 28 Dec 2026: what this center needs first, as one button at the top of its page. After Add a center nothing said what
   * comes next, and the manager typed there looked like the one who sends for approval. Only for someone who can do it. The last
   * one is its status: a new center is saved as Standby, and nothing said that it still has to be set to Open.
   */
  readonly nextStep = computed<{ key: 'rooms' | 'team' | 'open'; title: string; text: string; button: string } | null>(() => {
    const c = this.record(),
      r = this.readiness();
    if (!c || this.profileChanged()) return null;
    if (approvalCounts(r))
      return c.state.profile.reported_status === 'Standby' && !shutReasons(r).length && this.canEdit()
        ? {
            key: 'open',
            title: 'Next: set it to Open when its doors open',
            text: 'It is approved and still on Standby: check-in lists it after the open centers, and the app doesn’t say that it is open.',
            button: 'Set it to Open',
          }
        : null;
    if (!this.setupKnown()) return null;
    if (!setupParts(this.setupView())[0])
      return this.canLinkSetup()
        ? {
            key: 'rooms',
            title: 'Next: set up the rooms',
            text: 'Say how many people each room takes. No one can be checked in before the rooms are set up and approved.',
            button: 'Set up the rooms',
          }
        : null;
    const card = this.teamCard();
    return card?.team()?.can_assign && !card.assigned()
      ? {
          key: 'team',
          title: 'Next: choose the manager and approver',
          text: 'One staff account sends the center for approval, another one approves it. The manager written in the profile is only the contact person.',
          button: 'Choose them',
        }
      : null;
  });
  goNext(key: 'rooms' | 'team' | 'open') {
    if (key === 'open') this.pickStatus('Open');
    else if (key === 'rooms') this.openSetup('rooms');
    else this.teamCard()?.open();
  }
  closeDialog() {
    if (this.dialog() === 'setup' && this.setupForm()?.unsaved() && !confirm('Close and discard unsaved setup changes?')) return;
    // N28: Esc, X, Cancel and a click beside the box all come here.
    if (this.dialog() === 'profile' && this.dirty() && !confirm('Close and discard unsaved profile changes?')) return;
    if (this.dialog() === 'review' && this.reviewReason().trim() && !confirm('Close and discard the reason you typed?')) return;
    if (this.dialog() === 'profile' && this.record()) this.draft.set(structuredClone(this.record()!.state.profile));
    if (this.dialog() === 'review') this.reviewReason.set('');
    this.dialog.set('');
    this.error.set('');
    this.sendError.set('');
  }
  dialogTitle() {
    const d = this.dialog();
    if (d === 'open') return 'Open this center?';
    if (d === 'close') return this.insideNow()?.present ? 'Close with people inside?' : 'Close this center?';
    return d === 'share'
      ? 'Share with residents'
      : d === 'stop'
        ? 'Stop sharing?'
        : d === 'profile'
          ? 'Update profile'
          : d === 'setup'
            ? 'Update setup'
            : d === 'send'
              ? 'Send for approval'
              : d === 'review'
                ? 'Review readiness'
                : 'What residents see';
  }
  // Profile card
  readonly hasPoint = computed(() => {
    const p = this.record()?.state.profile;
    return !!p && mapPoint(p.latitude, p.longitude);
  });
  readonly mapTiles = computed(() => {
    const p = this.record()?.state.profile;
    return p && this.street() && this.hasPoint() ? viewportTiles({ lat: p.latitude!, lng: p.longitude! }, 15, { w: 640, h: 260 }) : [];
  });
  readonly mapsUrl = computed(() => {
    const p = this.record()?.state.profile;
    return p ? destinationUrl(p.latitude, p.longitude) : null;
  });
  setStreet(on: boolean) {
    this.street.set(on);
    savePref(this.streetKey(), on);
  }
  // Readiness card
  readonly readyCounts = computed<RTotals | null>(() => {
    const r = this.readiness();
    return r?.basis?.counts ?? r?.counter?.counts ?? null;
  });
  readonly readyCap = computed(() => {
    const r = this.readiness();
    return (
      factsInForce(r)?.centre_limit ??
      r?.declaration?.material?.centre_limit ??
      this.sendLimit()?.limit ??
      this.record()?.state.profile.reported_capacity ??
      null
    );
  });
  readyOf() {
    const cap = this.readyCap(),
      k = this.readyCounts();
    if (!k) return '';
    const places = approvalCounts(this.readiness()) ? ' approved places · ' : ' places · ';
    return cap ? 'of ' + cap + places + Math.round((k.present / cap) * 100) + '% used' : 'inside · capacity not recorded';
  }
  freeOf(cap: number, k: RTotals) {
    return Math.max(0, cap - k.present - k.reserved);
  }
  pctOf(n: number) {
    const cap = this.readyCap();
    return cap ? Math.min(100, (n / cap) * 100) : 0;
  }
  readyUpdated() {
    const at = this.readiness()?.counter?.updated_at;
    return at ? 'Updated ' + this.when(at) + ', from check-ins and check-outs' : 'Counts follow check-ins and check-outs';
  }
  readonly readyRooms = computed(() => {
    const r = this.readiness();
    if (!r?.basis) return [];
    const facts: readonly { room_id: string; limit: number | null }[] = (factsInForce(r) ?? r.declaration?.material)?.rooms ?? [],
      counts = new Map((r.basis.counts.rooms ?? []).map((x) => [x.room_id, x])),
      limits = new Map(facts.map((x) => [x.room_id, x.limit])),
      setup = new Map((this.setupView()?.inventory.rooms ?? []).map((x) => [x.id, x.people]));
    // Room 1, 2, 3, as people count them, not in the order they were saved.
    const inOrder = [...r.basis.rooms].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    return inOrder.map((room) => {
      const k = counts.get(room.room_id),
        limit = limits.get(room.room_id) ?? setup.get(room.room_id) ?? null,
        present = k?.present ?? 0,
        held = k?.reserved ?? 0;
      return {
        id: room.room_id,
        name: room.name,
        present,
        limit,
        pct: limit ? Math.min(100, (present / limit) * 100) : 0,
        held: limit ? Math.min(100, (held / limit) * 100) : 0,
      };
    });
  });
  accessibleRooms() {
    const r = this.readiness(),
      rooms: readonly { room_id: string; accessible: RFact }[] = (factsInForce(r) ?? r?.declaration?.material)?.rooms ?? [];
    const names = rooms.filter((x) => x.accessible === 'yes').map((x) => this.readyRooms().find((r) => r.id === x.room_id)?.name ?? '');
    const list = names.filter(Boolean);
    if (!list.length) return '';
    return (list.length === 1 ? list[0] : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]) + ' accessible';
  }
  readonly needs = computed(() => {
    // Shown with zeros too when no one is inside, as in the design (no dead space in the card).
    const people = this.readiness()?.basis?.present;
    if (!people) return null;
    const n = (k: 'mobility' | 'medical' | 'assisted') => people.filter((p) => p[k] === 'required').length;
    return { mobility: n('mobility'), medical: n('medical'), assisted: n('assisted') };
  });
  readyMissing() {
    if (!this.canOpenReadiness()) return 'People inside are counted under Center readiness, which your access does not include.';
    if (this.readiness()) return 'No one is counted here yet: counts start once readiness is approved and families check in.';
    return this.readinessError() || 'Loading…';
  }
  decisionText() {
    const d = this.readiness()?.declaration;
    if (!this.readiness()) return '';
    if (!d) return 'Room limits and needs not sent for approval yet';
    if (d.state === 'approved') return 'Room limits and needs approved ' + this.dateOnly(d.decision?.recorded_at);
    if (d.state === 'submitted') return 'Sent for approval ' + this.dateOnly(d.submission?.recorded_at);
    if (d.state === 'changes_requested') return 'Changes asked ' + this.dateOnly(d.decision?.recorded_at);
    return 'Draft saved, not sent for approval';
  }
  // Setup card
  readonly setupDone = computed(() => setupParts(this.setupView()).filter(Boolean).length);
  readonly setupCount = SETUP_PART_COUNT;
  setupLine() {
    if (!this.setupKnown()) return '';
    return this.setupDone() === SETUP_PART_COUNT ? 'Setup saved' : 'Setup ' + this.setupDone() + ' of ' + SETUP_PART_COUNT;
  }
  readonly setupRows = computed(() => {
    const v = this.setupView(),
      done = setupParts(v);
    const ev = (k: string) => (v?.evidence ?? []).filter((e) => e.kind === k && !e.withdrawn);
    const note = (k: string): string => {
      if (!v) return 'Not saved';
      if (k === 'rooms') {
        const r = v.inventory.rooms.length,
          z = v.inventory.zones.length;
        return r ? r + (r === 1 ? ' room' : ' rooms') + ' · ' + z + (z === 1 ? ' zone' : ' zones') : 'Not saved';
      }
      // EC-7: the server starts every setup with blank rules, which read "Saved" before anyone wrote any.
      if (k === 'policy') return v.policy?.source.trim() ? 'Saved' : 'Optional';
      const list = ev(k);
      if (!list.length) return 'Not saved';
      const from = list.map((e) => e.private?.effective).find(Boolean);
      return k === 'capacity' && from ? 'From ' + this.dateOnly(from) : list.length + (list.length === 1 ? ' saved' : ' saved');
    };
    const reach = this.setupReach();
    return SETUP.map(([key, label], i) => ({
      key,
      label,
      n: i + 1,
      done: done[i],
      open: i <= reach,
      // A part already saved says so, even when an earlier part is not saved yet.
      note: i <= reach || done[i] ? note(key) : 'After ' + SETUP[i === 2 ? 0 : i - 1][1],
    }));
  });
  /**
   * Owner, 15 Dec 2026: Setup is a stepper. A part opens only when every part before it is saved; the furthest part that
   * opens is the first one not saved yet (the last part once all are saved). EC-7: Draft policy approves nothing and isn't
   * shown to everyone, so it holds no other part back.
   */
  readonly setupReach = computed(() => (this.setupLeft() < 0 ? SETUP.length - 1 : this.setupLeft()));
  /** The first part still to save, or -1. */
  private readonly setupLeft = computed(() => setupParts(this.setupView()).findIndex((d, i) => !d && SETUP[i][0] !== 'policy'));
  /** The part after the open one, once the open one is saved: the pop-up's Next button. */
  readonly setupNext = computed(() => {
    const i = SETUP.findIndex(([k]) => k === this.setupPart());
    const next = SETUP[i + 1];
    return next && (this.setupPart() === 'policy' || setupParts(this.setupView())[i]) ? { key: next[0], label: next[1] } : null;
  });
  /**
   * Setup's own note. Empty once readiness is approved: "No center can be approved yet" beside "Approved 15 Dec 2026" read as
   * a contradiction (owner, 16 Dec 2026). Otherwise it says what Setup is and what is missing.
   */
  approvalNote() {
    // Sent, or sent back: somebody is there to approve it, so "who may approve isn’t set" was untrue (28 Dec 2026).
    if (approvalCounts(this.readiness()) || ['submitted', 'changes'].includes(this.readyState())) return '';
    const reasons = this.setupView()?.approval.reasons ?? ['approver_policy_unset', 'source_authority_unverified'];
    const who = reasons.includes('approver_policy_unset') || reasons.includes('approval_policy_unset'),
      source = reasons.includes('source_authority_unverified');
    const why =
      who && source
        ? 'who may approve isn’t set and the source isn’t verified'
        : who
          ? 'who may approve isn’t set'
          : source
            ? 'the source isn’t verified'
            : 'approval isn’t set up';
    return 'Setup is kept as a draft: ' + why + '. The parts you save are still kept.';
  }
  setupMissing() {
    if (!this.canOpenSetup()) return 'The setup is kept under Center configuration, which your access does not include.';
    return this.setupError() || 'Loading…';
  }
  /** The Setup card's tiles: rooms in use and accessible from Setup; medical and assisted from the last readiness sent. */
  readonly setupTiles = computed(() => {
    const v = this.setupView(),
      inUse = (v?.inventory.rooms ?? []).filter((r) => !r.archived),
      sent = this.readiness()?.declaration?.material?.rooms ?? [];
    return [
      { n: inUse.length, label: 'in use' },
      { n: inUse.filter((r) => r.accessible === 'Yes').length, label: 'accessible' },
      { n: sent.filter((r) => r.medical === 'yes').length, label: 'medical' },
      { n: sent.filter((r) => r.assisted === 'yes').length, label: 'assisted' },
    ];
  });
  // Setup pop-up (owner, 15 Dec 2026): the four parts on the left, the chosen part's form beside them.
  readonly setupForm = viewChild(LiveCentreConfiguration);
  readonly setupPart = signal<SetupPart>('rooms');
  /** The evidence a "Fix in Setup" link was for (FI-26); '' when Setup was opened another way. */
  readonly setupFocus = signal('');
  openSetup(part?: SetupPart) {
    this.setupFocus.set('');
    // Without a part, the first one not saved yet; a part beyond it opens that one instead.
    const reach = this.setupReach(),
      first = this.setupLeft() < 0 ? 'rooms' : SETUP[reach][0];
    if (!part || SETUP.findIndex(([k]) => k === part) > reach) part = first;
    if (this.dialog() === 'setup') {
      if (part === this.setupPart()) return;
      if (this.setupForm()?.unsaved() && !confirm('Open another part and discard unsaved changes?')) return;
    }
    this.setupPart.set(part);
    this.sendError.set('');
    this.openBox('setup');
  }
  /** From a "Fix in Setup" link: straight to the part that fixes it, and to the evidence the line names (FI-26). */
  fixIn(part: SetupPart, evidence = '') {
    this.dialog.set('');
    this.openSetup(part);
    this.setupFocus.set(evidence);
  }
  /** After a part is saved, the Setup and Readiness cards read the center again. */
  async reloadOps() {
    const c = this.record();
    if (c) await this.loadOperations(this.generation, c.id);
  }
  // Readiness is a status summary; Send fills itself in from Setup and the check-ins (owner, 15 Dec 2026).
  readonly sendMedical = signal<Record<string, boolean>>({});
  readonly sendAssisted = signal<Record<string, boolean>>({});
  readonly sendChecked = signal(false);
  readonly sending = signal(false);
  readonly sendError = signal('');
  readonly sendReasons = signal<string[]>([]);
  readonly reviewChecked = signal(false);
  readonly reviewReason = signal('');
  /** The rooms in use, with the limit and access Setup holds for each. */
  readonly sendRooms = computed(() => {
    const r = this.readiness(),
      v = this.setupView();
    if (!r?.basis) return [];
    const inv = new Map((v?.inventory.rooms ?? []).map((x) => [x.id, x])),
      counts = new Map(r.basis.counts.rooms.map((x) => [x.room_id, x]));
    return r.basis.rooms.map((room) => {
      const s = inv.get(room.room_id);
      const accessible: RFact = s?.accessible === 'Yes' ? 'yes' : s?.accessible === 'No' ? 'no' : 'unknown';
      return {
        id: room.room_id,
        name: room.name,
        zone: v?.inventory.zones.find((z) => z.id === room.zone_id)?.name ?? '',
        limit: s ? s.people : null,
        accessible,
        present: counts.get(room.room_id)?.present ?? 0,
      };
    });
  });
  /** Capacity evidence and assessments that apply to the current setup. */
  readonly sendEvidence = computed(() =>
    (this.readiness()?.basis?.evidence ?? []).filter((e) => e.kind !== 'service' && e.current && !e.withdrawn),
  );
  /** Evidence saved for an older room list or profile, or no longer in date. */
  readonly staleEvidence = computed(() =>
    (this.readiness()?.basis?.evidence ?? []).filter((e) => e.kind !== 'service' && !e.current && !e.withdrawn),
  );
  /**
   * Evidence to save again in Setup so it counts for the current rooms (FI-26, live test D4.4). Evidence out of date
   * needs new dates (Edit), not the same again.
   */
  readonly redoEvidence = computed(() =>
    this.staleEvidence()
      .filter((e) => !e.reasons.some((x) => x === 'EVIDENCE_ENDED' || x === 'EVIDENCE_NOT_EFFECTIVE'))
      .map((e) => e.id),
  );
  /** Center-wide capacity evidence first; otherwise the room limits added up. */
  readonly sendLimit = computed<{ limit: number; from: string } | null>(() => {
    const v = this.setupView();
    for (const e of this.sendEvidence())
      if (e.kind === 'capacity' && !e.room_id) {
        const limit = v?.evidence.find((x) => x.id === e.id)?.limit;
        if (typeof limit === 'number') return { limit, from: 'from capacity evidence' };
      }
    const rooms = this.sendRooms();
    if (rooms.length && rooms.every((r) => r.limit !== null))
      return { limit: rooms.reduce((a, r) => a + (r.limit ?? 0), 0), from: 'the room limits added up' };
    return null;
  });
  readonly sendSource = computed(() => {
    const list = this.sendEvidence();
    return list.find((e) => e.kind === 'capacity' && !e.room_id) ?? list.find((e) => e.kind === 'capacity') ?? list[0] ?? null;
  });
  /**
   * EC-6: said before sending and before approving, never a stop: a lower limit can be meant. Saved again after rooms were
   * added, the evidence kept its old limit, and check-in then called empty rooms full.
   */
  readonly sendOver = computed(() => overCentreLimit(this.sendRooms(), this.sendLimit()?.limit));
  reviewOver(m: RMaterial) {
    return overCentreLimit(m.rooms, m.centre_limit);
  }
  /** The earliest end among the evidence sent: readiness lasts no longer than its evidence. */
  readonly sendEnds = computed(
    () =>
      this.sendEvidence()
        .map((e) => e.expires)
        .filter((x): x is string => !!x)
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null,
  );
  /** EC-7: what changed after this evidence was saved; it always blamed the room list. */
  private savedBefore(e: REvidence): string {
    const b = this.readiness()?.basis,
      was = e.bindings;
    if (b && was && was.inventory_revision === b.inventory_revision) {
      if (was.profile_revision !== b.profile_revision) return 'was saved before the center’s profile changed. Save it again.';
      if (was.policy_revision !== b.policy_revision) return 'was saved before the Draft policy changed. Save it again.';
    }
    return 'was saved for an older room list. Save it again.';
  }
  readonly sendBlockers = computed<SendBlocker[]>(() => {
    const r = this.readiness();
    if (!r) return [];
    if (!r.basis && this.profileChanged())
      return [
        { text: 'The center’s profile changed after its Setup was made. Open Setup and press Link to the new profile.', part: 'rooms' },
      ];
    // W8 (25 Dec 2026): a room taken out of use with a family still in it stops the rooms from being read. Setup was started.
    if (!r.basis && r.applicability?.reasons.includes('READINESS_ROOM_UNAVAILABLE'))
      return [
        {
          text: 'Someone is in, or on the way to, a room that was taken out of use. Put that room back in use in Setup, or check them out in Evacuees.',
          part: 'rooms',
        },
      ];
    if (!r.basis) return [{ text: 'No rooms yet. Set up the rooms first.', part: 'rooms' }];
    // Room limits and access are read from Setup, so whoever sends needs to see it.
    if (!this.setupView())
      return [
        this.canOpenSetup()
          ? { text: this.setupKnown() ? 'This center hasn’t been set up yet.' : 'Reading the setup…', part: 'rooms' }
          : {
              text: 'Room limits are kept in Setup, which your access doesn’t include. Ask an administrator for Center configuration access.',
              part: null,
            },
      ];
    const out: SendBlocker[] = [],
      rooms = this.sendRooms();
    if (!rooms.length) out.push({ text: 'No room is in use.', part: 'rooms' });
    const noLimit = rooms.filter((x) => x.limit === null).map((x) => x.name);
    if (noLimit.length) out.push({ text: listOf(noLimit) + (noLimit.length === 1 ? ' has' : ' have') + ' no limit.', part: 'rooms' });
    const acc = rooms.filter((x) => x.accessible === 'unknown').map((x) => x.name);
    if (acc.length) out.push({ text: 'Not known if ' + listOf(acc) + (acc.length === 1 ? ' is' : ' are') + ' accessible.', part: 'rooms' });
    for (const e of this.staleEvidence())
      out.push({
        text:
          '“' +
          e.subject +
          '” ' +
          (e.reasons.some((x) => x === 'EVIDENCE_ENDED' || x === 'EVIDENCE_NOT_EFFECTIVE') ? 'isn’t in date.' : this.savedBefore(e)),
        part: e.kind === 'assessment' ? 'assessment' : 'capacity',
        evidence: e.id,
      });
    if (!this.sendEvidence().length && !this.staleEvidence().length) out.push({ text: 'No capacity evidence saved.', part: 'capacity' });
    return out;
  });
  /** May this person send readiness for approval (the assigned manager, or the MDRRMO)? */
  canSend() {
    const k = this.readiness()?.capabilities;
    return !!k?.prepare && !!k.submit;
  }
  /** EC-5: the center's profile is newer than the one its Setup is linked to. */
  private readonly profileChanged = computed(() => !!this.readiness()?.applicability?.reasons.includes('READINESS_SOURCE_CHANGED'));
  /** The rooms as Setup holds them now differ from what was last sent, or its profile does. */
  readonly setupChanged = computed(() => {
    const r = this.readiness(),
      m = r?.declaration?.material;
    if (!r || !m) return false;
    if (this.profileChanged()) return true;
    if (r.applicability.reasons.some((x) => ['APPROVED_MATERIAL_CHANGED', 'EVIDENCE_NOT_CURRENT', 'ROOM_SET_CHANGED'].includes(x)))
      return true;
    if (this.staleEvidence().length) return true;
    // Without Setup the rooms can't be compared, so only the server's reasons count.
    if (!this.setupView()) return false;
    const rooms = this.sendRooms();
    return (
      rooms.length !== m.rooms.length ||
      rooms.some((x) => {
        const y = m.rooms.find((z) => z.room_id === x.id);
        return !y || y.limit !== x.limit || y.accessible !== x.accessible;
      })
    );
  });
  readonly readyState = computed<'' | 'new' | 'approved' | 'changed' | 'stopped' | 'submitted' | 'changes'>(() => {
    const r = this.readiness(),
      d = r?.declaration;
    if (!r) return '';
    if (!d || d.state === 'draft') return 'new';
    if (d.state === 'submitted') return 'submitted';
    if (d.state === 'changes_requested') return 'changes';
    if (this.setupChanged()) return 'changed';
    // EC-4 (25 Dec 2026): approved, but the server takes no one in (someone inside needs help their room can't give): the
    // card stayed green.
    return shutReasons(r).length ? 'stopped' : 'approved';
  });
  /**
   * EC-4: why Check in isn't offered: the center waits for its approval, or it is approved and stopped for now. Someone
   * who isn't shown the center's private details keeps Check in: that says nothing about the center.
   */
  readonly checkInShut = computed<'' | 'approval' | 'stopped'>(() => {
    const r = this.readiness();
    if (r?.applicability?.available !== false) return '';
    if (!approvalCounts(r)) return 'approval';
    return shutReasons(r).length ? 'stopped' : '';
  });
  readyTone() {
    const s = this.readyState();
    if (s === 'approved') return 'ok';
    return (s === 'submitted' && !this.sentIsOld()) || (s === 'new' && !this.sendBlockers().length) ? 'info' : 'warn';
  }
  readyHead() {
    const d = this.readiness()?.declaration;
    switch (this.readyState()) {
      case 'approved':
        return 'Approved ' + this.dateOnly(d?.decision?.recorded_at);
      case 'changed':
        return (this.profileChanged() ? 'Profile' : 'Setup') + ' changed since the last approval';
      case 'stopped':
        if (!approvalCounts(this.readiness())) return 'Check-in is stopped';
        return 'Approved ' + this.dateOnly(d?.decision?.recorded_at) + ', but check-in is stopped';
      case 'submitted':
        return 'Sent for approval ' + this.dateOnly(d?.submission?.recorded_at);
      case 'changes':
        return 'Changes asked ' + this.dateOnly(d?.decision?.recorded_at);
      case 'new':
        return this.sendBlockers().length ? 'Not sent for approval yet' : 'Ready to send for approval';
      default:
        return '';
    }
  }
  /** The line under it. 28 Dec 2026: while something newer waits, it starts with what the door goes by. */
  readySub() {
    return [this.goesOn(), this.readyLine()].filter(Boolean).join(' ');
  }
  readonly goesOn = computed(() => {
    const r = this.readiness();
    if (!r?.in_force || !r.applicability.available || this.readyState() === 'approved') return '';
    return 'Check-in goes on with what was approved ' + this.dateOnly(r.in_force.approved_at) + '.';
  });
  private readyLine() {
    const s = this.readyState(),
      d = this.readiness()?.declaration,
      fix = this.sendBlockers().length;
    // Test matrix B2.10, B2.12: who may send follows Manager and approver, and the reason for changes shows to everyone.
    const senders = 'Only the center’s manager or approver can send it (see Manager and approver).',
      who = this.canSend() ? '' : ' ' + senders,
      asked = s === 'changes' && d?.decision?.reason ? '“' + d.decision.reason + '” ' : '';
    if (s === 'stopped') {
      const r = this.readiness()!;
      return centreStopText(r) || readinessReasonLabel(shutReasons(r)[0], 'approved');
    }
    if (!this.canSend() && s !== 'approved' && s !== 'submitted') return asked + senders + (fix ? ' Still missing in Setup:' : '');
    if (s === 'approved')
      return d?.material?.expires ? 'Until ' + this.dateOnly(d.material.expires) + ', when its evidence ends' : 'No end date';
    if (s === 'submitted') {
      const approves = this.readiness()?.capabilities.approve;
      if (this.sentIsOld()) return this.sentOldLine();
      if (this.ownSubmission()) return 'You sent this, so another approver decides it.' + (approves ? ' ' + ONLY_APPROVER_NOTE : '');
      return approves ? 'Review it to approve or ask for changes.' : 'Waiting for the center’s approver (see Manager and approver).';
    }
    if (s === 'changes') return asked + (fix ? 'Fix these, then send again:' : 'Send it again when ready.') + who;
    if (s === 'changed') return (fix ? 'Send it again once these are fixed:' : 'Send it for approval again.') + who;
    if (s === 'new') return (fix ? 'Fix these in Setup first:' : 'Room limits and what each room can take come from Setup.') + who;
    return '';
  }
  /** The card's button: Send, Send again, or Review for the approver. */
  readyAction(): { label: string; primary: boolean; run: () => void } | null {
    const s = this.readyState(),
      r = this.readiness();
    if (!r) return null;
    if (s === 'submitted') {
      if (this.sendsAgain()) return { label: 'Send again', primary: true, run: () => this.openSend() };
      return r.capabilities.approve ? { label: 'Review', primary: true, run: () => this.openReview() } : null;
    }
    if (!this.canSend()) return null;
    return s === 'approved' || s === 'stopped'
      ? { label: 'Send again', primary: false, run: () => this.openSend() }
      : { label: s === 'new' ? 'Send for approval' : 'Send again', primary: true, run: () => this.openSend() };
  }
  factWord(f: RFact) {
    return f === 'yes' ? 'Yes' : f === 'no' ? 'No' : 'Unknown';
  }
  appliesText(from: string | null | undefined, until: string | null | undefined) {
    return 'From ' + this.dateOnly(from) + (until ? ' · until ' + this.dateOnly(until) : ' · no end date');
  }
  evidenceText(ids?: { id: string }[]) {
    const all = this.readiness()?.basis?.evidence ?? [];
    const list = ids ? ids.map((x) => all.find((e) => e.id === x.id)).filter((e) => !!e) : this.sendEvidence();
    // An assessment's result rides with it (owner, 15 Dec 2026); it informs the approver and decides nothing by itself.
    const named = (e: { subject: string; kind: string; status: string }) =>
      e.subject + (e.kind === 'assessment' && resultOf(e.status) ? ' (' + resultOf(e.status) + ')' : '');
    return list.length ? list.map(named).join(' · ') : 'None saved';
  }
  roomName(id: string) {
    return this.readiness()?.basis?.rooms.find((r) => r.room_id === id)?.name ?? 'Room';
  }
  tickRoom(kind: 'medical' | 'assisted', id: string, on: boolean) {
    (kind === 'medical' ? this.sendMedical : this.sendAssisted).update((m) => ({ ...m, [id]: on }));
    this.sendChecked.set(false);
  }
  openSend() {
    const prev = new Map((this.readiness()?.declaration?.material?.rooms ?? []).map((x) => [x.room_id, x]));
    this.sendMedical.set(Object.fromEntries(this.sendRooms().map((x) => [x.id, prev.get(x.id)?.medical === 'yes'])));
    this.sendAssisted.set(
      Object.fromEntries(this.sendRooms().map((x) => [x.id, prev.get(x.id)?.assisted === 'yes' && x.accessible !== 'no'])),
    );
    this.sendChecked.set(false);
    this.sendError.set('');
    this.sendReasons.set([]);
    this.openBox('send');
  }
  /**
   * EC-4: what the server would refuse this for, by name, as the ticks are now. Sending saves a draft first, which ends the
   * approval the center has, so a refusal then left it with none.
   */
  readonly sendStops = computed(() => sendProblems(this.readiness()?.basis, this.sendCentre(), !this.needsAreNotes()));
  /** S6 (26 Dec 2026): people inside who need another room no longer stop the sending; they are named all the same. */
  readonly sendPeople = computed(() => (this.needsAreNotes() ? sendNotes(this.readiness()?.basis, this.sendCentre()) : []));
  private readonly needsAreNotes = computed(() => Array.isArray(this.readiness()?.applicability?.attention));
  private readonly sendCentre = computed(() => ({ centre_limit: this.sendLimit()?.limit ?? null, rooms: this.sendFacts() }));
  private readonly teamCard = viewChild(CentreTeam);
  /**
   * 28 Dec 2026: what sending does to a center that takes people in now. Today's server ends its approval at once, so the desk
   * refuses the next family until somebody else approves; a newer one goes on with the last approval.
   */
  readonly sendEffect = computed<{ stops: boolean; text: string } | null>(() => {
    const r = this.readiness();
    if (!r?.applicability?.available) return null;
    if (keepsApproval(r))
      return {
        stops: false,
        text: 'Check-in goes on with the last approval until this one is approved. Lower limits, and help a room no longer gives, count at once.',
      };
    const team = this.teamCard()?.team(),
      names = (team?.approvers ?? []).map((p) => p.name),
      inside = this.readyCounts()?.present ?? 0;
    return {
      stops: true,
      text:
        'Check-in stops as soon as you send this. It opens again when ' +
        (names.length ? names.join(' or ') + ' approves it' : team ? 'an approver approves it' : 'the center’s approver approves it') +
        '. Make sure they can do that right away, or send it when no family is waiting.' +
        (team && !names.length ? ' This center has no approver yet: choose one under Manager and approver first.' : '') +
        (inside ? ' ' + plural(inside, 'person', 'people') + ' inside ' + (inside === 1 ? 'stays' : 'stay') + ' on record.' : ''),
    };
  });
  /** Who inside to move or ask, while check-in stays open. */
  readonly attention = computed(() => centreAttentionText(this.readiness()));
  /** The rooms as they are sent: limits and access from Setup, and the two ticks. */
  private readonly sendFacts = computed(() =>
    this.sendRooms().map((x) => ({
      room_id: x.id,
      limit: x.limit,
      ready: 'yes' as RFact,
      accessible: x.accessible,
      medical: (this.sendMedical()[x.id] ? 'yes' : 'no') as RFact,
      assisted: (this.sendAssisted()[x.id] && x.accessible !== 'no' ? 'yes' : 'no') as RFact,
    })),
  );
  /** What is sent: every fact comes from Setup, the evidence and the check-ins; only the two ticks are chosen here. */
  private material(r: RView): RMaterial | null {
    const src = this.sendSource(),
      limit = this.sendLimit();
    if (!r.basis || !src || !limit || this.sendBlockers().length || this.sendStops().length) return null;
    // FI-26: the same plan the server approves (live test D3.0: a re-approval with people inside was sent as the first
    // opening count, and only the approver's Approve was refused).
    const intent = openingPlanFor(r);
    const source = src.source.trim() || src.subject;
    return {
      source,
      source_revision: src.source_revision.trim() || 'Version ' + src.version,
      evidence: this.sendEvidence().map((e) => ({ id: e.id, version: e.version })),
      effective: src.effective ?? r.server_time,
      expires: this.sendEnds(),
      centre_limit: limit.limit,
      ready: 'yes',
      rooms: this.sendFacts(),
      opening: {
        intent,
        source,
        remaining_present: 0,
        remaining_reserved: 0,
        basis_reviewed: this.sendChecked(),
        non_overlap: this.sendChecked(),
      },
    };
  }
  /** Saves what Setup holds as the readiness draft, then sends it for approval. */
  async send() {
    const r = this.readiness(),
      c = this.record();
    if (!r?.basis || !c || this.sending() || !this.sendChecked() || !this.canSend()) return;
    const material = this.material(r);
    if (!material) return;
    this.sending.set(true);
    this.sendError.set('');
    this.sendReasons.set([]);
    const g = this.generation;
    try {
      const now = await basisNow(this.readinessApi, c.id, r, this.controller?.signal);
      if (g !== this.generation) return;
      const d = r.declaration;
      const saved = await this.readinessApi.save(c.id, {
        client_uuid: crypto.randomUUID(),
        expected_version: d?.version ?? 0,
        expected_material_version: d?.material_version ?? 0,
        expected_basis_hash: now,
        material,
      });
      if (g !== this.generation) return;
      this.readiness.set(saved.current);
      const nd = saved.current.declaration!;
      const sent = await this.readinessApi.submit(c.id, {
        client_uuid: crypto.randomUUID(),
        expected_version: nd.version,
        expected_material_version: nd.material_version,
        expected_basis_hash: saved.current.basis?.basis_hash ?? now,
      });
      if (g !== this.generation) return;
      this.accepted(sent, readinessTold('submit', sent.current));
    } catch (e) {
      if (g !== this.generation) return;
      this.refused(e);
    } finally {
      if (g === this.generation) this.sending.set(false);
    }
  }
  openReview() {
    this.reviewChecked.set(false);
    this.reviewReason.set('');
    this.sendError.set('');
    this.sendReasons.set([]);
    this.openBox('review');
  }
  /**
   * EC-3 (25 Dec 2026): the center changed after it was sent (people keep leaving, needs are saved), so nobody can approve
   * it as it is. The approver learned that from the server's own English after pressing Approve, and the sender read
   * "Sent for approval" with no way on, while check-in stayed stopped.
   */
  readonly sentIsOld = computed(() => sentChanged(this.readiness()));
  /** Whoever may send it then sends it again. Its approver asks for changes instead: a sender can't approve it any more. */
  readonly sendsAgain = computed(() => this.sentIsOld() && this.canSend() && !this.reviews());
  /** This person decides what was sent: its approver, unless they sent it themselves. */
  private reviews() {
    return !!this.readiness()?.capabilities.approve && !this.ownSubmission();
  }
  /** What comes next for a center that changed after it was sent, for the person looking. */
  private sentOldLine(): string {
    const profile = this.profileChanged();
    if (this.sendsAgain())
      return (
        (profile
          ? 'The center’s profile changed after this was sent'
          : 'The center changed after this was sent (someone was checked in or out, or a need or its setup was saved)') +
        ', so it can’t be approved as sent. ' +
        (this.sendBlockers().length ? 'Fix these, then send it again:' : 'Send it again.')
      );
    if (profile)
      return 'The center’s profile changed after this was sent. Its Setup has to be linked to the new profile, then it has to be sent again.';
    return this.reviews()
      ? 'The center changed after this was sent, so it can’t be approved as it is. Ask for changes, so its manager sends it again.'
      : 'The center changed after this was sent. Waiting for its manager to send it again.';
  }
  /** Why Approve can't be used for what was sent, or '' (FI-26: the approver learned it only from a refusal, D3.0). */
  reviewApproveBlock(): string {
    const r = this.readiness(),
      intent = r?.declaration?.material?.opening?.intent;
    if (!r) return '';
    if (this.sentIsOld()) return this.sentOldLine();
    // While the center's records can't be read, nothing can be decided; the server's reason says why.
    const unread = r.applicability.reasons.find((x) => x !== 'READINESS_PRIVATE_REQUIRED') ?? '';
    if (!r.basis) return readinessReasonLabel(unread, 'submitted');
    if (!openingPlanProblem(intent, r)) return '';
    return (
      'This can’t be approved: ' +
      (intent === 'establish'
        ? 'it was sent as the first opening count, but one is already on record.'
        : 'no opening count is on record yet.') +
      ' Ask for changes: sending it again from this page uses “' +
      OPENING_PLANS[openingPlanFor(r)] +
      '”.'
    );
  }
  /**
   * The person who sent it can't approve it, nor ask for changes (data review, 24 Dec 2026: 403 READINESS_SELF_DECISION
   * for both); the server checks this too.
   */
  ownSubmission() {
    return sentByThisPerson(this.readiness());
  }
  /** Answered while this box was open: nothing is left to decide, so both buttons go grey (26 Dec 2026: they did nothing). */
  answeredMeanwhile(): string {
    const state = this.readiness()?.declaration?.state;
    if (!state || state === 'submitted') return '';
    return state === 'approved'
      ? 'This was approved already, so there is nothing left to decide. Close this box to see it.'
      : state === 'changes_requested'
        ? 'Changes were asked for already, so there is nothing left to decide. Close this box to see them.'
        : 'The center’s manager is working on it again, so there is nothing to decide now. Close this box to see it.';
  }
  readonly onlyApprover = ONLY_APPROVER_NOTE;
  async decide(decision: 'approved' | 'changes_requested') {
    const r = this.readiness(),
      d = r?.declaration,
      c = this.record();
    const reason = this.reviewReason().trim();
    if (!r?.basis || !c || !d?.submission || d.state !== 'submitted' || !r.capabilities.approve || this.sending()) return;
    if (!this.reviewChecked() || !reason || reason.length > 2000) return;
    if (decision === 'approved' && this.reviewApproveBlock()) return;
    if (this.ownSubmission()) return;
    this.sending.set(true);
    this.sendError.set('');
    this.sendReasons.set([]);
    const g = this.generation;
    try {
      const now = await basisNow(this.readinessApi, c.id, r, this.controller?.signal);
      if (g !== this.generation) return;
      const out = await this.readinessApi.decide(c.id, {
        client_uuid: crypto.randomUUID(),
        expected_version: d.version,
        expected_material_version: d.material_version,
        expected_basis_hash: now,
        submission_id: d.submission.id,
        decision,
        reason,
      });
      if (g !== this.generation) return;
      this.accepted(out, decision === 'approved' ? READINESS_TOLD.approved : READINESS_TOLD.changes);
    } catch (e) {
      if (g === this.generation) this.refused(e);
    } finally {
      if (g === this.generation) this.sending.set(false);
    }
  }
  private accepted(out: ROutcome, toast: string) {
    this.readiness.set(out.current);
    this.dialog.set('');
    this.reviewReason.set('');
    this.toasts.success(toast);
  }
  /** A refusal names what to fix; anything else reads the center again so the card shows what was saved. */
  private refused(e: unknown) {
    const reasons =
      e instanceof ApiError && e.code === 'READINESS_NOT_APPLICABLE'
        ? (((e.details as { reasons?: unknown } | undefined)?.reasons as string[] | undefined) ?? [])
        : [];
    if (reasons.length)
      this.sendReasons.set([...new Set(reasons.map((x) => SEND_REASONS[x] ?? 'Something in the setup isn’t ready yet.'))]);
    else this.sendError.set(describeError(e));
    // 25 Dec 2026: the tick was for the older one. It stayed on, so one more press approved or sent what nobody had checked.
    if (isStaleWrite(e)) {
      this.sendChecked.set(false);
      this.reviewChecked.set(false);
      this.sendError.update((said) => said + ' The tick was taken off: tick it again once you have checked.');
    }
    void this.reloadOps();
  }
  // Services card
  serviceWord(v: ReportedServiceStatus) {
    return v === 'available' ? 'Available' : v === 'unavailable' ? 'Unavailable' : 'Not confirmed';
  }
  serviceTone(v: ReportedServiceStatus) {
    return v === 'available' ? 'green' : v === 'unavailable' ? 'rose' : 'slate';
  }
  // History: the profile, readiness and setup changes in one table, newest first.
  async openHistory(again = false) {
    this.part.set('history');
    const id = this.record()?.id;
    if (!id || this.historyBusy()) return;
    const g = this.generation,
      signal = this.controller?.signal;
    this.historyBusy.set(true);
    const jobs: Promise<unknown>[] = [];
    if (this.can('View centre history') && (again || !this.history().length)) jobs.push(this.readHistory(g, id));
    if (this.readiness()?.capabilities.view_history)
      jobs.push(this.readinessApi.history(id, undefined, signal).then((p) => g === this.generation && this.rHistory.set(p.items)));
    const cfg = this.setupView()?.id;
    if (cfg) jobs.push(this.configApi.history(cfg, undefined, signal).then((p) => g === this.generation && this.oHistory.set(p.items)));
    const failed = (await Promise.allSettled(jobs)).find((x) => x.status === 'rejected');
    if (g !== this.generation) return;
    this.historyError.set(
      failed
        ? 'Some of the history could not be read. ' +
            describeError(failed.reason) +
            (this.histRows().length ? shownFrom(this.historyAt) : '')
        : '',
    );
    if (!failed) this.historyAt = new Date().toISOString();
    this.historyBusy.set(false);
  }
  /** The newest profile changes, in front of the older ones already on the page. */
  private async readHistory(g: number, id: string) {
    const p = await this.api.history(id, undefined, this.controller?.signal);
    if (g !== this.generation || id !== this.record()?.id) return;
    const older = this.history().filter((h) => !p.items.some((x) => x.id === h.id)),
      meets = older.length < this.history().length;
    this.history.set(meets ? [...p.items, ...older] : p.items);
    if (!meets) this.historyNext.set(p.next_cursor);
  }
  readonly histRows = computed(() =>
    [
      ...this.history().map((h) => ({
        id: 'p' + h.id,
        at: h.created_at,
        what:
          h.action === 'status' && h.snapshot?.state
            ? 'Marked ' + h.snapshot.state.profile.reported_status
            : (PROFILE_ACTIONS[h.action] ?? this.w(h.action)),
        part: 'Profile',
      })),
      ...this.rHistory().map((h) => ({ id: 'r' + h.id, at: h.recorded_at, what: readinessActionLabel(h.action), part: 'Readiness' })),
      ...this.oHistory().map((h) => ({ id: 'o' + h.id, at: h.recorded_at, what: this.w(h.action), part: 'Setup' })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  );
}
