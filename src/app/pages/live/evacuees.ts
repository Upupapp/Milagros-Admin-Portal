import { plainKey } from '../../core/plain-words';
import { CentreSummary } from './centre-summary';
import { EvacueeNeeds } from './evacuee-needs';
import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels, describeError } from '../../core/api-client';
import { plural } from '../../core/overview';
import { familyNeeds } from '../../core/family-needs';
/** E2E1-06: a refused form names its fields by their visible labels (the assistance form's fields body). */
export const EVAC_LABELS: FieldLabels = {
  '/fields/kind': 'Assistance kind',
  '/fields/provider': 'Recorded provider',
  '/fields/occurred_at': 'Performed at',
  '/fields/follow_up': 'Required follow-up',
  '/fields/citizen_summary': 'Citizen-safe summary',
  '/fields/private_note': 'Private staff note',
};
import { loadApiSession } from '../../core/session';
import {
  EvacuationApi,
  EvacContext,
  EvacIdentity,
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
  nameSearchQ,
} from '../../core/evacuation-api';
import { parseFamilyRecordLocator, LocatorInputMode } from '../../core/family-record-locator';
import { validFamilyIdentity } from '../../core/family-record-validation';
import { FamilyRecordCapture } from '../family-record-capture';
import { OfficeAssignmentHint } from './office-access';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from '../board/sakuna-chips';
import { OPS_BOARD_STYLES } from '../board/ops-board';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { revealPart } from '../reveal-alert';
type Kind = 'registration' | 'assistance' | 'complete' | 'preparation';
interface PendingRef {
  uuid: string;
  kind: Kind;
}
/** Pages one name search reads, at the server's largest page (50): up to 2,000 families before it asks to go on. */
const SEARCH_PAGES = 40;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blankAid = (): EvacAssistanceFields => ({
  kind: '',
  provider: '',
  occurred_at: '',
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
 * Each member's center and room are on Record physical departure (Check out).
 */
export function physicalStateLine(state: EvacBundle['aggregate']['state']): string {
  const c = physicalCounts(state);
  if (c.none) return 'Registered · not checked in';
  const parts = [
    c.present ? plural(c.present, 'member', 'members') + ' checked in' : '',
    c.inTransit ? plural(c.inTransit, 'member', 'members') + ' in transit' : '',
    c.departed ? plural(c.departed, 'member', 'members') + ' checked out' : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'A transfer is on record';
}

@Component({
  selector: 'app-live-evacuees',
  imports: [FormsModule, RouterLink, FamilyRecordCapture, OfficeAssignmentHint, CentreSummary, EvacueeNeeds, PageFrame, BoardTabs, Icon],
  templateUrl: './evacuees.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    'pre{white-space:pre-wrap;overflow-wrap:anywhere}.stack{min-width:0}.reference{overflow-wrap:anywhere} input,textarea,select{max-width:100%}.btn{white-space:normal;overflow-wrap:anywhere;min-width:0}',
    BOARD_STYLES + SAKUNA_BOARD_STYLES + OPS_BOARD_STYLES + '.fam .btn{min-height:var(--ctl)}',
    // Family lookup B and Family registry A (owner, 8 Dec 2026).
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
    .lrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
    .lfield { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .lfield select { width: auto; min-width: 16rem; min-height: var(--ctl); }
    .sbox { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); padding: var(--s-1); border-radius: var(--r-md); border: 1px solid var(--brand); background: var(--white); }
    .sinput { flex: 1 1 14rem; display: flex; align-items: center; gap: var(--s-2); padding-left: var(--s-3); color: var(--muted); min-width: 0; }
    .sbox .sinput input:not([type='checkbox']) { min-height: var(--ctl); border: 0; padding: 0; background: none; }
    .sbox .btn { min-height: var(--ctl); }
    .sbox.off { border-color: var(--line); background: var(--slate-50); }
    .sbox .sinput input:disabled { color: var(--muted); cursor: not-allowed; }
    .lsplit { display: grid; grid-template-columns: minmax(16rem, 2fr) minmax(0, 3fr); gap: var(--s-4); align-items: start; }
    .fsplit { display: grid; grid-template-columns: minmax(17rem, 2fr) minmax(0, 3fr); gap: var(--s-4); align-items: start; }
    @media (max-width: 1000px) { .lsplit, .fsplit { grid-template-columns: minmax(0, 1fr); } }
    .flist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .fpick { width: 100%; display: flex; align-items: center; gap: var(--s-3); min-height: var(--ctl-lg); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
    .fpick .t { flex: 1; font-weight: 500; }
    .fpick .s { font-size: var(--fs-xs); color: var(--muted); }
    .fpick .dot { width: var(--s-4); height: var(--s-4); border-radius: var(--r-pill); border: 2px solid var(--muted); flex: none; }
    .fpick.on { border-color: var(--brand); background: var(--brand-50); }
    .fpick.on .dot { border: 5px solid var(--brand); }
    .fold.quiet { margin: 0; } .fold.quiet:not([open]) > summary h2 { font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); } .fold.quiet:not([open]) > summary { justify-content: flex-start; gap: var(--s-2); padding: var(--s-2) 0; } .fold.quiet:not([open]) > summary::after { margin-left: 0; }
    .hint { padding-top: var(--s-2); border-top: 1px solid var(--line); }
    .fname { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .fname .bnote { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .chips li { padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--brand-wash); font-size: var(--fs-sm); }
    .lact { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .lact .check { flex: 1 1 16rem; min-height: 0; }
    .fam { position: sticky; top: var(--s-4); }
    .fstate { margin: 0; padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-sm); align-self: flex-start; }
    .sub { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    .mlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .mlist li { display: flex; align-items: center; gap: var(--s-2); }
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
    .fsteps { display: flex; flex-direction: column; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .fsteps .btn { justify-content: center; text-align: center; }
    .aidform > summary { list-style: none; align-self: flex-start; display: inline-flex; }
    .aidform > summary::-webkit-details-marker { display: none; }
    .aidform[open] > summary { margin-bottom: var(--s-3); }
    .agrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: var(--s-3); }
    .agrid textarea { min-height: var(--ctl-lg); }
    .arow { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); }
    .arow h3 { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; }
    .arow p { margin: 0; }
    .links { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); }`,
  ],
})
export class LiveEvacuees {
  readonly w = plainKey;
  readonly when = dateTime;
  /** "1 current member", "3 current members". */
  readonly plural = plural;
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private api = inject(EvacuationApi);
  /** Sakuna v2 §3: the centre summary shows here only for people who cannot open the centre directory, so no one sees it twice. */
  readonly canOpenCentreDirectory = computed(() => canOpenSub(this.access.current(), 'sakuna', 'centre-profiles'));
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroy = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  readonly view = this.route.snapshot.data['view'] as 'registry' | 'identity' | 'family' | 'preparation' | 'unavailable';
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
      ? 'Family identity registry'
      : this.view === 'identity'
        ? 'Register a family identity'
        : this.view === 'preparation'
          ? 'Arrival / departure preparation'
          : this.view === 'family'
            ? 'Family registry and assistance'
            : 'Arrival, transfer and checkout aren’t available';
  readonly chips = computed(() => groupChips('evacuation-centres', this.access.current()));
  /** The registry's selected row (the first until one is picked). */
  readonly pickedId = signal('');
  readonly picked = computed(() => this.rows().find((c) => c.aggregate.id === this.pickedId()) ?? this.rows()[0] ?? null);
  stateText(c: EvacBundle) {
    return physicalStateLine(c.aggregate.state);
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
      const changed = this.rows().filter((c) => !c.identity_current).length;
      return this.context() && this.listed()
        ? [
            { label: 'Registered identities', value: more(this.rows().length, this.next()) },
            { label: 'Identity changed', value: String(changed), tone: changed ? 'warning' : undefined },
          ]
        : [];
    }
    const c = this.record();
    if (!c) return [];
    return [
      { label: 'Current members', value: String(c.display.members.length) },
      { label: 'Assistance records', value: more(this.assistance().length, this.assistanceNext()) },
      { label: 'Resident requests', value: more(this.requests().length, this.requestNext()), tone: 'info' },
    ];
  });
  readonly context = signal<EvacContext | null>(null);
  readonly offices = signal<{ id: string; name: string }[]>([]);
  readonly officeNext = signal<string | null>(null);
  readonly office = signal('');
  readonly identities = signal<EvacIdentity[]>([]);
  readonly identityNext = signal<string | null>(null);
  /**
   * Round 9 (11 Dec 2026): the name (`q`) the families after the first page were read with, '' when read unfiltered.
   * `identityNext` goes on from there under that name only: a server that filters by it skipped the families between.
   */
  readonly listQuery = signal('');
  /**
   * More families can be read: the list goes on, or it was read under another name than the one wanted now (typed, or
   * none), so it reads again from the start.
   */
  readonly moreToRead = computed(() => !!this.identityNext() || (!!this.listQuery() && this.listQuery() !== nameSearchQ(this.nameQuery())));
  /** QA (10 Dec 2026): families the backend left out of the picker (no sign-in, blocked account, record to correct). */
  readonly identitiesUnavailable = signal(0);
  /** The family list itself failed to load, so "no families" would be wrong. */
  readonly identitiesFailed = signal(false);
  readonly identity = signal<EvacIdentity | null>(null);
  readonly reviewed = signal(false);
  readonly rows = signal<EvacBundle[]>([]);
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
  readonly working = computed(() => this.busy() && !(this.view === 'registry' && this.listing()));
  readonly record = signal<EvacBundle | null>(null);
  /** The family's recorded support needs in plain words (no ids or codes); null when there is nothing to show. */
  readonly needs = computed(() => {
    const c = this.record();
    return c ? familyNeeds(c.private_needs, c.display.members) : null;
  });
  readonly latest = signal<EvacBundle | null>(null);
  readonly aid = signal(blankAid());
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
  readonly pendingRef = signal<PendingRef | null>(null);
  readonly recoveryInput = signal('');
  readonly recovered = signal<{ receipt: EvacCommandReceipt; current: EvacBundle; assistance: EvacAssistance } | null>(null);
  readonly receipt = signal<{ uuid: string; id: string; version: number; kind: Kind } | null>(null);
  readonly conflict = signal(false);
  readonly readRequired = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly locatorEpoch = signal(0);
  readonly locator = signal('');
  readonly locatorMode = signal<LocatorInputMode>('manual');
  readonly locatorNotice = signal('');
  readonly registryMatch = signal<EvacBundle | null>(null);
  readonly registryChecked = signal(false);
  /** E2E 11 Dec 2026: what the last name search read, so the list says how far it looked. */
  readonly searchNote = signal('');
  /** E2E 11 Dec 2026: Register was refused because the family is already registered; the review links to that registration. */
  readonly familyExists = signal(false);
  private generation = 0;
  private controller = new AbortController();
  private pending: { ref: PendingRef; execute: () => Promise<unknown> } | null = null;
  private knownConflict = false;
  private locatorHidden = () => {
    if (document.hidden && this.view === 'identity') {
      this.generation++;
      this.controller.abort();
      this.controller = new AbortController();
      this.busy.set(false);
      this.identity.set(null);
      this.identities.set([]);
      this.listQuery.set('');
      this.reviewed.set(false);
      this.clearLocatorFields();
      this.notice.set(
        this.pendingRef()
          ? 'The family details were hidden. Your unfinished save is still kept.'
          : 'The family details were hidden while you were away. Open the family again.',
      );
    }
  };
  private clearLocatorFields() {
    this.locatorEpoch.update((e) => e + 1);
    this.locator.set('');
    this.locatorMode.set('manual');
    this.locatorNotice.set('');
    this.registryMatch.set(null);
    this.registryChecked.set(false);
    this.searchNote.set('');
    this.familyExists.set(false);
  }
  private async locatorRead<T>(request: Promise<T>): Promise<T> {
    try {
      return await request;
    } catch (e) {
      if (e instanceof ApiError) throw new ApiError(e.status, e.code, 'The family couldn’t be loaded. Check your access and try again.');
      throw Error('The family couldn’t be loaded. Reconnect and try again.');
    }
  }
  canLocate() {
    return (
      !!this.context() &&
      !this.access.viewingAs() &&
      this.access.signedIn()?.id === this.access.current().id &&
      this.can('View') &&
      this.can('Register evacuees')
    );
  }
  /** Why the family lookup is locked, in one plain line; '' while it is open or the access is still loading. */
  locateBlocked() {
    if (!this.context() || this.canLocate()) return '';
    return this.access.viewingAs() || this.access.signedIn()?.id !== this.access.current().id
      ? 'You are viewing as another person. Return to your own account to register evacuees.'
      : "Your account can't register evacuees. Ask an administrator for the Register evacuees permission.";
  }
  updateLocator(value: string) {
    if (this.busy() || this.pendingRef()) return;
    this.locatorEpoch.update((e) => e + 1);
    this.identity.set(null);
    this.reviewed.set(false);
    this.registryMatch.set(null);
    this.registryChecked.set(false);
    this.locator.set(value.slice(0, 256));
    this.locatorMode.set('manual');
    this.locatorNotice.set('');
    this.searchNote.set('');
    this.familyExists.set(false);
    this.error.set('');
  }
  scannedLocator(value: string) {
    if (this.busy() || this.pendingRef()) return;
    const parsed = parseFamilyRecordLocator(value, 'scan');
    this.updateLocator('');
    if (!parsed.ok) {
      this.locatorNotice.set(
        parsed.reason === 'manual_entry_required'
          ? 'A bare family ID must be entered in the labeled manual field. This QR was not accepted.'
          : 'This QR code isn’t a family reference. Type the family reference or name instead.',
      );
      return;
    }
    this.locator.set(parsed.readable);
    this.locatorMode.set('scan');
    this.locatorNotice.set('Reference found. Check the family for your office.');
  }
  clearLocator() {
    if (this.busy() || this.pendingRef()) return;
    this.updateLocator('');
  }
  lookupLocator() {
    if (this.busy() || this.pendingRef() || !this.office() || !this.canLocate()) return;
    const parsed = parseFamilyRecordLocator(this.locator(), this.locatorMode());
    this.identity.set(null);
    this.reviewed.set(false);
    this.registryMatch.set(null);
    this.registryChecked.set(false);
    if (!parsed.ok) {
      this.error.set('Enter the full MLG-EVAC-FAMILY1: reference, or the family ID on its own. Other codes and links are not supported.');
      return;
    }
    const office = this.office();
    void this.run(async (g) => {
      const f = await this.locatorRead(this.api.identity(parsed.family_id, office, this.controller.signal));
      if (g !== this.generation || office !== this.office()) return;
      if (!validFamilyIdentity(f, parsed.family_id))
        throw Error('The family’s details couldn’t be checked, so nothing can be done with it yet. Try again.');
      this.identity.set(f);
      this.locatorNotice.set('Current family record loaded.');
    });
  }
  /** The assistance form opens by itself while it holds typed input, so retained input is never hidden. */
  readonly aidStarted = computed(() => Object.values(this.aid()).some((v) => !!String(v ?? '').trim()));
  /**
   * Family lookup B (owner, 8 Dec 2026): one box takes a reference or a family name. A full reference or family ID is
   * checked as one record (Check); anything else filters the families already loaded for the chosen office, by name.
   */
  readonly nameQuery = computed(() => {
    const q = this.locator().trim();
    return q && this.locatorMode() === 'manual' && !parseFamilyRecordLocator(q, 'manual').ok ? q : '';
  });
  readonly familyMatches = computed(() => {
    const q = this.nameQuery().toLowerCase();
    return q ? this.identities().filter((f) => f.display.family_name.toLowerCase().includes(q)) : this.identities();
  });
  /** What the list says when no family shows: for a name, how many families were read and whether more remain. */
  readonly noMatchText = computed(() => {
    const n = this.identities().length;
    if (!this.nameQuery()) return 'No families for this office. Refresh, or enter the full reference.';
    if (this.moreToRead())
      return this.listQuery() && this.listQuery() === nameSearchQ(this.nameQuery())
        ? 'No match in the part of the list searched so far.'
        : 'No match in the ' + plural(n, 'family', 'families') + ' read so far.';
    // Read by name on the server: the families read are the ones it found, not every family, so no count is given.
    if (this.listQuery()) return 'No family in this office matches that name (searched every family).';
    return (
      'No family in this office matches that name (' +
      (n === 1 ? 'searched the only family' : 'searched all ' + plural(n, 'family', 'families')) +
      ').'
    );
  });
  /**
   * E2E 11 Dec 2026: a name only filtered the families already read, so a family on a later page was "not here" until
   * More families was pressed. This reads the next pages until a family matches or the list ends (SEARCH_PAGES at a
   * time), and says how far it read. Round 9 (11 Dec 2026): it also sends the name as `q`; a server that filters by it
   * sends only the families it finds (a page may be empty with more to come), one without it sends every family. Either
   * way the families shown are the ones whose name matches here (`familyMatches`), as before. A list read under another
   * name reads again from the start.
   */
  async searchFamilies() {
    const office = this.office(),
      q = nameSearchQ(this.nameQuery()),
      restart = !!this.listQuery() && this.listQuery() !== q;
    if (!this.nameQuery() || !office || !this.moreToRead() || this.busy() || this.pendingRef() || !this.canLocate()) return;
    this.identitiesFailed.set(false);
    this.locatorNotice.set('');
    await this.run(async (g) => {
      const seen = new Set<string>();
      let fresh = restart;
      for (let n = 0; n < SEARCH_PAGES && (fresh || !this.familyMatches().length); n++) {
        // An empty page with a cursor is not the end: a filtering server read its 200 families and found none there.
        const cursor = fresh ? undefined : this.identityNext();
        if (!fresh && (!cursor || seen.has(cursor))) break;
        if (cursor) seen.add(cursor);
        let p;
        try {
          p = await this.api.identities(office, cursor ?? undefined, this.controller.signal, 50, q);
        } catch (e) {
          if (g === this.generation && office === this.office()) this.identitiesFailed.set(true);
          throw e;
        }
        if (g !== this.generation || office !== this.office()) return;
        this.identities.update((x) => (fresh ? p.items : [...x, ...p.items]));
        this.identityNext.set(p.next_cursor);
        this.identitiesUnavailable.update((u) => (fresh ? 0 : u) + (p.unavailable ?? 0));
        this.listQuery.set(q);
        fresh = false;
      }
      // Read by name on the server, the families read are the ones it found, not how many it searched: no count then.
      const read = this.listQuery() ? 'part of the list' : plural(this.identities().length, 'family', 'families');
      this.searchNote.set(
        !this.identityNext()
          ? 'Searched every family for this office' + (this.listQuery() ? '.' : ' (' + read + ').')
          : this.familyMatches().length
            ? 'Searched ' + read + ' so far; more may match further on.'
            : 'Searched ' + read + ' so far. Search further to keep looking.',
      );
    });
  }
  /** Check: a reference is looked up as before; a name with one match opens that family's review, several ask for a pick. */
  check() {
    if (this.busy() || this.pendingRef() || !this.office() || !this.canLocate()) return;
    const matches = this.familyMatches();
    if (this.nameQuery() && !matches.length && this.moreToRead())
      return void this.searchFamilies().then(() => {
        if (this.familyMatches().length) this.check();
      });
    if (!this.nameQuery() || !matches.length) return this.lookupLocator();
    if (matches.length === 1) return this.chooseFamily(matches[0].family_id, this.nameQuery());
    this.error.set('');
    this.locatorNotice.set(matches.length + ' families match. Choose one in the list.');
  }
  findRegistry() {
    const f = this.identity();
    if (!f || this.busy() || this.pendingRef() || !this.canLocate()) return Promise.resolve();
    this.registryMatch.set(null);
    this.registryChecked.set(false);
    return this.run(async (g) => {
      let cursor: string | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < 20; page++) {
        const p = await this.locatorRead(this.api.list(cursor, this.controller.signal));
        if (g !== this.generation || this.identity() !== f) return;
        if (
          !p ||
          !Array.isArray(p.items) ||
          !p.items.every(
            (c) =>
              c &&
              c.aggregate &&
              uuidPattern.test(c.aggregate.id) &&
              uuidPattern.test(c.aggregate.family_id) &&
              uuidPattern.test(c.aggregate.household_id),
          ) ||
          !(p.next_cursor === null || (typeof p.next_cursor === 'string' && p.next_cursor.length > 0 && p.next_cursor.length <= 2000))
        )
          throw Error('The registry couldn’t be checked. Try again.');
        const found = p.items.find((c) => c && c.aggregate && c.aggregate.family_id === f.family_id);
        if (found) {
          if (
            found.aggregate.household_id !== f.household_id ||
            !uuidPattern.test(found.aggregate.id) ||
            !found.office ||
            typeof found.office.name !== 'string' ||
            !Number.isSafeInteger(found.aggregate.version) ||
            found.aggregate.version < 1
          )
            throw Error('The registration found doesn’t match this family. Check the family registry.');
          this.registryMatch.set(found);
          this.registryChecked.set(true);
          return;
        }
        if (!p.next_cursor) {
          this.registryChecked.set(true);
          return;
        }
        if (seen.has(p.next_cursor)) break;
        seen.add(p.next_cursor);
        cursor = p.next_cursor;
      }
      throw Error(
        'Not every registration could be checked. Look in the family registry before registering, so you don’t make a duplicate.',
      );
    });
  }
  /** The family on screen whose registration was already looked for: once each, so a failed look is not repeated by itself. */
  private autoChecked: EvacIdentity | null = null;
  openReviewedRegistry() {
    const c = this.registryMatch(),
      f = this.identity();
    if (c && f && c.aggregate.family_id === f.family_id && this.reviewed() && this.canLocate() && !this.busy() && !this.pendingRef())
      void this.router.navigate(['/sakuna/evacuee-monitoring/family', c.aggregate.id]);
  }
  refreshIdentityAccess() {
    if (this.busy() || this.pendingRef()) return;
    this.reset();
    void this.initial();
  }
  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      this.params();
      untracked(() => {
        this.reset();
        void this.initial();
      });
    });
    // Whether the family is already registered is looked up as soon as it is on screen (owner, 16 Dec 2026), not on a button.
    effect(() => {
      const f = this.identity();
      if (!f || this.busy() || this.pendingRef() || !this.canLocate()) return;
      untracked(() => {
        if (this.autoChecked === f || this.registryChecked() || this.familyExists()) return;
        this.autoChecked = f;
        void this.findRegistry();
      });
    });
    const offline = () => {
      this.generation++;
      this.controller.abort();
      this.controller = new AbortController();
      this.busy.set(false);
      this.recovered.set(null);
      this.record.set(null);
      this.rows.set([]);
      this.listed.set(false);
      this.latest.set(null);
      this.assistance.set([]);
      this.requests.set([]);
      this.history.set([]);
      this.assistanceHistory.set([]);
      this.identity.set(null);
      this.identities.set([]);
      this.listQuery.set('');
      this.clearLocatorFields();
      this.context.set(null);
      this.notice.set('You’re offline. Details are hidden until you reconnect and refresh. Your changes aren’t saved yet.');
    };
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', this.locatorHidden);
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller.abort();
      this.clearProtected();
      this.pending = null;
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', this.locatorHidden);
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
        const p = JSON.parse(raw);
        if (uuidPattern.test(p.uuid) && ['registration', 'assistance', 'complete', 'preparation'].includes(p.kind))
          this.pendingRef.set({ uuid: p.uuid, kind: p.kind });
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
    const key = this.storageKey();
    if (key) sessionStorage.removeItem(key);
    this.pendingRef.set(null);
    this.pending = null;
    this.knownConflict = false;
  }
  private clearActions() {
    this.aid.set(blankAid());
    this.completing.set(null);
    this.completionSource.set('');
    this.preparationFields.set(blankPreparation());
    this.reviewed.set(false);
  }
  private clearProtected() {
    this.clearLocatorFields();
    this.context.set(null);
    this.offices.set([]);
    this.officeNext.set(null);
    this.office.set('');
    this.identities.set([]);
    this.identityNext.set(null);
    this.listQuery.set('');
    this.identity.set(null);
    this.rows.set([]);
    this.next.set(null);
    this.listed.set(false);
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
  private reset() {
    this.generation++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearProtected();
    this.pending = null;
    this.knownConflict = false;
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
          this.pending = null;
          this.restoreRef();
          this.busy.set(false);
          this.notice.set(
            'Your access or the server is not available right now, so the family details were hidden. Reload the page to try again.',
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
  canWrite(action: string) {
    return (
      this.context()?.admission === 'unavailable' &&
      !this.access.viewingAs() &&
      this.can(action) &&
      !this.pendingRef() &&
      !this.conflict() &&
      !this.readRequired()
    );
  }
  /** The office to start with: the person's only one, else the MDRRMO, which keeps the evacuation registry. '' asks. */
  private ownOffice(offices: { id: string; name: string }[]): string {
    if (offices.length === 1 && !this.officeNext()) return offices[0].id;
    return offices.find((o) => /disaster risk reduction/i.test(o.name))?.id ?? '';
  }
  private async initial() {
    if (this.view === 'unavailable') return;
    let own = '';
    await this.run(async (g) => {
      const c = await this.api.context(this.controller.signal);
      if (g !== this.generation) return;
      this.context.set(c);
      if (this.view === 'registry') {
        const p = await this.api.list(undefined, this.controller.signal);
        if (g === this.generation) {
          this.rows.set(p.items);
          this.next.set(p.next_cursor);
          this.listed.set(true);
        }
      } else if (this.view === 'identity') {
        const p = await this.api.offices(undefined, this.controller.signal);
        if (g === this.generation) {
          this.offices.set(p.items);
          this.officeNext.set(p.next_cursor);
          own = this.ownOffice(p.items);
        }
      } else if (this.id) {
        await this.loadFamily(g);
        if (g === this.generation && this.view === 'preparation' && this.draftId) {
          const d = await this.api.preparation(this.draftId, this.controller.signal);
          if (g !== this.generation) return;
          this.applyPreparation(d);
        }
      }
    });
    if (own && !this.office() && this.offices().some((o) => o.id === own)) this.chooseOffice(own);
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
  }
  private async loadFamily(g: number) {
    const id = this.id;
    if (!id) return;
    this.record.set(null);
    this.assistance.set([]);
    this.requests.set([]);
    const c = await this.api.get(id, this.controller.signal);
    if (g !== this.generation) return;
    const [a, r] = await Promise.all([
      this.api.assistance(id, undefined, this.controller.signal),
      this.api.requests(id, undefined, this.controller.signal),
    ]);
    if (g !== this.generation) return;
    this.record.set(c);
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
    this.clearActions();
  }
  chooseOffice(id: string) {
    if (this.busy() || this.pendingRef()) return;
    this.clearLocatorFields();
    this.office.set(id);
    this.identity.set(null);
    this.identities.set([]);
    this.identityNext.set(null);
    this.listQuery.set('');
    this.reviewed.set(false);
    if (id) this.loadIdentities();
  }
  loadOffices() {
    void this.run(async (g) => {
      const p = await this.api.offices(this.officeNext() ?? undefined, this.controller.signal);
      if (g === this.generation) {
        this.offices.update((x) => [...x, ...p.items]);
        this.officeNext.set(p.next_cursor);
      }
    });
  }
  loadIdentities(more = false) {
    if (!this.office() || !this.can('Register evacuees') || this.pendingRef()) return;
    if (!more) {
      this.clearLocatorFields();
      this.identity.set(null);
      this.reviewed.set(false);
    }
    const office = this.office();
    // Round 9: the list was read on under a name; listing on from there would skip the families between, so it starts again.
    const next = more && !this.listQuery();
    if (!next) this.identitiesUnavailable.set(0);
    this.identitiesFailed.set(false);
    void this.run(async (g) => {
      let p;
      try {
        p = await this.api.identities(office, next ? (this.identityNext() ?? undefined) : undefined, this.controller.signal);
      } catch (e) {
        if (g === this.generation && office === this.office()) this.identitiesFailed.set(true);
        throw e;
      }
      if (g === this.generation && office === this.office()) {
        this.identities.set(next ? [...this.identities(), ...p.items] : p.items);
        this.identityNext.set(p.next_cursor);
        this.identitiesUnavailable.update((n) => (next ? n : 0) + (p.unavailable ?? 0));
        this.listQuery.set('');
      }
    });
  }
  /** The household head's name, so two families with the same family name can be told apart (E2E 10 Dec 2026). */
  headName(f: EvacIdentity): string | null {
    return f.display.members.find((m) => m.is_head)?.name ?? null;
  }
  /** `keepName`: a name typed in the lookup box stays, so the list stays filtered to it while the family is reviewed. */
  chooseFamily(id: string, keepName = '') {
    if (this.busy() || this.pendingRef()) return;
    const note = keepName ? this.searchNote() : '';
    this.clearLocatorFields();
    if (keepName) {
      this.locator.set(keepName);
      this.searchNote.set(note);
    }
    this.identity.set(null);
    this.reviewed.set(false);
    const office = this.office();
    void this.run(async (g) => {
      const f = await this.api.identity(id, office, this.controller.signal);
      if (g !== this.generation || office !== this.office()) return;
      this.identity.set(f);
      // E2E 11 Dec 2026: a family near the bottom of a long list opened its review at the top of the page, off screen.
      revealPart(this.host, this.injector, '#li-h');
    });
  }
  private async send(g: number, p: { ref: PendingRef; execute: () => Promise<unknown> }) {
    let result: unknown;
    try {
      result = await p.execute();
    } catch (e) {
      if (g === this.generation && e instanceof ApiError) {
        if (e.code === 'EVAC_FAMILY_EXISTS') {
          // E2E 11 Dec 2026: the refusal had no way to the registration. The review says so and links to it (register()).
          this.clearPending();
          this.familyExists.set(true);
          return;
        } else if (e.status === 409) {
          this.conflict.set(true);
          this.knownConflict = ['VERSION_CONFLICT', 'EVAC_SOURCE_CHANGED'].includes(e.code);
        }
      }
      throw e;
    }
    if (g !== this.generation) return;
    const kind = p.ref.kind;
    this.clearPending();
    this.clearActions();
    this.toasts.success(
      kind === 'registration'
        ? 'Family registered.'
        : kind === 'preparation'
          ? 'Preparation saved.'
          : kind === 'complete'
            ? 'Assistance marked complete.'
            : 'Assistance recorded.',
    );
    if (kind === 'registration') {
      const r = result as { snapshot: { id: string; version: number } };
      this.receipt.set({ uuid: p.ref.uuid, id: r.snapshot.id, version: r.snapshot.version, kind });
      await this.router.navigate(
        this.thenCheckIn && this.can('Manage evacuation')
          ? ['/sakuna/evacuee-monitoring', r.snapshot.id, 'arrival']
          : ['/sakuna/evacuee-monitoring/family', r.snapshot.id],
      );
      return;
    }
    if (kind === 'preparation') {
      const d = result as EvacPreparation;
      this.receipt.set({ uuid: p.ref.uuid, id: d.id, version: d.version, kind });
      await this.router.navigate(['/sakuna/evacuee-monitoring/preparation', this.id, 'draft', d.id]);
      if (g === this.generation) {
        const fresh = await this.api.preparation(d.id, this.controller.signal);
        if (g === this.generation) this.applyPreparation(fresh);
      }
      return;
    }
    const a = result as EvacAssistance;
    this.receipt.set({ uuid: p.ref.uuid, id: a.id, version: a.version, kind });
    this.readRequired.set(true);
    await this.loadFamily(g);
    if (g === this.generation) this.notice.set('Saved.');
  }
  private write(kind: Kind, execute: (key: EvacKey) => Promise<unknown>, expected_version: number) {
    if (this.pendingRef() || this.conflict() || this.readRequired()) return Promise.resolve();
    const ref = { uuid: crypto.randomUUID(), kind };
    return this.run(async (g) => {
      this.remember(ref);
      const key = { client_uuid: ref.uuid, expected_version };
      const p = { ref, execute: () => execute(key) };
      this.pending = p;
      await this.send(g, p);
    });
  }
  /** Set by "Register and check in": the new registration opens on Record arrival. */
  private thenCheckIn = false;
  /** The button is the review: it names the family on screen, and the in-person check is made when the arrival is recorded. */
  registerReviewed(checkIn: boolean) {
    this.thenCheckIn = checkIn;
    this.reviewed.set(true);
    this.register();
  }
  register() {
    const f = this.identity(),
      office = this.office();
    if (!f || !office || !this.reviewed() || !this.canWrite('Register evacuees')) return;
    this.familyExists.set(false);
    // Already registered: find that registration in the person's access, so the review can link to it.
    void this.write('registration', (k) => this.api.register(f.family_id, office, k.client_uuid), 1).then(() => {
      if (this.familyExists() && this.identity() === f) return this.findRegistry();
      return undefined;
    });
  }
  saveAssistance() {
    const c = this.record();
    if (!c || !c.identity_current || !this.canWrite('Record evacuee assistance')) return;
    const f = structuredClone(this.aid());
    if (f.private_note && !this.can('View evacuee needs')) return;
    this.write('assistance', (k) => this.api.recordAssistance(c.aggregate.id, f, k), c.aggregate.version);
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
    this.write('complete', (k) => this.api.completeAssistance(a.id, source, k), a.version);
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
    this.write(
      'preparation',
      (k) => (draft ? this.api.editPreparation(draft.id, f, k) : this.api.createPreparation(c.aggregate.id, f, k)),
      draft?.version ?? c.aggregate.version,
    );
  }
  retry() {
    const p = this.pending;
    if (!p || this.conflict() || this.access.viewingAs() || !this.context()) return;
    void this.run((g) => this.send(g, p));
  }
  canRetry() {
    return !!this.pending && !this.conflict() && !this.access.viewingAs() && !!this.context();
  }
  recoverySupported() {
    return ['assistance', 'complete'].includes(this.pendingRef()?.kind ?? 'assistance');
  }
  recover() {
    const ref = this.pendingRef(),
      uuid = ref?.uuid ?? this.recoveryInput().trim();
    if (!uuidPattern.test(uuid) || !this.recoverySupported() || !this.can('Record evacuee assistance') || this.access.viewingAs()) return;
    void this.run(async (g) => {
      const receipt = await this.api.command(uuid, this.controller.signal);
      if (g !== this.generation) return;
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
        this.conflict.set(false);
        this.readRequired.set(true);
        if (this.id === receipt.aggregate_id) await this.loadFamily(g);
      }
      this.notice.set('Found what was saved. Nothing was saved again.');
    });
  }
  compare() {
    if (!this.id) return;
    void this.run(async (g) => {
      const c = await this.api.get(this.id!, this.controller.signal);
      if (g === this.generation) this.latest.set(c);
    });
  }
  knownConflictForAdoption() {
    return !this.pendingRef() || this.knownConflict;
  }
  adoptLatest() {
    const c = this.latest();
    if (!c || (this.pendingRef() && !this.knownConflict)) return;
    this.clearPending();
    this.clearActions();
    this.record.set(c);
    this.latest.set(null);
    this.conflict.set(false);
    this.readRequired.set(true);
    this.refreshFamily();
  }
  refreshFamily() {
    if (this.busy()) return;
    this.record.set(null);
    this.assistance.set([]);
    this.requests.set([]);
    this.history.set([]);
    this.assistanceHistory.set([]);
    void this.run(async (g) => {
      const c = await this.api.context(this.controller.signal);
      if (g !== this.generation) return;
      this.context.set(c);
      await this.loadFamily(g);
      if (g === this.generation && this.view === 'preparation' && this.draftId) {
        const d = await this.api.preparation(this.draftId, this.controller.signal);
        if (g === this.generation) this.applyPreparation(d);
      }
    });
  }
  refreshRegistry(more = false) {
    this.rows.set(more ? this.rows() : []);
    if (!more) this.listed.set(false);
    void this.run(async (g) => {
      const context = await this.api.context(this.controller.signal);
      if (g !== this.generation) return;
      this.context.set(context);
      const p = await this.api.list(more ? (this.next() ?? undefined) : undefined, this.controller.signal);
      if (g === this.generation) {
        this.rows.set(more ? [...this.rows(), ...p.items] : p.items);
        this.next.set(p.next_cursor);
        this.listed.set(true);
      }
    });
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
