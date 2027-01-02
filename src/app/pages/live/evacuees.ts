import { plainKey } from '../../core/plain-words';
import { DidNote } from '../../core/did-note';
import { CentreSummary } from './centre-summary';
import { EvacueeNeeds } from './evacuee-needs';
import { Component, DestroyRef, ElementRef, Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterLink, convertToParamMap } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map, of } from 'rxjs';
import { barangayShort } from '../../core/barangays';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { NormalCheckoutApi } from '../../core/normal-checkout-api';
import { AccessService, can, canOpenSub } from '../../core/access';
import { checkInStart } from '../../core/check-in-access';
import { keepInAddress } from '../../core/address-filters';
import { keepSearch } from '../../core/list-search';
import { BarangayIds } from '../../core/incident-register-api';
import { nameHas } from '../../core/text-match';
import { ApiError, FieldLabels, describeError, isStaleWrite, noSuchRecord } from '../../core/api-client';
import { askSaved } from '../../core/check-save';
import { plural } from '../../core/overview';
import { TypedKeep, typedWork } from '../../core/typed-work';
import { familyNeeds } from '../../core/family-needs';
/**
 * E2E1-06: a refused form names its fields by their visible labels (the assistance form's fields body). Test matrix D7.1
 * (24 Dec 2026): the labels as the form shows them ("Given by", "When"), not the server's ("Recorded provider").
 */
export const EVAC_LABELS: FieldLabels = {
  '/fields/kind': 'Assistance kind',
  '/fields/provider': 'Given by',
  '/fields/occurred_at': 'When',
  '/fields/follow_up': 'Follow-up needed',
  '/fields/citizen_summary': 'Summary the resident sees',
  '/fields/private_note': 'Staff-only note',
  '/source': 'How the follow-up was completed',
};
/**
 * The "When" picker's Manila date and time ("2026-12-24T03:15") as the instant the server takes, with Manila's +08:00
 * offset ("2026-12-24T03:15:00+08:00"); null when it is blank or not a real date and time.
 */
export const aidTime = manilaOffset;
/** A refusal the server answered for certain (a 4xx with its own code): nothing was saved, so the form stays open. */
const refused = (e: unknown) =>
  e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && !!e.code && !e.code.startsWith('HTTP_');
/**
 * The server looks at the person's access and the family's record before it looks for a save it already has. So when the
 * same save is sent again, these answers say nothing about its first sending, which may be in (25 Dec 2026).
 */
const saysNothing = (e: unknown) => e instanceof ApiError && ([401, 403, 404].includes(e.status) || DATA_PROBLEMS.includes(e.code));
import { loadApiSession } from '../../core/session';
import {
  EvacuationApi,
  EvacContext,
  EvacBundle,
  EvacAssistance,
  EvacAssistanceFields,
  EvacHistory,
  EvacRequest,
  EvacAssistanceHistory,
  EvacPreparation,
  EvacPreparationFields,
  EvacCommandReceipt,
  EvacKey,
} from '../../core/evacuation-api';
import { givenName, nameList } from './centre-inside';
import { OfficeAssignmentHint } from './office-hint';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from '../board/sakuna-chips';
import { OPS_BOARD_STYLES } from '../board/ops-board';
import { dateTime, dayTime, manilaInput, manilaOffset } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { ServerClock } from '../../core/server-clock';
import { revealAlert, revealPart, revealRefusals } from '../reveal-alert';
type Kind = 'assistance' | 'complete' | 'preparation';
interface PendingRef {
  uuid: string;
  kind: Kind;
  /** A plan's save only: where it can be looked for. */
  plan?: PlanMark;
}
/** A plan being saved, without a name or anything typed: its family, the plan changed (none: a new one) and its version. */
interface PlanMark {
  family: string;
  draft: string | null;
  version: number;
  /** The server's own time when the family was read, before the save went out. */
  since: string;
}
/**
 * A save as it went out, in plain values. The server knows a repeat by its reference, for the same person, version and
 * details (evacuees/service.ts `replay`), and answers it with what it recorded the first time: this very save can go out
 * again and is never recorded twice.
 */
interface Sent {
  ref: PendingRef;
  /** The family, the assistance whose follow-up is done, or the plan saved before; at the version it was sent on. */
  id: string;
  version: number;
  aid?: EvacAssistanceFields;
  source?: string;
  plan?: EvacPreparationFields;
  /** The plan was saved before, so `id` is the plan's. */
  edit?: boolean;
}
/**
 * The save this tab has no clear answer to yet. One for all its family pages: a refusal that comes after its page was left
 * also frees the page that is open by then (check of round 3, 25 Dec 2026: it locked every family until the next sign-in).
 */
@Injectable({ providedIn: 'root' })
class UnclearSave {
  readonly ref = signal<PendingRef | null>(null);
}
/** The form that typed text belongs to: the page, its family and the saved plan that is open. */
const formKey = (view: string, id: string | null, draft: string | null = null) => ['family', view, id, draft].join(':');
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** FI-14 (24 Dec 2026): "When" starts at this minute, Manila time, so a desk logging food just given needs no typing. */
export const aidNow = (now = Date.now()) => manilaInput(Math.floor(now / 60_000) * 60_000);
const blankAid = (now: number): EvacAssistanceFields => ({
  kind: '',
  provider: '',
  occurred_at: aidNow(now),
  follow_up: '',
  citizen_summary: '',
  private_note: '',
});
const blankPreparation = (): EvacPreparationFields => ({
  purpose: 'arrival',
  member_ids: [],
  placement: null,
  transfer_id: null,
  destination: '',
  follow_up: '',
});
/** A4 (25 Dec 2026): what the page says while the line is down, and after a read of the family that didn't finish. */
const OFFLINE = {
  family:
    'You’re offline, so this family can’t be refreshed. You see it as it was last read, and what you typed is kept. Nothing can be saved until you’re back online.',
  none: 'You’re offline, so the family can’t be shown yet. It comes up by itself once you’re back online.',
  list: 'You’re offline. The list of families comes up to date by itself once you’re back online.',
};
const NOT_REFRESHED = 'This family couldn’t be refreshed. You see it as it was last read, and what you typed is kept.';
/** What was typed is back while a save has no clear answer yet: that save goes out again, or is checked, before anything new. */
const SEND_AGAIN =
  'What you typed is still here, but your last save may already be in. Press Try the same save again: it’s never recorded twice.';
const CHECK_FIRST = 'What you typed is still here. Check your earlier save first, then save this.';
/** 403 codes about a broken record, not about the person's access. */
const DATA_PROBLEMS = ['EVAC_ACCOUNT_BLOCKED', 'EVAC_IDENTITY_INCONSISTENT'];
/** A member's recorded stay as the server sends it in the family's state (S06: present at a center, in transit, departed). */
type StayState = 'present' | 'in_transit' | 'departed';
const stayState = (s: unknown): StayState | null => {
  const v = (s as { state?: unknown } | null)?.state;
  return v === 'present' || v === 'in_transit' || v === 'departed' ? v : null;
};
/** How many of the family's members are checked in, in transit or checked out. */
export function physicalCounts(state: EvacBundle['aggregate']['state']) {
  const n = (k: StayState) => state.stays.filter((s) => stayState(s) === k).length;
  return {
    present: n('present'),
    inTransit: n('in_transit'),
    departed: n('departed'),
    none: !state.stays.length && !state.transfers.length,
  };
}
/**
 * The family's physical state in one line, by count (E2E 10 Dec 2026: "Physical state not shown here" was a dead end).
 * Each member's center and room are on Record physical departure (Check out). With the family's size, "2 of 4 members".
 */
export function physicalStateLine(state: EvacBundle['aggregate']['state'], members = 0): string {
  const c = physicalCounts(state);
  if (c.none) return 'Registered · not checked in';
  const parts = [
    c.present
      ? (c.present < members ? c.present + ' of ' + members + ' members' : plural(c.present, 'member', 'members')) + ' checked in'
      : '',
    c.inTransit ? plural(c.inTransit, 'member', 'members') + ' in transit' : '',
    c.departed ? plural(c.departed, 'member', 'members') + ' checked out' : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'A transfer is on record';
}
/**
 * FI-51 (24 Dec 2026): the families list narrows by center, barangay, group and status, kept in the address
 * (`?center=`, `?barangay=`, `?group=`, `?status=`), so a figure elsewhere can open it on the families it counts.
 */
export const EVAC_STATUSES = [
  { key: 'inside', label: 'Checked in' },
  { key: 'transit', label: 'In transit' },
  { key: 'left', label: 'Checked out' },
  { key: 'none', label: 'Not checked in yet' },
  { key: 'changed', label: 'Family details changed' },
] as const;
/** The groups the family needs record names (the resident app's Senior citizen, Person with disability, Infant). */
export const EVAC_GROUPS = [
  { key: 'senior', label: 'Senior citizens' },
  { key: 'pwd', label: 'Persons with disability' },
  { key: 'pregnant', label: 'Pregnant' },
  { key: 'infant', label: 'Infants' },
] as const;
export interface EvacFilter {
  center: string;
  barangay: string;
  group: string;
  status: string;
}
export function evacFilterOf(m: ParamMap): EvacFilter {
  const pick = (k: string, keys: readonly { key: string }[]) => {
    const v = m.get(k) ?? '';
    return keys.some((x) => x.key === v) ? v : '';
  };
  return {
    center: m.get('center') ?? '',
    barangay: m.get('barangay') ?? '',
    group: pick('group', EVAC_GROUPS),
    status: pick('status', EVAC_STATUSES),
  };
}
/** The groups the family's members belong to (answered Yes on its needs record); empty without a readable record. */
export function familyGroups(needs: unknown): Set<string> {
  const members = (needs as { members?: unknown } | null)?.members,
    out = new Set<string>();
  if (!Array.isArray(members)) return out;
  for (const m of members as Record<string, unknown>[]) for (const g of EVAC_GROUPS) if (m?.[g.key] === 'yes') out.add(g.key);
  return out;
}
/** The centers where someone of the family is checked in now. */
export function centresOf(c: EvacBundle): string[] {
  const ids = (c.aggregate.state.stays as { state?: string; placement?: { centre_id?: string } | null }[])
    .filter((s) => s.state === 'present' && !!s.placement?.centre_id)
    .map((s) => s.placement!.centre_id!);
  return [...new Set(ids)];
}
/** Whether a family is in a status: someone checked in or in transit, all out, never checked in, or details changed. */
export function inStatus(c: EvacBundle, status: string): boolean {
  const n = physicalCounts(c.aggregate.state);
  switch (status) {
    case 'inside':
      return n.present > 0;
    case 'transit':
      return n.inTransit > 0;
    case 'left':
      return n.departed > 0 && !n.present && !n.inTransit;
    case 'none':
      return n.none;
    case 'changed':
      return !c.identity_current;
    default:
      return true;
  }
}

/**
 * D8 (25 Dec 2026): why the server could not read a listed family's household record; '' when it could. It lists the family
 * with no members, which read as "Current members 0" and "Family head Not recorded".
 */
export function familyCheckText(c: EvacBundle): string {
  const f = c.family_check;
  if (!f) return '';
  return f.code === 'EVAC_ACCOUNT_BLOCKED'
    ? 'The resident account behind this family’s record is turned off or missing, so its members can’t be shown. Ask an administrator to check the household record.'
    : describeError(new ApiError(409, f.code, f.message));
}

/** The members who can be checked in: at no center, and not on the way to one (the arrival's own rule). */
function arrivable(c: EvacBundle) {
  const s = c.aggregate.state,
    placed = new Set([
      ...(s.stays as { member_id: string; state: string }[]).filter((x) => x.state !== 'departed').map((x) => x.member_id),
      ...(s.transfers as { state: string; member_ids: string[] }[])
        .filter((t) => ['reserved', 'in_transit'].includes(t.state))
        .flatMap((t) => t.member_ids),
    ]);
  return c.display.members.filter((m) => !placed.has(m.member_id));
}

@Component({
  selector: 'app-live-evacuees',
  imports: [DidNote, NotHere, FormsModule, RouterLink, OfficeAssignmentHint, CentreSummary, EvacueeNeeds, PageFrame, BoardTabs, Icon],
  templateUrl: './evacuees.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    'pre{white-space:pre-wrap;overflow-wrap:anywhere}.stack{min-width:0}.reference{overflow-wrap:anywhere} input,textarea,select{max-width:100%}.btn{white-space:normal;overflow-wrap:anywhere;min-width:0}',
    BOARD_STYLES + SAKUNA_BOARD_STYLES + OPS_BOARD_STYLES + '.fam .btn{min-height:var(--ctl)}',
    // On a phone a family is a short card: its name, then its status and when it was last checked.
    `@container fit (max-width: 520px) {
      .blist.as-cards { min-width: 0; } .blist.as-cards tbody tr { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-1); padding: var(--s-2); }
      .blist.as-cards td:first-child { flex-direction: column; gap: var(--s-0); } .blist.as-cards td:nth-child(2) { flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: var(--s-1) var(--s-2); }
      .blist.as-cards td:nth-child(2)::before { content: none; } .blist.as-cards td:nth-child(3) { justify-content: flex-start; } .blist.as-cards td:nth-child(3)::before { margin-right: 0; }
    }`,
    // FI-51: the families list's search and filters. Ella (27 Dec 2026): one bar with boxes of one height that share the card's whole width.
    `.evf { display: flex; flex-wrap: wrap; gap: var(--s-2); } .evf .bsearch { flex: 2 1 13rem; } .evf .fl { flex: 1 1 8.5rem; min-width: 0; display: flex; }
    .evf input, .evf select { width: 100%; min-width: 0; min-height: var(--ctl); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .evb { display: flex; flex-wrap: wrap; gap: var(--s-2); }`,
    // Registry (Kim, 16 Dec 2026): the family stays in view beside a long list. Its card is as tall as what it says (live
    // run H1.16): stretched to the list's height it was more than half empty.
    `.pin { flex: 1 1 auto; display: flex; flex-direction: column; justify-content: space-between; gap: var(--s-3); }
    .pin > .kvs { flex: 1 1 auto; } .pin > .kvs > div { justify-content: center; }
    .bfoot.next { align-items: stretch; } .next .btn { flex: 1 1 12rem; min-height: var(--ctl-xl); justify-content: center; text-align: center; }
    .bfoot.next .btn.primary { flex: 2 1 16rem; font-size: var(--fs-lg); font-weight: 600; box-shadow: var(--shadow-brand); }
    .next .soft { border-color: var(--brand-200); background: var(--brand-50); color: var(--brand-700); font-weight: 600; }`,
    // Family registry A (owner, 8 Dec 2026).
    `.fine { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .fine.bad { color: var(--rose); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--text); font-size: var(--fs-sm); line-height: 1.5; }
    .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .note.bad { background: var(--rose-50); color: var(--rose); }
    .grow { flex: 1; }
    .btn.link { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; box-shadow: none; color: var(--brand-700); font-weight: 500; }
    .btn.link:disabled { color: var(--muted); }
    .lhead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .lhead h2, .lhead h3, .lhead p { margin: 0; }
    /* No dead space (Ella, 27 Dec 2026): the family stands on top over the whole width, its members side by side and its next steps in one row; the rest comes under it. Beside the longer half it left a blank corner. */
    .fsplit { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-4); }
    .fold.quiet { margin: 0; } .fold.quiet:not([open]) > summary h2 { font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); } .fold.quiet:not([open]) > summary { justify-content: flex-start; gap: var(--s-2); padding: var(--s-2) 0; } .fold.quiet:not([open]) > summary::after { margin-left: 0; }
    @media (min-width: 1101px) { .pform { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; } .pform > .btn { grid-column: 1 / -1; justify-self: start; } }
    .fname { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .fname .bnote { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    .lact { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .lact .check { flex: 1 1 16rem; min-height: 0; }
    /* No dead space (test matrix X.1): beside a taller family card, the right column takes its height and the last card fills it. */
    .fsplit > .bmain > .bcard:last-of-type { flex: 1; }
    .fstate { margin: 0; padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-sm); align-self: flex-start; }
    .sub { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    .mlist { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: var(--s-2); }
    .mlist li { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .mlist .t { flex: 1; }
    .av { width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; flex: none; }
    .needs { border-top: 1px solid var(--line); padding-top: var(--s-3); }
    .needs > summary { cursor: pointer; font-weight: 500; }
    .needs > summary .fine { font-weight: 400; margin-left: var(--s-2); }
    .needs[open] > summary { margin-bottom: var(--s-3); }
    .nlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    .nlist > li { display: flex; flex-direction: column; gap: var(--s-1); }
    .nlist p { margin: 0; }
    .nlist .nm { font-weight: 500; }
    .need { margin: 0; padding-left: var(--s-4); list-style: disc; display: flex; flex-direction: column; gap: var(--s-1); }
    .needs > p.fine { margin: var(--s-2) 0 0; }
    .nfacts { margin: var(--s-3) 0 0; display: grid; grid-template-columns: auto 1fr; gap: var(--s-1) var(--s-3); font-size: var(--fs-sm); }
    .nfacts dt { color: var(--muted); }
    .nfacts dd { margin: 0; overflow-wrap: anywhere; }
    .needs h4 { margin: var(--s-3) 0 0; font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    .fsteps { display: flex; flex-wrap: wrap; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .fsteps .btn { flex: 1 1 14rem; justify-content: center; text-align: center; }
    .aidform > summary { list-style: none; align-self: flex-start; display: inline-flex; }
    .aidform > summary::-webkit-details-marker { display: none; }
    .aidform[open] > summary { margin-bottom: var(--s-3); background: var(--white); border-color: var(--line); color: var(--ink); }
    .aidform .opened, .aidform[open] .shut { display: none; } .aidform[open] .opened { display: inline; }
    /* 31 Dec 2026: over the whole width the button stands beside the title; under it, most of the card was blank. */
    @media (max-width: 900px) { .aidpair > .bcard { position: relative; } .aidform > summary, .aidform[open] > summary { position: absolute; top: var(--s-2); right: var(--s-4); margin: 0; } .aidform[open] { margin-top: var(--s-2); } }
    /* 30 Dec 2026: without this the browser draws its own grey outline round the form. */
    fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
    /* 30 Dec 2026: three in a row at most, or the sixth box stood alone beside an empty row. */
    .agrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, max(13rem, 30%)), 1fr)); gap: var(--s-3); }
    .agrid textarea { min-height: var(--ctl-lg); }
    .arow { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); }
    .arow h3 { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; }
    .arow p { margin: 0; }
    /* 30 Dec 2026: with nothing on record yet, help given and help asked for stand side by side; they were two long, empty bars. */
    .aidpair { display: grid; gap: var(--s-4); }
    @media (min-width: 901px) { .aidpair:not(:has(.arow, details[open], form.member)) { grid-template-columns: repeat(2, minmax(0, 1fr)); } .aidpair:not(:has(.arow, details[open], form.member)) > .bcard > .fine:last-child { margin-block: auto; } }
    .links { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); }`,
  ],
})
export class LiveEvacuees {
  readonly w = plainKey;
  readonly when = dateTime;
  /** "1 current member", "3 current members". */
  readonly plural = plural;
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly toasts = inject(Toasts);
  private api = inject(EvacuationApi);
  /** Sakuna v2 §3: the centre summary shows here only for people who cannot open the centre directory, so no one sees it twice. */
  readonly canOpenCentreDirectory = computed(() => canOpenSub(this.access.current(), 'sakuna', 'centre-profiles'));
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroy = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  readonly view = this.route.snapshot.data['view'] as 'registry' | 'family' | 'preparation' | 'unavailable';
  private params = toSignal(this.route.paramMap.pipe(map((p) => ({ id: p.get('id'), draft: p.get('draftId') }))), {
    initialValue: { id: this.route.snapshot.paramMap.get('id'), draft: this.route.snapshot.paramMap.get('draftId') },
  });
  get id() {
    return this.params().id;
  }
  get draftId() {
    return this.params().draft;
  }
  /** FE-06 board: the Sakuna tab, the Evacuation centres group's chips and this view's title. */
  readonly tab = tabByKey('sakuna')!;
  readonly title =
    this.view === 'registry'
      ? 'Evacuee families'
      : this.view === 'preparation'
        ? 'Get ready for arrivals and departures'
        : this.view === 'family'
          ? 'Family registry and assistance'
          : 'Arrival, transfer and checkout aren’t available';
  readonly chips = computed(() => groupChips('evacuation-centres', this.access.current()));
  /**
   * Test matrix D10.2 (24 Dec 2026): a name search on the families list. It looks through the families loaded on screen
   * (family name or any member's name); Show more families loads the next ones.
   */
  readonly query = signal(this.route.snapshot?.queryParamMap?.get('q') ?? '');
  // ── FI-51: center, barangay, group and status, from the address ──
  readonly statuses = EVAC_STATUSES;
  readonly brgyShort = barangayShort;
  readonly filter = toSignal((this.route.queryParamMap ?? of(convertToParamMap({}))).pipe(map(evacFilterOf)), {
    initialValue: evacFilterOf(this.route.snapshot?.queryParamMap ?? convertToParamMap({})),
  });
  readonly filtering = computed(() => Object.values(this.filter()).some(Boolean));
  /** Barangay id → name and center id → name, for the filters' choices; read once the list is on screen. */
  private readonly brgyNames = signal<ReadonlyMap<string, string>>(new Map());
  private readonly centreNames = signal<Readonly<Record<string, string>>>({});
  readonly centreOptions = computed(() => {
    const names = this.centreNames(),
      ids = new Set(this.rows().flatMap(centresOf));
    if (this.filter().center) ids.add(this.filter().center);
    return [...ids].map((id) => ({ id, name: names[id] ?? 'A center not in your list' })).sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly barangayOptions = computed(() => {
    const names = this.brgyNames(),
      all = new Set(
        this.rows()
          .map((c) => names.get(c.aggregate.barangay_id) ?? '')
          .filter(Boolean),
      );
    if (this.filter().barangay) all.add(this.filter().barangay);
    return [...all].sort((a, b) => a.localeCompare(b));
  });
  /** Groups are offered only to someone who sees the families' needs, and Pregnant only once the records carry it. */
  readonly groupOptions = computed(() => {
    const rows = this.rows();
    if (!rows.some((c) => c.private_needs !== null)) return [];
    const has = new Set(rows.flatMap((c) => [...familyGroups(c.private_needs)]));
    return EVAC_GROUPS.filter((g) => g.key !== 'pregnant' || has.has('pregnant') || this.filter().group === 'pregnant');
  });
  /** The loaded families inside the filters, before the name search. */
  readonly narrowed = computed(() => {
    const f = this.filter(),
      names = this.brgyNames();
    return this.rows().filter(
      (c) =>
        (!f.center || centresOf(c).includes(f.center)) &&
        (!f.barangay || names.get(c.aggregate.barangay_id) === f.barangay) &&
        (!f.group || familyGroups(c.private_needs).has(f.group)) &&
        inStatus(c, f.status),
    );
  });
  setFilter(key: keyof EvacFilter, value: string) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [key]: value || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      info: 'filter',
    });
  }
  clearFilters() {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { center: null, barangay: null, group: null, status: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      info: 'filter',
    });
  }
  /** The names the filters show: barangays for everyone, centers through the centers list the person can open. */
  private async readFilterNames(g: number) {
    try {
      const byName = await this.barangayIds.byName();
      if (g === this.generation) this.brgyNames.set(new Map([...byName].map(([name, id]) => [id, name])));
    } catch {
      // Without the names the barangay filter is left out; the list still shows.
    }
    if (!this.rows().some((c) => centresOf(c).length)) return;
    const me = this.access.current(),
      found: Record<string, string> = {};
    try {
      for (let cursor: string | undefined, n = 0; n < 10; n++) {
        let next: string | null = null;
        if (canOpenSub(me, 'sakuna', 'centre-profiles')) {
          const p = await this.injector.get(CentreProfilesApi).list(cursor, this.controller.signal);
          for (const c of p.items) found[c.id] = c.state.profile.name;
          next = p.next_cursor;
        } else if (canOpenSub(me, 'sakuna', 'centre-readiness')) {
          const p = await this.injector.get(CentreReadinessApi).centres('', cursor, this.controller.signal);
          for (const c of p.items) found[c.id] = c.name;
          next = p.next_cursor;
        }
        if (!next || next === cursor) break;
        cursor = next;
      }
    } catch {
      // A center whose name can't be read is offered as "A center not in your list".
    }
    if (g === this.generation) this.centreNames.set(found);
  }
  readonly shownRows = computed(() => {
    // Edge matrix K5 (24 Dec 2026): accents and case don't matter ("nino" finds "Niño"), as on Check in a family.
    const q = this.query();
    if (!q.trim()) return this.narrowed();
    // Every word typed in one name, in any order: "Keith Rosero" finds Keith Santiago Rosero (2 Jan 2027).
    return this.narrowed().filter((c) => nameHas(c.display.family_name, q) || c.display.members.some((m) => nameHas(m.name, q)));
  });
  /** The registry's selected row (the first shown until one is picked). */
  readonly pickedId = signal('');
  /** The side panel names this many of the family; the family's own page has everyone. */
  readonly namesShown = 6;
  readonly picked = computed(() => this.shownRows().find((c) => c.aggregate.id === this.pickedId()) ?? this.shownRows()[0] ?? null);
  stateText(c: EvacBundle) {
    return physicalStateLine(c.aggregate.state, c.display.members.length);
  }
  readonly checkText = familyCheckText;
  /**
   * The selected family's buttons (Kim, 16 Dec 2026): the next step first, then Open family. Planning and a transfer are
   * on the family's own page. While its record needs fixing the server refuses that page and every step (D8), so there are
   * none: the panel says why and who can fix it.
   */
  nextSteps(c: EvacBundle): { text: string; link: string[] }[] {
    const id = c.aggregate.id,
      inside = this.present(c),
      out = this.canCheckout() && inside > 0 ? [{ text: 'Check out', link: ['/sakuna/evacuee-monitoring/checkout', id] }] : [],
      open = { text: 'Open family', link: ['/sakuna/evacuee-monitoring/family', id] },
      left = this.can('Manage evacuation') ? arrivable(c) : [];
    if (c.family_check) return [];
    if (!left.length) return [...out, open];
    const text = !inside
      ? 'Check in'
      : left.length === 1
        ? 'Check in ' + givenName(left[0].name, c.display.family_name)
        : 'Check in the other ' + left.length;
    return [{ text, link: ['/sakuna/evacuee-monitoring', id, 'arrival'] }, ...out, open];
  }
  /** Members checked in now: Check out is offered only then. */
  present(c: EvacBundle) {
    return physicalCounts(c.aggregate.state).present;
  }
  /**
   * Check out (Record physical departure) opens for the person's own account with View on Evacuee monitoring, and
   * records with Manage evacuation (normal-checkout.ts): the link is shown only to someone who can record there.
   */
  canCheckout() {
    const a = this.access,
      me = a.current();
    return (
      !!a.signedIn() &&
      a.signedIn()?.id === me.id &&
      !a.viewingAs() &&
      canOpenSub(me, 'sakuna', 'evacuee-monitoring') &&
      this.can('View') &&
      this.can('Manage evacuation')
    );
  }
  head(c: EvacBundle) {
    return c.display.members.find((m) => m.is_head)?.name ?? 'Not recorded';
  }
  /** Banner figures: what this screen has read from the server (a "+" means more pages are not loaded yet). */
  readonly figures = computed<BannerFigure[]>(() => {
    const more = (n: number, next: string | null) => String(n) + (next ? '+' : '');
    if (this.view === 'registry') {
      // FI-19 (24 Dec 2026): each figure opens the list on the families it counts (the FI-51 status filter).
      const count = (status: string) => this.rows().filter((c) => inStatus(c, status)).length,
        changed = count('changed'),
        to = (status: string) => ({ link: '/sakuna/evacuee-monitoring', query: { status } });
      return this.context() && this.listed()
        ? [
            { label: 'Registered families', value: more(this.rows().length, this.next()) },
            { label: 'Checked in now', value: more(count('inside'), this.next()), ...to('inside') },
            { label: 'In transit', value: more(count('transit'), this.next()), ...to('transit') },
            { label: 'Family details changed', value: String(changed), tone: changed ? 'warning' : undefined, ...to('changed') },
          ]
        : [];
    }
    const c = this.shown();
    if (!c) return [];
    return [
      { label: 'Current members', value: String(c.display.members.length) },
      { label: 'Assistance records', value: more(this.assistance().length, this.assistanceNext()) },
      { label: 'Resident requests', value: more(this.requests().length, this.requestNext()), tone: 'info' },
    ];
  });
  readonly context = signal<EvacContext | null>(null);
  /** Every family the server listed, before the barangay limit below. */
  private readonly loaded = signal<EvacBundle[]>([]);
  /**
   * Edge matrix M5 (24 Dec 2026): the server ids of the barangays this list may show (the person's barangays, narrowed by
   * the header's choice), or null for all. Every list is limited to the person's barangays (ACCESS_MODEL.md); a family
   * belongs to its own barangay.
   */
  private readonly scopeIds = signal<ReadonlySet<string> | null>(null);
  private readonly barangayIds = inject(BarangayIds);
  private scopeSeq = 0;
  /** The families in the list: those the server sent, inside the barangays this person may see. */
  readonly rows = computed(() => {
    const ids = this.scopeIds(),
      all = this.loaded();
    return ids === null ? all : all.filter((c) => ids.has(c.aggregate.barangay_id));
  });
  readonly next = signal<string | null>(null);
  /**
   * The registry's first page has arrived (E2E 11 Dec 2026: the list read "0 shown" and "No families registered" while it
   * was still loading). Counts and the empty line wait for it.
   */
  readonly listed = signal(false);
  /** The first page is on its way (no failure or offline notice to show instead): the list reads Loading families. */
  readonly listing = computed(() => !this.listed() && !this.error() && !this.notice());
  /**
   * The page's own "Working…" line, for an action no area of the page reports. E2E round 9 (11 Dec 2026): while the families
   * list loaded, the page read "Working…", "Loading…" and "Loading families…" at once; the list's own line is the one then.
   */
  readonly working = computed(() => this.busy() && !(this.view === 'registry' && (this.listing() || this.stale())));
  /** The list isn't up to date: it is being read again, that failed, or the line dropped. It then says from when it is. */
  readonly stale = signal(false);
  readonly listedAt = signal('');
  readonly dayTime = dayTime;
  readonly record = signal<EvacBundle | null>(null);
  /**
   * A4 (25 Dec 2026): the family that was on the screen when the line dropped. It stays in view until it is read again, but
   * nothing can be saved on it: `record()` is only what the server has answered since.
   */
  private readonly held = signal<EvacBundle | null>(null);
  readonly shown = computed(() => this.record() ?? this.held());
  /** The last read of the family didn't finish: Try again is offered, whatever is still on the screen. */
  readonly unread = signal(false);
  /** The family's recorded support needs in plain words (no ids or codes); null when there is nothing to show. */
  readonly needs = computed(() => {
    const c = this.shown();
    return c ? familyNeeds(c.private_needs, c.display.members) : null;
  });
  readonly latest = signal<EvacBundle | null>(null);
  readonly aid = signal(blankAid(this.serverClock.now()));
  readonly assistance = signal<EvacAssistance[]>([]);
  readonly assistanceNext = signal<string | null>(null);
  readonly requests = signal<EvacRequest[]>([]);
  readonly requestNext = signal<string | null>(null);
  readonly history = signal<EvacHistory[]>([]);
  readonly historyNext = signal<string | null>(null);
  readonly assistanceHistory = signal<EvacAssistanceHistory[]>([]);
  readonly assistanceHistoryNext = signal<string | null>(null);
  readonly assistanceHistoryId = signal('');
  readonly completing = signal<EvacAssistance | null>(null);
  readonly completionSource = signal('');
  readonly preparation = signal<EvacPreparation | null>(null);
  readonly preparationFields = signal(blankPreparation());
  readonly pendingRef = inject(UnclearSave).ref;
  readonly recoveryInput = signal('');
  readonly recovered = signal<{ receipt: EvacCommandReceipt; current: EvacBundle; assistance: EvacAssistance } | null>(null);
  readonly receipt = signal<{ uuid: string; id: string; version: number; kind: Kind } | null>(null);
  readonly conflict = signal(false);
  readonly readRequired = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private generation = 0;
  private controller = new AbortController();
  private pending: Sent | null = null;
  /** Assistance, a follow-up or a plan typed and not saved isn't lost to a link or Back unasked, nor to a new read (A4). */
  readonly typed = typedWork({
    read: () => ({
      aid: this.aidStarted() ? this.aid() : null,
      done: this.completionSource().trim() ? { row: this.completing(), source: this.completionSource() } : null,
      plan: this.preparationFields(),
      // Kept with the text it carries: without it, a save that may be in came back as text to save as new, and the same
      // assistance was recorded twice (check of round 3, 25 Dec 2026).
      sent: this.pending,
    }),
    write: (v) => this.putBack(v.aid, v.done?.row ?? null, v.done?.source ?? '', v.plan, v.sent),
    key: () => formKey(this.view, this.id, this.draftId),
    ask: () =>
      this.pendingRef()
        ? 'Your last save may already be in. Leave this page without checking it, and discard what you typed?'
        : 'What you typed for this family isn’t saved. Leave this page and discard it?',
  });
  /** The assistance form opens by itself while it holds typed input, so retained input is never hidden. */
  readonly aidStarted = computed(() => Object.entries(this.aid()).some(([k, v]) => k !== 'occurred_at' && !!String(v ?? '').trim()));
  /**
   * Save assistance pressed with boxes empty: they turn red and one line names them as the form labels them, and nothing
   * is sent (test matrix D7.1, 24 Dec 2026: the form sent blanks and the server named its own fields).
   */
  readonly aidTried = signal(false);
  private readonly aidMissing = computed(() => {
    const f = this.aid();
    const all: [string, string, boolean][] = [
      ['kind', 'Assistance kind', !f.kind.trim()],
      ['provider', 'Given by', !f.provider.trim()],
      ['occurred_at', 'When', !aidTime(f.occurred_at)],
      ['follow_up', 'Follow-up needed', !f.follow_up.trim()],
    ];
    return all.filter((m) => m[2]);
  });
  readonly aidBad = computed<ReadonlySet<string>>(() => new Set(this.aidTried() ? this.aidMissing().map((m) => m[0]) : []));
  /** What the assistance form says under its fields: what is missing, or why the server refused it (nothing was saved). */
  readonly aidProblem = signal('');
  /** 28 Dec 2026: "Tawad Covered Court, Main room" for the family on the page, as Check out names it; for one saved version. */
  private readonly places = signal<{ of: string; text: string } | null>(null);
  private static version(c: EvacBundle) {
    return c.aggregate.id + ' ' + c.aggregate.version;
  }
  whereText(c: EvacBundle): string {
    const p = this.places();
    return p?.of === LiveEvacuees.version(c) ? p.text : '';
  }
  /** Asked room by room, as Check out does. When it can't be read, the line only says how many are checked in. */
  private async readPlaces(c: EvacBundle) {
    const rooms = new Map<string, string[]>();
    for (const s of c.aggregate.state.stays as { member_id: string; placement?: { centre_id: string; room_id: string } | null }[]) {
      if (stayState(s) !== 'present' || !s.placement) continue;
      const at = s.placement.centre_id + ' ' + s.placement.room_id;
      rooms.set(at, [...(rooms.get(at) ?? []), s.member_id]);
    }
    try {
      const api = this.injector.get(NormalCheckoutApi),
        found = await Promise.all(
          [...rooms.values()].map(async (ids) => ({ ids, at: (await api.options(c.aggregate.id, ids, this.controller.signal)).source })),
        );
      const now = this.record();
      if (!now || LiveEvacuees.version(now) !== LiveEvacuees.version(c)) return;
      const name = (id: string) =>
        givenName(c.display.members.find((m) => m.member_id === id)?.name ?? '', c.display.family_name) || 'Someone';
      const said = found.flatMap(({ ids, at }) =>
        at ? [(found.length > 1 ? nameList(ids.map(name)) + ': ' : '') + at.centre_label + ', ' + at.room_label] : [],
      );
      this.places.set({ of: LiveEvacuees.version(c), text: said.join('; ') });
    } catch {
      // The number of people checked in stands without it, and Check out is one press away.
    }
  }
  constructor() {
    effect(() => {
      const c = this.view === 'family' ? this.record() : null;
      if (!c || !this.canCheckout() || !this.present(c)) return;
      untracked(() => void this.readPlaces(c));
    });
    // A4 (25 Dec 2026): a refused "Mark follow-up done" or plan, and a newer version, are said above the family, often off
    // the screen of the button that was pressed.
    revealRefusals(() => this.error() || (this.conflict() ? 'clash' : ''));
    // Edge matrix O10 (25 Dec 2026): Back from a family brings the name search back. A name never stays in the address:
    // an older link's search works once and is taken out of it.
    if (this.view === 'registry') {
      keepSearch(
        'families',
        () => this.query(),
        (words) => this.query.set(words),
      );
      keepInAddress(
        () => ({ q: null }),
        (q) => {
          // The page's own filter boxes change the address too, and leave the search as it is.
          if (q.has('q') || this.router.currentNavigation()?.extras.info !== 'filter') this.query.set(q.get('q') ?? '');
        },
      );
    }
    // M5: the barangays this list may show follow the person's access and the header's choice.
    effect(() => {
      const names = this.access.barangaysFor(this.tab);
      untracked(() => void this.readScope(names));
    });
    // O10: the search read from the address outlives the first read; it is cleared only when another person takes over.
    let shownTo: string | null = null;
    effect(() => {
      const who = [this.access.current().id, this.access.signedIn()?.id, this.access.viewingAs()].join('|');
      this.params();
      untracked(() => {
        const q = shownTo === null || shownTo === who ? this.query() : '';
        shownTo = who;
        this.reset();
        this.query.set(q);
        void this.initial();
      });
    });
    const offline = () => {
      if (this.view === 'unavailable') return;
      this.generation++;
      this.controller.abort();
      this.controller = new AbortController();
      this.busy.set(false);
      this.recovered.set(null);
      this.latest.set(null);
      this.error.set('');
      if (this.view === 'registry') {
        // P3-7 (26 Dec 2026): on a weak signal the line drops often: the families stay, and the list says from when it is.
        this.stale.set(this.listed());
        this.notice.set(OFFLINE.list);
        return;
      }
      this.context.set(null);
      // A4 (25 Dec 2026): the family, its lists and what was typed stay on the screen. Nothing can be saved on them.
      this.held.set(this.shown());
      this.record.set(null);
      this.unread.set(true);
      this.notice.set(this.shown() ? OFFLINE.family : OFFLINE.none);
    };
    // The line is back: what the page was showing is read again by itself, as Advisories does.
    const online = () => {
      if (Object.values(OFFLINE).includes(this.notice())) this.notice.set('');
      if (this.view === 'registry') {
        if ((this.stale() || !this.listed()) && !this.busy()) this.refreshRegistry();
      } else if (this.view !== 'unavailable' && (this.unread() || !this.shown())) this.refreshFamily();
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller.abort();
      this.clearProtected();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    });
  }
  private storageKey() {
    const actor = this.access.signedIn()?.id,
      session = loadApiSession()?.sessionId;
    return actor && session ? 'milagros-s06-pending:' + actor + ':' + session : null;
  }
  private restoreRef() {
    this.pendingRef.set(null);
    const key = this.storageKey();
    if (!key) return;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const p = JSON.parse(raw) as PendingRef,
          plan = p.kind === 'preparation' && typeof p.plan?.family === 'string' ? p.plan : null;
        // A plan's mark from an older page says nothing about where to look. A plan records nothing at a center: it locks nothing.
        if (uuidPattern.test(p.uuid) && (plan || ['assistance', 'complete'].includes(p.kind)))
          this.pendingRef.set({ uuid: p.uuid, kind: p.kind, ...(plan && { plan }) });
      }
    } catch {
      /* No private payload is stored or restored. */
    }
  }
  private remember(ref: PendingRef) {
    const key = this.storageKey();
    if (!key) throw Error('Sign in again before saving.');
    sessionStorage.setItem(key, JSON.stringify(ref));
    this.pendingRef.set(ref);
  }
  private clearPending() {
    const ref = this.pendingRef();
    if (ref) this.forget(this.storageKey(), ref.uuid);
    this.pending = null;
  }
  /** That save's mark goes from this tab's storage, under whoever sent it, and from the page that is open now. */
  private forget(key: string | null, uuid: string) {
    if (key && sessionStorage.getItem(key)?.includes(uuid)) sessionStorage.removeItem(key);
    if (this.pending?.ref.uuid === uuid) this.pending = null;
    if (this.pendingRef()?.uuid === uuid) this.pendingRef.set(null);
  }
  private clearActions() {
    this.aid.set(blankAid(this.serverClock.now()));
    this.aidTried.set(false);
    this.aidProblem.set('');
    this.completing.set(null);
    this.completionSource.set('');
    this.preparationFields.set(blankPreparation());
    this.typed.settled();
  }
  /** What was typed when a new copy came in or the page had to hide the family, back on the family as it is now (A4). */
  private putBack(
    aid: EvacAssistanceFields | null,
    row: EvacAssistance | null,
    source: string,
    plan: EvacPreparationFields,
    sent: Sent | null,
  ) {
    // Still no answer to that save: it can go out again, and nothing else can.
    if (sent) {
      this.pending = sent;
      this.pendingRef.set(sent.ref);
    }
    if (aid) this.aid.set(aid);
    // Someone who left the family since is no longer in the plan.
    const here = new Set(this.record()?.display.members.map((m) => m.member_id));
    this.preparationFields.set({ ...plan, member_ids: plan.member_ids.filter((id) => here.has(id)) });
    if (!row) return;
    const now = this.assistance().find((a) => a.id === row.id) ?? row;
    if (now.state === 'follow_up_pending') {
      this.completing.set(now);
      this.completionSource.set(source);
      return;
    }
    // It is done, by that very save or by someone else's: nothing is unclear about it anymore.
    const mine = sent?.ref.kind === 'complete';
    if (mine) this.clearPending();
    this.notice.set(
      mine && now.completion_source === sent?.source?.trim()
        ? 'Your last save went through: that follow-up is marked done.'
        : 'Someone already marked that follow-up done, so what you typed for it wasn’t needed.',
    );
  }
  private clearProtected() {
    this.typed.keep();
    // A save without an answer is kept with what was typed for it, or gone with it.
    this.pending = null;
    this.held.set(null);
    this.unread.set(false);
    this.context.set(null);
    this.loaded.set([]);
    this.next.set(null);
    this.listed.set(false);
    this.query.set('');
    this.record.set(null);
    this.latest.set(null);
    this.assistance.set([]);
    this.assistanceNext.set(null);
    this.requests.set([]);
    this.requestNext.set(null);
    this.history.set([]);
    this.historyNext.set(null);
    this.assistanceHistory.set([]);
    this.assistanceHistoryNext.set(null);
    this.assistanceHistoryId.set('');
    this.preparation.set(null);
    this.recovered.set(null);
    this.recoveryInput.set('');
    this.receipt.set(null);
    this.clearActions();
  }
  /** N14: the address leads to no family: `app-not-here` in place of the page, with the way back to the families. */
  readonly missing = signal(false);
  private reset() {
    this.missing.set(false);
    this.generation++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearProtected();
    this.restoreRef();
    this.busy.set(false);
    this.error.set('');
    this.notice.set('');
    this.conflict.set(false);
    this.readRequired.set(false);
  }
  private async run(task: (g: number) => Promise<void>) {
    if (this.busy()) return;
    const g = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await task(g);
    } catch (e) {
      if (g === this.generation) {
        this.error.set(
          e instanceof ApiError ? describeError(e, EVAC_LABELS) : e instanceof Error ? e.message : 'The request could not be completed.',
        );
        // QA (10 Dec 2026): a broken family record (EVAC_ACCOUNT_BLOCKED) is a data problem, not lost access: say so
        // and keep the office list and choices on screen.
        if (e instanceof ApiError && [401, 403, 503].includes(e.status) && !DATA_PROBLEMS.includes(e.code)) {
          this.generation++;
          this.controller.abort();
          this.controller = new AbortController();
          this.clearProtected();
          this.restoreRef();
          this.busy.set(false);
          this.notice.set(
            'Your access or the server is not available right now, so the family details were hidden. Try again in a moment.',
          );
        }
      }
    } finally {
      if (g === this.generation) this.busy.set(false);
    }
  }
  can(action: string) {
    return can(this.access.current(), 'sakuna', 'Evacuee monitoring', action);
  }
  /** Check in a family opens the family search: only for someone who can also record the arrival there. */
  maySearch() {
    return checkInStart(this.access).endsWith('/checkin');
  }
  canWrite(action: string) {
    return (
      this.context()?.admission === 'unavailable' &&
      !this.access.viewingAs() &&
      this.can(action) &&
      !this.held() &&
      !this.pendingRef() &&
      !this.conflict() &&
      !this.readRequired()
    );
  }
  /** M5: turns the barangay names in scope into the ids the families carry. Nothing is listed until they are known. */
  private async readScope(names: string[] | null) {
    const seq = ++this.scopeSeq;
    if (names === null) {
      this.scopeIds.set(null);
      return;
    }
    this.scopeIds.set(new Set());
    try {
      const byName = await this.barangayIds.byName();
      if (seq === this.scopeSeq) this.scopeIds.set(new Set(names.map((n) => byName.get(n)).filter((id): id is string => !!id)));
    } catch {
      if (seq === this.scopeSeq)
        this.notice.set('The barangays in your access could not be read, so no family is listed. Refresh the page to try again.');
    }
  }
  private async initial() {
    if (this.view === 'unavailable') return;
    await this.run(async (g) => {
      if (this.view !== 'registry' && this.id) return this.readFamily(g);
      const c = await this.api.context(this.controller.signal);
      if (g !== this.generation) return;
      this.context.set(c);
      if (this.view === 'registry') {
        const p = await this.api.list(undefined, this.controller.signal);
        if (g === this.generation) this.showList(p, g);
      }
    });
  }
  /**
   * The family with its saved plan, on opening the page, Refresh, Try again and when the line comes back (A4, 25 Dec 2026).
   * What is on the screen stays until the new copy is here, and what was typed goes back on it.
   */
  private async readFamily(g: number) {
    const was = this.shown(),
      plan = this.preparation(),
      row = this.completing(),
      clash = this.conflict();
    this.unread.set(true);
    try {
      const c = await this.api.context(this.controller.signal);
      if (g !== this.generation) return;
      this.context.set(c);
      await this.loadFamily(g);
      if (g !== this.generation) return;
    } catch (e) {
      // `run()` says why; this says what is still on the screen.
      if (g === this.generation && was && this.shown() === was) this.notice.set(NOT_REFRESHED);
      throw e;
    }
    this.unread.set(false);
    const now = this.record();
    if (!now || !this.typed.bringBack() || this.notice()) return;
    // What was typed now saves on the newer version, so the page says when that is not the one it was typed on.
    const changed =
      !!was &&
      (was.aggregate.version !== now.aggregate.version ||
        (!!plan && plan.version !== this.preparation()?.version) ||
        (!!row && !!this.completing() && row.version !== this.completing()?.version));
    if (this.pendingRef()) {
      // The newer version may be that very save: nothing here is saved as new until it is clear.
      if (!was || changed) this.notice.set(this.canRetry() ? SEND_AGAIN : CHECK_FIRST);
    } else if (clash) this.notice.set('What you typed is kept on the newer version. Check it, then save it.');
    else if (changed)
      this.notice.set('This family’s record changed in the meantime. What you typed is kept on the newer version. Check it, then save it.');
    else if (!was) this.notice.set('What you typed before is back. Check it, then save it.');
  }
  private applyPreparation(d: EvacPreparation) {
    if (
      d.aggregate_id !== this.id ||
      d.purpose === 'receipt' ||
      d.placement !== null ||
      d.transfer_id !== null ||
      d.consumed_at ||
      d.confirmation !== null
    )
      throw Error('This plan isn’t for an arrival or departure, so there’s nothing to do here.');
    this.preparation.set(d);
    this.preparationFields.set({
      purpose: d.purpose,
      member_ids: [...d.member_ids],
      placement: null,
      transfer_id: null,
      destination: d.destination,
      follow_up: d.follow_up,
    });
    this.typed.settled();
  }
  /**
   * The family, its assistance, its requests and the plan being edited, all at once from the server: a plan that couldn't be
   * read never leaves an empty form that saves over it (A4, 25 Dec 2026). What is on screen stays until the new copy
   * arrives, so the family stays in view (test matrix D7.5, 24 Dec 2026: the page went blank under "Working…" and "Check
   * what was saved" until the next load). `saved`: read after a good save.
   */
  private async loadFamily(g: number, saved = false) {
    const id = this.id;
    if (!id) return;
    let c: EvacBundle;
    try {
      c = await this.api.get(id, this.controller.signal);
    } catch (e) {
      if (saved || !noSuchRecord(e)) throw e;
      if (g !== this.generation) return;
      this.record.set(null);
      this.held.set(null);
      this.missing.set(true);
      return;
    }
    if (g !== this.generation) return;
    this.missing.set(false);
    const [a, r, plan] = await Promise.all([
      this.api.assistance(id, undefined, this.controller.signal),
      this.api.requests(id, undefined, this.controller.signal),
      this.view === 'preparation' && this.draftId ? this.api.preparation(this.draftId, this.controller.signal) : null,
    ]);
    if (g !== this.generation) return;
    this.record.set(c);
    this.held.set(null);
    if (this.notice() === NOT_REFRESHED) this.notice.set('');
    this.assistance.set(a.items);
    this.assistanceNext.set(a.next_cursor);
    this.requests.set(r.items);
    this.requestNext.set(r.next_cursor);
    this.latest.set(null);
    this.history.set([]);
    this.historyNext.set(null);
    this.assistanceHistory.set([]);
    this.assistanceHistoryNext.set(null);
    this.assistanceHistoryId.set('');
    this.conflict.set(false);
    this.readRequired.set(false);
    // A save without an answer goes away and comes back with what was typed for it (`putBack`).
    const typed = this.typed.dirty();
    this.typed.keep();
    if (typed) this.pending = null;
    this.clearActions();
    if (plan) this.applyPreparation(plan);
  }
  /** The save as it was typed, under its own reference: the same call the first time and when it is tried again. */
  private post({ ref, id, version, aid, plan, edit, source = '' }: Sent): Promise<unknown> {
    const key: EvacKey = { client_uuid: ref.uuid, expected_version: version };
    if (aid) return this.api.recordAssistance(id, aid, key);
    if (plan) return edit ? this.api.editPreparation(id, plan, key) : this.api.createPreparation(id, plan, key);
    return this.api.completeAssistance(id, source, key);
  }
  /** `again`: the same save sent once more, after its first sending got no clear answer. */
  private async send(g: number, p: Sent, again = false) {
    const key = this.storageKey(),
      family = this.shown()?.display.family_name;
    let result: unknown;
    try {
      result = await this.post(p);
    } catch (e) {
      // The server said no, so nothing was saved and nothing waits to be checked (A4, 25 Dec 2026: the reference it left
      // behind locked every form after a Refresh or a reload), also when its page was left before the answer. Only an
      // unknown outcome (no answer, a time-out, a server failure) keeps the save reference.
      const no = isStaleWrite(e) || (refused(e) && !(again && saysNothing(e)));
      if (no) this.forget(key, p.ref.uuid);
      if (g !== this.generation) {
        // The page doesn't show that family anymore, or its line dropped: the person still learns it, if it is still them.
        if (no && key === this.storageKey())
          this.toasts.error(
            'Nothing was saved for ' + (family ?? 'that family') + ': your last save was refused. ' + describeError(e, EVAC_LABELS),
          );
      } else if (isStaleWrite(e)) {
        // A newer version on the server (VERSION_CONFLICT, EVAC_SOURCE_CHANGED): compare, then keep or discard the input.
        this.conflict.set(true);
        return;
      } else if (no && p.ref.kind === 'assistance' && ![401, 403].includes((e as ApiError).status)) {
        // Test matrix D7.1/D7.2 (24 Dec 2026): a refusal never reads as an unclear save and never locks the form: what was
        // typed stays, and the form says what to fix.
        this.aidProblem.set(describeError(e, EVAC_LABELS));
        revealAlert(this.host, this.injector);
        return;
      }
      throw e;
    }
    if (g !== this.generation) return;
    const kind = p.ref.kind;
    this.clearPending();
    this.clearActions();
    this.toasts.success(
      kind === 'preparation' ? 'Preparation saved.' : kind === 'complete' ? 'Assistance marked complete.' : 'Assistance recorded.',
    );
    if (kind === 'preparation') {
      const d = result as EvacPreparation;
      this.receipt.set({ uuid: p.ref.uuid, id: d.id, version: d.version, kind });
      await this.router.navigate(['/sakuna/evacuee-monitoring/preparation', this.id, 'draft', d.id]);
      if (g === this.generation) {
        // The plan is saved: when it can't be read again, the server's answer to the save is shown, never an empty form.
        const fresh = await this.api.preparation(d.id, this.controller.signal).catch((e) => {
          if (e instanceof ApiError && [401, 403, 503].includes(e.status)) throw e;
          return d;
        });
        if (g === this.generation) this.applyPreparation(fresh);
      }
      return;
    }
    // Test matrix D7.5: the toast is the note; the family and its assistance list stay on screen while they are read again.
    const a = result as EvacAssistance;
    this.receipt.set({ uuid: p.ref.uuid, id: a.id, version: a.version, kind });
    this.readRequired.set(true);
    this.unread.set(true);
    await this.loadFamily(g, true);
    if (g === this.generation) this.unread.set(false);
  }
  private write(kind: Kind, save: Omit<Sent, 'ref'>, plan?: PlanMark) {
    if (this.pendingRef() || this.conflict() || this.readRequired()) return Promise.resolve();
    const p: Sent = { ref: { uuid: crypto.randomUUID(), kind, ...(plan && { plan }) }, ...save };
    return this.run(async (g) => {
      this.remember(p.ref);
      this.pending = p;
      await this.send(g, p);
    });
  }
  saveAssistance() {
    const c = this.record();
    if (!c || !c.identity_current || !this.canWrite('Record evacuee assistance')) return;
    const miss = this.aidMissing();
    if (miss.length) {
      this.error.set('');
      this.aidTried.set(true);
      this.aidProblem.set('Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.');
      revealAlert(this.host, this.injector);
      return;
    }
    this.aidTried.set(false);
    this.aidProblem.set('');
    // D7.2: "When" is a Manila date and time from the picker, sent with its +08:00 offset.
    const f = { ...structuredClone(this.aid()), occurred_at: aidTime(this.aid().occurred_at)! };
    if (f.private_note && !this.can('View evacuee needs')) return;
    this.write('assistance', { id: c.aggregate.id, version: c.aggregate.version, aid: f });
  }
  chooseCompletion(a: EvacAssistance) {
    if (!this.canWrite('Record evacuee assistance')) return;
    this.completing.set(a);
    this.completionSource.set('');
  }
  complete() {
    const a = this.completing(),
      source = this.completionSource();
    if (!a || !source.trim() || !this.canWrite('Record evacuee assistance') || (a.private_note && !this.can('View evacuee needs'))) return;
    this.write('complete', { id: a.id, version: a.version, source });
  }
  setAid(key: keyof EvacAssistanceFields, value: string) {
    if (!this.pendingRef() && !this.busy()) this.aid.update((f) => ({ ...f, [key]: value }));
  }
  setPreparation(key: 'purpose' | 'destination' | 'follow_up', value: string) {
    if (key === 'purpose' && !['arrival', 'departure'].includes(value)) return;
    if (!this.pendingRef() && !this.busy()) this.preparationFields.update((f) => ({ ...f, [key]: value }));
  }
  selectMember(id: string, selected: boolean) {
    if (!this.pendingRef() && !this.busy())
      this.preparationFields.update((f) => ({
        ...f,
        member_ids: selected ? [...new Set([...f.member_ids, id])] : f.member_ids.filter((x) => x !== id),
      }));
  }
  savePreparation() {
    const c = this.record(),
      draft = this.preparation();
    if (!c || !c.identity_current || !this.canWrite('Manage evacuation') || !this.preparationFields().member_ids.length) return;
    const f = structuredClone(this.preparationFields());
    f.placement = null;
    f.transfer_id = null;
    const to = draft ?? c.aggregate;
    this.write(
      'preparation',
      { id: to.id, version: to.version, plan: f, edit: !!draft },
      { family: c.aggregate.id, draft: draft?.id ?? null, version: to.version, since: c.server_time },
    );
  }
  retry() {
    const p = this.pending;
    if (!p || this.conflict() || this.access.viewingAs() || !this.context()) return;
    void this.run((g) => this.send(g, p, true));
  }
  canRetry() {
    return !!this.pending && !this.conflict() && !this.access.viewingAs() && !!this.context();
  }
  /** A plan still typed on this page goes out again instead (Try the same save again), which also opens it. */
  recoverySupported() {
    return this.pendingRef()?.kind !== 'preparation' || !this.pending;
  }
  /** The page of the plan that still waits, while another one is open: it is checked there. */
  readonly planElsewhere = computed(() => {
    const p = this.pendingRef()?.plan;
    if (!p || (this.view === 'preparation' && this.id === p.family && (this.draftId ?? null) === p.draft)) return null;
    return ['/sakuna/evacuee-monitoring/preparation', p.family, ...(p.draft ? ['draft', p.draft] : [])];
  });
  /**
   * A plan's save with no clear answer, once what was typed is gone (25 Dec 2026: after a reload nothing could be saved for any
   * family until the tab was closed). The server keeps receipts for assistance only, so the plan itself is looked for. A first
   * save that still comes in later does no harm beside a second one: a plan holds no room and counts nobody.
   */
  private checkPlan(m: PlanMark) {
    if (this.planElsewhere() || this.access.viewingAs()) return;
    void this.run(async (g) => {
      const { saved } = await askSaved(
        'NOT_FOUND',
        () => this.findPlan(m),
        () => this.api.get(m.family, this.controller.signal),
      );
      if (g !== this.generation) return;
      this.clearPending();
      if (!saved) {
        this.notice.set('It was not saved. Enter it again, then save.');
        this.toasts.info(this.notice());
      } else if ('member_ids' in saved) {
        this.applyPreparation(saved);
        this.notice.set('Found what was saved. Nothing was saved again.');
        this.toasts.success('It was saved. Nothing was saved twice.');
      } else {
        this.notice.set(
          `The plan was saved on ${this.when(saved.created_at)}, but it can’t be opened from here. If you still need it, enter it again and save.`,
        );
        this.toasts.info(this.notice());
      }
    });
  }
  /**
   * The plan as that save changed it, or the line in the family's history that says it was made; else the server's "not found".
   * A check-in the same person began since leaves the same line. The advice is right then too: enter the plan again if needed.
   */
  private async findPlan(m: PlanMark): Promise<EvacPreparation | EvacHistory> {
    if (m.draft) {
      const now = await this.api.preparation(m.draft, this.controller.signal);
      if (now.version > m.version) return now;
    } else {
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const p = await this.api.history(m.family, cursor, this.controller.signal);
        const line = p.items.find(
          (h) =>
            h.action === 'draft_create' &&
            h.acting_person_id === this.access.current().id &&
            h.snapshot.version === m.version &&
            Date.parse(h.created_at) >= Date.parse(m.since),
        );
        if (line) return line;
        cursor = p.next_cursor ?? undefined;
        if (cursor && seen.has(cursor)) throw Error('The list kept repeating, so it’s still unclear what was saved. Try again.');
        if (cursor) seen.add(cursor);
      } while (cursor);
    }
    throw new ApiError(404, 'NOT_FOUND', 'No plan under that save');
  }
  recover() {
    const ref = this.pendingRef(),
      uuid = ref?.uuid ?? this.recoveryInput().trim();
    if (ref?.plan) return this.checkPlan(ref.plan);
    if (!uuidPattern.test(uuid)) {
      this.notice.set(
        uuid
          ? 'That save reference isn’t complete. Check it, then try again.'
          : 'Type the save reference first, then check what was saved.',
      );
      return;
    }
    if (!this.recoverySupported() || !this.can('Record evacuee assistance') || this.access.viewingAs()) return;
    void this.run(async (g) => {
      const ask = () => this.api.command(uuid, this.controller.signal),
        id = this.id,
        answer = ref
          ? await askSaved('NOT_FOUND', ask, async () => {
              // Read only to be sure the server answers this person; the page itself keeps what is typed.
              if (id) await this.api.get(id, this.controller.signal);
              else await this.api.context(this.controller.signal);
            })
          : { saved: await ask() };
      if (g !== this.generation) return;
      if (answer.saved === null) {
        // It never arrived (review of 25 Dec 2026, no. 1). What was typed stays, on the version it was typed on.
        this.clearPending();
        this.notice.set('It was not saved. Check the details, then save it again.');
        this.toasts.info(this.notice());
        return;
      }
      const receipt = answer.saved;
      const current = await this.api.get(receipt.aggregate_id, this.controller.signal);
      if (g !== this.generation) return;
      if (receipt.client_uuid !== uuid || receipt.kind !== 'assistance') throw Error('That save reference doesn’t match this assistance.');
      let cursor: string | undefined;
      let found: EvacAssistance | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < 20; page++) {
        const p = await this.api.assistance(receipt.aggregate_id, cursor, this.controller.signal);
        if (g !== this.generation) return;
        found = p.items.find((a) => a.id === receipt.result_id);
        if (found || !p.next_cursor) break;
        if (seen.has(p.next_cursor) || p.next_cursor === cursor)
          throw Error('The list kept repeating, so it’s still unclear what was saved. Try again.');
        seen.add(p.next_cursor);
        cursor = p.next_cursor;
      }
      if (!found) throw Error('The save was found, but the current assistance couldn’t be loaded. Try again.');
      this.recovered.set({ receipt, current, assistance: found });
      if (ref) {
        this.clearPending();
        this.clearActions();
        // What was typed for it is saved. If the page had put it away, it must not come back as text to save (check of
        // round 3, 25 Dec 2026: the next Refresh filled the form with it again).
        this.injector.get(TypedKeep).take(this.access.current().id, formKey('family', receipt.aggregate_id));
        this.conflict.set(false);
        // That family is read again with everything it needs, so the next save can go out; another one is free at once.
        if (this.id === receipt.aggregate_id) {
          this.readRequired.set(true);
          await this.readFamily(g);
        }
      }
      this.notice.set('Found what was saved. Nothing was saved again.');
      this.toasts.success('It was saved. Nothing was saved twice.');
    });
  }
  compare() {
    if (!this.id) return;
    void this.run(async (g) => {
      const c = await this.api.get(this.id!, this.controller.signal);
      if (g === this.generation) this.latest.set(c);
    });
  }
  adoptLatest() {
    const c = this.latest();
    if (!c || this.pendingRef()) return;
    this.clearPending();
    this.clearActions();
    this.record.set(c);
    this.latest.set(null);
    this.conflict.set(false);
    this.readRequired.set(true);
    this.refreshFamily();
  }
  refreshFamily() {
    if (this.busy() || !this.id) return;
    this.notice.set('');
    void this.run((g) => this.readFamily(g));
  }
  refreshRegistry(more = false) {
    if (this.busy()) return;
    // P3-7 (26 Dec 2026): the families stay until the new list is in, also when it can't be read: the list then says so.
    if (!more) this.stale.set(this.listed());
    void this.run(async (g) => {
      const context = await this.api.context(this.controller.signal);
      if (g !== this.generation) return;
      this.context.set(context);
      const p = await this.api.list(more ? (this.next() ?? undefined) : undefined, this.controller.signal);
      if (g === this.generation) {
        if (!more) return this.showList(p, g);
        this.loaded.update((all) => [...all, ...p.items]);
        this.next.set(p.next_cursor);
        void this.readFilterNames(g);
      }
    });
  }
  /** The first page of the list, just read. */
  private showList(p: { items: EvacBundle[]; next_cursor: string | null }, g: number) {
    this.loaded.set(p.items);
    this.next.set(p.next_cursor);
    this.listed.set(true);
    this.listedAt.set(new Date().toISOString());
    this.stale.set(false);
    void this.readFilterNames(g);
  }
  loadAssistance() {
    if (!this.id) return;
    void this.run(async (g) => {
      const p = await this.api.assistance(this.id!, this.assistanceNext() ?? undefined, this.controller.signal);
      if (g === this.generation) {
        this.assistance.set(this.mergePage(this.assistance(), p.items, this.assistanceNext() ?? undefined, p.next_cursor));
        this.assistanceNext.set(p.next_cursor);
      }
    });
  }
  /**
   * C10 (25 Dec 2026): when a request for help was answered: the first help given to the family in or after the minute it was
   * sent ("When" on the form has no seconds). Help given before it and typed in later answers nothing, and neither does help
   * already on record when it came in, also in the same minute (26 Dec 2026). '' while none of the records read so far is an
   * answer.
   */
  answeredAt(r: EvacRequest): string {
    const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
    return (
      this.assistance()
        .filter((a) => minute(a.occurred_at) >= minute(r.created_at) && Date.parse(a.created_at) >= Date.parse(r.created_at))
        .map((a) => a.occurred_at)
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? ''
    );
  }
  loadRequests() {
    if (!this.id) return;
    void this.run(async (g) => {
      const p = await this.api.requests(this.id!, this.requestNext() ?? undefined, this.controller.signal);
      if (g === this.generation) {
        this.requests.set(this.mergePage(this.requests(), p.items, this.requestNext() ?? undefined, p.next_cursor));
        this.requestNext.set(p.next_cursor);
      }
    });
  }
  loadHistory(more = false) {
    if (!this.id) return;
    void this.run(async (g) => {
      const p = await this.api.history(this.id!, more ? (this.historyNext() ?? undefined) : undefined, this.controller.signal);
      if (g === this.generation) {
        this.history.set(
          this.mergePage(more ? this.history() : [], p.items, more ? (this.historyNext() ?? undefined) : undefined, p.next_cursor),
        );
        this.historyNext.set(p.next_cursor);
      }
    });
  }
  loadAssistanceHistory(a: EvacAssistance, more = false) {
    void this.run(async (g) => {
      const p = await this.api.assistanceHistory(
        a.id,
        more ? (this.assistanceHistoryNext() ?? undefined) : undefined,
        this.controller.signal,
      );
      if (g === this.generation) {
        this.assistanceHistoryId.set(a.id);
        this.assistanceHistory.set(
          this.mergePage(
            more ? this.assistanceHistory() : [],
            p.items,
            more ? (this.assistanceHistoryNext() ?? undefined) : undefined,
            p.next_cursor,
          ),
        );
        this.assistanceHistoryNext.set(p.next_cursor);
      }
    });
  }
  private mergePage<T extends { id: string }>(previous: T[], items: T[], requested?: string, next?: string | null) {
    if (requested && next === requested) throw Error('The page cursor repeated. Refresh from the beginning.');
    const ids = new Set(previous.map((i) => i.id));
    for (const item of items) {
      if (ids.has(item.id)) throw Error('The page changed or repeated a record. Refresh from the beginning.');
      ids.add(item.id);
    }
    return [...previous, ...items];
  }
}
